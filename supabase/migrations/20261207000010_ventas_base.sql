-- =====================================================================
-- 001 · Ventas — Esquema base, configuración y Cotizador
-- Esquema propio "ventas", en el mismo Supabase que Gestión (public),
-- Producción (produccion) y Finanzas (finanzas).
-- De public y produccion SOLO se lee (clientes, catálogo, pedidos).
-- Toda escritura pasa por funciones SECURITY DEFINER. Sin policies de
-- escritura. Baja lógica (activo = false), nunca DELETE.
-- =====================================================================

create schema if not exists ventas;
comment on schema ventas is
  'Sistema de Ventas de NV Resortes (cotizador, y más adelante seguimiento comercial). Lee clientes (public) y catálogo/pedidos (produccion); nunca escribe ahí.';

-- ---------------------------------------------------------------------
-- 1) ACCESO: todo usuario activo de la empresa (mismo criterio que
--    public.apps.acceso = 'todos'). Si más adelante hace falta una tabla
--    ventas.accesos, solo cambian estas dos funciones.
-- ---------------------------------------------------------------------
create or replace function ventas.puede_leer()
returns boolean language sql stable security definer
set search_path = ventas, public as $$
  select exists (select 1 from public.usuarios u
                 where u.id_usuario = auth.uid() and u.estado = 'activo')
$$;

create or replace function ventas.puede_editar()
returns boolean language sql stable security definer
set search_path = ventas, public as $$
  select ventas.puede_leer()
$$;

-- ---------------------------------------------------------------------
-- 2) HISTORIAL (mismo criterio que produccion.historial: lo llenan
--    triggers, guarda solo lo que cambió, quién y cuándo)
-- ---------------------------------------------------------------------
create table ventas.historial (
  id_historial uuid primary key default gen_random_uuid(),
  id_empresa   uuid not null references public.empresas(id_empresa),
  tabla        text not null,
  id_registro  uuid not null,
  accion       text not null,
  antes        jsonb,
  despues      jsonb,
  id_usuario   uuid,
  fecha        timestamptz not null default now()
);
create index historial_registro_idx on ventas.historial (id_registro, fecha);
comment on table ventas.historial is
  'Historial de cambios de Ventas. Lo llenan los triggers; no se escribe a mano. id_usuario null = proceso automático (vencidas / convertidas).';

create or replace function ventas.tg_historial()
returns trigger language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_col     text := tg_argv[0];
  v_new     jsonb := to_jsonb(new);
  v_old     jsonb;
  v_antes   jsonb := '{}'::jsonb;
  v_despues jsonb := '{}'::jsonb;
  v_accion  text;
  v_ignorar text[] := array['actualizado_en', 'id_empresa', 'congelado'];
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

-- ---------------------------------------------------------------------
-- 3) CONFIGURACIÓN (una fila por empresa; todo editable desde la app)
-- ---------------------------------------------------------------------
create table ventas.configuracion (
  id_configuracion   uuid primary key default gen_random_uuid(),
  id_empresa         uuid not null unique references public.empresas(id_empresa),
  validez_dias       integer not null default 5   check (validez_dias between 0 and 365),
  plazo_entrega_dias integer not null default 15  check (plazo_entrega_dias between 0 and 365),
  forma_pago         text not null default 'Transferencia bancaria previo al despacho de la mercadería.',
  iva_pct            numeric(5,2) not null default 21 check (iva_pct between 0 and 100),
  texto_precios      text not null default 'Precios en pesos, más IVA.',
  banco              text not null default 'Banco Credicoop',
  titular            text not null default 'NV Resortes SRL',
  cuenta             text not null default 'Cta. Cte. $ 191-344-012297/2',
  cbu                text not null default '1910344455034401229728',
  alias              text not null default 'RESORTESAGAS.NV',
  empresa_direccion  text not null default 'Camilo Aldao 3451',
  empresa_ciudad     text not null default 'Rosario, Santa Fe',
  empresa_telefono   text not null default '(0341) 4430908',
  empresa_whatsapp   text not null default '341 366-3927',
  empresa_email      text not null default 'ventas@resortesnv.com.ar',
  empresa_web        text not null default 'resortesnv.com.ar',
  actualizado_en     timestamptz not null default now(),
  actualizado_por    uuid references public.usuarios(id_usuario)
);
comment on table ventas.configuracion is
  'Valores por defecto de las cotizaciones y datos que salen en el PDF. Una cotización nueva copia estos valores; después se editan en la cotización.';

create trigger configuracion_historial after insert or update on ventas.configuracion
  for each row execute function ventas.tg_historial('id_configuracion');

insert into ventas.configuracion (id_empresa)
select id_empresa from public.empresas where nombre_empresa = 'NV RESORTES';

-- ---------------------------------------------------------------------
-- 4) COTIZACIONES
-- ---------------------------------------------------------------------
create table ventas.cotizaciones (
  id_cotizacion        uuid primary key default gen_random_uuid(),
  id_empresa           uuid not null references public.empresas(id_empresa),
  numero               integer not null,
  codigo               text generated always as ('COT-' || lpad(numero::text, 4, '0')) stored,
  estado               text not null default 'borrador'
                       check (estado in ('borrador','enviada','aprobada','rechazada','vencida','pedido_generado','convertida')),
  -- Cliente (public.clientes, del Dragonfish). Se copia código y razón social.
  id_cliente           uuid not null references public.clientes(id_cliente),
  cliente_codigo       text not null,
  cliente_razon_social text not null,
  atencion             text,
  contacto_email       text,
  contacto_telefono    text,
  -- Condiciones (se precargan de configuracion, editables)
  fecha                date not null,
  validez_dias         integer not null check (validez_dias between 0 and 365),
  valida_hasta         date generated always as (fecha + validez_dias) stored,
  plazo_entrega_dias   integer not null check (plazo_entrega_dias between 0 and 365),
  fecha_entrega        date not null,
  forma_pago           text not null,
  texto_precios        text not null,
  observaciones        text,
  descuento_pct        numeric(5,2) not null default 0 check (descuento_pct between 0 and 100),
  iva_pct              numeric(5,2) not null check (iva_pct between 0 and 100),
  -- Quién la preparó
  id_preparo           uuid not null references public.usuarios(id_usuario),
  preparo_nombre       text not null,
  -- Copia congelada de lo enviado (cabecera, renglones, totales y datos
  -- de la empresa). Se escribe al salir de borrador y no cambia más.
  congelado            jsonb,
  -- Envíos y estados
  enviada_en           timestamptz,
  enviada_por          text,           -- 'mail' | 'whatsapp' | 'manual'
  enviada_a            text,
  respondida_en        timestamptz,    -- aprobada / rechazada
  motivo_rechazo       text,
  pedido_generado_en   timestamptz,
  convertida_en        timestamptz,
  -- Pedido del Dragon que la convirtió (produccion.pedidos)
  id_pedido            uuid,
  pedido_base          text,
  pedido_nro           text,
  es_prueba            boolean not null default false,
  activo               boolean not null default true,
  creado_en            timestamptz not null default now(),
  actualizado_en       timestamptz not null default now(),
  unique (id_empresa, numero),
  check (fecha_entrega >= fecha)
);
comment on table ventas.cotizaciones is
  'Cotizaciones (COT-0001…). Solo en borrador se editan; al salir de borrador queda la copia congelada en "congelado".';
create index cotizaciones_cliente_idx on ventas.cotizaciones (id_empresa, id_cliente);
create index cotizaciones_estado_idx  on ventas.cotizaciones (id_empresa, estado);

create trigger cotizaciones_historial after insert or update on ventas.cotizaciones
  for each row execute function ventas.tg_historial('id_cotizacion');

create table ventas.cotizacion_renglones (
  id_renglon      uuid primary key default gen_random_uuid(),
  id_empresa      uuid not null references public.empresas(id_empresa),
  id_cotizacion   uuid not null references ventas.cotizaciones(id_cotizacion),
  orden           integer not null,
  -- Código NV del catálogo (produccion.productos). Puede ser null: renglón
  -- "a desarrollar" (producto sin código todavía; pantallas en el paso 2).
  id_producto     uuid,
  codigo_nv       text,
  a_desarrollar   boolean not null default false,
  descripcion     text not null,
  carrera         numeric,
  largo           numeric,
  cantidad        numeric(12,2) not null check (cantidad > 0),
  precio_unitario numeric(14,2) not null check (precio_unitario >= 0),
  subtotal        numeric(16,2) generated always as (round(cantidad * precio_unitario, 2)) stored,
  activo          boolean not null default true,
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now(),
  check (codigo_nv is not null or a_desarrollar)
);
create index renglones_cotizacion_idx on ventas.cotizacion_renglones (id_cotizacion) where activo;
create index renglones_codigo_idx on ventas.cotizacion_renglones (id_empresa, codigo_nv) where activo;

create trigger renglones_historial after insert or update on ventas.cotizacion_renglones
  for each row execute function ventas.tg_historial('id_renglon');

-- ---------------------------------------------------------------------
-- 5) TOTALES (los cálculos viven en la base)
-- ---------------------------------------------------------------------
create or replace view ventas.cotizaciones_totales
with (security_invoker = true) as
with s as (
  select c.id_cotizacion,
         coalesce(sum(r.subtotal), 0)::numeric(16,2) as subtotal,
         count(r.id_renglon)::int as renglones
  from ventas.cotizaciones c
  left join ventas.cotizacion_renglones r on r.id_cotizacion = c.id_cotizacion and r.activo
  group by c.id_cotizacion
), d as (
  select c.id_cotizacion, s.subtotal, s.renglones,
         round(s.subtotal * c.descuento_pct / 100, 2) as descuento,
         c.iva_pct
  from ventas.cotizaciones c join s using (id_cotizacion)
)
select id_cotizacion, renglones, subtotal, descuento,
       (subtotal - descuento) as neto,
       round((subtotal - descuento) * iva_pct / 100, 2) as iva,
       (subtotal - descuento) + round((subtotal - descuento) * iva_pct / 100, 2) as total
from d;

-- Lista: cabecera + totales. Si ya salió de borrador, los totales salen
-- de la copia congelada (lo que se le mandó al cliente).
create or replace view ventas.cotizaciones_lista
with (security_invoker = true) as
select c.id_cotizacion, c.id_empresa, c.numero, c.codigo, c.estado,
       c.id_cliente, c.cliente_codigo, c.cliente_razon_social, c.atencion,
       c.contacto_email, c.fecha, c.valida_hasta, c.fecha_entrega,
       c.preparo_nombre, c.es_prueba, c.enviada_en, c.pedido_nro,
       c.creado_en, c.actualizado_en,
       t.renglones,
       coalesce((c.congelado #>> '{totales,total}')::numeric, t.total) as total
from ventas.cotizaciones c
join ventas.cotizaciones_totales t using (id_cotizacion)
where c.activo;

-- ---------------------------------------------------------------------
-- 6) SEGURIDAD: lectura por RLS, escritura solo por funciones
-- ---------------------------------------------------------------------
alter table ventas.historial            enable row level security;
alter table ventas.configuracion        enable row level security;
alter table ventas.cotizaciones         enable row level security;
alter table ventas.cotizacion_renglones enable row level security;

create policy historial_lectura on ventas.historial for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
create policy configuracion_lectura on ventas.configuracion for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
create policy cotizaciones_lectura on ventas.cotizaciones for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
create policy renglones_lectura on ventas.cotizacion_renglones for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));

grant usage  on schema ventas to authenticated;
grant select on all tables in schema ventas to authenticated;
