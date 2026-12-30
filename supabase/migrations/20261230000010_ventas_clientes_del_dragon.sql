-- Clientes que no son del Dragon: que no lleguen al archivo.
--
-- public.clientes tiene, además de los del Dragon, prospectos cargados en
-- Gestión con código "P…" (P1, P30…). No existen en el Dragon: un archivo con
-- uno de esos códigos lo rechaza entero.
--
-- 1. Código del Dragon = solo dígitos: ventas._es_codigo_dragon (la misma regla
--    en la app: esCodigoDragon de src/lib/dragon/cliente.ts).
-- 2. marcar_csv_pedido_recibido / marcar_pedido_generado no dejan pasar otro.
-- 3. buscar_clientes: los del Dragon primero; a los prospectos les agrega el
--    cliente del Dragon parecido.
-- 4. _sugerir_clientes / _guardar_lectura: prefieren siempre uno del Dragon, y
--    un prospecto nunca se aprende como identificador.
-- 5. cambiar_cliente_pedido_recibido: cambiar el cliente con el CSV ya generado.
--
-- No modifica ningún pedido, cotización ni cliente existente.

create or replace function ventas._es_codigo_dragon(p_codigo text)
returns boolean language sql immutable set search_path to 'ventas', 'public'
as $$ select coalesce(btrim(p_codigo) ~ '^[0-9]+$', false) $$;

create or replace function ventas._texto_no_es_del_dragon(p_codigo text, p_razon text)
returns text language sql immutable set search_path to 'ventas', 'public'
as $$
  select 'el cliente ' || coalesce(p_razon, '(sin nombre)') || ' (' || coalesce(btrim(p_codigo), 'sin código')
         || ') es un prospecto de Gestión, no existe en el Dragon. Elegí el cliente del Dragon'
$$;

create or replace function ventas._exigir_cliente_dragon(p_documento text, p_codigo text, p_razon text)
returns void language plpgsql immutable set search_path to 'ventas', 'public'
as $$
begin
  if not ventas._es_codigo_dragon(p_codigo) then
    raise exception '%: %.', p_documento, ventas._texto_no_es_del_dragon(p_codigo, p_razon);
  end if;
end $$;

-- Cliente del Dragon que parece ser el mismo que un prospecto de Gestión:
-- prácticamente el mismo nombre, o misma ciudad y nombre parecido o contenido.
-- Vacío si no es un prospecto o no hay ninguno claro (no adivina).
create or replace function ventas._cliente_dragon_parecido(p_id_cliente uuid)
returns table(id_cliente uuid, codigo text, razon_social text, ciudad text)
language sql stable set search_path to 'ventas', 'public'
as $$
  with p as (
    select c.id_empresa, ventas._norm_razon(c.razon_social) as nombre, ventas._norm_razon(c.ciudad) as ciudad
    from public.clientes c
    where c.id_cliente = p_id_cliente and not ventas._es_codigo_dragon(c.codigo_gestion)
  ), cand as (
    select d.id_cliente, btrim(d.codigo_gestion) as codigo, d.razon_social, d.ciudad,
           extensions.similarity(p.nombre, ventas._norm_razon(d.razon_social)) as parecido,
           extensions.strict_word_similarity(p.nombre, ventas._norm_razon(d.razon_social)) as contenido,
           -- "Rosario" y "Rosario Sud" cuentan como la misma.
           coalesce(ventas._norm_razon(d.ciudad) || ' ' like p.ciudad || ' %'
                    or p.ciudad || ' ' like ventas._norm_razon(d.ciudad) || ' %', false) as misma_ciudad
    from p join public.clientes d on d.id_empresa = p.id_empresa and d.activo
    where ventas._es_codigo_dragon(d.codigo_gestion) and length(p.nombre) >= 4
  )
  select id_cliente, codigo, razon_social, ciudad from cand
  where parecido >= 0.9 or (misma_ciudad and (parecido >= 0.6 or contenido >= 0.95))
  order by misma_ciudad desc, greatest(parecido, contenido) desc, razon_social
  limit 1
$$;

create or replace function ventas.cliente_dragon_parecido(p_id_cliente uuid)
returns table(id_cliente uuid, codigo text, razon_social text, ciudad text)
language sql stable security definer set search_path to 'ventas', 'public'
as $$
  select d.* from public.clientes c
  cross join lateral ventas._cliente_dragon_parecido(c.id_cliente) d
  where c.id_cliente = p_id_cliente and c.id_empresa = public.usuario_empresa_id() and ventas.puede_leer()
$$;

-- Cambian las columnas que devuelve: hay que borrarla y crearla de nuevo.
drop function ventas.buscar_clientes(text, integer);
create function ventas.buscar_clientes(p_texto text, p_limite integer default 20)
returns table(id_cliente uuid, codigo text, razon_social text, ciudad text,
              parecido_id uuid, parecido_codigo text, parecido_razon_social text)
language sql stable security definer set search_path to 'ventas', 'public'
as $$
  with r as (
    select c.id_cliente, c.codigo_gestion, c.razon_social, c.ciudad,
           ventas._es_codigo_dragon(c.codigo_gestion) as en_dragon,
           c.codigo_gestion = trim(p_texto) as exacto
    from public.clientes c
    where ventas.puede_leer()
      and c.id_empresa = public.usuario_empresa_id()
      and c.activo
      and c.codigo_gestion is not null
      and (coalesce(trim(p_texto), '') = ''
           or c.codigo_gestion ilike trim(p_texto) || '%'
           or extensions.unaccent(c.razon_social) ilike '%' || extensions.unaccent(trim(p_texto)) || '%')
    order by en_dragon desc, exacto desc, c.razon_social
    limit least(greatest(p_limite, 1), 50)
  )
  select r.id_cliente, r.codigo_gestion, r.razon_social, r.ciudad, d.id_cliente, d.codigo, d.razon_social
  from r left join lateral ventas._cliente_dragon_parecido(r.id_cliente) d on not r.en_dragon
  order by r.en_dragon desc, r.exacto desc, r.razon_social
$$;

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
    -- Razón social abreviada en el Dragon ("IND MET FRANCISCO ARRIOLA E HI")
    -- contra el contacto de WhatsApp o el membrete escrito entero
    -- ("Industrias Metalúrgicas Francisco Arriola SA"). Sugiere, no precarga.
    select c.id_cliente, 0.75, 'El contacto de WhatsApp es la razón social (abreviada en el Dragon)'
    from public.clientes c
    where c.id_empresa = p_empresa and c.activo and c.codigo_gestion is not null
      and nullif(btrim(p_pistas ->> 'contacto_whatsapp'), '') is not null
      and ventas._abreviatura_coincide(c.razon_social, p_pistas ->> 'contacto_whatsapp')
    union all
    select c.id_cliente, 0.75, 'Razón social abreviada en el Dragon'
    from public.clientes c
    where c.id_empresa = p_empresa and c.activo and c.codigo_gestion is not null
      and nullif(btrim(p_pistas ->> 'razon_social'), '') is not null
      and ventas._abreviatura_coincide(c.razon_social, p_pistas ->> 'razon_social')
    union all
    -- 3) Formato aprendido (prefijo de sus códigos)
    select e.id_cliente, 0.6, 'Sus códigos empiezan con ' || e.codigo_cliente
    from ventas.clientes_equivalencias e
    where e.id_empresa = p_empresa and e.activo and e.tipo = 'prefijo'
      and exists (select 1 from unnest(p_codigos_cliente) x where ventas._norm_codigo(x) like e.codigo_cliente || '%')
  ),
  -- Un prospecto de Gestión no existe en el Dragon: si se parece a un cliente
  -- del Dragon, ese también se propone.
  todos as (
    select id_cliente, puntaje, motivo from cand
    union all
    select d.id_cliente, least(k.puntaje, 0.8),
           'Parecido al prospecto ' || c.razon_social || ' (' || btrim(c.codigo_gestion) || ')'
    from (select id_cliente, max(puntaje) as puntaje from cand group by id_cliente) k
    join public.clientes c on c.id_cliente = k.id_cliente and not ventas._es_codigo_dragon(c.codigo_gestion)
    cross join lateral ventas._cliente_dragon_parecido(c.id_cliente) d
  ),
  mejor as (
    select distinct on (t.id_cliente) t.id_cliente, t.puntaje, t.motivo, c.codigo_gestion, c.razon_social,
           ventas._es_codigo_dragon(c.codigo_gestion) as en_dragon
    from todos t
    join public.clientes c on c.id_cliente = t.id_cliente
    order by t.id_cliente, t.puntaje desc
  )
  -- Siempre primero los del Dragon, después los prospectos.
  select coalesce(jsonb_agg(jsonb_build_object(
           'id_cliente', m.id_cliente, 'codigo', m.codigo_gestion, 'razon_social', m.razon_social,
           'puntaje', m.puntaje, 'motivo', m.motivo) order by m.en_dragon desc, m.puntaje desc, m.razon_social), '[]')
  from (select * from mejor order by en_dragon desc, puntaje desc limit 6) m
$$;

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
  -- Se precarga solo un cliente del Dragon (>= 0,85 y sin empate entre los del
  -- Dragon). Un prospecto queda como sugerencia, nunca elegido solo.
  select t.id into v_cli
  from (select (s ->> 'id_cliente')::uuid as id, (s ->> 'puntaje')::numeric as puntaje,
               lead((s ->> 'puntaje')::numeric) over (order by (s ->> 'puntaje')::numeric desc) as segundo
        from jsonb_array_elements(v_sug) s
        where ventas._es_codigo_dragon(s ->> 'codigo')) t
  where t.puntaje >= 0.85 and (t.segundo is null or t.segundo < t.puntaje)
  order by t.puntaje desc limit 1;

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

create or replace function ventas.marcar_csv_pedido_recibido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_estado  text;
  v_ped     record;
begin
  select estado into v_estado from ventas.pedidos_recibidos
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo for update;
  if v_estado is null then
    raise exception 'El pedido no existe.';
  end if;
  select codigo, cliente_codigo, cliente_razon_social into v_ped
  from ventas.pedidos_recibidos where id_pedido_recibido = p_id;
  perform ventas._exigir_cliente_dragon(v_ped.codigo, v_ped.cliente_codigo, v_ped.cliente_razon_social);
  if v_estado = 'controlado' then
    update ventas.pedidos_recibidos set estado = 'csv_generado', csv_generado_por = auth.uid(),
      csv_generado_en = now(), actualizado_en = now()
    where id_pedido_recibido = p_id;
  elsif v_estado not in ('csv_generado', 'ingresado') then
    raise exception 'El CSV se genera recién con el pedido Controlado.';
  end if;
end $$;

create or replace function ventas.marcar_pedido_generado(p_id uuid, p_fecha_entrega date)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_c       ventas.cotizaciones%rowtype;
  v_falta   text;
  v_hoy     date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  select * into v_c from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'La cotización no existe.';
  end if;
  if v_c.id_cliente is null then
    raise exception 'Dar de alta el cliente en el Dragon y vincularlo.';
  end if;
  perform ventas._exigir_cliente_dragon(v_c.codigo, v_c.cliente_codigo, v_c.cliente_razon_social);
  select string_agg(format('renglón %s (%s)', orden, descripcion), ', ' order by orden) into v_falta
  from ventas.cotizacion_renglones
  where id_cotizacion = p_id and activo and a_desarrollar and id_producto is null;
  if v_falta is not null then
    raise exception 'Faltan códigos: %. Pedí el alta o asigná el código antes de generar el pedido.', v_falta;
  end if;
  if v_c.estado not in ('aprobada', 'pedido_generado') then
    raise exception 'El pedido se genera solo con la cotización Aprobada.';
  end if;
  if p_fecha_entrega is null then
    raise exception 'Falta la fecha de entrega del pedido.';
  end if;
  if p_fecha_entrega < v_hoy then
    raise exception 'La fecha de entrega no puede ser anterior a hoy.';
  end if;
  update ventas.cotizaciones set
    estado = 'pedido_generado',
    pedido_generado_en = case when v_c.estado = 'aprobada' then now() else pedido_generado_en end,
    fecha_entrega_pedido = p_fecha_entrega,
    actualizado_en = now()
  where id_cotizacion = p_id;
  return ventas.documento(p_id);
end $$;

create or replace function ventas.vincular_prospecto_cliente(p_id uuid, p_id_cliente uuid)
returns text language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_c       ventas.cotizaciones%rowtype;
  v_cli     public.clientes%rowtype;
  v_bloq    text[];
begin
  select * into v_c from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'La cotización no existe.';
  end if;
  if v_c.id_prospecto is null then
    raise exception 'Esta cotización no es de un prospecto.';
  end if;
  if v_c.id_cliente is not null then
    raise exception 'Esta cotización ya está vinculada con el cliente % (%).', v_c.cliente_razon_social, v_c.cliente_codigo;
  end if;
  if v_c.estado = 'anulada' then
    raise exception 'Una cotización anulada no se vincula.';
  end if;

  select * into v_cli from public.clientes
  where id_cliente = p_id_cliente and id_empresa = v_empresa and activo;
  if not found or not ventas._es_codigo_dragon(v_cli.codigo_gestion) then
    raise exception 'Elegí un cliente del Dragon (con código).';
  end if;
  select clientes_no_cotizables into v_bloq from ventas.configuracion where id_empresa = v_empresa;
  if btrim(v_cli.codigo_gestion) = any (coalesce(v_bloq, '{}')) then
    raise exception 'No se cotiza a nombre de % (código %). Elegí el cliente que se dio de alta en el Dragon.',
      v_cli.razon_social, btrim(v_cli.codigo_gestion);
  end if;

  -- Todas las cotizaciones del prospecto pasan al cliente (es la misma persona).
  update ventas.cotizaciones set
    id_cliente = v_cli.id_cliente,
    cliente_codigo = btrim(v_cli.codigo_gestion),
    cliente_razon_social = v_cli.razon_social,
    actualizado_en = now()
  where id_prospecto = v_c.id_prospecto and id_empresa = v_empresa and activo and id_cliente is null;

  update ventas.prospectos set
    id_cliente_convertido = v_cli.id_cliente,
    cliente_convertido_codigo = btrim(v_cli.codigo_gestion),
    convertido_en = now(),
    convertido_por = auth.uid(),
    actualizado_en = now()
  where id_prospecto = v_c.id_prospecto;

  insert into ventas.clientes_condicion_iva (id_empresa, id_cliente, condicion_iva, actualizado_por)
  values (v_empresa, v_cli.id_cliente, v_c.condicion_iva, auth.uid())
  on conflict (id_empresa, id_cliente) do nothing;

  return btrim(v_cli.codigo_gestion);
end $$;

create or replace function ventas.sugerir_clientes_prospecto(p_id_cotizacion uuid)
returns table(id_cliente uuid, codigo text, razon_social text, cuit text, ciudad text, motivo text)
language sql stable security definer
set search_path = ventas, public as $$
  with pr as (
    select x.*, k.clientes_no_cotizables as bloqueados
    from ventas.cotizaciones q
    join ventas.prospectos x on x.id_prospecto = q.id_prospecto
    left join ventas.configuracion k on k.id_empresa = q.id_empresa
    where q.id_cotizacion = p_id_cotizacion and q.id_empresa = public.usuario_empresa_id()
      and ventas.puede_leer()
  ), cand as (
    select c.id_cliente, btrim(c.codigo_gestion) as codigo, c.razon_social, c.cuit, c.ciudad,
           case when ventas._cuit_digitos(c.cuit) = ventas._cuit_digitos(pr.cuit) then 'Mismo CUIT'
                else 'Nombre parecido' end as motivo,
           case when ventas._cuit_digitos(c.cuit) = ventas._cuit_digitos(pr.cuit) then 2.0
                else extensions.similarity(lower(extensions.unaccent(c.razon_social)),
                                           lower(extensions.unaccent(pr.nombre))) end as puntaje
    from pr
    join public.clientes c on c.id_empresa = pr.id_empresa and c.activo and ventas._es_codigo_dragon(c.codigo_gestion)
    where not (btrim(c.codigo_gestion) = any (coalesce(pr.bloqueados, '{}')))
      and (ventas._cuit_digitos(c.cuit) = ventas._cuit_digitos(pr.cuit)
           or extensions.similarity(lower(extensions.unaccent(c.razon_social)),
                                    lower(extensions.unaccent(pr.nombre))) >= 0.4)
  )
  select id_cliente, codigo, razon_social, cuit, ciudad, motivo from cand
  order by puntaje desc, razon_social
  limit 8
$$;

create or replace function ventas.para_dragon()
returns jsonb
language sql stable security definer
set search_path = ventas, public as $$
  with emp as (select public.usuario_empresa_id() as id where ventas.puede_leer()),
  ult as (
    select distinct on (coalesce(i.id_pedido_recibido, i.id_cotizacion))
           coalesce(i.id_pedido_recibido, i.id_cotizacion) as id,
           a.id_archivo, a.nombre, a.creado_en, a.creado_por_nombre
    from ventas.archivos_dragon_items i
    join ventas.archivos_dragon a on a.id_archivo = i.id_archivo
    join emp on a.id_empresa = emp.id
    order by coalesce(i.id_pedido_recibido, i.id_cotizacion), a.creado_en desc
  ),
  peds as (
    select jsonb_build_object(
      'tipo', 'pedido',
      'id', p.id_pedido_recibido,
      'codigo', p.codigo,
      'cliente_codigo', p.cliente_codigo,
      'cliente', p.cliente_razon_social,
      'detalle', nullif(concat_ws(' · ', 'OC ' || p.oc_numero, case when p.urgente then 'urgente' end), ''),
      'reparto', p.reparto,
      'fecha_entrega', p.fecha_entrega,
      'renglones', (select count(*) from ventas.pedidos_recibidos_renglones r
                    where r.id_pedido_recibido = p.id_pedido_recibido and r.activo),
      'estado_dragon', case p.estado when 'controlado' then 'listo'
                                     when 'csv_generado' then 'en_archivo'
                                     else 'ingresado' end,
      'motivo', case when p.estado in ('controlado', 'csv_generado') and not ventas._es_codigo_dragon(p.cliente_codigo)
                     then ventas._texto_no_es_del_dragon(p.cliente_codigo, p.cliente_razon_social) end,
      'listo_en', p.controlado_en,
      'listo_por', p.controlado_por_nombre,
      'archivo', case when u.id is not null then jsonb_build_object('id', u.id_archivo, 'nombre', u.nombre, 'en', u.creado_en, 'por', u.creado_por_nombre)
                      when p.csv_generado_en is not null then jsonb_build_object('id', null, 'nombre', p.codigo || ' (archivo suelto)', 'en', p.csv_generado_en, 'por', null) end,
      'dragon', case when p.pedido_dragon_nro is not null then concat_ws(' ', p.pedido_dragon_base, p.pedido_dragon_nro) end,
      'ingresado_en', p.ingresado_en
    ) as fila, coalesce(p.controlado_en, p.actualizado_en) as orden
    from ventas.pedidos_recibidos p
    join emp on p.id_empresa = emp.id
    left join ult u on u.id = p.id_pedido_recibido
    where p.activo
      and (p.estado in ('controlado', 'csv_generado')
           or (p.estado = 'ingresado' and p.ingresado_en > now() - interval '7 days'))
  ),
  cots as (
    select jsonb_build_object(
      'tipo', 'cotizacion',
      'id', c.id_cotizacion,
      'codigo', c.codigo,
      'cliente_codigo', c.cliente_codigo,
      'cliente', coalesce(c.cliente_razon_social, pr.nombre),
      'detalle', null,
      'reparto', 'NV',
      'fecha_entrega', c.fecha_entrega_pedido,
      'plazo_entrega_dias', c.plazo_entrega_dias,
      'renglones', (select count(*) from ventas.cotizacion_renglones r
                    where r.id_cotizacion = c.id_cotizacion and r.activo),
      'estado_dragon', case
          when c.estado = 'convertida' then 'ingresado'
          when c.estado = 'pedido_generado' then 'en_archivo'
          when c.estado = 'esperando_alta' or c.id_cliente is null then 'bloqueado'
          else 'listo' end,
      'motivo', case
          when c.id_cliente is null then 'Dar de alta el cliente en el Dragon y vincularlo.'
          when c.estado = 'esperando_alta' then 'Esperando el alta de código de los renglones a desarrollar.'
          when c.estado in ('aprobada', 'pedido_generado') and not ventas._es_codigo_dragon(c.cliente_codigo)
            then ventas._texto_no_es_del_dragon(c.cliente_codigo, c.cliente_razon_social) end,
      'listo_en', c.respondida_en,
      'listo_por', null,
      'archivo', case when u.id is not null then jsonb_build_object('id', u.id_archivo, 'nombre', u.nombre, 'en', u.creado_en, 'por', u.creado_por_nombre)
                      when c.pedido_generado_en is not null then jsonb_build_object('id', null, 'nombre', c.codigo || '.csv (desde la cotización)', 'en', c.pedido_generado_en, 'por', null) end,
      'dragon', case when c.pedido_nro is not null then concat_ws(' ', c.pedido_base, c.pedido_nro) end,
      'ingresado_en', c.convertida_en
    ) as fila, coalesce(c.respondida_en, c.actualizado_en) as orden
    from ventas.cotizaciones c
    join emp on c.id_empresa = emp.id
    left join ventas.prospectos pr on pr.id_prospecto = c.id_prospecto
    left join ult u on u.id = c.id_cotizacion
    where c.activo and not c.es_prueba
      and (c.estado in ('aprobada', 'esperando_alta', 'pedido_generado')
           or (c.estado = 'convertida' and c.convertida_en > now() - interval '7 days'))
  )
  select coalesce(jsonb_agg(fila order by orden desc), '[]'::jsonb)
  from (select * from peds union all select * from cots) t
$$;

-- Agenda de identificadores (teléfono, mail, CUIT, WhatsApp → cliente): lo que
-- hacía "Controlado", ahora también al cambiar el cliente. Un prospecto de
-- Gestión no se aprende: taparía al cliente del Dragon.
create or replace function ventas._aprender_cliente(p_id uuid)
returns void language plpgsql set search_path to 'ventas', 'public'
as $$
declare
  pe        ventas.pedidos_recibidos%rowtype;
  v_mail    text;
  v_casilla text;
begin
  select * into pe from ventas.pedidos_recibidos where id_pedido_recibido = p_id;
  if not ventas._es_codigo_dragon(pe.cliente_codigo) then
    return;
  end if;
  select lower(empresa_email), lower(pedidos_mail_casilla) into v_mail, v_casilla
  from ventas.configuracion where id_empresa = pe.id_empresa;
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

create or replace function ventas.controlar_pedido_recibido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  pe      ventas.pedidos_recibidos%rowtype := ventas._pedido_editable(p_id);
  v_sem   text;
  v_nom   text;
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
  perform ventas._aprender_cliente(p_id);
end $$;

-- Cambiar el cliente con el CSV ya generado, mientras no figure en el Dragon.
-- Toma el reparto, el descuento y los precios de lista del cliente nuevo y
-- vuelve a "controlado". Si con el cliente nuevo algo queda en rojo, sin precio
-- o con otro código, vuelve a "para controlar": eso lo tiene que mirar alguien.
create or replace function ventas.cambiar_cliente_pedido_recibido(p_id uuid, p_id_cliente uuid)
returns jsonb language plpgsql security definer set search_path to 'ventas', 'produccion', 'public'
as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  pe        ventas.pedidos_recibidos%rowtype;
  v_cli     public.clientes%rowtype;
  v_antes   jsonb;
  v_despues jsonb;
  v_sem     text;
  v_motivo  text;
  v_nom     text;
  x         record;
begin
  select * into pe from ventas.pedidos_recibidos
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'El pedido no existe.';
  end if;
  if pe.estado = 'ingresado' or exists (
    select 1 from produccion.pedidos p
    where p.id_empresa = v_empresa and p.observaciones ~* ('PED-0*' || pe.numero || '(?![0-9])')) then
    raise exception 'El pedido % ya figura en el Dragon: el cliente se corrige allá.', pe.codigo;
  end if;
  if pe.estado <> 'csv_generado' then
    raise exception 'El pedido % no tiene el CSV generado: el cliente se cambia desde el pedido.', pe.codigo;
  end if;
  select * into v_cli from public.clientes
  where id_cliente = p_id_cliente and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'El cliente no existe.';
  end if;
  perform ventas._exigir_cliente_dragon(pe.codigo, v_cli.codigo_gestion, v_cli.razon_social);
  if v_cli.id_cliente = pe.id_cliente then
    raise exception 'El pedido % ya es de %.', pe.codigo, v_cli.razon_social;
  end if;

  select jsonb_object_agg(id_renglon, coalesce(articulo_dragon, codigo_nv)) into v_antes
  from ventas.pedidos_recibidos_renglones where id_pedido_recibido = p_id and activo;

  update ventas.pedidos_recibidos set
    estado = 'para_controlar',
    id_cliente = v_cli.id_cliente, cliente_codigo = btrim(v_cli.codigo_gestion), cliente_razon_social = v_cli.razon_social,
    cliente_confirmado_por = auth.uid(), cliente_confirmado_en = now(),
    reparto = coalesce((select reparto from ventas.clientes_ventas_config
                        where id_empresa = v_empresa and id_cliente = v_cli.id_cliente), 'NV'),
    descuento_pct = coalesce(v_cli.descuento_pct, 0),
    controlado_por = null, controlado_por_nombre = null, controlado_en = null,
    csv_generado_por = null, csv_generado_en = null, actualizado_en = now()
  where id_pedido_recibido = p_id;

  for x in select id_renglon from ventas.pedidos_recibidos_renglones where id_pedido_recibido = p_id and activo loop
    perform ventas._proponer_codigo(x.id_renglon);
  end loop;
  v_sem := ventas._validar_pedido_recibido(p_id);

  select jsonb_object_agg(id_renglon, coalesce(articulo_dragon, codigo_nv)) into v_despues
  from ventas.pedidos_recibidos_renglones where id_pedido_recibido = p_id and activo;
  v_motivo := case
    when v_sem = 'rojo' then 'quedaron cosas en rojo'
    when v_antes is distinct from v_despues then 'cambió el código de algún renglón'
    when exists (select 1 from ventas.pedidos_recibidos_renglones
                 where id_pedido_recibido = p_id and activo and precio is null) then 'hay renglones sin precio' end;
  if v_motivo is not null then
    return jsonb_build_object('estado', 'para_controlar', 'motivo', v_motivo);
  end if;

  select coalesce(nombre, 'Usuario') into v_nom from public.usuarios where id_usuario = auth.uid();
  update ventas.pedidos_recibidos set estado = 'controlado', controlado_por = auth.uid(),
    controlado_por_nombre = v_nom, controlado_en = now(), actualizado_en = now()
  where id_pedido_recibido = p_id;
  perform ventas._aprender_cliente(p_id);
  return jsonb_build_object('estado', 'controlado', 'motivo', null);
end $$;

revoke execute on function ventas._es_codigo_dragon(text), ventas._texto_no_es_del_dragon(text, text),
  ventas._exigir_cliente_dragon(text, text, text), ventas._cliente_dragon_parecido(uuid),
  ventas._aprender_cliente(uuid) from public, anon, authenticated;
revoke execute on function ventas.buscar_clientes(text, integer), ventas.cliente_dragon_parecido(uuid),
  ventas.cambiar_cliente_pedido_recibido(uuid, uuid) from public, anon;
grant execute on function ventas.buscar_clientes(text, integer), ventas.cliente_dragon_parecido(uuid),
  ventas.cambiar_cliente_pedido_recibido(uuid, uuid) to authenticated;
