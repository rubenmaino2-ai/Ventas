-- =====================================================================
-- Ventas · Ficha de producto (paso 5)
--
-- Hoja con el dibujo del resorte a gas en proporción, sus medidas, la
-- fuerza y los terminales (FIC-0001…). El dibujo y el cálculo de un
-- producto a desarrollar viven en src/lib/ficha (TypeScript).
--
-- 1) DATOS DE UN CÓDIGO DEL CATÁLOGO (solo lectura de produccion):
--    ventas.datos_ficha(ids) para productos activos RG y GG que no estén en
--    desarrollo. Ø del cuerpo = número después de "Øe" en la descripción del
--    insumo de categoría tubo; Ø del vástago = número después de "Ø" en la
--    del insumo de categoría vastago. Solo líneas de fórmula activas.
-- 2) FICHAS: ventas.fichas (FIC-0001, numeración propia que no se
--    reutiliza, historial, copia de todos los datos) y ventas.ficha_envios.
--    Mirarla o descargarla no la guarda: se guarda al enviarla, al crear
--    una cotización o con "Guardar".
-- 3) LINKS CORTOS: ventas.links_pdf acepta también fichas (FIC-). Sigue
--    habiendo un solo documento por link; los ya enviados no cambian.
-- 4) COTIZACIÓN: por renglón "adjuntar ficha", Ø del vástago y cárter
--    calculado (a desarrollar). Las fichas van al final del PDF y sus datos
--    quedan en la copia congelada. Sin la casilla, el PDF no cambia.
--    El Ø del vástago y el cárter calculado van a Producción al pedir el alta.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) DATOS DE UN CÓDIGO DEL CATÁLOGO
-- ---------------------------------------------------------------------
create or replace function ventas._datos_ficha(p_empresa uuid, p_ids uuid[])
returns table (id_producto uuid, codigo_nv text, descripcion text, largo numeric, carrera numeric,
               carter numeric, fuerza numeric, terminal_carter text, terminal_vastago text,
               terminal_carter_desc text, terminal_vastago_desc text, d_cuerpo numeric, d_vastago numeric)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  select p.id_producto, p.codigo_nv, coalesce(p.descripcion, ''), p.largo_abierto, p.carrera, p.carter, p.fuerza_n,
         tc.codigo, tv.codigo, ventas._terminal_desc(tc.descripcion), ventas._terminal_desc(tv.descripcion),
         (select replace(substring(i.descripcion from 'Øe\s*([0-9]+(?:[.,][0-9]+)?)'), ',', '.')::numeric
            from produccion.formula_lineas fl join produccion.insumos i on i.id_insumo = fl.id_insumo
            where fl.id_producto = p.id_producto and fl.activo and i.categoria = 'tubo'
              and i.descripcion ~ 'Øe\s*[0-9]'
            limit 1),
         (select replace(substring(i.descripcion from 'Ø\s*([0-9]+(?:[.,][0-9]+)?)'), ',', '.')::numeric
            from produccion.formula_lineas fl join produccion.insumos i on i.id_insumo = fl.id_insumo
            where fl.id_producto = p.id_producto and fl.activo and i.categoria = 'vastago'
              and i.descripcion ~ 'Ø\s*[0-9]'
            limit 1)
  from produccion.productos p
  join produccion.tipos_armado ta on ta.id_tipo_armado = p.id_tipo_armado and ta.codigo in ('RG', 'GG')
  left join produccion.terminales tc on tc.id_terminal = p.id_terminal_carter
  left join produccion.terminales tv on tv.id_terminal = p.id_terminal_vastago
  where p.id_empresa = p_empresa
    and p.id_producto = any (p_ids)
    and p.activo
    and not exists (select 1 from produccion.muestras m
                    where m.id_producto_generado = p.id_producto and m.activo and m.estado = 'en_curso')
$$;
comment on function ventas._datos_ficha(uuid, uuid[]) is
  'Medidas, fuerza, terminales y diámetros para la ficha (RG/GG activos, no en desarrollo). Interna.';

create or replace function ventas.datos_ficha(p_ids uuid[])
returns table (id_producto uuid, codigo_nv text, descripcion text, largo numeric, carrera numeric,
               carter numeric, fuerza numeric, terminal_carter text, terminal_vastago text,
               terminal_carter_desc text, terminal_vastago_desc text, d_cuerpo numeric, d_vastago numeric)
language sql stable security definer
set search_path = ventas, public as $$
  select d.* from ventas._datos_ficha(public.usuario_empresa_id(), p_ids) d
  where ventas.puede_leer() and cardinality(p_ids) <= 200
$$;

-- ---------------------------------------------------------------------
-- 4a) RENGLONES DE LA COTIZACIÓN: Ø del vástago, cárter calculado, ficha
-- ---------------------------------------------------------------------
alter table ventas.cotizacion_renglones
  add column d_vastago numeric(6,2) check (d_vastago in (8, 10, 12.45, 16)),
  add column carter_calculado numeric(8,1),
  add column adjuntar_ficha boolean not null default false;
comment on column ventas.cotizacion_renglones.d_vastago is 'A desarrollar: Ø del vástago (sale de la fuerza, editable).';
comment on column ventas.cotizacion_renglones.carter_calculado is 'A desarrollar: cárter calculado (src/lib/ficha/calculo.ts).';
comment on column ventas.cotizacion_renglones.adjuntar_ficha is 'La ficha del renglón va al final del PDF de la cotización.';

-- Datos de la ficha de un renglón (formato de DatosFicha de src/lib/ficha).
-- Código del catálogo: del catálogo vivo; a desarrollar: lo cargado en el
-- renglón. Si faltan datos, igual se devuelve lo que hay: la app decide si
-- la ficha se puede armar y, si no, no la pone.
create or replace function ventas._ficha_renglon(p_id_renglon uuid)
returns jsonb language sql stable security definer
set search_path = ventas, public as $$
  select case
    when r.id_producto is not null and not r.a_desarrollar then (
      select jsonb_build_object(
        'codigo', d.codigo_nv, 'descripcion', d.descripcion, 'largo', d.largo, 'carrera', d.carrera,
        'carter', d.carter, 'fuerza', d.fuerza, 'dCuerpo', d.d_cuerpo, 'dVastago', d.d_vastago,
        'tc', d.terminal_carter, 'tv', d.terminal_vastago, 'aDesarrollar', false)
      from ventas._datos_ficha(r.id_empresa, array[r.id_producto]) d)
    when r.a_desarrollar then jsonb_build_object(
      'codigo', 'A DESARROLLAR',
      'descripcion', case when r.codigo_base is not null then 'Basado en ' || r.codigo_base end,
      'largo', r.largo, 'carrera', r.carrera, 'carter', r.carter_calculado, 'fuerza', r.fuerza_n,
      'dCuerpo', case r.d_vastago when 8 then 18.5 when 10 then 22 when 12.45 then 28.3 when 16 then 33 end,
      'dVastago', r.d_vastago, 'tc', r.terminal_carter, 'tv', r.terminal_vastago, 'aDesarrollar', true)
  end
  from ventas.cotizacion_renglones r
  where r.id_renglon = p_id_renglon
$$;

-- ---------------------------------------------------------------------
-- 2) FICHAS
-- ---------------------------------------------------------------------
alter table ventas.numeracion add column ultimo_ficha integer not null default 0;
comment on column ventas.numeracion.ultimo_ficha is 'Último número de ficha (FIC-) dado por empresa. No se reutiliza.';

create table ventas.fichas (
  id_ficha            uuid primary key default gen_random_uuid(),
  id_empresa          uuid not null references public.empresas(id_empresa),
  numero              integer not null,
  codigo              text generated always as ('FIC-' || lpad(numero::text, 4, '0')) stored,
  a_desarrollar       boolean not null default false,
  -- Código del catálogo (a_desarrollar = false) o "Basado en" (a desarrollar).
  id_producto         uuid,
  codigo_nv           text,
  id_producto_base    uuid,
  codigo_base         text,
  id_terminal_carter  uuid,
  id_terminal_vastago uuid,
  mostrar_descripcion boolean not null default false,
  -- Copia de todo lo que lleva el dibujo (DatosFicha): el PDF de una ficha
  -- enviada no cambia aunque después cambie el catálogo.
  datos               jsonb not null,
  -- A desarrollar: avisos de calcularDesarrollo al guardar.
  avisos              text[] not null default '{}',
  -- Destinatario opcional, como en el Asistente.
  id_cliente          uuid references public.clientes(id_cliente),
  cliente_codigo      text,
  cliente_nombre      text,
  contacto            text,
  contacto_telefono   text,
  contacto_email      text,
  id_cotizacion       uuid references ventas.cotizaciones(id_cotizacion),
  id_usuario          uuid not null references public.usuarios(id_usuario),
  usuario_nombre      text not null,
  es_prueba           boolean not null default false,
  activo              boolean not null default true,
  creado_en           timestamptz not null default now(),
  actualizado_en      timestamptz not null default now(),
  unique (id_empresa, numero),
  check (a_desarrollar or id_producto is not null)
);
comment on table ventas.fichas is
  'Fichas de producto (FIC-0001…): dibujo con medidas de un código del catálogo o de uno a desarrollar. El PDF sale de la copia guardada.';
create index fichas_empresa_idx on ventas.fichas (id_empresa, numero desc) where activo;
create index fichas_cliente_idx on ventas.fichas (id_empresa, id_cliente) where activo;

create trigger fichas_historial after insert or update on ventas.fichas
  for each row execute function ventas.tg_historial('id_ficha');

create or replace function ventas.tg_numero_ficha()
returns trigger language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_ultimo integer;
begin
  insert into ventas.numeracion (id_empresa, ultimo) values (new.id_empresa, 0)
  on conflict (id_empresa) do nothing;
  select ultimo_ficha into v_ultimo from ventas.numeracion where id_empresa = new.id_empresa for update;
  if coalesce(new.numero, 0) <= v_ultimo then
    new.numero := v_ultimo + 1;
  end if;
  update ventas.numeracion set ultimo_ficha = new.numero where id_empresa = new.id_empresa;
  return new;
end $$;

create trigger fichas_numero before insert on ventas.fichas
  for each row execute function ventas.tg_numero_ficha();

create table ventas.ficha_envios (
  id_envio   uuid primary key default gen_random_uuid(),
  id_empresa uuid not null references public.empresas(id_empresa),
  id_ficha   uuid not null references ventas.fichas(id_ficha),
  canal      text not null check (canal in ('mail', 'whatsapp')),
  destino    text,
  id_usuario uuid references public.usuarios(id_usuario),
  fecha      timestamptz not null default now()
);
comment on table ventas.ficha_envios is 'Cada envío de una ficha (mail o WhatsApp): a quién, quién y cuándo.';
create index ficha_envios_idx on ventas.ficha_envios (id_ficha, fecha);

alter table ventas.cotizaciones add column id_ficha uuid references ventas.fichas(id_ficha);
comment on column ventas.cotizaciones.id_ficha is 'Ficha (FIC-) desde la que se creó la cotización.';

create or replace function ventas._num_pos(p jsonb, k text)
returns numeric language sql immutable as $$
  select case when jsonb_typeof(p -> k) = 'number' and (p ->> k)::numeric > 0 then (p ->> k)::numeric end
$$;

-- Alta (sin id) o edición (con id, solo si todavía no se envió).
-- Código del catálogo: los datos se copian del catálogo acá (no los manda
-- la pantalla). A desarrollar: los calcula la pantalla (calcularDesarrollo)
-- y acá se controla que estén todos.
create or replace function ventas.guardar_ficha(p jsonb)
returns uuid language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa  uuid := ventas._empresa_editor();
  v_id       uuid := nullif(p ->> 'id_ficha', '')::uuid;
  v_desarr   boolean := coalesce((p ->> 'a_desarrollar')::boolean, false);
  v_cliente  uuid := nullif(p ->> 'id_cliente', '')::uuid;
  v_cod      text;
  v_nombre   text := nullif(trim(coalesce(p ->> 'cliente_nombre', '')), '');
  v_usuario  text;
  v_prod     uuid;
  v_codnv    text;
  v_base     uuid;
  v_codbase  text;
  v_tc       uuid;
  v_tv       uuid;
  v_datos    jsonb;
  d          record;
  v_avisos   text[] := '{}';
begin
  if v_cliente is not null then
    select c.codigo_gestion, c.razon_social into v_cod, v_nombre
    from public.clientes c where c.id_cliente = v_cliente and c.id_empresa = v_empresa;
    if not found then
      raise exception 'El cliente no existe.';
    end if;
  end if;

  if not v_desarr then
    v_prod := nullif(p ->> 'id_producto', '')::uuid;
    select * into d from ventas._datos_ficha(v_empresa, array[v_prod]);
    if not found then
      raise exception 'El código no tiene ficha: tiene que ser un resorte RG o GG activo y que no esté en desarrollo.';
    end if;
    if d.largo is null or d.carrera is null or d.carter is null or d.fuerza is null
       or d.d_cuerpo is null or d.d_vastago is null or d.terminal_carter is null or d.terminal_vastago is null then
      raise exception 'Al código % le faltan medidas, fuerza o diámetros: completalo en Producción.', d.codigo_nv;
    end if;
    v_codnv := d.codigo_nv;
    select p2.id_terminal_carter, p2.id_terminal_vastago into v_tc, v_tv
    from produccion.productos p2 where p2.id_producto = v_prod;
    v_datos := jsonb_build_object(
      'codigo', d.codigo_nv, 'descripcion', d.descripcion, 'largo', d.largo, 'carrera', d.carrera,
      'carter', d.carter, 'fuerza', d.fuerza, 'dCuerpo', d.d_cuerpo, 'dVastago', d.d_vastago,
      'tc', d.terminal_carter, 'tv', d.terminal_vastago, 'aDesarrollar', false,
      'tcDesc', d.terminal_carter_desc, 'tvDesc', d.terminal_vastago_desc);
  else
    v_datos := p -> 'datos';
    if v_datos is null or jsonb_typeof(v_datos) <> 'object'
       or ventas._num_pos(v_datos, 'largo') is null or ventas._num_pos(v_datos, 'carrera') is null
       or ventas._num_pos(v_datos, 'fuerza') is null or ventas._num_pos(v_datos, 'carter') is null
       or ventas._num_pos(v_datos, 'dCuerpo') is null or ventas._num_pos(v_datos, 'dVastago') is null
       or nullif(v_datos ->> 'tc', '') is null or nullif(v_datos ->> 'tv', '') is null then
      raise exception 'Faltan medidas, fuerza o terminales de la ficha a desarrollar.';
    end if;
    select t.id_terminal into v_tc from produccion.terminales t
    where t.id_empresa = v_empresa and t.codigo = v_datos ->> 'tc' and t.activo limit 1;
    select t.id_terminal into v_tv from produccion.terminales t
    where t.id_empresa = v_empresa and t.codigo = v_datos ->> 'tv' and t.activo limit 1;
    if v_tc is null or v_tv is null then
      raise exception 'Algún terminal elegido no existe en Producción.';
    end if;
    v_base := nullif(p ->> 'id_producto_base', '')::uuid;
    if v_base is not null then
      select p2.codigo_nv into v_codbase from produccion.productos p2
      where p2.id_producto = v_base and p2.id_empresa = v_empresa;
      if not found then
        raise exception 'El código base no está en el catálogo.';
      end if;
    end if;
    v_datos := v_datos || jsonb_build_object('codigo', 'A DESARROLLAR', 'aDesarrollar', true);
    select coalesce(array_agg(x), '{}') into v_avisos from jsonb_array_elements_text(coalesce(p -> 'avisos', '[]'::jsonb)) x;
  end if;

  if v_id is null then
    select coalesce(u.nombre, 'Usuario') into v_usuario from public.usuarios u where u.id_usuario = auth.uid();
    insert into ventas.fichas (id_empresa, numero, a_desarrollar, id_producto, codigo_nv, id_producto_base, codigo_base,
      id_terminal_carter, id_terminal_vastago, mostrar_descripcion, datos, avisos,
      id_cliente, cliente_codigo, cliente_nombre, contacto, contacto_telefono, contacto_email,
      id_usuario, usuario_nombre, es_prueba)
    values (v_empresa, 0, v_desarr, case when not v_desarr then v_prod end, v_codnv, v_base, v_codbase,
      v_tc, v_tv, coalesce((p ->> 'mostrar_descripcion')::boolean, false), v_datos, v_avisos,
      v_cliente, v_cod, v_nombre, nullif(trim(coalesce(p ->> 'contacto', '')), ''),
      nullif(trim(coalesce(p ->> 'contacto_telefono', '')), ''), nullif(trim(coalesce(p ->> 'contacto_email', '')), ''),
      auth.uid(), coalesce(v_usuario, 'Usuario'), coalesce((p ->> 'es_prueba')::boolean, false))
    returning id_ficha into v_id;
    return v_id;
  end if;

  perform 1 from ventas.fichas where id_ficha = v_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'La ficha no existe.';
  end if;
  if exists (select 1 from ventas.ficha_envios where id_ficha = v_id) then
    raise exception 'Esta ficha ya se envió: no se cambia. Duplicala para hacer otra.';
  end if;
  update ventas.fichas set
    a_desarrollar = v_desarr, id_producto = case when not v_desarr then v_prod end, codigo_nv = v_codnv,
    id_producto_base = v_base, codigo_base = v_codbase, id_terminal_carter = v_tc, id_terminal_vastago = v_tv,
    mostrar_descripcion = coalesce((p ->> 'mostrar_descripcion')::boolean, false),
    datos = v_datos, avisos = v_avisos,
    id_cliente = v_cliente, cliente_codigo = v_cod, cliente_nombre = v_nombre,
    contacto = nullif(trim(coalesce(p ->> 'contacto', '')), ''),
    contacto_telefono = nullif(trim(coalesce(p ->> 'contacto_telefono', '')), ''),
    contacto_email = nullif(trim(coalesce(p ->> 'contacto_email', '')), ''),
    actualizado_en = now()
  where id_ficha = v_id;
  return v_id;
end $$;

-- Solo cambia el destinatario (se puede aunque ya se haya enviado).
create or replace function ventas.cliente_ficha(p_id uuid, p jsonb)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_cliente uuid := nullif(p ->> 'id_cliente', '')::uuid;
  v_cod     text;
  v_nombre  text := nullif(trim(coalesce(p ->> 'cliente_nombre', '')), '');
begin
  if v_cliente is not null then
    select c.codigo_gestion, c.razon_social into v_cod, v_nombre
    from public.clientes c where c.id_cliente = v_cliente and c.id_empresa = v_empresa;
    if not found then
      raise exception 'El cliente no existe.';
    end if;
  end if;
  update ventas.fichas set
    id_cliente = v_cliente, cliente_codigo = v_cod, cliente_nombre = v_nombre,
    contacto = nullif(trim(coalesce(p ->> 'contacto', '')), ''),
    contacto_telefono = nullif(trim(coalesce(p ->> 'contacto_telefono', '')), ''),
    contacto_email = nullif(trim(coalesce(p ->> 'contacto_email', '')), ''),
    actualizado_en = now()
  where id_ficha = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La ficha no existe.';
  end if;
end $$;

create or replace function ventas.marcar_prueba_ficha(p_id uuid, p_valor boolean)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.fichas set es_prueba = coalesce(p_valor, false), actualizado_en = now()
  where id_ficha = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La ficha no existe.';
  end if;
end $$;

-- Baja lógica (activo = false). El número no se reutiliza.
create or replace function ventas.baja_ficha(p_id uuid)
returns text language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_codigo  text;
begin
  update ventas.fichas set activo = false, actualizado_en = now()
  where id_ficha = p_id and id_empresa = v_empresa and activo
  returning codigo into v_codigo;
  if v_codigo is null then
    raise exception 'La ficha no existe.';
  end if;
  return v_codigo;
end $$;

create or replace function ventas.registrar_envio_ficha(p_id uuid, p_canal text, p_destino text)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  if p_canal not in ('mail', 'whatsapp') then
    raise exception 'Canal de envío desconocido.';
  end if;
  perform 1 from ventas.fichas where id_ficha = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La ficha no existe.';
  end if;
  insert into ventas.ficha_envios (id_empresa, id_ficha, canal, destino, id_usuario)
  values (v_empresa, p_id, p_canal, nullif(trim(coalesce(p_destino, '')), ''), auth.uid());
end $$;

-- Datos para abrir una cotización nueva desde la ficha: el cliente (o los
-- datos para un prospecto) y un renglón con "Adjuntar ficha" marcada.
create or replace function ventas.ficha_para_cotizacion(p_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = ventas, produccion, public as $$
declare
  v_empresa uuid := public.usuario_empresa_id();
  f         ventas.fichas%rowtype;
  v_ren     jsonb;
  v_num     text;
begin
  if not ventas.puede_leer() then
    raise exception 'No tenés permiso para ver Ventas.';
  end if;
  select * into f from ventas.fichas where id_ficha = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La ficha no existe.';
  end if;

  if not f.a_desarrollar then
    select jsonb_build_object(
      'a_desarrollar', false, 'id_producto', p.id_producto, 'codigo_nv', p.codigo_nv,
      'descripcion', p.descripcion, 'carrera', p.carrera, 'largo', p.largo_abierto, 'fuerza_n', p.fuerza_n,
      'terminal_carter', tc.codigo, 'terminal_vastago', tv.codigo, 'adjuntar_ficha', true)
    into v_ren
    from produccion.productos p
    left join produccion.terminales tc on tc.id_terminal = p.id_terminal_carter
    left join produccion.terminales tv on tv.id_terminal = p.id_terminal_vastago
    where p.id_producto = f.id_producto and p.activo;
    if v_ren is null then
      raise exception 'El código % ya no está activo en el catálogo.', f.codigo_nv;
    end if;
  else
    v_num := replace(rtrim(to_char((f.datos ->> 'dVastago')::numeric, 'FM9990.99'), '.'), '.', ',');
    v_ren := jsonb_build_object(
      'a_desarrollar', true,
      'id_producto_base', f.id_producto_base,
      'carrera', (f.datos ->> 'carrera')::numeric,
      'largo', (f.datos ->> 'largo')::numeric,
      'fuerza_n', (f.datos ->> 'fuerza')::numeric,
      'id_terminal_carter', f.id_terminal_carter,
      'id_terminal_vastago', f.id_terminal_vastago,
      'd_vastago', (f.datos ->> 'dVastago')::numeric,
      'carter_calculado', (f.datos ->> 'carter')::numeric,
      'adjuntar_ficha', true,
      'observaciones_tecnicas', f.codigo || ' · Vástago Ø' || v_num);
  end if;

  return jsonb_build_object(
    'id_ficha', f.id_ficha, 'codigo', f.codigo,
    'id_cliente', f.id_cliente, 'cliente_codigo', f.cliente_codigo, 'cliente_nombre', f.cliente_nombre,
    'contacto', f.contacto, 'contacto_telefono', f.contacto_telefono, 'contacto_email', f.contacto_email,
    'renglon', v_ren);
end $$;

create or replace function ventas.vincular_ficha_cotizacion(p_id_ficha uuid, p_id_cotizacion uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  perform 1 from ventas.cotizaciones where id_cotizacion = p_id_cotizacion and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La cotización no existe.';
  end if;
  update ventas.fichas set id_cotizacion = p_id_cotizacion, actualizado_en = now()
  where id_ficha = p_id_ficha and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La ficha no existe.';
  end if;
  update ventas.cotizaciones set id_ficha = p_id_ficha, actualizado_en = now()
  where id_cotizacion = p_id_cotizacion;
end $$;

-- ---------------------------------------------------------------------
-- 3) LINKS CORTOS TAMBIÉN PARA FICHAS (FIC-)
-- ---------------------------------------------------------------------
alter table ventas.links_pdf add column id_ficha uuid references ventas.fichas(id_ficha);
alter table ventas.links_pdf drop constraint links_pdf_un_documento;
alter table ventas.links_pdf add constraint links_pdf_un_documento
  check (num_nonnulls(id_cotizacion, id_asistencia, id_ficha) = 1);
create index links_pdf_ficha on ventas.links_pdf (id_ficha) where id_ficha is not null;

create or replace function ventas.crear_link_pdf_ficha(p_id uuid, p_ruta text)
returns text language plpgsql security definer
set search_path = ventas, public, extensions as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_codigo  text;
  v_token   text;
begin
  select codigo into v_codigo from ventas.fichas
  where id_ficha = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La ficha no existe.';
  end if;
  if coalesce(p_ruta, '') !~ ('^fichas/' || p_id::text || '/[^/]+\.pdf$') then
    raise exception 'Ruta del PDF inválida.';
  end if;
  loop
    v_token := v_codigo || '-' ||
      substr(translate(encode(extensions.gen_random_bytes(15), 'base64'), '+/=', ''), 1, 10);
    exit when not exists (select 1 from ventas.links_pdf where token = v_token);
  end loop;
  insert into ventas.links_pdf (token, id_empresa, id_ficha, codigo, ruta, creado_por)
  values (v_token, v_empresa, p_id, v_codigo, p_ruta, auth.uid());
  return v_token;
end $$;

-- Para la tarjeta y el nombre del archivo del link (ruta pública, service_role).
create or replace function ventas.link_pdf_ficha(p_token text)
returns table (codigo_nv text, a_desarrollar boolean)
language sql stable security definer
set search_path = ventas, public as $$
  select f.codigo_nv, f.a_desarrollar
  from ventas.links_pdf l join ventas.fichas f on f.id_ficha = l.id_ficha
  where l.token = p_token
$$;

-- ---------------------------------------------------------------------
-- 4b) DOCUMENTO, GUARDAR Y ALTA DE CÓDIGO (mismas funciones, más campos)
-- ---------------------------------------------------------------------
create or replace function ventas._armar_documento(p_id uuid)
returns jsonb language sql stable security definer
set search_path = ventas, public as $$
  select jsonb_build_object(
    'id_cotizacion', c.id_cotizacion,
    'codigo', c.codigo,
    'numero', c.numero,
    'fecha', c.fecha,
    'validez_dias', c.validez_dias,
    'valida_hasta', c.valida_hasta,
    'plazo_entrega_dias', c.plazo_entrega_dias,
    'forma_pago', c.forma_pago,
    'texto_precios', c.texto_precios,
    'observaciones', c.observaciones,
    'descuento_pct', c.descuento_pct,
    'iva_pct', c.iva_pct,
    'condicion_iva', c.condicion_iva,
    'precios_con_iva', t.precios_con_iva,
    'cliente', jsonb_build_object('id', c.id_cliente, 'codigo', c.cliente_codigo,
                                  'razon_social', c.cliente_razon_social),
    'prospecto', case when c.id_cliente is null and pr.id_prospecto is not null then
                   jsonb_build_object('id', pr.id_prospecto, 'nombre', pr.nombre, 'contacto', pr.contacto,
                                      'telefono', pr.telefono, 'email', pr.email, 'cuit', pr.cuit) end,
    'atencion', c.atencion,
    'contacto_email', c.contacto_email,
    'contacto_telefono', c.contacto_telefono,
    'preparo', c.preparo_nombre,
    'renglones', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id_renglon', r.id_renglon,
               'orden', r.orden, 'codigo_nv', r.codigo_nv, 'a_desarrollar', r.a_desarrollar,
               'descripcion', r.descripcion, 'carrera', r.carrera, 'largo', r.largo,
               'fuerza_n', r.fuerza_n, 'terminal_carter', r.terminal_carter,
               'terminal_vastago', r.terminal_vastago,
               'terminal_carter_desc', ventas._terminal_desc(tc.descripcion),
               'terminal_vastago_desc', ventas._terminal_desc(tv.descripcion),
               'codigo_base', r.codigo_base,
               'cambios', to_jsonb(r.cambios), 'observaciones_tecnicas', r.observaciones_tecnicas,
               'cantidad', r.cantidad, 'precio_unitario', r.precio_unitario, 'subtotal', r.subtotal,
               'precio_final', r.precio_final, 'subtotal_final', r.subtotal_final,
               'id_producto', r.id_producto,
               'd_vastago', r.d_vastago, 'carter_calculado', r.carter_calculado,
               'adjuntar_ficha', r.adjuntar_ficha,
               -- Datos de la ficha (copia: quedan en congelado al enviar).
               'ficha', case when r.adjuntar_ficha then ventas._ficha_renglon(r.id_renglon) end)
             order by r.orden)
      from ventas.cotizacion_renglones r
      left join produccion.terminales tc on tc.id_terminal = r.id_terminal_carter
      left join produccion.terminales tv on tv.id_terminal = r.id_terminal_vastago
      where r.id_cotizacion = c.id_cotizacion and r.activo), '[]'::jsonb),
    'totales', jsonb_build_object('subtotal', t.subtotal, 'descuento', t.descuento, 'neto', t.neto,
                                  'iva', t.iva, 'total', t.total, 'precios_con_iva', t.precios_con_iva),
    'empresa', jsonb_build_object(
      'banco', k.banco, 'titular', k.titular, 'cuenta', k.cuenta, 'cbu', k.cbu, 'alias', k.alias,
      'direccion', k.empresa_direccion, 'ciudad', k.empresa_ciudad, 'telefono', k.empresa_telefono,
      'whatsapp', k.empresa_whatsapp, 'email', k.empresa_email, 'web', k.empresa_web)
  )
  from ventas.cotizaciones c
  join ventas.cotizaciones_totales t on t.id_cotizacion = c.id_cotizacion
  left join ventas.configuracion k on k.id_empresa = c.id_empresa
  left join ventas.prospectos pr on pr.id_prospecto = c.id_prospecto
  where c.id_cotizacion = p_id
$$;

create or replace function ventas.guardar_cotizacion(p jsonb)
returns uuid language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa  uuid := ventas._empresa_editor();
  v_id       uuid := nullif(p ->> 'id_cotizacion', '')::uuid;
  v_cliente  public.clientes%rowtype;
  v_prosp    ventas.prospectos%rowtype;
  v_id_cli   uuid;
  v_id_pro   uuid;
  v_cli_cod  text;
  v_cli_nom  text;
  v_bloq     text[];
  v_estado   text;
  v_numero   integer;
  v_nombre   text;
  v_r        jsonb;
  v_orden    integer := 0;
  v_ids      uuid[] := '{}';
  v_id_r     uuid;
  v_prod     record;
  v_base     record;
  v_id_prod  uuid;
  v_base_id  uuid;
  v_base_cod text;
  v_desarr   boolean;
  v_codigo   text;
  v_desc     text;
  v_carrera  numeric;
  v_largo    numeric;
  v_fuerza   numeric;
  v_tc       uuid;
  v_tv       uuid;
  v_tc_cod   text;
  v_tv_cod   text;
  v_obs_tec  text;
  v_dvas     numeric;
  v_carter_c numeric;
  v_adjunta  boolean;
  v_cambios  text[];
  v_precio   numeric;
  v_neto     numeric;
  v_final    numeric;
  v_dev      text;
  v_iva      numeric := (p ->> 'iva_pct')::numeric;
  v_cond     text := coalesce(nullif(p ->> 'condicion_iva', ''), 'responsable_inscripto');
  v_fecha    date := coalesce(nullif(p ->> 'fecha', '')::date,
                              (now() at time zone 'America/Argentina/Buenos_Aires')::date);
begin
  select clientes_no_cotizables into v_bloq from ventas.configuracion where id_empresa = v_empresa;

  -- A quién: cliente del Dragon o prospecto.
  if nullif(p ->> 'id_cliente', '') is not null then
    select * into v_cliente from public.clientes
    where id_cliente = (p ->> 'id_cliente')::uuid and id_empresa = v_empresa;
    if not found then
      raise exception 'Elegí un cliente.';
    end if;
    if v_cliente.codigo_gestion is null then
      raise exception 'El cliente % no tiene código del Dragonfish.', v_cliente.razon_social;
    end if;
    if btrim(v_cliente.codigo_gestion) = any (coalesce(v_bloq, '{}')) then
      raise exception 'No se cotiza a nombre de % (código %). Si todavía no es cliente del Dragon, cotizale como prospecto.',
        v_cliente.razon_social, btrim(v_cliente.codigo_gestion);
    end if;
    v_id_cli  := v_cliente.id_cliente;
    v_cli_cod := btrim(v_cliente.codigo_gestion);
    v_cli_nom := v_cliente.razon_social;
  elsif nullif(p ->> 'id_prospecto', '') is not null then
    select * into v_prosp from ventas.prospectos
    where id_prospecto = (p ->> 'id_prospecto')::uuid and id_empresa = v_empresa and activo;
    if not found then
      raise exception 'El prospecto no existe.';
    end if;
    if v_prosp.id_cliente_convertido is not null then
      raise exception '% ya es cliente del Dragon (código %): cotizale como cliente.',
        v_prosp.nombre, v_prosp.cliente_convertido_codigo;
    end if;
    v_id_pro  := v_prosp.id_prospecto;
    v_cli_nom := v_prosp.nombre;
  else
    raise exception 'Elegí un cliente del Dragon o un prospecto.';
  end if;

  if not ventas._condicion_valida(v_cond) then
    raise exception 'Elegí la condición de IVA del cliente.';
  end if;
  if v_iva is null then
    raise exception 'Falta el porcentaje de IVA.';
  end if;

  if v_id is null then
    perform pg_advisory_xact_lock(hashtext('ventas.cotizaciones.numero'), hashtext(v_empresa::text));
    select coalesce(max(numero), 0) + 1 into v_numero from ventas.cotizaciones where id_empresa = v_empresa;
    select nombre into v_nombre from public.usuarios where id_usuario = auth.uid();

    insert into ventas.cotizaciones (
      id_empresa, numero, id_cliente, id_prospecto, cliente_codigo, cliente_razon_social,
      atencion, contacto_email, contacto_telefono, fecha, validez_dias,
      plazo_entrega_dias, forma_pago, texto_precios, observaciones,
      descuento_pct, iva_pct, condicion_iva, id_preparo, preparo_nombre, es_prueba)
    values (
      v_empresa, v_numero, v_id_cli, v_id_pro, v_cli_cod, v_cli_nom,
      nullif(trim(p ->> 'atencion'), ''), nullif(trim(p ->> 'contacto_email'), ''),
      nullif(trim(p ->> 'contacto_telefono'), ''), v_fecha, (p ->> 'validez_dias')::int,
      (p ->> 'plazo_entrega_dias')::int,
      coalesce(nullif(trim(p ->> 'forma_pago'), ''), '-'),
      coalesce(nullif(trim(p ->> 'texto_precios'), ''), 'Precios en pesos, más IVA.'),
      nullif(trim(p ->> 'observaciones'), ''),
      coalesce(nullif(p ->> 'descuento_pct', '')::numeric, 0), v_iva, v_cond,
      auth.uid(), coalesce(v_nombre, 'Usuario'), coalesce((p ->> 'es_prueba')::boolean, false))
    returning id_cotizacion into v_id;
  else
    select estado into v_estado from ventas.cotizaciones
    where id_cotizacion = v_id and id_empresa = v_empresa and activo for update;
    if not found then
      raise exception 'La cotización no existe.';
    end if;
    if v_estado <> 'borrador' then
      raise exception 'Solo se puede editar una cotización en Borrador.';
    end if;

    update ventas.cotizaciones set
      id_cliente = v_id_cli,
      id_prospecto = v_id_pro,
      cliente_codigo = v_cli_cod,
      cliente_razon_social = v_cli_nom,
      atencion = nullif(trim(p ->> 'atencion'), ''),
      contacto_email = nullif(trim(p ->> 'contacto_email'), ''),
      contacto_telefono = nullif(trim(p ->> 'contacto_telefono'), ''),
      fecha = v_fecha,
      validez_dias = (p ->> 'validez_dias')::int,
      plazo_entrega_dias = (p ->> 'plazo_entrega_dias')::int,
      fecha_entrega = null,
      forma_pago = coalesce(nullif(trim(p ->> 'forma_pago'), ''), '-'),
      texto_precios = coalesce(nullif(trim(p ->> 'texto_precios'), ''), texto_precios),
      observaciones = nullif(trim(p ->> 'observaciones'), ''),
      descuento_pct = coalesce(nullif(p ->> 'descuento_pct', '')::numeric, 0),
      iva_pct = v_iva,
      condicion_iva = v_cond,
      es_prueba = coalesce((p ->> 'es_prueba')::boolean, es_prueba),
      actualizado_en = now()
    where id_cotizacion = v_id;
  end if;

  -- La condición elegida queda como precarga de la próxima.
  if v_id_cli is not null then
    insert into ventas.clientes_condicion_iva (id_empresa, id_cliente, condicion_iva, actualizado_por)
    values (v_empresa, v_id_cli, v_cond, auth.uid())
    on conflict (id_empresa, id_cliente) do update
      set condicion_iva = excluded.condicion_iva, actualizado_en = now(), actualizado_por = auth.uid()
      where ventas.clientes_condicion_iva.condicion_iva is distinct from excluded.condicion_iva;
  else
    update ventas.prospectos set condicion_iva = v_cond, actualizado_en = now()
    where id_prospecto = v_id_pro and condicion_iva is distinct from v_cond;
  end if;

  for v_r in select * from jsonb_array_elements(coalesce(p -> 'renglones', '[]'::jsonb)) loop
    v_orden := v_orden + 1;
    v_codigo := null; v_carrera := null; v_largo := null; v_fuerza := null;
    v_tc := null; v_tv := null; v_tc_cod := null; v_tv_cod := null; v_cambios := '{}';
    v_id_prod := null; v_base_id := null; v_base_cod := null; v_dvas := null; v_carter_c := null;
    v_adjunta := coalesce((v_r ->> 'adjuntar_ficha')::boolean, false);
    v_desc := nullif(trim(v_r ->> 'descripcion'), '');
    v_desarr := coalesce((v_r ->> 'a_desarrollar')::boolean, false);
    v_obs_tec := case when v_desarr then nullif(trim(v_r ->> 'observaciones_tecnicas'), '') end;

    if not v_desarr then
      if nullif(v_r ->> 'id_producto', '') is null then
        raise exception 'Renglón %: elegí un código del catálogo.', v_orden;
      end if;
      select p2.id_producto, p2.codigo_nv, p2.descripcion, p2.carrera, p2.largo_abierto, p2.fuerza_n,
             p2.id_terminal_carter, p2.id_terminal_vastago into v_prod
      from produccion.productos p2
      where p2.id_producto = (v_r ->> 'id_producto')::uuid and p2.id_empresa = v_empresa;
      if not found then
        raise exception 'Renglón %: el código no está en el catálogo.', v_orden;
      end if;
      select d.texto into v_dev from produccion.producto_en_desarrollo(v_prod.id_producto) d;
      if v_dev is not null then
        raise exception 'Renglón % (%): % — todavía no se puede usar. Cotizalo como "A desarrollar".',
          v_orden, v_prod.codigo_nv, v_dev;
      end if;
      v_id_prod := v_prod.id_producto;
      v_codigo := v_prod.codigo_nv;
      v_desc := coalesce(v_desc, v_prod.descripcion);
      v_carrera := v_prod.carrera;
      v_largo := v_prod.largo_abierto;
      v_fuerza := v_prod.fuerza_n;
      v_tc := v_prod.id_terminal_carter;
      v_tv := v_prod.id_terminal_vastago;
    else
      if nullif(v_r ->> 'id_producto_base', '') is not null then
        select p2.id_producto, p2.codigo_nv, p2.carrera, p2.largo_abierto, p2.fuerza_n,
               p2.id_terminal_carter, p2.id_terminal_vastago into v_base
        from produccion.productos p2
        where p2.id_producto = (v_r ->> 'id_producto_base')::uuid and p2.id_empresa = v_empresa;
        if not found then
          raise exception 'Renglón %: el código base no está en el catálogo.', v_orden;
        end if;
        v_base_id := v_base.id_producto;
        v_base_cod := v_base.codigo_nv;
      end if;
      v_carrera := nullif(v_r ->> 'carrera', '')::numeric;
      v_largo   := nullif(v_r ->> 'largo', '')::numeric;
      v_fuerza  := nullif(v_r ->> 'fuerza_n', '')::numeric;
      v_tc      := nullif(v_r ->> 'id_terminal_carter', '')::uuid;
      v_tv      := nullif(v_r ->> 'id_terminal_vastago', '')::uuid;
      v_dvas    := nullif(v_r ->> 'd_vastago', '')::numeric;
      v_carter_c := nullif(v_r ->> 'carter_calculado', '')::numeric;
      if v_dvas is not null and v_dvas not in (8, 10, 12.45, 16) then
        raise exception 'Renglón %: el Ø del vástago tiene que ser 8, 10, 12,45 o 16.', v_orden;
      end if;
      -- Con observaciones técnicas alcanza; sin ellas, hace falta alguna
      -- medida o el código en el que se basa.
      if v_obs_tec is null and v_base_id is null and v_carrera is null and v_largo is null
         and v_fuerza is null and v_tc is null and v_tv is null then
        raise exception 'Renglón %: falta información del producto a desarrollar. Cargá las medidas (carrera, largo, fuerza, terminales), el código en el que se basa o las observaciones técnicas.', v_orden;
      end if;
      if v_base_id is not null then
        if v_carrera is distinct from v_base.carrera then v_cambios := array_append(v_cambios, 'carrera'); end if;
        if v_largo   is distinct from v_base.largo_abierto then v_cambios := array_append(v_cambios, 'largo'); end if;
        if v_fuerza  is distinct from v_base.fuerza_n then v_cambios := array_append(v_cambios, 'fuerza'); end if;
        if v_tc is distinct from v_base.id_terminal_carter then v_cambios := array_append(v_cambios, 'terminal_carter'); end if;
        if v_tv is distinct from v_base.id_terminal_vastago then v_cambios := array_append(v_cambios, 'terminal_vastago'); end if;
      end if;
    end if;

    if v_tc is not null then
      select t.codigo into v_tc_cod from produccion.terminales t where t.id_terminal = v_tc and t.id_empresa = v_empresa;
      if not found then raise exception 'Renglón %: el terminal cárter no existe.', v_orden; end if;
    end if;
    if v_tv is not null then
      select t.codigo into v_tv_cod from produccion.terminales t where t.id_terminal = v_tv and t.id_empresa = v_empresa;
      if not found then raise exception 'Renglón %: el terminal vástago no existe.', v_orden; end if;
    end if;

    if v_desc is null then
      raise exception 'Renglón %: falta la descripción.', v_orden;
    end if;
    if coalesce(nullif(v_r ->> 'cantidad', '')::numeric, 0) <= 0 then
      raise exception 'Renglón % (%): la cantidad tiene que ser mayor a cero.', v_orden, coalesce(v_codigo, v_desc);
    end if;
    v_precio := nullif(coalesce(v_r ->> 'precio', v_r ->> 'precio_unitario'), '')::numeric;
    if v_precio is null or v_precio < 0 then
      raise exception 'Renglón % (%): falta el precio unitario.', v_orden, coalesce(v_codigo, v_desc);
    end if;
    if v_cond = 'responsable_inscripto' then
      v_neto  := round(v_precio, 2);
      v_final := round(v_neto * (1 + v_iva / 100), 2);
    else
      v_final := round(v_precio, 2);
      v_neto  := round(v_final * 100 / (100 + v_iva), 2);
    end if;

    v_id_r := nullif(v_r ->> 'id_renglon', '')::uuid;
    if v_id_r is not null and exists (select 1 from ventas.cotizacion_renglones
                                      where id_renglon = v_id_r and id_cotizacion = v_id and activo) then
      update ventas.cotizacion_renglones set
        orden = v_orden,
        id_producto = v_id_prod,
        codigo_nv = v_codigo,
        a_desarrollar = v_desarr,
        descripcion = v_desc,
        carrera = v_carrera,
        largo = v_largo,
        fuerza_n = v_fuerza,
        id_terminal_carter = v_tc, terminal_carter = v_tc_cod,
        id_terminal_vastago = v_tv, terminal_vastago = v_tv_cod,
        id_producto_base = v_base_id, codigo_base = v_base_cod,
        observaciones_tecnicas = v_obs_tec,
        cambios = v_cambios,
        d_vastago = v_dvas,
        carter_calculado = v_carter_c,
        adjuntar_ficha = v_adjunta,
        cantidad = (v_r ->> 'cantidad')::numeric,
        precio_unitario = v_neto,
        precio_final = v_final,
        actualizado_en = now()
      where id_renglon = v_id_r;
    else
      insert into ventas.cotizacion_renglones (
        id_empresa, id_cotizacion, orden, id_producto, codigo_nv, a_desarrollar,
        descripcion, carrera, largo, fuerza_n, id_terminal_carter, terminal_carter,
        id_terminal_vastago, terminal_vastago, id_producto_base, codigo_base,
        observaciones_tecnicas, cambios, d_vastago, carter_calculado, adjuntar_ficha,
        cantidad, precio_unitario, precio_final)
      values (
        v_empresa, v_id, v_orden, v_id_prod, v_codigo, v_desarr,
        v_desc, v_carrera, v_largo, v_fuerza, v_tc, v_tc_cod,
        v_tv, v_tv_cod, v_base_id, v_base_cod,
        v_obs_tec, v_cambios, v_dvas, v_carter_c, v_adjunta,
        (v_r ->> 'cantidad')::numeric, v_neto, v_final)
      returning id_renglon into v_id_r;
    end if;
    v_ids := v_ids || v_id_r;
  end loop;

  update ventas.cotizacion_renglones set activo = false, actualizado_en = now()
  where id_cotizacion = v_id and activo and id_renglon <> all (v_ids);

  return v_id;
end $$;

create or replace function ventas.solicitar_alta_codigo(p_id_renglon uuid, p_aplicacion text, p_firma_usuario uuid, p_firma_pin text)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  r         ventas.cotizacion_renglones%rowtype;
  c         ventas.cotizaciones%rowtype;
  v_m       record;
  v_obs     text;
  v_estado  text;
  v_tec     text;
begin
  select * into r from ventas.cotizacion_renglones
  where id_renglon = p_id_renglon and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'El renglón no existe.';
  end if;
  select * into c from ventas.cotizaciones where id_cotizacion = r.id_cotizacion and activo;
  if c.estado not in ('aprobada', 'esperando_alta') then
    raise exception 'El alta del código se pide con la cotización aprobada.';
  end if;
  if c.id_cliente is null then
    raise exception 'Es de un prospecto: dar de alta el cliente en el Dragon y vincularlo antes de pedir el código.';
  end if;
  if not r.a_desarrollar or r.id_producto is not null then
    raise exception 'Este renglón ya tiene código.';
  end if;
  if r.id_muestra is not null then
    select case when not m.activo then 'anulada' else m.estado end into v_estado
    from produccion.muestras m where m.id_muestra = r.id_muestra;
    if v_estado in ('en_curso', 'terminada') then
      raise exception 'El alta ya se pidió: muestra %.', r.muestra_codigo;
    end if;
  end if;

  -- Ø del vástago y cárter calculado (ficha a desarrollar) van con las observaciones técnicas.
  v_tec := nullif(concat_ws(' · ', r.observaciones_tecnicas,
    case when r.d_vastago is not null then 'Vástago Ø ' || replace(rtrim(to_char(r.d_vastago, 'FM99990.99'), '.'), '.', ',') end,
    case when r.carter_calculado is not null then 'Cárter calculado ' || replace(rtrim(to_char(r.carter_calculado, 'FM99990.9'), '.'), '.', ',') || ' mm' end), '');

  perform produccion._validar_firma(p_firma_usuario, p_firma_pin, format('alta de código desde %s', c.codigo));

  v_obs := concat_ws(E'\n',
    format('Pedido desde la cotización %s (aprobada). Cliente pide %s u.', c.codigo, rtrim(to_char(r.cantidad, 'FM999999990.##'), '.')),
    r.descripcion,
    case when r.codigo_base is not null then
      format('Basado en %s. Cambia: %s.', r.codigo_base,
             coalesce(nullif(replace(replace(array_to_string(r.cambios, ', '), 'terminal_carter', 'terminal cárter'), 'terminal_vastago', 'terminal vástago'), ''), 'nada (revisar)')) end,
    nullif(concat_ws(' · ',
      case when r.carrera is not null then format('Carrera %s mm', r.carrera) end,
      case when r.largo is not null then format('Largo %s mm', r.largo) end,
      case when r.fuerza_n is not null then format('%s N', r.fuerza_n) end,
      case when r.terminal_carter is not null or r.terminal_vastago is not null then
        format('Terminales %s / %s', coalesce(r.terminal_carter, '—'), coalesce(r.terminal_vastago, '—')) end), ''),
    case when v_tec is not null then 'Observaciones técnicas: ' || v_tec end);

  select * into v_m from produccion.muestra_desde_ventas(
    c.id_cliente, r.id_producto_base, c.codigo, p_aplicacion, v_obs,
    r.carrera, r.largo, r.fuerza_n, r.id_terminal_carter, r.id_terminal_vastago, v_tec);

  update ventas.cotizacion_renglones set
    id_muestra = v_m.id_muestra,
    muestra_codigo = v_m.codigo,
    alta_solicitada_en = now(),
    alta_solicitada_por = produccion.firmante_actual(),
    actualizado_en = now()
  where id_renglon = r.id_renglon;

  return jsonb_build_object('muestra', v_m.codigo, 'seguimiento', v_m.seguimiento);
end $$;
-- ---------------------------------------------------------------------
-- 5) SEGURIDAD
-- ---------------------------------------------------------------------
alter table ventas.fichas       enable row level security;
alter table ventas.ficha_envios enable row level security;

create policy fichas_lectura on ventas.fichas for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
create policy ficha_envios_lectura on ventas.ficha_envios for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));

grant select on ventas.fichas, ventas.ficha_envios to authenticated;

revoke execute on function
  ventas._datos_ficha(uuid, uuid[]), ventas.datos_ficha(uuid[]), ventas._ficha_renglon(uuid),
  ventas.tg_numero_ficha(), ventas._num_pos(jsonb, text),
  ventas.guardar_ficha(jsonb), ventas.cliente_ficha(uuid, jsonb), ventas.marcar_prueba_ficha(uuid, boolean),
  ventas.baja_ficha(uuid), ventas.registrar_envio_ficha(uuid, text, text), ventas.ficha_para_cotizacion(uuid),
  ventas.vincular_ficha_cotizacion(uuid, uuid), ventas.crear_link_pdf_ficha(uuid, text), ventas.link_pdf_ficha(text),
  ventas._armar_documento(uuid), ventas.guardar_cotizacion(jsonb), ventas.solicitar_alta_codigo(uuid, text, uuid, text)
from public, anon;
revoke execute on function
  ventas._datos_ficha(uuid, uuid[]), ventas._ficha_renglon(uuid), ventas.tg_numero_ficha(), ventas.link_pdf_ficha(text),
  ventas._armar_documento(uuid)
from authenticated;
grant execute on function
  ventas.datos_ficha(uuid[]), ventas._num_pos(jsonb, text),
  ventas.guardar_ficha(jsonb), ventas.cliente_ficha(uuid, jsonb), ventas.marcar_prueba_ficha(uuid, boolean),
  ventas.baja_ficha(uuid), ventas.registrar_envio_ficha(uuid, text, text), ventas.ficha_para_cotizacion(uuid),
  ventas.vincular_ficha_cotizacion(uuid, uuid), ventas.crear_link_pdf_ficha(uuid, text),
  ventas.guardar_cotizacion(jsonb), ventas.solicitar_alta_codigo(uuid, text, uuid, text)
to authenticated;
grant execute on function ventas.link_pdf_ficha(text) to service_role;
