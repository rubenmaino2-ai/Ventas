-- =====================================================================
-- Pedidos recibidos, etapa 2: casilla de mail automática
-- (pedidos.resortesnv@gmail.com). Un Apps Script en esa cuenta llama a
-- /api/pedidos-recibidos/mail/iniciar y /listo; el servidor llama a las
-- funciones mail_* con la llave de servicio. Ninguna mail_* tiene permiso
-- para authenticated: solo service_role.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Datos del mail y estado "Recibiendo"
-- ---------------------------------------------------------------------
alter table ventas.configuracion
  add column pedidos_mail_casilla text default 'pedidos.resortesnv@gmail.com';
comment on column ventas.configuracion.pedidos_mail_casilla is
  'Casilla que recibe los pedidos por mail. Nunca se toma como mail de un cliente.';

alter table ventas.pedidos_recibidos drop constraint pedidos_recibidos_estado_check;
alter table ventas.pedidos_recibidos add constraint pedidos_recibidos_estado_check
  check (estado in ('recibiendo', 'leyendo', 'error_lectura', 'para_controlar', 'controlado',
                    'csv_generado', 'ingresado', 'descartado'));

-- Un mail de la casilla no siempre tiene una persona detrás ("Casilla de pedidos").
alter table ventas.pedidos_recibidos alter column cargado_por drop not null;

alter table ventas.pedidos_recibidos
  add column mail_message_id          text,
  add column mail_de                  text,
  add column mail_de_nombre           text,
  add column mail_para                text,
  add column mail_asunto              text,
  add column mail_fecha               timestamptz,
  add column mail_cuerpo              text,
  add column mail_reenviado           boolean not null default false,
  add column mail_remitente_original  text;
comment on column ventas.pedidos_recibidos.mail_message_id is
  'Message-ID del mail (o el id de Gmail si no trae). Un mail entra una sola vez.';
comment on column ventas.pedidos_recibidos.mail_reenviado is
  'true = lo reenvió alguien de NV: el cliente es el remitente original (mail_remitente_original), no mail_de.';
create unique index pedidos_recibidos_mail_uq on ventas.pedidos_recibidos (id_empresa, mail_message_id)
  where mail_message_id is not null;

-- Historial: el cuerpo del mail no se copia (es largo y no cambia).
create or replace function ventas.tg_historial_pedido()
returns trigger language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_col     text := tg_argv[0];
  v_new     jsonb := to_jsonb(new);
  v_old     jsonb;
  v_antes   jsonb := '{}'::jsonb;
  v_despues jsonb := '{}'::jsonb;
  v_accion  text;
  v_ignorar text[] := array['actualizado_en', 'id_empresa', 'semaforo', 'motivos', 'sugerencias',
                            'cliente_sugerencias', 'observacion_auto', 'resultado_ia', 'oc_duplicada',
                            'texto_pegado', 'cliente_pistas', 'mail_cuerpo'];
  k         text;
begin
  if tg_op = 'INSERT' then
    v_accion  := 'alta';
    v_antes   := null;
    v_despues := v_new - v_ignorar - v_col;
  else
    v_old := to_jsonb(old);
    for k in select jsonb_object_keys(v_new) loop
      if k <> all (v_ignorar) and (v_new -> k) is distinct from (v_old -> k) then
        v_antes   := v_antes   || jsonb_build_object(k, v_old -> k);
        v_despues := v_despues || jsonb_build_object(k, v_new -> k);
      end if;
    end loop;
    if v_despues = '{}'::jsonb then
      return new;
    end if;
    v_accion := case
      when v_despues ? 'estado' then 'estado'
      when v_despues ? 'activo' and not (v_despues ->> 'activo')::boolean then 'baja'
      when v_despues ? 'activo' and (v_despues ->> 'activo')::boolean then 'reactivacion'
      else 'modificacion'
    end;
  end if;
  insert into ventas.historial (id_empresa, tabla, id_registro, accion, antes, despues, id_usuario)
  values (new.id_empresa, tg_table_name, (v_new ->> v_col)::uuid, v_accion, v_antes, v_despues, auth.uid());
  return new;
end $$;

-- Pistas: suma el dominio del mail (solo sugerencia, puntaje 0,8: no se precarga).
create or replace function ventas._sugerir_clientes(p_empresa uuid, p_pistas jsonb, p_codigos_cliente text[] default '{}')
returns jsonb language sql stable
set search_path = ventas, public as $$
  with
  tels as (select distinct ventas._norm_telefono(t) v from jsonb_array_elements_text(coalesce(p_pistas -> 'telefonos', '[]')) t),
  mails as (select distinct ventas._norm_email(t) v from jsonb_array_elements_text(coalesce(p_pistas -> 'emails', '[]')) t),
  cuit as (select ventas._norm_cuit(p_pistas ->> 'cuit') v),
  wsp as (select ventas._norm_texto(p_pistas ->> 'contacto_whatsapp') v),
  razon as (select ventas._norm_razon(p_pistas ->> 'razon_social') v),
  -- Dominio del mail del cliente (@vassalli.com.ar), sin los genéricos (los saca la app).
  doms as (select distinct lower(btrim(ltrim(btrim(t), '@'))) v from jsonb_array_elements_text(coalesce(p_pistas -> 'dominios', '[]')) t
           where btrim(t) <> '' and lower(btrim(t)) not like '%resortesnv.com.ar'),
  cand as (
    -- 1) Agenda de identificadores
    select i.id_cliente, 1.0 as puntaje,
           case i.tipo when 'telefono' then 'Teléfono ya usado por este cliente'
                       when 'email' then 'Mail ya usado por este cliente'
                       when 'cuit' then 'CUIT ya usado por este cliente'
                       else 'Contacto de WhatsApp ya usado por este cliente' end as motivo
    from ventas.clientes_identificadores i
    where i.id_empresa = p_empresa
      and ((i.tipo = 'telefono' and i.valor in (select v from tels where v is not null))
        or (i.tipo = 'email' and i.valor in (select v from mails where v is not null))
        or (i.tipo = 'cuit' and i.valor = (select v from cuit))
        or (i.tipo = 'contacto_whatsapp' and i.valor = (select v from wsp)))
    union all
    -- Mismo dominio que un mail ya usado por el cliente o de un contacto de Gestión (solo pista)
    select i.id_cliente, 0.8, 'Mismo dominio de mail (@' || split_part(i.valor, '@', 2) || ')'
    from ventas.clientes_identificadores i
    where i.id_empresa = p_empresa and i.tipo = 'email' and split_part(i.valor, '@', 2) in (select v from doms)
    union all
    select k.id_cliente, 0.8, 'Mismo dominio de mail que un contacto de Gestión (@' || split_part(lower(k.email), '@', 2) || ')'
    from public.contactos k
    where k.id_empresa = p_empresa and k.activo and k.id_cliente is not null and k.email is not null
      and split_part(lower(btrim(k.email)), '@', 2) in (select v from doms)
    union all
    -- CUIT del Dragon
    select c.id_cliente, 0.98, 'CUIT del cliente en el Dragon'
    from public.clientes c, cuit
    where c.id_empresa = p_empresa and c.activo and cuit.v is not null and ventas._norm_cuit(c.cuit) = cuit.v
    union all
    -- Contactos cargados en Gestión
    select k.id_cliente, 0.9, 'Contacto cargado en Gestión'
    from public.contactos k
    where k.id_empresa = p_empresa and k.activo and k.id_cliente is not null
      and (ventas._norm_email(k.email) in (select v from mails where v is not null)
           or ventas._norm_telefono(k.telefono) in (select v from tels where v is not null))
    union all
    -- Teléfono de la ficha del cliente (texto libre)
    select c.id_cliente, 0.7, 'Teléfono de la ficha del cliente'
    from public.clientes c
    where c.id_empresa = p_empresa and c.activo and c.telefono is not null
      and exists (select 1 from tels where tels.v is not null
                  and regexp_replace(c.telefono, '\D', '', 'g') like '%' || right(tels.v, 7) || '%')
    union all
    -- 2) Razón social / membrete
    select c.id_cliente, round((extensions.similarity(ventas._norm_razon(c.razon_social), razon.v) * 0.92)::numeric, 2),
           'Razón social parecida'
    from public.clientes c, razon
    where c.id_empresa = p_empresa and c.activo and c.codigo_gestion is not null and razon.v is not null
      and extensions.similarity(ventas._norm_razon(c.razon_social), razon.v) >= 0.45
    union all
    -- Nombre del contacto de WhatsApp ("Ojeda Luisana COMAT")
    select c.id_cliente, 0.6, 'El contacto de WhatsApp nombra a la empresa'
    from public.clientes c, wsp
    where c.id_empresa = p_empresa and c.activo and c.codigo_gestion is not null and wsp.v is not null
      and length(ventas._norm_razon(c.razon_social)) >= 4
      and extensions.word_similarity(ventas._norm_razon(c.razon_social), wsp.v) >= 0.8
    union all
    -- 3) Formato aprendido (prefijo de sus códigos)
    select e.id_cliente, 0.6, 'Sus códigos empiezan con ' || e.codigo_cliente
    from ventas.clientes_equivalencias e
    where e.id_empresa = p_empresa and e.activo and e.tipo = 'prefijo'
      and exists (select 1 from unnest(p_codigos_cliente) x where ventas._norm_codigo(x) like e.codigo_cliente || '%')
  ),
  mejor as (
    select distinct on (id_cliente) id_cliente, puntaje, motivo
    from cand order by id_cliente, puntaje desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id_cliente', m.id_cliente, 'codigo', c.codigo_gestion, 'razon_social', c.razon_social,
           'puntaje', m.puntaje, 'motivo', m.motivo) order by m.puntaje desc, c.razon_social), '[]')
  from (select * from mejor order by puntaje desc limit 6) m
  join public.clientes c on c.id_cliente = m.id_cliente
$$;

-- La lectura, con la empresa como parámetro (la usan la pantalla y el mail).
create or replace function ventas._guardar_lectura(p_empresa uuid, p_id uuid, p_resultado jsonb, p_avisos jsonb, p_modelo text)
returns text language plpgsql
set search_path = ventas, produccion, public as $$
declare
  v_empresa  uuid := p_empresa;
  pe         ventas.pedidos_recibidos%rowtype;
  v_hoy      date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_plazo    integer;
  v_tipo     text := p_resultado ->> 'tipo';
  v_pistas   jsonb := coalesce(p_resultado -> 'cliente_pistas', '{}');
  v_sug      jsonb;
  v_cli      uuid;
  v_entrega  date;
  v_origen_f text;
  v_urgente  boolean := coalesce((p_resultado ->> 'urgente')::boolean, false);
  v_fped     date;
  ren        jsonb;
  i          integer := 0;
  x          record;
  v_codcli   text[];
begin
  select * into pe from ventas.pedidos_recibidos
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'El pedido no existe.';
  end if;
  if pe.estado <> 'leyendo' then
    raise exception 'El pedido % ya se leyó.', pe.codigo;
  end if;
  if v_tipo not in ('pedido', 'consulta', 'postventa', 'otro') then
    v_tipo := 'otro';
  end if;
  select plazo_entrega_dias into v_plazo from ventas.configuracion where id_empresa = v_empresa;

  -- Fechas (texto AAAA-MM-DD; lo que no es fecha se ignora)
  begin v_fped := (p_resultado ->> 'fecha_pedido')::date; exception when others then v_fped := null; end;
  begin v_entrega := (p_resultado ->> 'fecha_entrega')::date; exception when others then v_entrega := null; end;
  if v_entrega is not null and v_entrega >= v_hoy - 30 then
    v_origen_f := 'oc';
  elsif v_urgente then
    v_entrega := v_hoy; v_origen_f := 'urgente';
  else
    v_entrega := v_hoy + coalesce(v_plazo, 15); v_origen_f := 'config';
  end if;

  -- Renglones (solo si es un pedido: la IA no inventa renglones)
  if v_tipo = 'pedido' then
    for ren in select * from jsonb_array_elements(coalesce(p_resultado -> 'renglones', '[]')) loop
      i := i + 1;
      insert into ventas.pedidos_recibidos_renglones (id_empresa, id_pedido_recibido, orden, texto_original,
        codigo_escrito, codigo_cliente, oem, descripcion, fuerza_pedida_n, largo_mm, carrera_mm, tubo_mm,
        terminales_texto, cambio_pedido, confianza, cantidad, precio)
      values (v_empresa, p_id, i, nullif(btrim(ren ->> 'texto_original'), ''),
        ventas._norm_codigo(ren ->> 'codigo_nv'), nullif(btrim(ren ->> 'codigo_cliente'), ''),
        nullif(btrim(ren ->> 'oem'), ''), nullif(btrim(ren ->> 'descripcion'), ''),
        ventas._num_pos(ren, 'fuerza_n'), ventas._num_pos(ren, 'largo_mm'), ventas._num_pos(ren, 'carrera_mm'),
        ventas._num_pos(ren, 'tubo_mm'), nullif(btrim(ren ->> 'terminales_texto'), ''),
        nullif(btrim(ren ->> 'cambio_pedido'), ''),
        case when ren ->> 'confianza' in ('alta', 'media', 'baja') then ren ->> 'confianza' else 'media' end,
        ventas._num_pos(ren, 'cantidad'), ventas._num_pos(ren, 'precio_unitario'));
    end loop;
  end if;

  select coalesce(array_agg(codigo_cliente), '{}') into v_codcli
  from ventas.pedidos_recibidos_renglones where id_pedido_recibido = p_id and codigo_cliente is not null;
  v_sug := ventas._sugerir_clientes(v_empresa, v_pistas, v_codcli);
  -- Se precarga solo si hay un candidato claro (nunca queda confirmado)
  if jsonb_array_length(v_sug) > 0 and (v_sug -> 0 ->> 'puntaje')::numeric >= 0.85
     and (jsonb_array_length(v_sug) = 1 or (v_sug -> 1 ->> 'puntaje')::numeric < (v_sug -> 0 ->> 'puntaje')::numeric) then
    v_cli := (v_sug -> 0 ->> 'id_cliente')::uuid;
  end if;

  update ventas.pedidos_recibidos set
    estado = 'para_controlar',
    tipo_detectado = v_tipo,
    resultado_ia = p_resultado,
    notas_ia = coalesce((select array_agg(n) from jsonb_array_elements_text(coalesce(p_resultado -> 'notas', '[]')) n), '{}'),
    avisos = coalesce(p_avisos, '[]'),
    lectura_modelo = p_modelo,
    leido_en = now(),
    error_lectura = null,
    cliente_pistas = v_pistas,
    cliente_sugerencias = v_sug,
    id_cliente = v_cli,
    cliente_codigo = (select codigo_gestion from public.clientes where id_cliente = v_cli),
    cliente_razon_social = (select razon_social from public.clientes where id_cliente = v_cli),
    oc_numero = nullif(btrim(p_resultado ->> 'oc_numero'), ''),
    fecha_pedido = coalesce(v_fped, v_hoy),
    fecha_entrega = v_entrega,
    fecha_entrega_origen = v_origen_f,
    urgente = v_urgente,
    transporte = nullif(btrim(p_resultado ->> 'transporte'), ''),
    reparto = coalesce((select reparto from ventas.clientes_ventas_config where id_empresa = v_empresa and id_cliente = v_cli), 'NV'),
    descuento_pct = coalesce((select descuento_pct from public.clientes where id_cliente = v_cli), 0),
    actualizado_en = now()
  where id_pedido_recibido = p_id;

  for x in select id_renglon from ventas.pedidos_recibidos_renglones where id_pedido_recibido = p_id and activo loop
    perform ventas._proponer_codigo(x.id_renglon);
  end loop;
  return ventas._validar_pedido_recibido(p_id);
end $$;


-- Guardar la lectura: la de la pantalla valida al usuario; la del mail la
-- llama el servidor con la llave de servicio.
create or replace function ventas.guardar_lectura_pedido(p_id uuid, p_resultado jsonb, p_avisos jsonb, p_modelo text)
returns text language plpgsql security definer
set search_path = ventas, public as $$
begin
  return ventas._guardar_lectura(ventas._empresa_editor(), p_id, p_resultado, p_avisos, p_modelo);
end $$;

-- Reintentar: también sirve para un mail que quedó "Recibiendo" (lee con lo que llegó).
create or replace function ventas.volver_a_leer_pedido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.pedidos_recibidos set estado = 'leyendo', error_lectura = null, actualizado_en = now()
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo
    and estado in ('error_lectura', 'leyendo', 'recibiendo');
  if not found then
    raise exception 'Solo se vuelve a leer un pedido con error de lectura.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2) Funciones del mail (solo service_role)
-- ---------------------------------------------------------------------

-- Alta de un mail. Idempotente por message_id: si ya entró, devuelve el
-- mismo pedido (y sus archivos para volver a subirlos si sigue "Recibiendo").
-- p: {message_id, de, de_nombre, para, asunto, fecha, cuerpo,
--     remitente_original, archivos: [{nombre, tipo, tamano, clase}]}
create or replace function ventas.mail_iniciar_pedido(p_empresa uuid, p jsonb)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_msg     text := nullif(btrim(coalesce(p ->> 'message_id', '')), '');
  v_de      text := ventas._norm_email(p ->> 'de');
  pe        ventas.pedidos_recibidos%rowtype;
  v_usuario uuid;
  v_nombre  text;
  v_reenv   boolean;
  v_fecha   timestamptz;
  v_id      uuid;
  a         jsonb;
  i         integer := 0;
  v_seguro  text;
  v_path    text;
  v_arch    jsonb := '[]';
begin
  if p_empresa is null or not exists (select 1 from ventas.configuracion where id_empresa = p_empresa) then
    raise exception 'Empresa sin configuración de Ventas.';
  end if;
  if v_msg is null then
    raise exception 'Falta el message_id del mail.';
  end if;
  if jsonb_array_length(coalesce(p -> 'archivos', '[]')) > 20 then
    raise exception 'Hasta 20 adjuntos por mail.';
  end if;

  select * into pe from ventas.pedidos_recibidos where id_empresa = p_empresa and mail_message_id = v_msg;
  if found then
    return jsonb_build_object('id', pe.id_pedido_recibido, 'codigo', pe.codigo, 'estado', pe.estado,
      'existente', true, 'subir', pe.estado = 'recibiendo',
      'archivos', case when pe.estado = 'recibiendo' then coalesce((
        select jsonb_agg(jsonb_build_object('orden', x.orden, 'nombre', x.nombre, 'storage_path', x.storage_path) order by x.orden)
        from ventas.pedidos_recibidos_archivos x where x.id_pedido_recibido = pe.id_pedido_recibido and x.activo), '[]')
        else '[]' end);
  end if;

  -- ¿Lo reenvió alguien de NV? Usuario de la app con ese mail, o dominio resortesnv.
  select u.id_usuario, u.nombre into v_usuario, v_nombre
  from public.usuarios u
  where u.id_empresa = p_empresa and lower(btrim(u.email)) = v_de
  limit 1;
  v_reenv := v_usuario is not null or coalesce(v_de, '') like '%@resortesnv.com.ar';
  begin v_fecha := (p ->> 'fecha')::timestamptz; exception when others then v_fecha := null; end;

  begin
    insert into ventas.pedidos_recibidos (id_empresa, numero, estado, origen, cargado_por, cargado_por_nombre,
      mail_message_id, mail_de, mail_de_nombre, mail_para, mail_asunto, mail_fecha, mail_cuerpo,
      mail_reenviado, mail_remitente_original)
    values (p_empresa, 0, 'recibiendo', 'mail', v_usuario, coalesce(v_nombre, 'Casilla de pedidos'),
      v_msg, v_de, left(nullif(btrim(p ->> 'de_nombre'), ''), 200), left(nullif(btrim(p ->> 'para'), ''), 1000),
      left(nullif(btrim(p ->> 'asunto'), ''), 500), v_fecha, left(p ->> 'cuerpo', 200000),
      v_reenv, case when v_reenv then ventas._norm_email(p ->> 'remitente_original') end)
    returning id_pedido_recibido into v_id;
  exception when unique_violation then
    -- Llegó el mismo mail dos veces a la vez: devolver el que ganó.
    return ventas.mail_iniciar_pedido(p_empresa, p);
  end;

  for a in select * from jsonb_array_elements(coalesce(p -> 'archivos', '[]')) loop
    i := i + 1;
    v_seguro := left(regexp_replace(extensions.unaccent(coalesce(a ->> 'nombre', 'adjunto')), '[^A-Za-z0-9._-]+', '_', 'g'), 80);
    v_path := p_empresa || '/' || v_id || '/' || lpad(i::text, 2, '0') || '-' || v_seguro;
    insert into ventas.pedidos_recibidos_archivos (id_empresa, id_pedido_recibido, orden, nombre, tipo, clase, tamano, storage_path)
    values (p_empresa, v_id, i, coalesce(nullif(a ->> 'nombre', ''), 'adjunto'), nullif(a ->> 'tipo', ''),
            case when a ->> 'clase' in ('chat', 'pdf', 'imagen', 'planilla', 'texto') then a ->> 'clase' else 'otro' end,
            nullif(a ->> 'tamano', '')::bigint, v_path);
    v_arch := v_arch || jsonb_build_object('orden', i, 'nombre', a ->> 'nombre', 'storage_path', v_path);
  end loop;

  return jsonb_build_object('id', v_id, 'codigo', (select codigo from ventas.pedidos_recibidos where id_pedido_recibido = v_id),
    'estado', 'recibiendo', 'existente', false, 'subir', true, 'archivos', v_arch);
end $$;

-- Terminaron de subir los adjuntos: Recibiendo → Leyendo. Si ya estaba
-- más adelante, no hace nada (devuelve el estado).
create or replace function ventas.mail_pedido_listo(p_empresa uuid, p_id uuid)
returns text language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_estado text;
begin
  update ventas.pedidos_recibidos set estado = 'leyendo', actualizado_en = now()
  where id_pedido_recibido = p_id and id_empresa = p_empresa and activo and estado = 'recibiendo'
  returning estado into v_estado;
  if v_estado is null then
    select estado into v_estado from ventas.pedidos_recibidos
    where id_pedido_recibido = p_id and id_empresa = p_empresa and activo;
    if v_estado is null then
      raise exception 'El pedido no existe.';
    end if;
  end if;
  return v_estado;
end $$;

create or replace function ventas.mail_guardar_lectura(p_id uuid, p_resultado jsonb, p_avisos jsonb, p_modelo text)
returns text language plpgsql security definer
set search_path = ventas, public as $$
begin
  return ventas._guardar_lectura((select id_empresa from ventas.pedidos_recibidos where id_pedido_recibido = p_id),
                                 p_id, p_resultado, p_avisos, p_modelo);
end $$;

create or replace function ventas.mail_error_lectura(p_id uuid, p_mensaje text)
returns void language plpgsql security definer
set search_path = ventas, public as $$
begin
  update ventas.pedidos_recibidos set estado = 'error_lectura',
    error_lectura = left(coalesce(nullif(btrim(p_mensaje), ''), 'No se pudo leer.'), 500), actualizado_en = now()
  where id_pedido_recibido = p_id and activo and estado = 'leyendo';
end $$;

-- ---------------------------------------------------------------------
-- 3) Lista: datos del mail y si quedó trabado
-- ---------------------------------------------------------------------
create or replace view ventas.pedidos_recibidos_lista
with (security_invoker = true) as
select pe.id_pedido_recibido, pe.id_empresa, pe.numero, pe.codigo, pe.estado, pe.origen,
       pe.tipo_detectado, pe.id_cliente, pe.cliente_codigo, pe.cliente_razon_social,
       pe.cliente_confirmado_por is not null as cliente_confirmado,
       pe.oc_numero, pe.semaforo, pe.cargado_por_nombre, pe.cargado_en, pe.fecha_entrega,
       pe.motivo_descarte, pe.pedido_dragon_nro, pe.pedido_dragon_base,
       (select count(*) from ventas.pedidos_recibidos_renglones r
        where r.id_pedido_recibido = pe.id_pedido_recibido and r.activo)::int as renglones,
       (select count(*) from ventas.pedidos_recibidos_archivos a
        where a.id_pedido_recibido = pe.id_pedido_recibido and a.activo)::int as archivos,
       pe.mail_asunto, pe.mail_de, pe.mail_de_nombre, pe.mail_reenviado, pe.mail_remitente_original,
       pe.actualizado_en,
       (pe.estado in ('recibiendo', 'leyendo', 'error_lectura') and pe.actualizado_en < now() - interval '15 minutes') as trabado
from ventas.pedidos_recibidos pe
where pe.activo;
grant select on ventas.pedidos_recibidos_lista to authenticated;

-- ---------------------------------------------------------------------
-- 4) Seguridad
-- ---------------------------------------------------------------------
revoke execute on function ventas._guardar_lectura(uuid, uuid, jsonb, jsonb, text) from public, anon, authenticated;
revoke execute on function
  ventas.mail_iniciar_pedido(uuid, jsonb), ventas.mail_pedido_listo(uuid, uuid),
  ventas.mail_guardar_lectura(uuid, jsonb, jsonb, text), ventas.mail_error_lectura(uuid, text)
from public, anon, authenticated;
grant execute on function
  ventas.mail_iniciar_pedido(uuid, jsonb), ventas.mail_pedido_listo(uuid, uuid),
  ventas.mail_guardar_lectura(uuid, jsonb, jsonb, text), ventas.mail_error_lectura(uuid, text)
to service_role;

-- Controlado: la casilla de pedidos y los mails de usuarios de NV no van a la agenda del cliente.
create or replace function ventas.controlar_pedido_recibido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  pe      ventas.pedidos_recibidos%rowtype := ventas._pedido_editable(p_id);
  v_sem   text;
  v_nom   text;
  v_mail  text := (select lower(empresa_email) from ventas.configuracion where id_empresa = pe.id_empresa);
  v_casilla text := (select lower(pedidos_mail_casilla) from ventas.configuracion where id_empresa = pe.id_empresa);
begin
  if pe.estado <> 'para_controlar' then
    raise exception 'El pedido no está para controlar.';
  end if;
  v_sem := ventas._validar_pedido_recibido(p_id);
  if v_sem = 'rojo' then
    raise exception 'Quedan cosas en rojo: corregilas antes de marcar Controlado.';
  end if;
  select coalesce(nombre, 'Usuario') into v_nom from public.usuarios where id_usuario = auth.uid();
  update ventas.pedidos_recibidos set estado = 'controlado', controlado_por = auth.uid(),
    controlado_por_nombre = v_nom, controlado_en = now(), actualizado_en = now()
  where id_pedido_recibido = p_id;

  -- Agenda: teléfonos, mails, contacto de WhatsApp y CUIT → este cliente.
  -- Los de NV no (dominio resortesnv o el mail de Configuración).
  insert into ventas.clientes_identificadores as i (id_empresa, id_cliente, tipo, valor, creado_por)
  select distinct pe.id_empresa, pe.id_cliente, t.tipo, t.valor, auth.uid()
  from (
    select 'telefono' tipo, ventas._norm_telefono(x) valor from jsonb_array_elements_text(coalesce(pe.cliente_pistas -> 'telefonos', '[]')) x
    union all
    select 'email', ventas._norm_email(x) from jsonb_array_elements_text(coalesce(pe.cliente_pistas -> 'emails', '[]')) x
    union all
    select 'cuit', ventas._norm_cuit(pe.cliente_pistas ->> 'cuit')
    union all
    select 'contacto_whatsapp', ventas._norm_texto(pe.cliente_pistas ->> 'contacto_whatsapp')
  ) t
  where t.valor is not null
    and not (t.tipo = 'email' and (t.valor like '%@resortesnv.com.ar' or t.valor = v_mail or t.valor = v_casilla
                                   or exists (select 1 from public.usuarios u where lower(btrim(u.email)) = t.valor)))
  on conflict (id_empresa, tipo, valor) do update set
    id_cliente = excluded.id_cliente,
    confirmaciones = case when i.id_cliente = excluded.id_cliente then i.confirmaciones + 1 else 1 end,
    ultima_confirmacion = now();
end $$;
