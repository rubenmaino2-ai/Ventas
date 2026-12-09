-- =====================================================================
-- Ventas · Precios y datos fiscales del Dragon
--
-- 1) Listas de precios: las carga /api/importar/precios (PreciosDeArticulos.XLS
--    del Dragon, el .bat). Cada importación REEMPLAZA todos los precios de la
--    empresa. LISTA0 (= costo de compra) nunca entra: la descarta el endpoint,
--    la descarta la función y además la prohíbe un check de la tabla.
--    Se guardan el precio tal como viene y el neto (sin IVA): las listas de
--    configuracion.listas_precio_con_iva (por defecto FINAL) vienen con IVA
--    incluido y su neto es precio / (1 + IVA); las demás ya son netas.
-- 2) Situación fiscal y % de descuento: ahora los exporta el Dragon y los
--    guarda la importación de clientes de Gestión en public.clientes
--    (situacion_fiscal, descuento_pct). La tabla vacía
--    ventas.dragon_descuentos_cliente queda sin uso y se borra.
-- 3) REGLA DEL IVA: lo que decide IVA incluido / discriminado es la
--    situación fiscal del cliente, nunca la lista. La lista solo dice cómo
--    viene cargado el precio. precios_lista() devuelve siempre neto y final.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) CONFIGURACIÓN
-- ---------------------------------------------------------------------
alter table ventas.configuracion
  add column listas_precio_con_iva text[] not null default array['FINAL'];
comment on column ventas.configuracion.listas_precio_con_iva is
  'Listas de precios del Dragon que vienen con IVA incluido (el resto viene sin IVA). Solo dice cómo está cargado el precio; el IVA de la cotización lo decide la situación fiscal del cliente.';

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
-- 2) LISTAS DE PRECIOS
-- ---------------------------------------------------------------------
alter table ventas.dragon_listas_precios
  add column precio_neto numeric(14,2),
  add column descripcion text,
  add column descripcion_lista text;
update ventas.dragon_listas_precios set precio_neto = precio where precio_neto is null;
alter table ventas.dragon_listas_precios
  alter column precio_neto set not null,
  add constraint dragon_listas_precios_sin_costo check (upper(lista) <> 'LISTA0');
comment on table ventas.dragon_listas_precios is
  'Precios por lista del Dragon (PreciosDeArticulos.XLS). Cada importación reemplaza todo. Nunca LISTA0 (costo). Solo sugerencia en el cotizador.';
comment on column ventas.dragon_listas_precios.precio is 'Precio tal como viene del Dragon (con IVA si precio_con_iva).';
comment on column ventas.dragon_listas_precios.precio_neto is 'Precio sin IVA (si la lista viene con IVA: precio / (1 + IVA)).';

create table ventas.importaciones_precios (
  id_importacion  uuid primary key default gen_random_uuid(),
  id_empresa      uuid not null references public.empresas(id_empresa),
  fecha           timestamptz not null default now(),
  total_filas     integer not null default 0,
  importadas      integer not null default 0,
  descartadas_costo integer not null default 0,
  por_lista       jsonb not null default '{}'::jsonb,
  errores         integer not null default 0,
  detalle_errores jsonb not null default '[]'::jsonb,
  duracion_ms     integer
);
create index importaciones_precios_empresa_fecha_idx on ventas.importaciones_precios (id_empresa, fecha desc);
comment on table ventas.importaciones_precios is
  'Una fila por cada importación de PreciosDeArticulos.XLS (el .bat).';
alter table ventas.importaciones_precios enable row level security;
create policy importaciones_precios_lectura on ventas.importaciones_precios for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
grant select on ventas.importaciones_precios to authenticated;

-- Importación: reemplaza todos los precios de la empresa. Solo service_role
-- (la llama /api/importar/precios con el secreto del .bat).
-- Filas: [{fila, lista, descripcion_lista, codigo, descripcion, vigencia, precio}]
create or replace function ventas.importar_precios_dragon(p_id_empresa uuid, p_filas jsonb)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_inicio   timestamptz := clock_timestamp();
  v_iva      numeric;
  v_con_iva  text[];
  v_total    integer := coalesce(jsonb_array_length(p_filas), 0);
  v_costo    integer := 0;
  v_errores  jsonb := '[]'::jsonb;
  v_ok       integer;
  v_por_lista jsonb;
  v_ms       integer;
  f          jsonb;
  v_lista    text;
  v_codigo   text;
  v_precio   numeric;
begin
  if p_id_empresa is null or not exists (select 1 from public.empresas where id_empresa = p_id_empresa) then
    raise exception 'La empresa indicada no existe.';
  end if;
  select iva_pct, listas_precio_con_iva into v_iva, v_con_iva
  from ventas.configuracion where id_empresa = p_id_empresa;
  if v_iva is null then
    raise exception 'Falta la Configuración de Ventas de esta empresa (IVA).';
  end if;

  create temporary table _precios (
    lista text, codigo_nv text, precio numeric(14,2), descripcion text,
    descripcion_lista text, vigente_desde date
  ) on commit drop;

  for f in select * from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) loop
    v_lista  := upper(trim(coalesce(f ->> 'lista', '')));
    v_codigo := trim(coalesce(f ->> 'codigo', ''));
    if v_lista = 'LISTA0' then
      v_costo := v_costo + 1;
      continue;
    end if;
    begin
      v_precio := (f ->> 'precio')::numeric;
      if v_lista = '' then raise exception 'Falta la lista de precio.'; end if;
      if v_codigo = '' then raise exception 'Falta el código de artículo.'; end if;
      if v_precio is null or v_precio < 0 then raise exception 'Precio vacío o negativo.'; end if;
      insert into _precios values (v_lista, v_codigo, round(v_precio, 2),
        nullif(trim(f ->> 'descripcion'), ''), nullif(trim(f ->> 'descripcion_lista'), ''),
        (f ->> 'vigencia')::date);
    exception when others then
      v_errores := v_errores || jsonb_build_object(
        'fila', (f ->> 'fila')::integer, 'codigo', nullif(v_codigo, ''),
        'lista', nullif(v_lista, ''), 'mensaje', sqlerrm);
    end;
  end loop;

  select count(*) into v_ok from _precios;
  if v_ok = 0 then
    raise exception 'El archivo no trae ningún precio válido: no se reemplazó nada.';
  end if;

  -- Reemplazo completo (los precios del Dragon no son datos de la app:
  -- cada exportación es la foto vigente).
  delete from ventas.dragon_listas_precios where id_empresa = p_id_empresa;
  insert into ventas.dragon_listas_precios
    (id_empresa, lista, codigo_nv, precio, precio_con_iva, precio_neto,
     descripcion, descripcion_lista, vigente_desde, importado_en)
  select distinct on (lista, codigo_nv)
    p_id_empresa, lista, codigo_nv, precio, lista = any (v_con_iva),
    case when lista = any (v_con_iva) then round(precio * 100 / (100 + v_iva), 2) else precio end,
    descripcion, descripcion_lista, vigente_desde, now()
  from _precios
  order by lista, codigo_nv;

  select coalesce(jsonb_object_agg(lista, n), '{}'::jsonb) into v_por_lista
  from (select lista, count(*) n from ventas.dragon_listas_precios
        where id_empresa = p_id_empresa group by lista) x;
  select count(*) into v_ok from ventas.dragon_listas_precios where id_empresa = p_id_empresa;

  v_ms := (extract(epoch from clock_timestamp() - v_inicio) * 1000)::integer;
  insert into ventas.importaciones_precios
    (id_empresa, total_filas, importadas, descartadas_costo, por_lista, errores, detalle_errores, duracion_ms)
  values (p_id_empresa, v_total, v_ok, v_costo, v_por_lista, jsonb_array_length(v_errores), v_errores, v_ms);

  return jsonb_build_object('total', v_total, 'importadas', v_ok, 'descartadas_costo', v_costo,
    'por_lista', v_por_lista, 'errores', v_errores, 'duracion_ms', v_ms);
end $$;

-- Precio de la lista del cliente: siempre neto y final, sea cual sea la
-- lista. El formulario usa uno u otro según la condición de IVA.
create or replace function ventas.precios_lista(p_id_cliente uuid, p_codigos text[])
returns table (codigo_nv text, lista text, precio_neto numeric, precio_final numeric)
language sql stable security definer
set search_path = ventas, public as $$
  select l.codigo_nv, l.lista,
         l.precio_neto,
         case when l.precio_con_iva then l.precio else round(l.precio_neto * (1 + k.iva_pct / 100), 2) end
  from public.clientes c
  join ventas.dragon_listas_precios l on l.id_empresa = c.id_empresa and l.lista = upper(trim(c.lista_precio))
  join ventas.configuracion k on k.id_empresa = c.id_empresa
  where ventas.puede_leer() and c.id_cliente = p_id_cliente and c.id_empresa = public.usuario_empresa_id()
    and l.lista <> 'LISTA0'
    and l.codigo_nv = any (p_codigos)
$$;

-- ---------------------------------------------------------------------
-- 3) SITUACIÓN FISCAL Y DESCUENTO DEL CLIENTE
-- ---------------------------------------------------------------------
do $$ begin
  if exists (select 1 from ventas.dragon_descuentos_cliente) then
    raise exception 'ventas.dragon_descuentos_cliente tiene datos: no se borra.';
  end if;
end $$;
drop table ventas.dragon_descuentos_cliente;

-- Texto del Dragon → condición del cotizador (null si no se reconoce).
create or replace function ventas._condicion_desde_dragon(p_situacion text)
returns text language sql immutable
set search_path = ventas, public as $$
  select case
    when s is null then null
    when s like '%inscripto%' then 'responsable_inscripto'
    when s like '%monotrib%' then 'monotributista'
    when s like '%exento%' then 'exento'
    when s like '%consumidor%' then 'consumidor_final'
    when s like '%no responsable%' then 'consumidor_final'
    else null end
  from (select nullif(lower(translate(trim(p_situacion), 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou')), '') s) x
$$;

-- Precarga de la condición: la situación fiscal del Dragon manda. Si el
-- cliente no la tiene (o no se reconoce): elegida antes > última factura >
-- sin dato (RI). Siempre se puede cambiar a mano en la cotización.
create or replace function ventas.condicion_iva_cliente(p_id_cliente uuid)
returns table (condicion_iva text, origen text, detalle text)
language plpgsql stable security definer
set search_path = ventas, public as $$
#variable_conflict use_column
declare
  v_empresa uuid := public.usuario_empresa_id();
  v_c       ventas.clientes_condicion_iva%rowtype;
  v_sit     text;
  v_cond    text;
  v_letra   text;
  v_fecha   date;
begin
  if not ventas.puede_leer() then
    return;
  end if;

  select c.situacion_fiscal into v_sit from public.clientes c
  where c.id_empresa = v_empresa and c.id_cliente = p_id_cliente;
  v_cond := ventas._condicion_desde_dragon(v_sit);
  if v_cond is not null then
    return query select v_cond, 'dragon'::text,
      case when lower(v_sit) like '%no responsable%'
        then format('El Dragon dice "%s": se cotiza con IVA incluido, como Consumidor Final. Revisalo.', v_sit)
        else format('Situación fiscal del Dragon: %s.', v_sit) end;
    return;
  end if;

  select * into v_c from ventas.clientes_condicion_iva
  where id_empresa = v_empresa and id_cliente = p_id_cliente;
  if found then
    return query select v_c.condicion_iva, 'cargada'::text,
      format('Elegida a mano el %s.', to_char(v_c.actualizado_en at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY'));
    return;
  end if;

  select upper(split_part(v.comprobante, ' ', 2)), v.fecha into v_letra, v_fecha
  from public.ventas v
  where v.id_empresa = v_empresa and v.id_cliente = p_id_cliente
    and upper(split_part(v.comprobante, ' ', 2)) in ('A', 'B')
  order by v.fecha desc, v.comprobante desc
  limit 1;

  if v_letra = 'A' then
    return query select 'responsable_inscripto'::text, 'facturas'::text,
      format('El Dragon no informa su situación fiscal. Deducida de su última factura A (%s).', to_char(v_fecha, 'DD/MM/YYYY'));
  elsif v_letra = 'B' then
    return query select 'consumidor_final'::text, 'facturas'::text,
      format('El Dragon no informa su situación fiscal y su última factura es B (%s): puede ser Consumidor Final, Monotributista o Exento. Revisalo.', to_char(v_fecha, 'DD/MM/YYYY'));
  else
    return query select 'responsable_inscripto'::text, 'sin_dato'::text,
      'El Dragon no informa su situación fiscal y no hay facturas de este cliente: revisala.'::text;
  end if;
end $$;

create or replace function ventas.sugerencias_cliente(p_id_cliente uuid)
returns jsonb language sql stable security definer
set search_path = ventas, public as $$
  select jsonb_build_object(
    'lista', nullif(upper(trim(c.lista_precio)), ''),
    'descuento_pct', nullif(c.descuento_pct, 0),
    'situacion_fiscal', nullif(trim(c.situacion_fiscal), ''),
    'hay_precios', exists (select 1 from ventas.dragon_listas_precios l
                           where l.id_empresa = c.id_empresa and l.lista = upper(trim(c.lista_precio))))
  from public.clientes c
  where ventas.puede_leer() and c.id_cliente = p_id_cliente and c.id_empresa = public.usuario_empresa_id()
$$;

-- ---------------------------------------------------------------------
-- 4) PERMISOS
-- ---------------------------------------------------------------------
revoke execute on function ventas.importar_precios_dragon(uuid, jsonb) from public, anon, authenticated;
grant execute on function ventas.importar_precios_dragon(uuid, jsonb) to service_role;
revoke execute on function ventas._condicion_desde_dragon(text) from public, anon, authenticated;
revoke execute on function ventas.guardar_configuracion(jsonb), ventas.precios_lista(uuid, text[]),
  ventas.condicion_iva_cliente(uuid), ventas.sugerencias_cliente(uuid) from public, anon;
grant execute on function ventas.guardar_configuracion(jsonb), ventas.precios_lista(uuid, text[]),
  ventas.condicion_iva_cliente(uuid), ventas.sugerencias_cliente(uuid) to authenticated;
