-- =====================================================================
-- Ventas · Asistente de resortes (paso 4)
--
-- Con los datos de una tapa dice qué resorte a gas usar, dónde se coloca y
-- arma un instructivo en PDF para el cliente (AST-0001…).
--
-- 1) CONFIGURACIÓN: topes de carga por vástago y espacio muerto del tubo.
-- 2) CATÁLOGO EN VIVO: ventas.catalogo_resortes() arma desde produccion lo
--    mismo que el catalogo.json del prototipo (solo lectura).
-- 3) ASISTENCIAS: tabla ventas.asistencias (AST-0001, numeración propia que
--    no se reutiliza, historial y permisos como las cotizaciones) y
--    ventas.asistencia_envios (cada envío: canal, destino, quién, cuándo).
-- 4) LINKS CORTOS: ventas.links_pdf acepta también instructivos (AST-).
--    Los links de cotizaciones ya enviados siguen igual.
-- 5) COTIZACIÓN DESDE UNA ASISTENCIA: vínculo en los dos sentidos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) CONFIGURACIÓN
-- ---------------------------------------------------------------------
alter table ventas.configuracion
  add column tope_vastago_8    numeric(8,1) not null default 650  check (tope_vastago_8  between 50 and 10000),
  add column tope_vastago_10   numeric(8,1) not null default 1000 check (tope_vastago_10 between 50 and 10000),
  add column tope_vastago_12   numeric(8,1) not null default 2000 check (tope_vastago_12 between 50 and 10000),
  add column espacio_muerto_mm numeric(6,1) not null default 30   check (espacio_muerto_mm between 0 and 200);
comment on column ventas.configuracion.tope_vastago_8 is 'Asistente: carga máxima (N) de un resorte con vástago Ø8.';
comment on column ventas.configuracion.tope_vastago_10 is 'Asistente: carga máxima (N) con vástago Ø10 y Ø11.';
comment on column ventas.configuracion.tope_vastago_12 is 'Asistente: carga máxima (N) con vástago Ø12,45 y Ø16.';
comment on column ventas.configuracion.espacio_muerto_mm is 'Asistente: espacio muerto del tubo (mm) para calcular la progresión K.';

create or replace function ventas.guardar_configuracion(p jsonb)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  k text;
  v_listas text[];
begin
  foreach k in array array['forma_pago','texto_precios','texto_precios_con_iva','banco','titular','cuenta','cbu','alias',
                           'empresa_direccion','empresa_ciudad','empresa_telefono','empresa_whatsapp',
                           'empresa_email','empresa_web','validez_dias','plazo_entrega_dias','iva_pct'] loop
    if nullif(trim(p ->> k), '') is null then
      raise exception 'Falta completar: %.', replace(k, '_', ' ');
    end if;
  end loop;

  if p ? 'listas_precio_con_iva' then
    select coalesce(array_agg(distinct upper(trim(x))) filter (where trim(x) <> ''), '{}')
    into v_listas
    from jsonb_array_elements_text(p -> 'listas_precio_con_iva') x;
  end if;

  if coalesce((p ->> 'tope_vastago_8')::numeric, 650) > coalesce((p ->> 'tope_vastago_10')::numeric, 1000)
     or coalesce((p ->> 'tope_vastago_10')::numeric, 1000) > coalesce((p ->> 'tope_vastago_12')::numeric, 2000) then
    raise exception 'Los topes por vástago tienen que crecer con el diámetro (Ø8 ≤ Ø10 ≤ Ø12,45).';
  end if;

  insert into ventas.configuracion (id_empresa) values (v_empresa) on conflict (id_empresa) do nothing;

  update ventas.configuracion set
    validez_dias       = (p ->> 'validez_dias')::int,
    plazo_entrega_dias = (p ->> 'plazo_entrega_dias')::int,
    iva_pct            = (p ->> 'iva_pct')::numeric,
    forma_pago         = trim(p ->> 'forma_pago'),
    texto_precios      = trim(p ->> 'texto_precios'),
    texto_precios_con_iva = trim(p ->> 'texto_precios_con_iva'),
    dragon_precio_con_iva_ri    = coalesce((p ->> 'dragon_precio_con_iva_ri')::boolean, dragon_precio_con_iva_ri),
    dragon_precio_con_iva_otros = coalesce((p ->> 'dragon_precio_con_iva_otros')::boolean, dragon_precio_con_iva_otros),
    listas_precio_con_iva = coalesce(v_listas, listas_precio_con_iva),
    tope_vastago_8     = coalesce((p ->> 'tope_vastago_8')::numeric, tope_vastago_8),
    tope_vastago_10    = coalesce((p ->> 'tope_vastago_10')::numeric, tope_vastago_10),
    tope_vastago_12    = coalesce((p ->> 'tope_vastago_12')::numeric, tope_vastago_12),
    espacio_muerto_mm  = coalesce((p ->> 'espacio_muerto_mm')::numeric, espacio_muerto_mm),
    banco              = trim(p ->> 'banco'),
    titular            = trim(p ->> 'titular'),
    cuenta             = trim(p ->> 'cuenta'),
    cbu                = trim(p ->> 'cbu'),
    alias              = trim(p ->> 'alias'),
    empresa_direccion  = trim(p ->> 'empresa_direccion'),
    empresa_ciudad     = trim(p ->> 'empresa_ciudad'),
    empresa_telefono   = trim(p ->> 'empresa_telefono'),
    empresa_whatsapp   = trim(p ->> 'empresa_whatsapp'),
    empresa_email      = trim(p ->> 'empresa_email'),
    empresa_web        = trim(p ->> 'empresa_web'),
    actualizado_en     = now(),
    actualizado_por    = auth.uid()
  where id_empresa = v_empresa;
end $$;

-- ---------------------------------------------------------------------
-- 2) CATÁLOGO EN VIVO (solo lectura de produccion)
--
-- Columnas, en orden: código, descripción, largo, carrera, fuerza, terminal
-- cárter, terminal vástago, K, Ø vástago y 1 si K se calculó / 0 si es el
-- valor medio (1,48).
-- Entran los productos activos con tipo de armado RG o GG, con largo,
-- carrera y fuerza, que no estén en desarrollo. Se descartan terminal ST,
-- SM, 17 o vacío; largo − 2 × carrera < 50; largo − carrera < 0,9 × cárter.
-- K = V ÷ (V − Avástago × carrera), con
-- V = Atubo × (cárter − espacio) − aceite × 1000 − Avástago × espacio (mm³).
-- Vale entre 1,05 y 2,2; si no, o si falta un dato: 1,48 (estimado).
-- ---------------------------------------------------------------------
create or replace function ventas.catalogo_resortes()
returns table (codigo text, descripcion text, largo float8, carrera float8, fuerza float8,
               terminal_carter text, terminal_vastago text, k float8, vastago float8, k_calculada integer)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  with cfg as (
    select coalesce((select c.espacio_muerto_mm::float8 from ventas.configuracion c
                     where c.id_empresa = public.usuario_empresa_id()), 30) as em
  ), base as (
    select p.id_producto, p.codigo_nv, p.descripcion, p.largo_abierto::float8 as l, p.carrera::float8 as s,
           p.fuerza_n::float8 as f, p.carter::float8 as c, tc.codigo as tc, tv.codigo as tv
    from produccion.productos p
    join produccion.tipos_armado ta on ta.id_tipo_armado = p.id_tipo_armado and ta.codigo in ('RG', 'GG')
    left join produccion.terminales tc on tc.id_terminal = p.id_terminal_carter
    left join produccion.terminales tv on tv.id_terminal = p.id_terminal_vastago
    where ventas.puede_leer()
      and p.id_empresa = public.usuario_empresa_id()
      and p.activo and p.largo_abierto > 0 and p.carrera > 0 and p.fuerza_n > 0
      and coalesce(tc.codigo, '') not in ('', 'ST', 'SM', '17')
      and coalesce(tv.codigo, '') not in ('', 'ST', 'SM', '17')
      and p.largo_abierto - 2 * p.carrera >= 50
      and not (p.largo_abierto - p.carrera < 0.9 * p.carter)
      and not exists (select 1 from produccion.muestras m
                      where m.id_producto_generado = p.id_producto and m.activo and m.estado = 'en_curso')
  ), f as (
    select b.*,
      (select case i.codigo when 'M03001' then 16 when 'M03002' then 19 when 'M03015' then 24 when 'M03004' then 29 end
         from produccion.formula_lineas fl join produccion.insumos i on i.id_insumo = fl.id_insumo
         where fl.id_producto = b.id_producto and fl.activo and i.codigo in ('M03001', 'M03002', 'M03015', 'M03004')
         limit 1)::float8 as dt,
      (select replace(substring(i.descripcion from 'Ø\s*([0-9]+(?:[.,][0-9]+)?)'), ',', '.')::float8
         from produccion.formula_lineas fl join produccion.insumos i on i.id_insumo = fl.id_insumo
         where fl.id_producto = b.id_producto and fl.activo and i.categoria = 'vastago'
         limit 1) as dv,
      (select fl.cantidad::float8
         from produccion.formula_lineas fl join produccion.insumos i on i.id_insumo = fl.id_insumo
         where fl.id_producto = b.id_producto and fl.activo and i.categoria = 'aceite'
         limit 1) as ac
    from base b
  ), v as (
    select f.*, pi() * dv * dv / 4 as av,
           pi() * dt * dt / 4 * (c - cfg.em) - ac * 1000 - pi() * dv * dv / 4 * cfg.em as vol
    from f, cfg
  ), kk as (
    select v.*, case when vol > av * s then vol / (vol - av * s) end as kcalc from v
  )
  select codigo_nv, coalesce(descripcion, ''), l, s, f, tc, tv,
         case when kcalc between 1.05 and 2.2 then round(kcalc::numeric, 2)::float8 else 1.48::float8 end,
         coalesce(dv, 0),
         case when kcalc between 1.05 and 2.2 then 1 else 0 end
  from kk
  order by codigo_nv
$$;

-- ---------------------------------------------------------------------
-- 3) ASISTENCIAS
-- ---------------------------------------------------------------------
alter table ventas.numeracion add column ultimo_asistencia integer not null default 0;
comment on column ventas.numeracion.ultimo_asistencia is
  'Último número de asistencia (AST-) dado por empresa. No se reutiliza.';

create table ventas.asistencias (
  id_asistencia     uuid primary key default gen_random_uuid(),
  id_empresa        uuid not null references public.empresas(id_empresa),
  numero            integer not null,
  codigo            text generated always as ('AST-' || lpad(numero::text, 4, '0')) stored,
  -- Cliente opcional: de public.clientes (se copia código y razón social) o solo un nombre.
  id_cliente        uuid references public.clientes(id_cliente),
  cliente_codigo    text,
  cliente_nombre    text,
  contacto          text,
  contacto_telefono text,
  contacto_email    text,
  -- Lo cargado en el formulario, lo que recibió el motor, la opción elegida
  -- y el resultado completo. El PDF sale de acá aunque cambie el catálogo.
  entrada           jsonb not null,
  datos             jsonb not null,
  opcion            jsonb not null,
  resultado         jsonb not null,
  codigo_resorte    text,
  cantidad          integer not null check (cantidad between 1 and 20),
  id_cotizacion     uuid references ventas.cotizaciones(id_cotizacion),
  id_usuario        uuid not null references public.usuarios(id_usuario),
  usuario_nombre    text not null,
  es_prueba         boolean not null default false,
  activo            boolean not null default true,
  creado_en         timestamptz not null default now(),
  actualizado_en    timestamptz not null default now(),
  unique (id_empresa, numero)
);
comment on table ventas.asistencias is
  'Asistente de resortes (AST-0001…): datos de la tapa, opción elegida y resultado guardado. El instructivo PDF sale de lo guardado.';
create index asistencias_empresa_idx on ventas.asistencias (id_empresa, numero desc) where activo;
create index asistencias_cliente_idx on ventas.asistencias (id_empresa, id_cliente) where activo;

create trigger asistencias_historial after insert or update on ventas.asistencias
  for each row execute function ventas.tg_historial('id_asistencia');

-- Mismo criterio que tg_numero_cotizacion: el número nunca se repite.
create or replace function ventas.tg_numero_asistencia()
returns trigger language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_ultimo integer;
begin
  insert into ventas.numeracion (id_empresa, ultimo) values (new.id_empresa, 0)
  on conflict (id_empresa) do nothing;
  select ultimo_asistencia into v_ultimo from ventas.numeracion where id_empresa = new.id_empresa for update;
  if coalesce(new.numero, 0) <= v_ultimo then
    new.numero := v_ultimo + 1;
  end if;
  update ventas.numeracion set ultimo_asistencia = new.numero where id_empresa = new.id_empresa;
  return new;
end $$;

create trigger asistencias_numero before insert on ventas.asistencias
  for each row execute function ventas.tg_numero_asistencia();

create table ventas.asistencia_envios (
  id_envio      uuid primary key default gen_random_uuid(),
  id_empresa    uuid not null references public.empresas(id_empresa),
  id_asistencia uuid not null references ventas.asistencias(id_asistencia),
  canal         text not null check (canal in ('mail', 'whatsapp')),
  destino       text,
  id_usuario    uuid references public.usuarios(id_usuario),
  fecha         timestamptz not null default now()
);
comment on table ventas.asistencia_envios is 'Cada envío del instructivo (mail o WhatsApp): a quién, quién y cuándo.';
create index asistencia_envios_idx on ventas.asistencia_envios (id_asistencia, fecha);

-- Vínculo con la cotización creada desde la asistencia (los dos sentidos).
alter table ventas.cotizaciones add column id_asistencia uuid references ventas.asistencias(id_asistencia);
comment on column ventas.cotizaciones.id_asistencia is 'Asistencia (AST-) desde la que se creó la cotización.';

-- Alta (sin id) o edición (con id, solo si todavía no se envió).
create or replace function ventas.guardar_asistencia(p jsonb)
returns uuid language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa  uuid := ventas._empresa_editor();
  v_id       uuid := nullif(p ->> 'id_asistencia', '')::uuid;
  v_cliente  uuid := nullif(p ->> 'id_cliente', '')::uuid;
  v_cod      text;
  v_nombre   text := nullif(trim(coalesce(p ->> 'cliente_nombre', '')), '');
  v_usuario  text;
  v_cant     integer := (p -> 'opcion' ->> 'n')::integer;
begin
  if p -> 'opcion' is null or jsonb_typeof(p -> 'opcion') <> 'object'
     or (p -> 'opcion' ->> 'f') is null or (p -> 'opcion' ->> 'l') is null or (p -> 'opcion' ->> 's') is null then
    raise exception 'Elegí una opción antes de guardar.';
  end if;
  if p -> 'datos' is null or p -> 'entrada' is null or p -> 'resultado' is null then
    raise exception 'Faltan los datos del cálculo.';
  end if;
  if v_cliente is not null then
    select c.codigo_gestion, c.razon_social into v_cod, v_nombre
    from public.clientes c where c.id_cliente = v_cliente and c.id_empresa = v_empresa;
    if not found then
      raise exception 'El cliente no existe.';
    end if;
  end if;

  if v_id is null then
    select coalesce(u.nombre, 'Usuario') into v_usuario from public.usuarios u where u.id_usuario = auth.uid();
    insert into ventas.asistencias (id_empresa, numero, id_cliente, cliente_codigo, cliente_nombre, contacto,
      contacto_telefono, contacto_email, entrada, datos, opcion, resultado, codigo_resorte, cantidad,
      id_usuario, usuario_nombre, es_prueba)
    values (v_empresa, 0, v_cliente, v_cod, v_nombre, nullif(trim(coalesce(p ->> 'contacto', '')), ''),
      nullif(trim(coalesce(p ->> 'contacto_telefono', '')), ''), nullif(trim(coalesce(p ->> 'contacto_email', '')), ''),
      p -> 'entrada', p -> 'datos', p -> 'opcion', p -> 'resultado',
      nullif(trim(coalesce(p ->> 'codigo_resorte', '')), ''), v_cant,
      auth.uid(), coalesce(v_usuario, 'Usuario'), coalesce((p ->> 'es_prueba')::boolean, false))
    returning id_asistencia into v_id;
    return v_id;
  end if;

  perform 1 from ventas.asistencias where id_asistencia = v_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'La asistencia no existe.';
  end if;
  if exists (select 1 from ventas.asistencia_envios where id_asistencia = v_id) then
    raise exception 'Este instructivo ya se envió: no se cambia. Duplicalo para hacer otro.';
  end if;
  update ventas.asistencias set
    id_cliente = v_cliente, cliente_codigo = v_cod, cliente_nombre = v_nombre,
    contacto = nullif(trim(coalesce(p ->> 'contacto', '')), ''),
    contacto_telefono = nullif(trim(coalesce(p ->> 'contacto_telefono', '')), ''),
    contacto_email = nullif(trim(coalesce(p ->> 'contacto_email', '')), ''),
    entrada = p -> 'entrada', datos = p -> 'datos', opcion = p -> 'opcion', resultado = p -> 'resultado',
    codigo_resorte = nullif(trim(coalesce(p ->> 'codigo_resorte', '')), ''), cantidad = v_cant,
    actualizado_en = now()
  where id_asistencia = v_id;
  return v_id;
end $$;

-- Solo cambia los datos del cliente (se puede aunque ya se haya enviado).
create or replace function ventas.cliente_asistencia(p_id uuid, p jsonb)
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
  update ventas.asistencias set
    id_cliente = v_cliente, cliente_codigo = v_cod, cliente_nombre = v_nombre,
    contacto = nullif(trim(coalesce(p ->> 'contacto', '')), ''),
    contacto_telefono = nullif(trim(coalesce(p ->> 'contacto_telefono', '')), ''),
    contacto_email = nullif(trim(coalesce(p ->> 'contacto_email', '')), ''),
    actualizado_en = now()
  where id_asistencia = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La asistencia no existe.';
  end if;
end $$;

create or replace function ventas.marcar_prueba_asistencia(p_id uuid, p_valor boolean)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.asistencias set es_prueba = coalesce(p_valor, false), actualizado_en = now()
  where id_asistencia = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La asistencia no existe.';
  end if;
end $$;

-- Baja lógica (activo = false). El número no se reutiliza.
create or replace function ventas.baja_asistencia(p_id uuid)
returns text language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_codigo  text;
begin
  update ventas.asistencias set activo = false, actualizado_en = now()
  where id_asistencia = p_id and id_empresa = v_empresa and activo
  returning codigo into v_codigo;
  if v_codigo is null then
    raise exception 'La asistencia no existe.';
  end if;
  return v_codigo;
end $$;

create or replace function ventas.registrar_envio_asistencia(p_id uuid, p_canal text, p_destino text)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  if p_canal not in ('mail', 'whatsapp') then
    raise exception 'Canal de envío desconocido.';
  end if;
  perform 1 from ventas.asistencias where id_asistencia = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La asistencia no existe.';
  end if;
  insert into ventas.asistencia_envios (id_empresa, id_asistencia, canal, destino, id_usuario)
  values (v_empresa, p_id, p_canal, nullif(trim(coalesce(p_destino, '')), ''), auth.uid());
end $$;

-- Datos para abrir una cotización nueva con el cliente y un renglón.
-- Código existente → ese código. Sin código o de stock con otra carga →
-- renglón "a desarrollar" (basado en el código de stock si corresponde),
-- con carrera, largo, fuerza y terminales; en observaciones técnicas el
-- número AST y el diámetro de vástago.
create or replace function ventas.asistencia_para_cotizacion(p_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = ventas, produccion, public as $$
declare
  v_empresa uuid := public.usuario_empresa_id();
  a         ventas.asistencias%rowtype;
  v_cod     text;
  v_base    text;
  v_vas     numeric;
  v_obs     text;
  v_idp     uuid;
  v_idbase  uuid;
  v_ren     jsonb;
begin
  if not ventas.puede_leer() then
    raise exception 'No tenés permiso para ver Ventas.';
  end if;
  select * into a from ventas.asistencias where id_asistencia = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La asistencia no existe.';
  end if;
  v_cod  := nullif(a.opcion ->> 'cod', '');
  v_base := nullif(nullif(a.opcion ->> 'base', ''), 'stock');
  v_vas  := nullif(a.opcion ->> 'vas', '')::numeric;
  v_obs  := a.codigo || case when v_vas > 0
              then ' · Vástago Ø' || replace(rtrim(to_char(v_vas, 'FM9990.99'), '.'), '.', ',') else '' end;

  if v_cod is not null then
    select p.id_producto into v_idp
    from produccion.productos p
    where p.id_empresa = v_empresa and p.codigo_nv = v_cod and p.activo
      and not exists (select 1 from produccion.muestras m
                      where m.id_producto_generado = p.id_producto and m.activo and m.estado = 'en_curso')
    limit 1;
  end if;

  if v_idp is not null then
    select jsonb_build_object(
      'a_desarrollar', false, 'id_producto', p.id_producto, 'codigo_nv', p.codigo_nv,
      'descripcion', p.descripcion, 'carrera', p.carrera, 'largo', p.largo_abierto, 'fuerza_n', p.fuerza_n,
      'terminal_carter', tc.codigo, 'terminal_vastago', tv.codigo)
    into v_ren
    from produccion.productos p
    left join produccion.terminales tc on tc.id_terminal = p.id_terminal_carter
    left join produccion.terminales tv on tv.id_terminal = p.id_terminal_vastago
    where p.id_producto = v_idp;
  else
    -- Basado en: el código de stock al que se le cambia la carga.
    if v_base is not null then
      select p.id_producto into v_idbase from produccion.productos p
      where p.id_empresa = v_empresa and p.codigo_nv = v_base and p.activo limit 1;
    end if;
    v_ren := jsonb_build_object(
      'a_desarrollar', true,
      'id_producto_base', v_idbase,
      'carrera', (a.opcion ->> 's')::numeric,
      'largo', (a.opcion ->> 'l')::numeric,
      'fuerza_n', (a.opcion ->> 'f')::numeric,
      'id_terminal_carter', (select t.id_terminal from produccion.terminales t
                             where t.id_empresa = v_empresa and t.codigo = nullif(a.opcion ->> 'tc', '') and t.activo limit 1),
      'id_terminal_vastago', (select t.id_terminal from produccion.terminales t
                              where t.id_empresa = v_empresa and t.codigo = nullif(a.opcion ->> 'tv', '') and t.activo limit 1),
      'observaciones_tecnicas', v_obs);
  end if;

  return jsonb_build_object(
    'id_asistencia', a.id_asistencia, 'codigo', a.codigo, 'cantidad', a.cantidad,
    'id_cliente', a.id_cliente, 'cliente_codigo', a.cliente_codigo, 'cliente_nombre', a.cliente_nombre,
    'contacto', a.contacto, 'contacto_telefono', a.contacto_telefono, 'contacto_email', a.contacto_email,
    'renglon', v_ren);
end $$;

create or replace function ventas.vincular_asistencia_cotizacion(p_id_asistencia uuid, p_id_cotizacion uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  perform 1 from ventas.cotizaciones where id_cotizacion = p_id_cotizacion and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La cotización no existe.';
  end if;
  update ventas.asistencias set id_cotizacion = p_id_cotizacion, actualizado_en = now()
  where id_asistencia = p_id_asistencia and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La asistencia no existe.';
  end if;
  update ventas.cotizaciones set id_asistencia = p_id_asistencia, actualizado_en = now()
  where id_cotizacion = p_id_cotizacion;
end $$;

-- ---------------------------------------------------------------------
-- 4) LINKS CORTOS TAMBIÉN PARA INSTRUCTIVOS (AST-)
-- ---------------------------------------------------------------------
alter table ventas.links_pdf alter column id_cotizacion drop not null;
alter table ventas.links_pdf add column id_asistencia uuid references ventas.asistencias(id_asistencia);
alter table ventas.links_pdf add constraint links_pdf_un_documento
  check ((id_cotizacion is not null) <> (id_asistencia is not null));
create index links_pdf_asistencia on ventas.links_pdf (id_asistencia) where id_asistencia is not null;

create or replace function ventas.crear_link_pdf_asistencia(p_id uuid, p_ruta text)
returns text language plpgsql security definer
set search_path = ventas, public, extensions as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_codigo  text;
  v_token   text;
begin
  select codigo into v_codigo from ventas.asistencias
  where id_asistencia = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La asistencia no existe.';
  end if;
  if coalesce(p_ruta, '') !~ ('^asistencias/' || p_id::text || '/[^/]+\.pdf$') then
    raise exception 'Ruta del PDF inválida.';
  end if;
  loop
    v_token := v_codigo || '-' ||
      substr(translate(encode(extensions.gen_random_bytes(15), 'base64'), '+/=', ''), 1, 10);
    exit when not exists (select 1 from ventas.links_pdf where token = v_token);
  end loop;
  insert into ventas.links_pdf (token, id_empresa, id_asistencia, codigo, ruta, creado_por)
  values (v_token, v_empresa, p_id, v_codigo, p_ruta, auth.uid());
  return v_token;
end $$;

-- ---------------------------------------------------------------------
-- 5) SEGURIDAD
-- ---------------------------------------------------------------------
alter table ventas.asistencias       enable row level security;
alter table ventas.asistencia_envios enable row level security;

create policy asistencias_lectura on ventas.asistencias for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
create policy asistencia_envios_lectura on ventas.asistencia_envios for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));

grant select on ventas.asistencias, ventas.asistencia_envios to authenticated;

revoke execute on function
  ventas.catalogo_resortes(), ventas.guardar_asistencia(jsonb), ventas.cliente_asistencia(uuid, jsonb),
  ventas.marcar_prueba_asistencia(uuid, boolean), ventas.baja_asistencia(uuid),
  ventas.registrar_envio_asistencia(uuid, text, text), ventas.asistencia_para_cotizacion(uuid),
  ventas.vincular_asistencia_cotizacion(uuid, uuid), ventas.crear_link_pdf_asistencia(uuid, text),
  ventas.tg_numero_asistencia(), ventas.guardar_configuracion(jsonb)
from public, anon;
revoke execute on function ventas.tg_numero_asistencia() from authenticated;
grant execute on function
  ventas.catalogo_resortes(), ventas.guardar_asistencia(jsonb), ventas.cliente_asistencia(uuid, jsonb),
  ventas.marcar_prueba_asistencia(uuid, boolean), ventas.baja_asistencia(uuid),
  ventas.registrar_envio_asistencia(uuid, text, text), ventas.asistencia_para_cotizacion(uuid),
  ventas.vincular_asistencia_cotizacion(uuid, uuid), ventas.crear_link_pdf_asistencia(uuid, text),
  ventas.guardar_configuracion(jsonb)
to authenticated;
