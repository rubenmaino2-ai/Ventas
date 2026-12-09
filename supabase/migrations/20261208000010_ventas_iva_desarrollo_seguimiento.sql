-- =====================================================================
-- 003 · Ventas — IVA por condición fiscal, renglones "A desarrollar",
-- sugerencias del Dragon y seguimiento comercial.
--
-- 1) IVA según la condición del cliente
--    - Responsable Inscripto: precios sin IVA + línea de IVA.
--    - Consumidor Final / Monotributista / Exento: precios con IVA incluido,
--      sin línea de IVA.
--    Cada renglón guarda los dos precios (precio_unitario = sin IVA,
--    precio_final = con IVA). Se carga uno según la condición y la base
--    calcula el otro.
--    La condición NO viene en la exportación de clientes del Dragon: se
--    precarga con lo último elegido a mano para ese cliente
--    (ventas.clientes_condicion_iva) o, si no hay, con la letra de su última
--    factura importada (public.ventas: A = Responsable Inscripto; B = otra).
-- 2) Renglones "A desarrollar": características propias, "basado en",
--    qué cambió, pedido de alta como muestra de Producción (firmado con
--    usuario + PIN) y código que llega solo al cerrar la etapa 3.
--    Estado nuevo: esperando_alta ("Aprobada – esperando alta de código").
-- 3) Listas de precios / descuento del Dragon: modelo preparado (vacío).
-- 4) Avisos de seguimiento, ficha comercial del cliente y tasa de aprobación.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) CONFIGURACIÓN
-- ---------------------------------------------------------------------
alter table ventas.configuracion
  add column texto_precios_con_iva text not null default 'Precios en pesos, IVA incluido.',
  add column dragon_precio_con_iva_ri boolean not null default false,
  add column dragon_precio_con_iva_otros boolean not null default false;
comment on column ventas.configuracion.texto_precios is
  'Texto "Precios" del PDF para Responsable Inscripto (sin IVA).';
comment on column ventas.configuracion.texto_precios_con_iva is
  'Texto "Precios" del PDF para Consumidor Final, Monotributista y Exento (IVA incluido).';
comment on column ventas.configuracion.dragon_precio_con_iva_ri is
  'CSV para el Dragon: el precio de un Responsable Inscripto va con IVA incluido (true) o sin IVA (false).';
comment on column ventas.configuracion.dragon_precio_con_iva_otros is
  'CSV para el Dragon: el precio de Consumidor Final / Monotributista / Exento va con IVA incluido (true) o sin IVA (false).';

-- ---------------------------------------------------------------------
-- 2) CONDICIÓN DE IVA
-- ---------------------------------------------------------------------
create or replace function ventas._condicion_valida(p text)
returns boolean language sql immutable as $$
  select p in ('responsable_inscripto', 'monotributista', 'consumidor_final', 'exento')
$$;

-- Lo último elegido a mano para cada cliente (se guarda con la cotización).
create table ventas.clientes_condicion_iva (
  id_empresa      uuid not null references public.empresas(id_empresa),
  id_cliente      uuid not null references public.clientes(id_cliente),
  condicion_iva   text not null check (ventas._condicion_valida(condicion_iva)),
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid references public.usuarios(id_usuario),
  primary key (id_empresa, id_cliente)
);
comment on table ventas.clientes_condicion_iva is
  'Condición de IVA de cada cliente elegida en el cotizador (el Dragon no la exporta). La precarga de la próxima cotización.';
create trigger clientes_condicion_iva_historial after insert or update on ventas.clientes_condicion_iva
  for each row execute function ventas.tg_historial('id_cliente');
alter table ventas.clientes_condicion_iva enable row level security;
create policy clientes_condicion_iva_lectura on ventas.clientes_condicion_iva for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));

-- Precarga de la condición: elegida antes > última factura > sin dato (RI).
create or replace function ventas.condicion_iva_cliente(p_id_cliente uuid)
returns table (condicion_iva text, origen text, detalle text)
language plpgsql stable security definer
set search_path = ventas, public as $$
#variable_conflict use_column
declare
  v_empresa uuid := public.usuario_empresa_id();
  v_c       ventas.clientes_condicion_iva%rowtype;
  v_letra   text;
  v_fecha   date;
begin
  if not ventas.puede_leer() then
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
      format('Deducida de su última factura A (%s).', to_char(v_fecha, 'DD/MM/YYYY'));
  elsif v_letra = 'B' then
    return query select 'consumidor_final'::text, 'facturas'::text,
      format('Su última factura es B (%s): puede ser Consumidor Final, Monotributista o Exento. Revisalo.', to_char(v_fecha, 'DD/MM/YYYY'));
  else
    return query select 'responsable_inscripto'::text, 'sin_dato'::text,
      'El Dragon no informa la condición de IVA y no hay facturas de este cliente: revisala.'::text;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3) COTIZACIONES Y RENGLONES
-- ---------------------------------------------------------------------
alter table ventas.cotizaciones
  add column condicion_iva text not null default 'responsable_inscripto'
    check (ventas._condicion_valida(condicion_iva));
comment on column ventas.cotizaciones.condicion_iva is
  'Condición de IVA del cliente en esta cotización. Responsable Inscripto: precios sin IVA + línea de IVA; el resto: precios con IVA incluido.';

alter table ventas.cotizaciones drop constraint cotizaciones_estado_check;
alter table ventas.cotizaciones add constraint cotizaciones_estado_check
  check (estado in ('borrador','enviada','aprobada','esperando_alta','rechazada','vencida','pedido_generado','convertida'));

alter table ventas.cotizacion_renglones
  add column precio_final numeric(14,2),
  -- "A desarrollar"
  add column id_producto_base       uuid,
  add column codigo_base            text,
  add column fuerza_n               numeric,
  add column id_terminal_carter     uuid,
  add column terminal_carter        text,
  add column id_terminal_vastago    uuid,
  add column terminal_vastago       text,
  add column observaciones_tecnicas text,
  add column cambios                text[] not null default '{}',
  -- Pedido de alta (muestra de Producción) y código asignado
  add column id_muestra             uuid,
  add column muestra_codigo         text,
  add column alta_solicitada_en     timestamptz,
  add column alta_solicitada_por    uuid references public.usuarios(id_usuario),
  add column codigo_asignado_en     timestamptz,
  add column codigo_asignado_origen text check (codigo_asignado_origen in ('muestra', 'manual'));

update ventas.cotizacion_renglones r set precio_final = round(r.precio_unitario * (1 + c.iva_pct / 100), 2)
from ventas.cotizaciones c where c.id_cotizacion = r.id_cotizacion and r.precio_final is null;
alter table ventas.cotizacion_renglones
  alter column precio_final set not null,
  add constraint renglones_precio_final_check check (precio_final >= 0),
  add column subtotal_final numeric(16,2) generated always as (round(cantidad * precio_final, 2)) stored;

comment on column ventas.cotizacion_renglones.precio_unitario is 'Precio unitario SIN IVA.';
comment on column ventas.cotizacion_renglones.precio_final is 'Precio unitario CON IVA incluido.';
comment on column ventas.cotizacion_renglones.cambios is
  'Renglón a desarrollar basado en otro código: qué cambió (carrera, largo, fuerza, terminal_carter, terminal_vastago).';
comment on column ventas.cotizacion_renglones.id_muestra is
  'Muestra de Producción que pidió el alta del código (produccion.muestras). Al terminar (etapa 3) el renglón toma su id_producto_generado.';
create index renglones_muestra_idx on ventas.cotizacion_renglones (id_muestra) where id_muestra is not null;

-- ---------------------------------------------------------------------
-- 4) TOTALES según la condición
-- ---------------------------------------------------------------------
drop view ventas.cotizaciones_lista;
drop view ventas.cotizaciones_totales;

create view ventas.cotizaciones_totales
with (security_invoker = true) as
with s as (
  select c.id_cotizacion, c.descuento_pct, c.iva_pct,
         c.condicion_iva <> 'responsable_inscripto' as con_iva,
         coalesce(sum(r.subtotal), 0)::numeric(16,2)       as sub_neto,
         coalesce(sum(r.subtotal_final), 0)::numeric(16,2) as sub_final,
         count(r.id_renglon)::int as renglones,
         count(r.id_renglon) filter (where r.a_desarrollar and r.id_producto is null)::int as pendientes_alta
  from ventas.cotizaciones c
  left join ventas.cotizacion_renglones r on r.id_cotizacion = c.id_cotizacion and r.activo
  group by c.id_cotizacion
), d as (
  select s.*,
         case when con_iva then sub_final else sub_neto end as subtotal
  from s
), e as (
  select d.*, round(subtotal * descuento_pct / 100, 2) as descuento from d
)
select id_cotizacion, renglones, subtotal, descuento,
       -- neto (sin IVA) e IVA: con IVA incluido se sacan del total
       case when con_iva then round((subtotal - descuento) * 100 / (100 + iva_pct), 2)
            else subtotal - descuento end as neto,
       case when con_iva then (subtotal - descuento) - round((subtotal - descuento) * 100 / (100 + iva_pct), 2)
            else round((subtotal - descuento) * iva_pct / 100, 2) end as iva,
       case when con_iva then subtotal - descuento
            else (subtotal - descuento) + round((subtotal - descuento) * iva_pct / 100, 2) end as total,
       con_iva as precios_con_iva,
       pendientes_alta
from e;

create view ventas.cotizaciones_lista
with (security_invoker = true) as
select c.id_cotizacion, c.id_empresa, c.numero, c.codigo, c.estado,
       c.id_cliente, c.cliente_codigo, c.cliente_razon_social, c.atencion,
       c.contacto_email, c.fecha, c.valida_hasta, c.fecha_entrega,
       c.preparo_nombre, c.es_prueba, c.enviada_en, c.pedido_nro,
       c.creado_en, c.actualizado_en,
       t.renglones,
       coalesce((c.congelado #>> '{totales,total}')::numeric, t.total) as total,
       c.condicion_iva, c.id_preparo, c.respondida_en,
       (c.congelado ->> 'congelado_en')::timestamptz as primer_envio,
       t.pendientes_alta
from ventas.cotizaciones c
join ventas.cotizaciones_totales t using (id_cotizacion)
where c.activo;

grant select on ventas.cotizaciones_totales, ventas.cotizaciones_lista to authenticated;

-- ---------------------------------------------------------------------
-- 5) LISTAS DE PRECIOS Y DESCUENTOS DEL DRAGON (modelo preparado)
--    Hoy la exportación de clientes trae solo el NOMBRE de la lista
--    (public.clientes.lista_precio: GEN, VAR, FINAL…). No trae los precios
--    de cada lista ni el % de descuento del cliente. Cuando se exporten,
--    se cargan acá y las sugerencias aparecen solas.
-- ---------------------------------------------------------------------
create table ventas.dragon_listas_precios (
  id_empresa     uuid not null references public.empresas(id_empresa),
  lista          text not null,
  codigo_nv      text not null,
  precio         numeric(14,2) not null check (precio >= 0),
  precio_con_iva boolean not null default false,
  vigente_desde  date,
  importado_en   timestamptz not null default now(),
  primary key (id_empresa, lista, codigo_nv)
);
comment on table ventas.dragon_listas_precios is
  'Precios por lista del Dragon (vacía hasta que se exporten). Solo sugerencia en el cotizador.';

create table ventas.dragon_descuentos_cliente (
  id_empresa     uuid not null references public.empresas(id_empresa),
  cliente_codigo text not null,
  descuento_pct  numeric(5,2) not null check (descuento_pct between 0 and 100),
  importado_en   timestamptz not null default now(),
  primary key (id_empresa, cliente_codigo)
);
comment on table ventas.dragon_descuentos_cliente is
  '% de descuento habitual de cada cliente en el Dragon (vacía hasta que se exporte). Solo sugerencia.';

alter table ventas.dragon_listas_precios enable row level security;
alter table ventas.dragon_descuentos_cliente enable row level security;
create policy dragon_listas_lectura on ventas.dragon_listas_precios for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
create policy dragon_descuentos_lectura on ventas.dragon_descuentos_cliente for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
grant select on ventas.dragon_listas_precios, ventas.dragon_descuentos_cliente to authenticated;

create or replace function ventas.sugerencias_cliente(p_id_cliente uuid)
returns jsonb language sql stable security definer
set search_path = ventas, public as $$
  select jsonb_build_object(
    'lista', nullif(trim(c.lista_precio), ''),
    'descuento_pct', d.descuento_pct,
    'hay_precios', exists (select 1 from ventas.dragon_listas_precios l
                           where l.id_empresa = c.id_empresa and l.lista = trim(c.lista_precio)))
  from public.clientes c
  left join ventas.dragon_descuentos_cliente d
    on d.id_empresa = c.id_empresa and d.cliente_codigo = trim(c.codigo_gestion)
  where ventas.puede_leer() and c.id_cliente = p_id_cliente and c.id_empresa = public.usuario_empresa_id()
$$;

create or replace function ventas.precios_lista(p_id_cliente uuid, p_codigos text[])
returns table (codigo_nv text, lista text, precio_neto numeric, precio_final numeric)
language sql stable security definer
set search_path = ventas, public as $$
  select l.codigo_nv, l.lista,
         case when l.precio_con_iva then round(l.precio * 100 / (100 + k.iva_pct), 2) else l.precio end,
         case when l.precio_con_iva then l.precio else round(l.precio * (1 + k.iva_pct / 100), 2) end
  from public.clientes c
  join ventas.dragon_listas_precios l on l.id_empresa = c.id_empresa and l.lista = trim(c.lista_precio)
  join ventas.configuracion k on k.id_empresa = c.id_empresa
  where ventas.puede_leer() and c.id_cliente = p_id_cliente and c.id_empresa = public.usuario_empresa_id()
    and l.codigo_nv = any (p_codigos)
$$;

-- ---------------------------------------------------------------------
-- 6) CATÁLOGO (solo lectura de produccion)
-- ---------------------------------------------------------------------
drop function ventas.buscar_productos(text, integer);
create or replace function ventas.buscar_productos(p_texto text, p_limite integer default 20)
returns table (id_producto uuid, codigo_nv text, descripcion text, carrera numeric,
               largo numeric, fuerza_n numeric, terminal_carter text, terminal_vastago text,
               en_desarrollo text)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  select p.id_producto, p.codigo_nv, p.descripcion, p.carrera, p.largo_abierto, p.fuerza_n,
         tc.codigo, tv.codigo,
         (select d.texto from produccion.producto_en_desarrollo(p.id_producto) d)
  from produccion.productos p
  left join produccion.terminales tc on tc.id_terminal = p.id_terminal_carter
  left join produccion.terminales tv on tv.id_terminal = p.id_terminal_vastago
  where ventas.puede_leer()
    and p.id_empresa = public.usuario_empresa_id()
    and p.activo
    and coalesce(trim(p_texto), '') <> ''
    and (p.codigo_nv ilike trim(p_texto) || '%'
         or extensions.unaccent(p.descripcion) ilike '%' || extensions.unaccent(trim(p_texto)) || '%')
  order by (p.codigo_nv = upper(trim(p_texto))) desc,
           (p.codigo_nv ilike trim(p_texto) || '%') desc, p.codigo_nv
  limit least(greatest(p_limite, 1), 50)
$$;

create or replace function ventas.terminales()
returns table (id_terminal uuid, codigo text, descripcion text)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  select t.id_terminal, t.codigo, t.descripcion
  from produccion.terminales t
  where ventas.puede_leer() and t.id_empresa = public.usuario_empresa_id() and t.activo
  order by t.codigo
$$;

-- Características de un código (para "Basado en").
create or replace function ventas.ficha_producto(p_id_producto uuid)
returns table (id_producto uuid, codigo_nv text, descripcion text, carrera numeric, largo numeric,
               fuerza_n numeric, id_terminal_carter uuid, terminal_carter text,
               id_terminal_vastago uuid, terminal_vastago text, en_desarrollo text)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  select p.id_producto, p.codigo_nv, p.descripcion, p.carrera, p.largo_abierto, p.fuerza_n,
         p.id_terminal_carter, tc.codigo, p.id_terminal_vastago, tv.codigo,
         (select d.texto from produccion.producto_en_desarrollo(p.id_producto) d)
  from produccion.productos p
  left join produccion.terminales tc on tc.id_terminal = p.id_terminal_carter
  left join produccion.terminales tv on tv.id_terminal = p.id_terminal_vastago
  where ventas.puede_leer() and p.id_producto = p_id_producto and p.id_empresa = public.usuario_empresa_id()
$$;

-- Códigos que ya cumplen esas medidas (antes de cotizar algo "a desarrollar").
-- Usa el buscador del catálogo de Producción: carrera y largo ± 2 mm,
-- fuerza ± 5 %, terminales exactos si se eligieron.
create or replace function ventas.buscar_por_medidas(
  p_carrera numeric, p_largo numeric, p_fuerza_n numeric,
  p_id_terminal_carter uuid default null, p_id_terminal_vastago uuid default null)
returns table (id_producto uuid, codigo_nv text, descripcion text, carrera numeric, largo numeric,
               fuerza_n numeric, terminal_carter text, terminal_vastago text, en_desarrollo text)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  select b.id_producto, b.codigo_nv, b.descripcion, b.carrera, b.largo_abierto, b.fuerza_n,
         b.terminal_carter_codigo, b.terminal_vastago_codigo, b.en_desarrollo
  from produccion.buscar_productos(
         p_carrera_min => p_carrera - 2, p_carrera_max => p_carrera + 2,
         p_largo_min   => p_largo - 2,   p_largo_max   => p_largo + 2,
         p_fuerza_min  => p_fuerza_n * 0.95, p_fuerza_max => p_fuerza_n * 1.05,
         p_limite => 20,
         p_id_terminal_carter => p_id_terminal_carter,
         p_id_terminal_vastago => p_id_terminal_vastago) b
  join produccion.productos p on p.id_producto = b.id_producto
  where ventas.puede_leer()
    and p.id_empresa = public.usuario_empresa_id()
    and (p_carrera is not null or p_largo is not null or p_fuerza_n is not null)
$$;

-- ---------------------------------------------------------------------
-- 7) ÚLTIMO PRECIO (con los dos valores)
-- ---------------------------------------------------------------------
drop function ventas.ultimos_precios(uuid, text[], uuid);
create or replace function ventas.ultimos_precios(p_id_cliente uuid, p_codigos text[], p_excluir uuid default null)
returns table (codigo_nv text, precio_unitario numeric, precio_final numeric, fecha date, cotizacion text, estado text)
language sql stable security definer
set search_path = ventas, public as $$
  select distinct on (r.codigo_nv)
         r.codigo_nv, r.precio_unitario, r.precio_final, c.fecha, c.codigo, c.estado
  from ventas.cotizacion_renglones r
  join ventas.cotizaciones c on c.id_cotizacion = r.id_cotizacion
  where ventas.puede_leer()
    and c.id_empresa = public.usuario_empresa_id()
    and c.id_cliente = p_id_cliente
    and c.activo and r.activo and not c.es_prueba
    and c.id_cotizacion is distinct from p_excluir
    and r.codigo_nv = any (p_codigos)
  order by r.codigo_nv, c.fecha desc, c.numero desc
$$;

-- ---------------------------------------------------------------------
-- 8) GUARDAR (condición de IVA, dos precios y renglones a desarrollar)
-- ---------------------------------------------------------------------
create or replace function ventas.guardar_cotizacion(p jsonb)
returns uuid language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa  uuid := ventas._empresa_editor();
  v_id       uuid := nullif(p ->> 'id_cotizacion', '')::uuid;
  v_cliente  public.clientes%rowtype;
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
  select * into v_cliente from public.clientes
  where id_cliente = nullif(p ->> 'id_cliente', '')::uuid and id_empresa = v_empresa;
  if not found then
    raise exception 'Elegí un cliente.';
  end if;
  if v_cliente.codigo_gestion is null then
    raise exception 'El cliente % no tiene código del Dragonfish.', v_cliente.razon_social;
  end if;
  if nullif(p ->> 'fecha_entrega', '') is null then
    raise exception 'Falta la fecha de entrega.';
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
      id_empresa, numero, id_cliente, cliente_codigo, cliente_razon_social,
      atencion, contacto_email, contacto_telefono, fecha, validez_dias,
      plazo_entrega_dias, fecha_entrega, forma_pago, texto_precios, observaciones,
      descuento_pct, iva_pct, condicion_iva, id_preparo, preparo_nombre, es_prueba)
    values (
      v_empresa, v_numero, v_cliente.id_cliente, trim(v_cliente.codigo_gestion), v_cliente.razon_social,
      nullif(trim(p ->> 'atencion'), ''), nullif(trim(p ->> 'contacto_email'), ''),
      nullif(trim(p ->> 'contacto_telefono'), ''), v_fecha, (p ->> 'validez_dias')::int,
      (p ->> 'plazo_entrega_dias')::int, (p ->> 'fecha_entrega')::date,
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
      id_cliente = v_cliente.id_cliente,
      cliente_codigo = trim(v_cliente.codigo_gestion),
      cliente_razon_social = v_cliente.razon_social,
      atencion = nullif(trim(p ->> 'atencion'), ''),
      contacto_email = nullif(trim(p ->> 'contacto_email'), ''),
      contacto_telefono = nullif(trim(p ->> 'contacto_telefono'), ''),
      fecha = v_fecha,
      validez_dias = (p ->> 'validez_dias')::int,
      plazo_entrega_dias = (p ->> 'plazo_entrega_dias')::int,
      fecha_entrega = (p ->> 'fecha_entrega')::date,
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

  -- La condición elegida queda como precarga de las próximas del cliente.
  insert into ventas.clientes_condicion_iva (id_empresa, id_cliente, condicion_iva, actualizado_por)
  values (v_empresa, v_cliente.id_cliente, v_cond, auth.uid())
  on conflict (id_empresa, id_cliente) do update
    set condicion_iva = excluded.condicion_iva, actualizado_en = now(), actualizado_por = auth.uid()
    where ventas.clientes_condicion_iva.condicion_iva is distinct from excluded.condicion_iva;

  -- Renglones: los que traen id se actualizan, los nuevos se insertan y los
  -- que ya no vienen se dan de baja (activo = false).
  for v_r in select * from jsonb_array_elements(coalesce(p -> 'renglones', '[]'::jsonb)) loop
    v_orden := v_orden + 1;
    v_codigo := null; v_carrera := null; v_largo := null; v_fuerza := null;
    v_tc := null; v_tv := null; v_tc_cod := null; v_tv_cod := null; v_cambios := '{}';
    v_id_prod := null; v_base_id := null; v_base_cod := null;
    v_desc := nullif(trim(v_r ->> 'descripcion'), '');
    v_desarr := coalesce((v_r ->> 'a_desarrollar')::boolean, false);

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
      -- A desarrollar: características propias, opcionalmente "basado en".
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
      if v_base_id is null and v_carrera is null and v_largo is null and v_fuerza is null then
        raise exception 'Renglón %: cargá las características (carrera, largo o fuerza) o el código en el que se basa.', v_orden;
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
    -- Precio: sin IVA para Responsable Inscripto, con IVA para el resto.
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
        observaciones_tecnicas = case when v_desarr then nullif(trim(v_r ->> 'observaciones_tecnicas'), '') end,
        cambios = v_cambios,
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
        observaciones_tecnicas, cambios, cantidad, precio_unitario, precio_final)
      values (
        v_empresa, v_id, v_orden, v_id_prod, v_codigo, v_desarr,
        v_desc, v_carrera, v_largo, v_fuerza, v_tc, v_tc_cod,
        v_tv, v_tv_cod, v_base_id, v_base_cod,
        case when v_desarr then nullif(trim(v_r ->> 'observaciones_tecnicas'), '') end, v_cambios,
        (v_r ->> 'cantidad')::numeric, v_neto, v_final)
      returning id_renglon into v_id_r;
    end if;
    v_ids := v_ids || v_id_r;
  end loop;

  update ventas.cotizacion_renglones set activo = false, actualizado_en = now()
  where id_cotizacion = v_id and activo and id_renglon <> all (v_ids);

  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 9) DOCUMENTO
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
    'fecha_entrega', c.fecha_entrega,
    'forma_pago', c.forma_pago,
    'texto_precios', c.texto_precios,
    'observaciones', c.observaciones,
    'descuento_pct', c.descuento_pct,
    'iva_pct', c.iva_pct,
    'condicion_iva', c.condicion_iva,
    'precios_con_iva', t.precios_con_iva,
    'cliente', jsonb_build_object('id', c.id_cliente, 'codigo', c.cliente_codigo,
                                  'razon_social', c.cliente_razon_social),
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
               'terminal_vastago', r.terminal_vastago, 'codigo_base', r.codigo_base,
               'cambios', to_jsonb(r.cambios), 'observaciones_tecnicas', r.observaciones_tecnicas,
               'cantidad', r.cantidad, 'precio_unitario', r.precio_unitario, 'subtotal', r.subtotal,
               'precio_final', r.precio_final, 'subtotal_final', r.subtotal_final)
             order by r.orden)
      from ventas.cotizacion_renglones r where r.id_cotizacion = c.id_cotizacion and r.activo), '[]'::jsonb),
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
  where c.id_cotizacion = p_id
$$;

-- La copia congelada no cambia; encima se pone lo vivo que no es "lo
-- enviado": el código que tomó cada renglón a desarrollar (para el pedido),
-- el estado y la configuración del CSV del Dragon.
create or replace function ventas.documento(p_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = ventas, public as $$
declare
  v_c   ventas.cotizaciones%rowtype;
  v_doc jsonb;
  v_ren jsonb;
  k     ventas.configuracion%rowtype;
begin
  select * into v_c from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = public.usuario_empresa_id() and activo;
  if not found or not ventas.puede_leer() then
    raise exception 'La cotización no existe.';
  end if;
  v_doc := coalesce(v_c.congelado, ventas._armar_documento(p_id));

  select coalesce(jsonb_agg(
           case when coalesce((e ->> 'a_desarrollar')::boolean, false) and r.id_renglon is not null
                then e || jsonb_build_object('codigo_nv', r.codigo_nv, 'id_muestra', r.id_muestra,
                                             'muestra_codigo', r.muestra_codigo)
                else e end
           order by x.ord), '[]'::jsonb)
    into v_ren
  from jsonb_array_elements(coalesce(v_doc -> 'renglones', '[]'::jsonb)) with ordinality x(e, ord)
  left join ventas.cotizacion_renglones r
    on r.id_renglon = nullif(e ->> 'id_renglon', '')::uuid and r.id_cotizacion = p_id;

  select * into k from ventas.configuracion where id_empresa = v_c.id_empresa;

  return v_doc
    || jsonb_build_object(
         'renglones', v_ren,
         'estado', v_c.estado,
         'congelada', v_c.congelado is not null,
         'condicion_iva', coalesce(v_doc ->> 'condicion_iva', 'responsable_inscripto'),
         'precios_con_iva', coalesce((v_doc ->> 'precios_con_iva')::boolean, false),
         'dragon', jsonb_build_object(
           'precio_con_iva_ri', coalesce(k.dragon_precio_con_iva_ri, false),
           'precio_con_iva_otros', coalesce(k.dragon_precio_con_iva_otros, false)));
end $$;

-- ---------------------------------------------------------------------
-- 10) ESTADOS
-- ---------------------------------------------------------------------
create or replace function ventas._pendientes_alta(p_id uuid)
returns integer language sql stable security definer
set search_path = ventas, public as $$
  select count(*)::int from ventas.cotizacion_renglones
  where id_cotizacion = p_id and activo and a_desarrollar and id_producto is null
$$;

create or replace function ventas.registrar_envio(p_id uuid, p_canal text, p_destino text default null)
returns text language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_c       ventas.cotizaciones%rowtype;
  v_doc     jsonb;
begin
  if p_canal not in ('mail', 'whatsapp', 'manual') then
    raise exception 'Canal de envío desconocido.';
  end if;
  select * into v_c from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'La cotización no existe.';
  end if;

  if v_c.estado = 'borrador' then
    v_doc := ventas._armar_documento(p_id);
    if jsonb_array_length(v_doc -> 'renglones') = 0 then
      raise exception 'La cotización no tiene renglones.';
    end if;
    update ventas.cotizaciones set
      estado = 'enviada',
      congelado = v_doc || jsonb_build_object('congelado_en', now()),
      enviada_en = now(), enviada_por = p_canal, enviada_a = nullif(trim(p_destino), ''),
      actualizado_en = now()
    where id_cotizacion = p_id;
    return 'enviada';
  end if;

  if v_c.estado in ('enviada', 'vencida', 'aprobada', 'esperando_alta') then
    update ventas.cotizaciones set
      enviada_en = now(), enviada_por = p_canal, enviada_a = nullif(trim(p_destino), ''),
      actualizado_en = now()
    where id_cotizacion = p_id;
    return v_c.estado;
  end if;

  raise exception 'Una cotización % no se vuelve a enviar.', v_c.estado;
end $$;

-- Aprobada con renglones a desarrollar sin código → esperando_alta.
create or replace function ventas.cambiar_estado(p_id uuid, p_estado text, p_motivo text default null)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_estado  text;
begin
  select estado into v_estado from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'La cotización no existe.';
  end if;

  if p_estado in ('aprobada', 'rechazada') and v_estado in ('enviada', 'vencida') then
    update ventas.cotizaciones set
      estado = case when p_estado = 'aprobada' and ventas._pendientes_alta(p_id) > 0
                    then 'esperando_alta' else p_estado end,
      respondida_en = now(),
      motivo_rechazo = case when p_estado = 'rechazada' then nullif(trim(p_motivo), '') end,
      actualizado_en = now()
    where id_cotizacion = p_id;
  elsif p_estado = 'enviada' and v_estado in ('aprobada', 'esperando_alta', 'rechazada') then
    update ventas.cotizaciones set estado = 'enviada', respondida_en = null, motivo_rechazo = null,
      actualizado_en = now()
    where id_cotizacion = p_id;
  else
    raise exception 'No se puede pasar de % a %.', v_estado, p_estado;
  end if;
end $$;

-- Pasa esperando_alta → aprobada cuando ya no falta ningún código.
create or replace function ventas._revisar_altas(p_id uuid)
returns void language sql security definer
set search_path = ventas, public as $$
  update ventas.cotizaciones set estado = 'aprobada', actualizado_en = now()
  where id_cotizacion = p_id and estado = 'esperando_alta' and ventas._pendientes_alta(p_id) = 0
$$;

create or replace function ventas.marcar_pedido_generado(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_c       ventas.cotizaciones%rowtype;
  v_falta   text;
begin
  select * into v_c from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'La cotización no existe.';
  end if;
  select string_agg(format('renglón %s (%s)', orden, descripcion), ', ' order by orden) into v_falta
  from ventas.cotizacion_renglones
  where id_cotizacion = p_id and activo and a_desarrollar and id_producto is null;
  if v_falta is not null then
    raise exception 'Faltan códigos: %. Pedí el alta o asigná el código antes de generar el pedido.', v_falta;
  end if;
  if v_c.estado not in ('aprobada', 'pedido_generado') then
    raise exception 'El pedido se genera solo con la cotización Aprobada.';
  end if;
  if v_c.estado = 'aprobada' then
    update ventas.cotizaciones set estado = 'pedido_generado', pedido_generado_en = now(),
      actualizado_en = now()
    where id_cotizacion = p_id;
  end if;
  return ventas.documento(p_id);
end $$;

-- Automáticos: código desde la muestra terminada, esperando_alta → aprobada,
-- convertidas y vencidas.
create or replace function ventas.actualizar_estados()
returns jsonb language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  v_hoy    date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_conv   integer;
  v_venc   integer;
  v_codigo integer;
  v_alta   integer;
begin
  -- Código del renglón a desarrollar: el que generó su muestra, recién
  -- cuando la muestra terminó (etapa 3 cerrada).
  update ventas.cotizacion_renglones r set
    id_producto = m.id_producto_generado,
    codigo_nv = p.codigo_nv,
    codigo_asignado_en = now(),
    codigo_asignado_origen = 'muestra',
    actualizado_en = now()
  from produccion.muestras m
  join produccion.productos p on p.id_producto = m.id_producto_generado
  where r.id_muestra = m.id_muestra and r.activo and r.a_desarrollar and r.id_producto is null
    and m.activo and m.estado = 'terminada' and m.id_producto_generado is not null;
  get diagnostics v_codigo = row_count;

  update ventas.cotizaciones c set estado = 'aprobada', actualizado_en = now()
  where c.activo and c.estado = 'esperando_alta' and ventas._pendientes_alta(c.id_cotizacion) = 0;
  get diagnostics v_alta = row_count;

  -- Convertida: un pedido importado cuyas observaciones traen COT-xxxx.
  with menciones as (
    select p.id_empresa, p.id_pedido, p.base, p.nro_pedido, p.importado_en,
           (m[1])::int as numero
    from produccion.pedidos p,
         lateral regexp_matches(p.observaciones, 'COT-0*([0-9]{1,9})(?![0-9])', 'gi') m
    where p.observaciones ilike '%COT-%'
  ), primero as (
    select distinct on (id_empresa, numero) *
    from menciones order by id_empresa, numero, importado_en, nro_pedido
  )
  update ventas.cotizaciones c set
    estado = 'convertida', convertida_en = now(),
    id_pedido = pr.id_pedido, pedido_base = pr.base, pedido_nro = pr.nro_pedido,
    actualizado_en = now()
  from primero pr
  where pr.id_empresa = c.id_empresa and pr.numero = c.numero
    and c.activo and c.estado in ('enviada', 'aprobada', 'esperando_alta', 'vencida', 'pedido_generado');
  get diagnostics v_conv = row_count;

  -- Vencida: enviada sin respuesta y pasada la fecha de validez.
  update ventas.cotizaciones set estado = 'vencida', actualizado_en = now()
  where activo and estado = 'enviada' and valida_hasta < v_hoy;
  get diagnostics v_venc = row_count;

  return jsonb_build_object('convertidas', v_conv, 'vencidas', v_venc,
                            'codigos_asignados', v_codigo, 'altas_completas', v_alta);
end $$;

-- ---------------------------------------------------------------------
-- 11) ALTA DE CÓDIGO (muestra de Producción, firmada con usuario + PIN)
-- ---------------------------------------------------------------------
create or replace function ventas.firmantes()
returns table (id_usuario uuid, nombre text, tiene_pin boolean)
language sql stable security definer
set search_path = ventas, public as $$
  select f.* from produccion.firmantes_externo() f where ventas.puede_leer()
$$;

-- Paso 1 de la firma (mismas reglas que en Producción).
create or replace function ventas.verificar_firma(p_id_usuario uuid, p_pin text)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
begin
  if not ventas.puede_editar() then
    return jsonb_build_object('ok', false, 'error', 'No tenés permiso para editar en Ventas.');
  end if;
  return produccion.verificar_firma_externa(p_id_usuario, p_pin, 'ventas: alta de código');
end $$;

-- Estado de cada renglón a desarrollar (muestra, etapa, responsable).
create or replace function ventas.altas_de_cotizacion(p_id uuid)
returns table (id_renglon uuid, orden integer, descripcion text, codigo_nv text,
               codigo_asignado_origen text, codigo_asignado_en timestamptz,
               id_muestra uuid, muestra_codigo text, muestra_estado text, muestra_etapa smallint,
               responsable text, alta_solicitada_en timestamptz, dias integer)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  select r.id_renglon, r.orden, r.descripcion, r.codigo_nv, r.codigo_asignado_origen, r.codigo_asignado_en,
         r.id_muestra, r.muestra_codigo,
         case when m.id_muestra is null then null when not m.activo then 'anulada' else m.estado end,
         case when m.activo and m.estado = 'en_curso' then produccion._etapa_actual_muestra(m.id_muestra) end,
         case when m.activo and m.estado = 'en_curso' then
           (select u.nombre from public.usuarios u
            where u.id_usuario = produccion._responsable_etapa(m.id_empresa, produccion._etapa_actual_muestra(m.id_muestra))) end,
         r.alta_solicitada_en,
         ((now() at time zone 'America/Argentina/Buenos_Aires')::date
          - (coalesce(r.alta_solicitada_en, c.respondida_en, c.creado_en) at time zone 'America/Argentina/Buenos_Aires')::date)::int
  from ventas.cotizacion_renglones r
  join ventas.cotizaciones c on c.id_cotizacion = r.id_cotizacion
  left join produccion.muestras m on m.id_muestra = r.id_muestra
  where ventas.puede_leer() and c.id_empresa = public.usuario_empresa_id()
    and r.id_cotizacion = p_id and r.activo and r.a_desarrollar
  order by r.orden
$$;

create or replace function ventas.solicitar_alta_codigo(
  p_id_renglon uuid, p_aplicacion text, p_firma_usuario uuid, p_firma_pin text)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  r         ventas.cotizacion_renglones%rowtype;
  c         ventas.cotizaciones%rowtype;
  v_m       record;
  v_obs     text;
  v_estado  text;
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

  perform produccion._validar_firma(p_firma_usuario, p_firma_pin, format('alta de código desde %s', c.codigo));

  v_obs := concat_ws(E'\n',
    format('Pedido desde la cotización %s (aprobada). Cliente pide %s u.', c.codigo, rtrim(to_char(r.cantidad, 'FM999999990.##'), '.')),
    r.descripcion,
    case when r.codigo_base is not null then
      format('Basado en %s. Cambia: %s.', r.codigo_base,
             coalesce(nullif(array_to_string(r.cambios, ', '), ''), 'nada (revisar)')) end,
    concat_ws(' · ',
      case when r.carrera is not null then format('Carrera %s mm', r.carrera) end,
      case when r.largo is not null then format('Largo %s mm', r.largo) end,
      case when r.fuerza_n is not null then format('%s N', r.fuerza_n) end,
      case when r.terminal_carter is not null or r.terminal_vastago is not null then
        format('Terminales %s / %s', coalesce(r.terminal_carter, '—'), coalesce(r.terminal_vastago, '—')) end),
    case when r.observaciones_tecnicas is not null then 'Observaciones técnicas: ' || r.observaciones_tecnicas end);

  select * into v_m from produccion.muestra_desde_ventas(
    c.id_cliente, r.id_producto_base, c.codigo, p_aplicacion, v_obs,
    r.carrera, r.largo, r.fuerza_n, r.id_terminal_carter, r.id_terminal_vastago, r.observaciones_tecnicas);

  update ventas.cotizacion_renglones set
    id_muestra = v_m.id_muestra,
    muestra_codigo = v_m.codigo,
    alta_solicitada_en = now(),
    alta_solicitada_por = produccion.firmante_actual(),
    actualizado_en = now()
  where id_renglon = r.id_renglon;

  return jsonb_build_object('muestra', v_m.codigo, 'seguimiento', v_m.seguimiento);
end $$;

-- Código asignado a mano desde el catálogo (sin muestra, o si la muestra no
-- sirvió). No acepta códigos en desarrollo.
create or replace function ventas.asignar_codigo_renglon(p_id_renglon uuid, p_id_producto uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  r         ventas.cotizacion_renglones%rowtype;
  v_estado  text;
  v_prod    record;
  v_dev     text;
begin
  select * into r from ventas.cotizacion_renglones
  where id_renglon = p_id_renglon and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'El renglón no existe.';
  end if;
  select estado into v_estado from ventas.cotizaciones where id_cotizacion = r.id_cotizacion and activo;
  if v_estado not in ('aprobada', 'esperando_alta') then
    raise exception 'El código se asigna con la cotización aprobada.';
  end if;
  if not r.a_desarrollar then
    raise exception 'Este renglón no es "a desarrollar".';
  end if;
  select p.id_producto, p.codigo_nv into v_prod from produccion.productos p
  where p.id_producto = p_id_producto and p.id_empresa = v_empresa and p.activo;
  if not found then
    raise exception 'El código no está en el catálogo.';
  end if;
  select d.texto into v_dev from produccion.producto_en_desarrollo(v_prod.id_producto) d;
  if v_dev is not null then
    raise exception '% — todavía no se puede usar.', v_dev;
  end if;

  update ventas.cotizacion_renglones set
    id_producto = v_prod.id_producto, codigo_nv = v_prod.codigo_nv,
    codigo_asignado_en = now(), codigo_asignado_origen = 'manual', actualizado_en = now()
  where id_renglon = r.id_renglon;
  perform ventas._revisar_altas(r.id_cotizacion);
end $$;

-- ---------------------------------------------------------------------
-- 12) SEGUIMIENTO: avisos, ficha del cliente, tasa de aprobación
-- ---------------------------------------------------------------------
create table ventas.avisos_enviados (
  id_aviso    uuid primary key default gen_random_uuid(),
  id_empresa  uuid not null references public.empresas(id_empresa),
  tipo        text not null check (tipo in ('vence', 'aprobada_sin_pedido', 'alta_demorada')),
  id_registro uuid not null,
  enviado_en  timestamptz not null default now(),
  unique (tipo, id_registro)
);
comment on table ventas.avisos_enviados is
  'Avisos de seguimiento ya mandados (cada uno sale una sola vez). Lo escribe ventas.tomar_avisos().';
alter table ventas.avisos_enviados enable row level security;
create policy avisos_lectura on ventas.avisos_enviados for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));

-- Avisos que tocan hoy (y los marca como mandados). Solo para el cron
-- (service_role): a quien preparó la cotización.
create or replace function ventas.tomar_avisos()
returns table (tipo text, id_empresa uuid, id_cotizacion uuid, cotizacion text, cliente text,
               detalle text, id_usuario uuid, nombre text, email text, telegram_chat_id text)
language plpgsql security definer
set search_path = ventas, public as $$
#variable_conflict use_column
declare
  v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  perform ventas.actualizar_estados();
  return query
  with candidatos as (
    -- Enviada que vence mañana (u hoy, si el cron no corrió) sin respuesta.
    select 'vence'::text as tipo, c.id_empresa, c.id_cotizacion, c.id_cotizacion as id_registro,
           format('vence el %s y el cliente todavía no respondió', to_char(c.valida_hasta, 'DD/MM/YYYY')) as detalle,
           c.id_preparo
    from ventas.cotizaciones c
    where c.activo and not c.es_prueba and c.estado = 'enviada'
      and c.valida_hasta between v_hoy and v_hoy + 1
    union all
    -- Aprobada hace más de 2 días sin pedido generado.
    select 'aprobada_sin_pedido', c.id_empresa, c.id_cotizacion, c.id_cotizacion,
           format('aprobada el %s y todavía sin pedido para el Dragon',
                  to_char(c.respondida_en at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY')),
           c.id_preparo
    from ventas.cotizaciones c
    where c.activo and not c.es_prueba and c.estado = 'aprobada'
      and c.respondida_en < now() - interval '2 days'
    union all
    -- Renglón esperando alta de código hace más de 5 días.
    select 'alta_demorada', c.id_empresa, c.id_cotizacion, r.id_renglon,
           format('renglón %s (%s) esperando alta de código desde el %s%s', r.orden, r.descripcion,
                  to_char(coalesce(r.alta_solicitada_en, c.respondida_en) at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY'),
                  case when r.muestra_codigo is not null then ' · muestra ' || r.muestra_codigo
                       else ' · todavía no se pidió el alta' end),
           c.id_preparo
    from ventas.cotizacion_renglones r
    join ventas.cotizaciones c on c.id_cotizacion = r.id_cotizacion
    where c.activo and not c.es_prueba and c.estado = 'esperando_alta'
      and r.activo and r.a_desarrollar and r.id_producto is null
      and coalesce(r.alta_solicitada_en, c.respondida_en) < now() - interval '5 days'
  ), nuevos as (
    insert into ventas.avisos_enviados (id_empresa, tipo, id_registro)
    select k.id_empresa, k.tipo, k.id_registro from candidatos k
    on conflict (tipo, id_registro) do nothing
    returning avisos_enviados.tipo, avisos_enviados.id_registro
  )
  select k.tipo, k.id_empresa, k.id_cotizacion, c.codigo, c.cliente_razon_social, k.detalle,
         u.id_usuario, u.nombre, u.email, nullif(btrim(coalesce(u.telegram_chat_id, '')), '')
  from candidatos k
  join nuevos n on n.tipo = k.tipo and n.id_registro = k.id_registro
  join ventas.cotizaciones c on c.id_cotizacion = k.id_cotizacion
  left join public.usuarios u on u.id_usuario = k.id_preparo and u.estado = 'activo';
end $$;

-- Ficha comercial: cotizaciones, pedidos vinculados y último precio por código.
create or replace function ventas.ficha_cliente(p_id_cliente uuid)
returns jsonb language sql stable security definer
set search_path = ventas, produccion, public as $$
  select jsonb_build_object(
    'cliente', jsonb_build_object('id', c.id_cliente, 'codigo', c.codigo_gestion, 'razon_social', c.razon_social,
                                  'ciudad', c.ciudad, 'lista_precio', c.lista_precio, 'cuit', c.cuit),
    'cotizaciones', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', l.id_cotizacion, 'codigo', l.codigo, 'fecha', l.fecha, 'estado', l.estado,
               'total', l.total, 'es_prueba', l.es_prueba, 'pedido_nro', l.pedido_nro,
               'condicion_iva', l.condicion_iva, 'preparo', l.preparo_nombre)
             order by l.numero desc)
      from ventas.cotizaciones_lista l where l.id_cliente = c.id_cliente), '[]'::jsonb),
    'pedidos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'cotizacion', q.codigo, 'id_cotizacion', q.id_cotizacion, 'base', p.base,
               'nro_pedido', p.nro_pedido, 'fecha_entrega', p.fecha_entrega, 'codigo_nv', p.codigo_nv,
               'cantidad', p.cantidad_pedida, 'pendiente', p.pendiente)
             order by p.importado_en desc, p.nro_pedido, p.codigo_nv)
      from ventas.cotizaciones q
      join produccion.pedidos pp on pp.id_pedido = q.id_pedido
      join produccion.pedidos p on p.id_empresa = pp.id_empresa and p.base = pp.base and p.nro_pedido = pp.nro_pedido
      where q.id_cliente = c.id_cliente and q.activo), '[]'::jsonb),
    'precios', coalesce((
      select jsonb_agg(x order by x ->> 'codigo_nv') from (
        select distinct on (r.codigo_nv) jsonb_build_object(
                 'codigo_nv', r.codigo_nv, 'descripcion', r.descripcion,
                 'precio_unitario', r.precio_unitario, 'precio_final', r.precio_final,
                 'fecha', q.fecha, 'cotizacion', q.codigo, 'id_cotizacion', q.id_cotizacion,
                 'estado', q.estado) as x
        from ventas.cotizacion_renglones r
        join ventas.cotizaciones q on q.id_cotizacion = r.id_cotizacion
        where q.id_cliente = c.id_cliente and q.activo and r.activo and not q.es_prueba and r.codigo_nv is not null
        order by r.codigo_nv, q.fecha desc, q.numero desc) s), '[]'::jsonb)
  )
  from public.clientes c
  where ventas.puede_leer() and c.id_cliente = p_id_cliente and c.id_empresa = public.usuario_empresa_id()
$$;

-- Tasa de aprobación: de las enviadas por primera vez en el período, cuántas
-- se aprobaron (aprobada, esperando alta, pedido generado o convertida).
create or replace function ventas.tasa_aprobacion(p_desde date, p_hasta date)
returns table (enviadas integer, aprobadas integer)
language sql stable security definer
set search_path = ventas, public as $$
  select count(*)::int,
         count(*) filter (where estado in ('aprobada', 'esperando_alta', 'pedido_generado', 'convertida'))::int
  from ventas.cotizaciones
  where ventas.puede_leer() and id_empresa = public.usuario_empresa_id()
    and activo and not es_prueba and congelado is not null
    and ((congelado ->> 'congelado_en')::timestamptz at time zone 'America/Argentina/Buenos_Aires')::date
        between p_desde and p_hasta
$$;

-- Clientes para la ficha comercial (los que tienen cotizaciones primero).
create or replace function ventas.clientes_comerciales(p_texto text, p_limite integer default 50)
returns table (id_cliente uuid, codigo text, razon_social text, ciudad text, cotizaciones integer,
               ultima date)
language sql stable security definer
set search_path = ventas, public as $$
  select c.id_cliente, c.codigo_gestion, c.razon_social, c.ciudad,
         count(q.id_cotizacion)::int, max(q.fecha)
  from public.clientes c
  left join ventas.cotizaciones q on q.id_cliente = c.id_cliente and q.activo
  where ventas.puede_leer() and c.id_empresa = public.usuario_empresa_id() and c.activo
    and c.codigo_gestion is not null
    and (coalesce(trim(p_texto), '') = ''
         or c.codigo_gestion ilike trim(p_texto) || '%'
         or extensions.unaccent(c.razon_social) ilike '%' || extensions.unaccent(trim(p_texto)) || '%')
  group by c.id_cliente
  having coalesce(trim(p_texto), '') <> '' or count(q.id_cotizacion) > 0
  order by max(q.fecha) desc nulls last, c.razon_social
  limit least(greatest(p_limite, 1), 200)
$$;

-- ---------------------------------------------------------------------
-- 13) CONFIGURACIÓN (campos nuevos)
-- ---------------------------------------------------------------------
create or replace function ventas.guardar_configuracion(p jsonb)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  k text;
begin
  foreach k in array array['forma_pago','texto_precios','texto_precios_con_iva','banco','titular','cuenta','cbu','alias',
                           'empresa_direccion','empresa_ciudad','empresa_telefono','empresa_whatsapp',
                           'empresa_email','empresa_web','validez_dias','plazo_entrega_dias','iva_pct'] loop
    if nullif(trim(p ->> k), '') is null then
      raise exception 'Falta completar: %.', replace(k, '_', ' ');
    end if;
  end loop;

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
-- 14) PERMISOS
-- ---------------------------------------------------------------------
grant select on ventas.clientes_condicion_iva, ventas.avisos_enviados to authenticated;

revoke execute on all functions in schema ventas from public, anon, authenticated;
grant execute on function
  ventas.puede_leer(), ventas.puede_editar(),
  ventas.buscar_clientes(text, integer), ventas.buscar_productos(text, integer),
  ventas.ultimos_precios(uuid, text[], uuid),
  ventas.guardar_cotizacion(jsonb), ventas.documento(uuid),
  ventas.registrar_envio(uuid, text, text), ventas.cambiar_estado(uuid, text, text),
  ventas.marcar_pedido_generado(uuid), ventas.marcar_prueba(uuid, boolean),
  ventas.dar_de_baja(uuid), ventas.actualizar_estados(),
  ventas.historial_cotizacion(uuid), ventas.guardar_configuracion(jsonb),
  ventas.condicion_iva_cliente(uuid),
  ventas.sugerencias_cliente(uuid), ventas.precios_lista(uuid, text[]),
  ventas.terminales(), ventas.ficha_producto(uuid),
  ventas.buscar_por_medidas(numeric, numeric, numeric, uuid, uuid),
  ventas.firmantes(), ventas.verificar_firma(uuid, text),
  ventas.altas_de_cotizacion(uuid), ventas.solicitar_alta_codigo(uuid, text, uuid, text),
  ventas.asignar_codigo_renglon(uuid, uuid),
  ventas.ficha_cliente(uuid), ventas.tasa_aprobacion(date, date),
  ventas.clientes_comerciales(text, integer)
  to authenticated;
grant usage on schema ventas to service_role;
grant execute on function ventas.tomar_avisos() to service_role;
