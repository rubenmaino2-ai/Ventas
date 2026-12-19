-- =====================================================================
-- Pedidos recibidos, etapa 1 (PED-0001…)
-- Lo que manda el cliente (chat de WhatsApp, mail, PDF de la OC, Excel,
-- fotos) se sube, una IA lo lee y PROPONE el pedido, y acá —con reglas
-- fijas— se valida contra la base (catálogo, historial, OC ya cargadas)
-- con semáforo. Una persona controla y recién ahí sale el CSV para el
-- Dragon (mismo formato 00PEDIDO que el cotizador).
--
-- Regla de oro: la IA solo extrae, nunca decide. Todo lo que dice si un
-- renglón está bien (existe el código, coincide la fuerza, la OC ya está)
-- vive en estas funciones.
--
-- De public y produccion solo se lee. Toda escritura por funciones
-- SECURITY DEFINER. Baja lógica, nunca DELETE.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0) CONFIGURACIÓN Y NUMERACIÓN
-- ---------------------------------------------------------------------
alter table ventas.configuracion
  add column dragon_obs_max integer check (dragon_obs_max is null or dragon_obs_max between 10 and 5000);
comment on column ventas.configuracion.dragon_obs_max is
  'Largo máximo de la observación que acepta el Dragon en el CSV de pedidos (null = sin límite conocido). Si se pasa, se corta priorizando PED, OC y cambios, y se avisa.';

alter table ventas.numeracion add column ultimo_pedido integer not null default 0;
comment on column ventas.numeracion.ultimo_pedido is 'Último número de pedido recibido (PED-) dado por empresa. No se reutiliza.';

-- ---------------------------------------------------------------------
-- 1) NORMALIZADORES (puros)
-- ---------------------------------------------------------------------
-- Código: mayúsculas, sin espacios, guiones, puntos ni barras.
create or replace function ventas._norm_codigo(p text)
returns text language sql immutable as $$
  select nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '')
$$;

-- Teléfono: los últimos 10 dígitos (sin 54, 9 ni 0 adelante, sin 15).
create or replace function ventas._norm_telefono(p text)
returns text language sql immutable as $$
  select case when length(d) >= 8 then right(d, 10) end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

create or replace function ventas._norm_email(p text)
returns text language sql immutable as $$
  select case when btrim(coalesce(p, '')) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then lower(btrim(p)) end
$$;

create or replace function ventas._norm_cuit(p text)
returns text language sql immutable as $$
  select case when length(d) = 11 then d end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

-- Nombre de contacto de WhatsApp: minúsculas, sin tildes ni signos.
create or replace function ventas._norm_texto(p text)
returns text language sql stable
set search_path = ventas, public as $$
  select nullif(btrim(regexp_replace(lower(extensions.unaccent(coalesce(p, ''))), '[^a-z0-9]+', ' ', 'g')), '')
$$;

-- Razón social sin forma jurídica: "Vassalli Fabril S.A." = "Vassalli
-- Fabril Sociedad Anónima" = "vassalli fabril".
create or replace function ventas._norm_razon(p text)
returns text language sql stable
set search_path = ventas, public as $$
  select nullif(btrim(regexp_replace(
           regexp_replace(
             regexp_replace(lower(extensions.unaccent(coalesce(p, ''))),
               '(^|\s)(s\.?\s?a\.?\s?i\.?\s?c\.?|s\.?\s?r\.?\s?l\.?|s\.?\s?a\.?\s?s\.?|s\.?\s?a\.?|s\.?\s?h\.?)(?=\s|$)', ' ', 'g'),
             '[^a-z0-9]+', ' ', 'g'),
           '(^| )(sociedad|anonima|de|responsabilidad|limitada|en|comandita|por|acciones|y|cia|sa|srl|sas|saic|sacif|sh)(?= |$)', ' ', 'g')), '')
$$;

-- Número para textos: 1000 → "1000", 12.5 → "12,5".
create or replace function ventas._num_txt(p numeric)
returns text language sql immutable as $$
  select case when p is null then null
              when p = trunc(p) then trunc(p)::bigint::text
              else replace(trim(trailing '0' from p::text), '.', ',') end
$$;

-- Dígitos significativos de un N° de OC ("o.c 005776" → "5776").
create or replace function ventas._norm_oc(p text)
returns text language sql immutable as $$
  select nullif(ltrim(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '0'), '')
$$;

-- ---------------------------------------------------------------------
-- 2) CONFIGURACIÓN POR CLIENTE, IDENTIFICADORES Y EQUIVALENCIAS
-- ---------------------------------------------------------------------
create table ventas.clientes_ventas_config (
  id_config      uuid primary key default gen_random_uuid(),
  id_empresa     uuid not null references public.empresas(id_empresa),
  id_cliente     uuid not null references public.clientes(id_cliente),
  reparto        text not null default 'NV' check (reparto in ('NV', 'PRUEBA', '50/50')),
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid references public.usuarios(id_usuario),
  unique (id_empresa, id_cliente)
);
comment on table ventas.clientes_ventas_config is
  'Configuración comercial por cliente: en qué base del Dragon van sus pedidos (NV por defecto, PRUEBA o 50/50).';

create table ventas.clientes_identificadores (
  id_identificador    uuid primary key default gen_random_uuid(),
  id_empresa          uuid not null references public.empresas(id_empresa),
  id_cliente          uuid not null references public.clientes(id_cliente),
  tipo                text not null check (tipo in ('telefono', 'email', 'contacto_whatsapp', 'cuit')),
  valor               text not null,
  confirmaciones      integer not null default 1,
  creado_por          uuid references public.usuarios(id_usuario),
  creado_en           timestamptz not null default now(),
  ultima_confirmacion timestamptz not null default now(),
  unique (id_empresa, tipo, valor)
);
comment on table ventas.clientes_identificadores is
  'Agenda que se alimenta sola: cada pedido recibido que se marca Controlado deja sus teléfonos, mails, nombre de contacto de WhatsApp y CUIT asociados al cliente. Valor normalizado.';
create index clientes_identificadores_cliente_idx on ventas.clientes_identificadores (id_empresa, id_cliente);

create table ventas.clientes_equivalencias (
  id_equivalencia uuid primary key default gen_random_uuid(),
  id_empresa      uuid not null references public.empresas(id_empresa),
  id_cliente      uuid not null references public.clientes(id_cliente),
  tipo            text not null check (tipo in ('prefijo', 'codigo')),
  -- prefijo: "TA" (TA16004 → 16004). codigo: su código normalizado
  -- ("IM030324") → id_producto o artículo del Dragon.
  codigo_cliente  text not null,
  id_producto     uuid,
  articulo_dragon text,
  creado_por      uuid references public.usuarios(id_usuario),
  creado_en       timestamptz not null default now(),
  activo          boolean not null default true,
  check (tipo = 'prefijo' or id_producto is not null or articulo_dragon is not null)
);
comment on table ventas.clientes_equivalencias is
  'Códigos propios de cada cliente → código NV. Dos tipos: prefijo (el cliente escribe TA + código NV) y código (tabla: IM-030324 → 20155G).';
create unique index clientes_equivalencias_uq on ventas.clientes_equivalencias (id_empresa, id_cliente, tipo, codigo_cliente) where activo;

create trigger clientes_equivalencias_historial after insert or update on ventas.clientes_equivalencias
  for each row execute function ventas.tg_historial('id_equivalencia');
create trigger clientes_ventas_config_historial after insert or update on ventas.clientes_ventas_config
  for each row execute function ventas.tg_historial('id_config');

-- ---------------------------------------------------------------------
-- 3) PEDIDOS RECIBIDOS
-- ---------------------------------------------------------------------
create table ventas.pedidos_recibidos (
  id_pedido_recibido      uuid primary key default gen_random_uuid(),
  id_empresa              uuid not null references public.empresas(id_empresa),
  numero                  integer not null,
  codigo                  text generated always as ('PED-' || lpad(numero::text, 4, '0')) stored,
  estado                  text not null default 'leyendo'
                          check (estado in ('leyendo', 'error_lectura', 'para_controlar', 'controlado',
                                            'csv_generado', 'ingresado', 'descartado')),
  origen                  text not null default 'pagina' check (origen in ('pagina', 'mail')),
  texto_pegado            text,
  -- Lectura con IA
  tipo_detectado          text check (tipo_detectado in ('pedido', 'consulta', 'postventa', 'otro')),
  tipo_confirmado         boolean not null default false,  -- "Es un pedido igual"
  resultado_ia            jsonb,
  notas_ia                text[] not null default '{}',
  avisos                  jsonb not null default '[]',      -- de la carga (documento omitido…)
  error_lectura           text,
  lectura_modelo          text,
  leido_en                timestamptz,
  -- Cliente: lo propone la app, lo confirma siempre una persona
  cliente_pistas          jsonb not null default '{}',
  cliente_sugerencias     jsonb not null default '[]',
  id_cliente              uuid references public.clientes(id_cliente),
  cliente_codigo          text,
  cliente_razon_social    text,
  cliente_confirmado_por  uuid references public.usuarios(id_usuario),
  cliente_confirmado_en   timestamptz,
  -- Encabezado
  oc_numero               text,
  oc_duplicada            jsonb not null default '[]',
  oc_duplicada_confirmada boolean not null default false,
  fecha_pedido            date,
  fecha_entrega           date,
  fecha_entrega_origen    text check (fecha_entrega_origen in ('oc', 'config', 'urgente', 'manual')),
  urgente                 boolean not null default false,
  transporte              text,
  reparto                 text not null default 'NV' check (reparto in ('NV', 'PRUEBA', '50/50')),
  descuento_pct           numeric(5,2) not null default 0 check (descuento_pct between 0 and 100),
  observacion             text,
  -- Validación (la calcula ventas._validar_pedido_recibido)
  semaforo                text check (semaforo in ('verde', 'amarillo', 'rojo')),
  motivos                 jsonb not null default '[]',
  -- Quién y cuándo
  cargado_por             uuid not null references public.usuarios(id_usuario),
  cargado_por_nombre      text not null,
  cargado_en              timestamptz not null default now(),
  controlado_por          uuid references public.usuarios(id_usuario),
  controlado_por_nombre   text,
  controlado_en           timestamptz,
  csv_generado_por        uuid references public.usuarios(id_usuario),
  csv_generado_en         timestamptz,
  -- Pedido del Dragon que lo ingresó (produccion.pedidos con PED-xxxx)
  ingresado_en            timestamptz,
  id_pedido_dragon        uuid,
  pedido_dragon_base      text,
  pedido_dragon_nro       text,
  motivo_descarte         text,
  descartado_por          uuid references public.usuarios(id_usuario),
  descartado_en           timestamptz,
  activo                  boolean not null default true,
  actualizado_en          timestamptz not null default now(),
  unique (id_empresa, numero)
);
comment on table ventas.pedidos_recibidos is
  'Pedidos que mandan los clientes (PED-0001…). La IA propone; la base valida con semáforo; una persona controla; sale el CSV para el Dragon. Nunca se borran: se descartan con motivo.';
create index pedidos_recibidos_estado_idx on ventas.pedidos_recibidos (id_empresa, estado) where activo;
create index pedidos_recibidos_cliente_idx on ventas.pedidos_recibidos (id_empresa, id_cliente) where activo;

create table ventas.pedidos_recibidos_archivos (
  id_archivo            uuid primary key default gen_random_uuid(),
  id_empresa            uuid not null references public.empresas(id_empresa),
  id_pedido_recibido    uuid not null references ventas.pedidos_recibidos(id_pedido_recibido),
  orden                 integer not null,
  nombre                text not null,
  tipo                  text,   -- MIME
  clase                 text not null check (clase in ('chat', 'pdf', 'imagen', 'planilla', 'texto', 'otro')),
  tamano                bigint,
  storage_path          text not null,
  -- Copia JPG reducida de una foto (la sube el navegador) para leerla.
  storage_path_lectura  text,
  creado_en             timestamptz not null default now(),
  activo                boolean not null default true
);
comment on table ventas.pedidos_recibidos_archivos is
  'Archivos de un pedido recibido (bucket privado pedidos-recibidos, {empresa}/{pedido}/…). Se guardan siempre: son el respaldo de lo que pidió el cliente.';
create index pedidos_recibidos_archivos_idx on ventas.pedidos_recibidos_archivos (id_pedido_recibido, orden);

create table ventas.pedidos_recibidos_renglones (
  id_renglon          uuid primary key default gen_random_uuid(),
  id_empresa          uuid not null references public.empresas(id_empresa),
  id_pedido_recibido  uuid not null references ventas.pedidos_recibidos(id_pedido_recibido),
  orden               integer not null,
  -- Lo que leyó la IA (tal cual; no se usa para decidir)
  texto_original      text,
  codigo_escrito      text,
  codigo_cliente      text,
  oem                 text,
  descripcion         text,
  fuerza_pedida_n     numeric,
  largo_mm            numeric,
  carrera_mm          numeric,
  tubo_mm             numeric,
  terminales_texto    text,
  cambio_pedido       text,
  confianza           text check (confianza in ('alta', 'media', 'baja')),
  -- Lo que va al Dragon
  id_producto         uuid,
  codigo_nv           text,       -- código del producto, o lo escrito si no existe (rojo)
  articulo_dragon     text,       -- artículo que no es resorte (SITER053, fletes…)
  origen_codigo       text check (origen_codigo in ('escrito', 'articulo', 'equivalencia', 'prefijo_deducido',
                                                    'oem', 'historial', 'medidas', 'manual')),
  sugerencias         jsonb not null default '[]',
  cantidad            numeric(12,2),
  precio              numeric(14,2) check (precio is null or precio >= 0),
  fuerza_n            numeric,    -- null = la del catálogo
  id_insumo_carter    uuid,       -- null = el del catálogo
  id_insumo_vastago   uuid,
  medidas_decision    text check (medidas_decision in ('cambio', 'catalogo')),
  observacion         text,       -- la escribe la persona
  observacion_auto    text,       -- la arma la base ("20155G: 1000N")
  cantidad_nv         numeric(12,2),
  cantidad_prueba     numeric(12,2),
  reparto_manual      boolean not null default false,
  semaforo            text check (semaforo in ('verde', 'amarillo', 'rojo')),
  motivos             jsonb not null default '[]',
  aceptado_por        uuid references public.usuarios(id_usuario),
  aceptado_en         timestamptz,
  activo              boolean not null default true,
  creado_en           timestamptz not null default now(),
  actualizado_en      timestamptz not null default now()
);
comment on table ventas.pedidos_recibidos_renglones is
  'Renglones de un pedido recibido. Cambios de fuerza o terminales NO crean código: van en la observación (observacion_auto + observacion).';
create index pedidos_recibidos_renglones_idx on ventas.pedidos_recibidos_renglones (id_pedido_recibido, orden) where activo;

-- Historial sin lo que recalcula la validación (semáforo, motivos, sugerencias…).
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
                            'texto_pegado', 'cliente_pistas'];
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

create trigger pedidos_recibidos_historial after insert or update on ventas.pedidos_recibidos
  for each row execute function ventas.tg_historial_pedido('id_pedido_recibido');
create trigger pedidos_recibidos_renglones_historial after insert or update on ventas.pedidos_recibidos_renglones
  for each row execute function ventas.tg_historial_pedido('id_renglon');

create or replace function ventas.tg_numero_pedido_recibido()
returns trigger language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_ultimo integer;
begin
  insert into ventas.numeracion (id_empresa, ultimo) values (new.id_empresa, 0)
  on conflict (id_empresa) do nothing;
  select ultimo_pedido into v_ultimo from ventas.numeracion where id_empresa = new.id_empresa for update;
  if coalesce(new.numero, 0) <= v_ultimo then
    new.numero := v_ultimo + 1;
  end if;
  update ventas.numeracion set ultimo_pedido = new.numero where id_empresa = new.id_empresa;
  return new;
end $$;

create trigger pedidos_recibidos_numero before insert on ventas.pedidos_recibidos
  for each row execute function ventas.tg_numero_pedido_recibido();

-- ---------------------------------------------------------------------
-- 4) STORAGE
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('pedidos-recibidos', 'pedidos-recibidos', false, 52428800)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 5) BÚSQUEDAS DE APOYO (solo lectura)
-- ---------------------------------------------------------------------
create or replace function ventas._producto_por_codigo(p_empresa uuid, p_codigo text)
returns uuid language sql stable
set search_path = ventas, produccion, public as $$
  select p.id_producto from produccion.productos p
  where p.id_empresa = p_empresa and p.activo
    and ventas._norm_codigo(p.codigo_nv) = ventas._norm_codigo(p_codigo)
  order by p.fecha_creacion desc
  limit 1
$$;

-- Artículo del Dragon que no es un resorte del catálogo (acoples, fletes):
-- se acepta si ya se vendió alguna vez (public.ventas.articulo).
create or replace function ventas._articulo_dragon(p_empresa uuid, p_codigo text)
returns text language sql stable
set search_path = ventas, public as $$
  select v.articulo from public.ventas v
  where v.id_empresa = p_empresa
    and ventas._norm_codigo(v.articulo) = ventas._norm_codigo(p_codigo)
    and ventas._norm_codigo(p_codigo) is not null
  limit 1
$$;

-- Códigos NV que compró el cliente (facturas del Dragon y pedidos).
create or replace function ventas._historial_cliente(p_empresa uuid, p_cliente uuid)
returns table (id_producto uuid, veces integer)
language sql stable
set search_path = ventas, produccion, public as $$
  with c as (select codigo_gestion from public.clientes where id_cliente = p_cliente),
  h as (
    select ventas._norm_codigo(v.articulo) as cod from public.ventas v
    where v.id_empresa = p_empresa and v.id_cliente = p_cliente
    union all
    select ventas._norm_codigo(pe.codigo_nv) from produccion.pedidos pe, c
    where pe.id_empresa = p_empresa and pe.cliente = c.codigo_gestion
  )
  select p.id_producto, count(*)::int
  from h join produccion.productos p
    on p.id_empresa = p_empresa and p.activo and ventas._norm_codigo(p.codigo_nv) = h.cod
  group by p.id_producto
$$;

-- Productos del catálogo que coinciden con las medidas: largo, carrera y
-- tubo ±5 mm; fuerza exacta. Hace falta al menos una medida y la fuerza,
-- o dos medidas.
create or replace function ventas._productos_por_medidas(p_empresa uuid, p_largo numeric, p_carrera numeric,
                                                        p_tubo numeric, p_fuerza numeric, p_cliente uuid default null)
returns table (id_producto uuid, codigo_nv text, descripcion text, largo numeric, carrera numeric,
               carter numeric, fuerza_n numeric, del_cliente boolean, diferencia numeric)
language sql stable
set search_path = ventas, produccion, public as $$
  with h as (select id_producto from ventas._historial_cliente(p_empresa, p_cliente) where p_cliente is not null)
  select p.id_producto, p.codigo_nv, p.descripcion, p.largo_abierto, p.carrera, p.carter, p.fuerza_n,
         p.id_producto in (select id_producto from h),
         coalesce(abs(p.largo_abierto - p_largo), 0) + coalesce(abs(p.carrera - p_carrera), 0)
           + coalesce(abs(p.carter - p_tubo), 0)
  from produccion.productos p
  where p.id_empresa = p_empresa and p.activo
    and ((p_fuerza is not null and (p_largo is not null or p_carrera is not null or p_tubo is not null))
         or ((p_largo is not null)::int + (p_carrera is not null)::int + (p_tubo is not null)::int) >= 2)
    and (p_largo   is null or abs(p.largo_abierto - p_largo) <= 5)
    and (p_carrera is null or abs(p.carrera - p_carrera) <= 5)
    and (p_tubo    is null or abs(p.carter - p_tubo) <= 5)
    and (p_fuerza  is null or p.fuerza_n = p_fuerza)
  order by 8 desc, 9, p.codigo_nv
  limit 8
$$;

-- Clientes posibles a partir de lo que trajo el pedido.
-- p_pistas: {razon_social, cuit, emails[], telefonos[], contacto, contacto_whatsapp}
create or replace function ventas._sugerir_clientes(p_empresa uuid, p_pistas jsonb, p_codigos_cliente text[] default '{}')
returns jsonb language sql stable
set search_path = ventas, public as $$
  with
  tels as (select distinct ventas._norm_telefono(t) v from jsonb_array_elements_text(coalesce(p_pistas -> 'telefonos', '[]')) t),
  mails as (select distinct ventas._norm_email(t) v from jsonb_array_elements_text(coalesce(p_pistas -> 'emails', '[]')) t),
  cuit as (select ventas._norm_cuit(p_pistas ->> 'cuit') v),
  wsp as (select ventas._norm_texto(p_pistas ->> 'contacto_whatsapp') v),
  razon as (select ventas._norm_razon(p_pistas ->> 'razon_social') v),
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

-- ---------------------------------------------------------------------
-- 6) PROPONER EL CÓDIGO DE UN RENGLÓN (orden fijo)
--    1. código NV escrito  2. equivalencias del cliente  3. prefijo
--    deducido  4. OEM  5. historial del cliente  6. medidas
--    No toca los renglones que la persona ya corrigió (origen manual).
-- ---------------------------------------------------------------------
create or replace function ventas._proponer_codigo(p_id_renglon uuid)
returns void language plpgsql
set search_path = ventas, produccion, public as $$
declare
  r         ventas.pedidos_recibidos_renglones%rowtype;
  v_cliente uuid;
  v_prod    uuid;
  v_art     text;
  v_origen  text;
  v_sug     jsonb := '[]';
  v_clave   text;
  e         record;
  v_m       text[];
  v_n       integer;
begin
  select * into r from ventas.pedidos_recibidos_renglones where id_renglon = p_id_renglon;
  if not found or r.origen_codigo = 'manual' then
    return;
  end if;
  select id_cliente into v_cliente from ventas.pedidos_recibidos where id_pedido_recibido = r.id_pedido_recibido;

  -- 1) Código NV escrito (o artículo del Dragon)
  if r.codigo_escrito is not null then
    v_prod := ventas._producto_por_codigo(r.id_empresa, r.codigo_escrito);
    if v_prod is not null then
      v_origen := 'escrito';
    else
      v_art := ventas._articulo_dragon(r.id_empresa, r.codigo_escrito);
      if v_art is not null then v_origen := 'articulo'; end if;
    end if;
  end if;

  -- 2) Equivalencias guardadas del cliente
  if v_origen is null and v_cliente is not null then
    foreach v_clave in array array_remove(array[ventas._norm_codigo(r.codigo_cliente), ventas._norm_codigo(r.codigo_escrito)], null) loop
      select * into e from ventas.clientes_equivalencias
      where id_empresa = r.id_empresa and id_cliente = v_cliente and activo and tipo = 'codigo' and codigo_cliente = v_clave;
      if found then
        v_prod := e.id_producto; v_art := e.articulo_dragon; v_origen := 'equivalencia';
        exit;
      end if;
      for e in select * from ventas.clientes_equivalencias
               where id_empresa = r.id_empresa and id_cliente = v_cliente and activo and tipo = 'prefijo'
                 and v_clave like codigo_cliente || '_%'
               order by length(codigo_cliente) desc loop
        v_prod := ventas._producto_por_codigo(r.id_empresa, substr(v_clave, length(e.codigo_cliente) + 1));
        if v_prod is not null then v_origen := 'equivalencia'; exit; end if;
      end loop;
      exit when v_origen is not null;
    end loop;
  end if;

  -- 3) Prefijo deducido: letras + un código NV que existe (TA16004)
  if v_origen is null then
    foreach v_clave in array array_remove(array[ventas._norm_codigo(r.codigo_cliente), ventas._norm_codigo(r.codigo_escrito)], null) loop
      v_m := regexp_match(v_clave, '^([A-Z]{1,4})([0-9].*)$');
      if v_m is not null then
        v_prod := ventas._producto_por_codigo(r.id_empresa, v_m[2]);
        if v_prod is not null then
          v_origen := 'prefijo_deducido';
          v_sug := jsonb_build_array(jsonb_build_object('tipo', 'prefijo', 'prefijo', v_m[1]));
          exit;
        end if;
      end if;
    end loop;
  end if;

  -- 4) OEM del catálogo (normalizado; "7700691533 /7702207729" son dos)
  if v_origen is null then
    select min(o.id_producto::text)::uuid, count(distinct o.id_producto) into v_prod, v_n
    from produccion.producto_oem o
    join produccion.productos p on p.id_producto = o.id_producto and p.activo
    cross join lateral regexp_split_to_table(o.codigo_oem, '\s*/\s*') x
    where o.id_empresa = r.id_empresa and o.activo
      and ventas._norm_codigo(x) is not null
      and ventas._norm_codigo(x) in (ventas._norm_codigo(r.oem), ventas._norm_codigo(r.codigo_cliente),
                                     ventas._norm_codigo(r.codigo_escrito));
    if v_n = 1 then
      v_origen := 'oem';
    else
      v_prod := null;
    end if;
  end if;

  -- 5) Historial del cliente: si compra uno solo, ese; si compra varios,
  --    el único que coincide con las medidas o la fuerza.
  if v_origen is null and v_cliente is not null then
    select count(*) into v_n from ventas._historial_cliente(r.id_empresa, v_cliente);
    if v_n = 1 then
      select id_producto into v_prod from ventas._historial_cliente(r.id_empresa, v_cliente);
      v_origen := 'historial';
    elsif v_n > 1 and coalesce(r.fuerza_pedida_n, r.largo_mm, r.carrera_mm, r.tubo_mm) is not null then
      select min(h.id_producto::text)::uuid, count(*) into v_prod, v_n
      from ventas._historial_cliente(r.id_empresa, v_cliente) h
      join produccion.productos p on p.id_producto = h.id_producto
      where (r.fuerza_pedida_n is null or p.fuerza_n = r.fuerza_pedida_n)
        and (r.largo_mm is null or abs(p.largo_abierto - r.largo_mm) <= 5)
        and (r.carrera_mm is null or abs(p.carrera - r.carrera_mm) <= 5)
        and (r.tubo_mm is null or abs(p.carter - r.tubo_mm) <= 5);
      if v_n = 1 then v_origen := 'historial'; else v_prod := null; end if;
    end if;
  end if;

  -- 6) Medidas: el mejor del catálogo (primero los que ya compró)
  if v_origen is null then
    select m.id_producto into v_prod
    from ventas._productos_por_medidas(r.id_empresa, r.largo_mm, r.carrera_mm, r.tubo_mm, r.fuerza_pedida_n, v_cliente) m
    limit 1;
    if v_prod is not null then v_origen := 'medidas'; end if;
  end if;

  update ventas.pedidos_recibidos_renglones set
    id_producto = v_prod,
    codigo_nv = case when v_prod is not null then (select codigo_nv from produccion.productos where id_producto = v_prod)
                     when v_art is null then r.codigo_escrito end,
    articulo_dragon = case when v_prod is null then v_art end,
    origen_codigo = v_origen,
    sugerencias = v_sug,
    actualizado_en = now()
  where id_renglon = p_id_renglon;
end $$;

-- ---------------------------------------------------------------------
-- 7) VALIDACIÓN (semáforo con motivos). Reglas fijas:
--    🟢 todo coincide · 🟡 dudoso (se acepta renglón por renglón) ·
--    🔴 bloquea el CSV.
-- ---------------------------------------------------------------------
create or replace function ventas._validar_renglon_recibido(p_id_renglon uuid)
returns void language plpgsql
set search_path = ventas, produccion, public as $$
declare
  r       ventas.pedidos_recibidos_renglones%rowtype;
  pe      ventas.pedidos_recibidos%rowtype;
  p       record;
  ic      record;
  iv      record;
  v_mot   jsonb := '[]';
  v_dif   text[] := '{}';
  v_leve  text[] := '{}';
  v_obs   text[] := '{}';
  v_tc    text;
  v_tv    text;
  v_sug   jsonb;
  v_sem   text;
  v_auto  text;
begin
  select * into r from ventas.pedidos_recibidos_renglones where id_renglon = p_id_renglon;
  if not found or not r.activo then return; end if;
  select * into pe from ventas.pedidos_recibidos where id_pedido_recibido = r.id_pedido_recibido;

  select pr.codigo_nv, pr.descripcion, pr.largo_abierto, pr.carrera, pr.carter, pr.fuerza_n,
         pr.id_terminal_carter, pr.id_terminal_vastago
  into p from (select 1) uno
  left join produccion.productos pr on pr.id_producto = r.id_producto and pr.activo;

  -- Código
  if r.id_producto is null and r.articulo_dragon is null then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'texto',
      case when r.codigo_nv is not null
           then 'El código ' || r.codigo_nv || ' no existe en el catálogo ni como artículo del Dragon.'
           else 'Falta el código NV.' end);
  elsif r.id_producto is not null and p.codigo_nv is null then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'texto', 'El código ya no está activo en el catálogo.');
  end if;

  case r.origen_codigo
    when 'prefijo_deducido' then
      v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
        'Código deducido: ' || coalesce(r.codigo_cliente, r.codigo_escrito) || ' → ' || r.codigo_nv
        || ' (prefijo ' || coalesce(r.sugerencias -> 0 ->> 'prefijo', '?') || '). Guardá la regla para que la próxima vez salga verde.');
    when 'oem' then
      v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
        'Encontrado por OEM (' || coalesce(r.oem, r.codigo_cliente, r.codigo_escrito) || ').');
    when 'historial' then
      v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
        'Sin código: propuesto por lo que compra el cliente.');
    when 'medidas' then
      v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
        'Sin código: propuesto por medidas del catálogo.');
    else null;
  end case;

  -- Medidas (siempre que el renglón traiga alguna y haya producto)
  if r.id_producto is not null and p.codigo_nv is not null then
    if r.fuerza_pedida_n is not null and p.fuerza_n is not null and r.fuerza_pedida_n <> p.fuerza_n then
      v_dif := v_dif || ('fuerza ' || ventas._num_txt(r.fuerza_pedida_n) || ' N (catálogo ' || ventas._num_txt(p.fuerza_n) || ' N)');
    end if;
    if r.largo_mm is not null and p.largo_abierto is not null then
      if abs(r.largo_mm - p.largo_abierto) > 5 then
        v_dif := v_dif || ('largo ' || ventas._num_txt(r.largo_mm) || ' (catálogo ' || ventas._num_txt(p.largo_abierto) || ')');
      elsif r.largo_mm <> p.largo_abierto then
        v_leve := v_leve || ('largo ' || ventas._num_txt(r.largo_mm) || ' vs ' || ventas._num_txt(p.largo_abierto));
      end if;
    end if;
    if r.carrera_mm is not null and p.carrera is not null then
      if abs(r.carrera_mm - p.carrera) > 5 then
        v_dif := v_dif || ('carrera ' || ventas._num_txt(r.carrera_mm) || ' (catálogo ' || ventas._num_txt(p.carrera) || ')');
      elsif r.carrera_mm <> p.carrera then
        v_leve := v_leve || ('carrera ' || ventas._num_txt(r.carrera_mm) || ' vs ' || ventas._num_txt(p.carrera));
      end if;
    end if;
    if r.tubo_mm is not null and p.carter is not null then
      if abs(r.tubo_mm - p.carter) > 5 then
        v_dif := v_dif || ('tubo ' || ventas._num_txt(r.tubo_mm) || ' (catálogo ' || ventas._num_txt(p.carter) || ')');
      elsif r.tubo_mm <> p.carter then
        v_leve := v_leve || ('tubo ' || ventas._num_txt(r.tubo_mm) || ' vs ' || ventas._num_txt(p.carter));
      end if;
    end if;

    if array_length(v_dif, 1) > 0 then
      if r.medidas_decision is null then
        select coalesce(jsonb_agg(jsonb_build_object('id_producto', m.id_producto, 'codigo_nv', m.codigo_nv,
                 'descripcion', m.descripcion, 'largo', m.largo, 'carrera', m.carrera, 'carter', m.carter,
                 'fuerza_n', m.fuerza_n)), '[]')
        into v_sug
        from ventas._productos_por_medidas(r.id_empresa, r.largo_mm, r.carrera_mm, r.tubo_mm, r.fuerza_pedida_n, pe.id_cliente) m
        where m.id_producto <> r.id_producto;
        v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'clave', 'medidas', 'texto',
          'Las medidas no coinciden con el ' || p.codigo_nv || ': ' || array_to_string(v_dif, ', ') || '.'
          || case when jsonb_array_length(v_sug) > 0
                  then ' Coincide: ' || (select string_agg(x ->> 'codigo_nv', ', ') from jsonb_array_elements(v_sug) x) || '.'
                  else '' end,
          'codigos', v_sug);
      else
        v_mot := v_mot || jsonb_build_object('nivel', 'info', 'texto',
          case r.medidas_decision when 'cambio' then 'Cambio pedido por el cliente: ' else 'Se usa el catálogo (descripción vieja del cliente): ' end
          || array_to_string(v_dif, ', ') || '.');
      end if;
    end if;
    if array_length(v_leve, 1) > 0 then
      v_mot := v_mot || jsonb_build_object('nivel', 'info', 'texto',
        'Dentro de la tolerancia (±5 mm): ' || array_to_string(v_leve, ', ') || '.');
    end if;

    -- Observación automática: fuerza y terminales distintos del catálogo
    if r.fuerza_n is not null and r.fuerza_n is distinct from p.fuerza_n then
      v_obs := v_obs || (ventas._num_txt(r.fuerza_n) || 'N');
    end if;
    if r.id_insumo_carter is not null then
      select i.id_terminal, ventas._terminal_desc(coalesce(i.descripcion, i.codigo)) d into ic
      from produccion.insumos i where i.id_insumo = r.id_insumo_carter;
      if ic.id_terminal is distinct from p.id_terminal_carter then v_tc := ic.d; end if;
    end if;
    if r.id_insumo_vastago is not null then
      select i.id_terminal, ventas._terminal_desc(coalesce(i.descripcion, i.codigo)) d into iv
      from produccion.insumos i where i.id_insumo = r.id_insumo_vastago;
      if iv.id_terminal is distinct from p.id_terminal_vastago then v_tv := iv.d; end if;
    end if;
    if v_tc is not null and v_tv is not null and v_tc = v_tv then
      v_obs := v_obs || ('terminales ' || v_tc);
    else
      if v_tc is not null then v_obs := v_obs || ('terminal cárter ' || v_tc); end if;
      if v_tv is not null then v_obs := v_obs || ('terminal vástago ' || v_tv); end if;
    end if;
    if array_length(v_obs, 1) > 0 then
      v_auto := p.codigo_nv || ': ' || array_to_string(v_obs, ', ');
    end if;
  end if;

  -- Cantidad, precio, confianza, reparto
  if r.cantidad is null or r.cantidad <= 0 then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'texto', 'Falta la cantidad.');
  elsif r.cantidad <> trunc(r.cantidad) then
    v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto', 'La cantidad no es entera.');
  end if;
  if r.precio is null then
    v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto', 'Sin precio: cargalo a mano.');
  end if;
  if r.confianza in ('media', 'baja') then
    v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
      'La IA leyó este renglón con confianza ' || r.confianza || ': revisalo contra el original.');
  end if;
  if pe.reparto = '50/50' and r.cantidad is not null and not r.reparto_manual
     and r.cantidad = trunc(r.cantidad) and r.cantidad::bigint % 2 = 1 then
    v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
      'Cantidad impar en un reparto 50/50: elegí cuánto va a cada base.');
  end if;
  if r.cantidad is not null and coalesce(r.cantidad_nv, 0) + coalesce(r.cantidad_prueba, 0) <> r.cantidad then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'texto',
      'NV + PRUEBA no suman la cantidad del renglón.');
  end if;

  v_sem := case
    when exists (select 1 from jsonb_array_elements(v_mot) m where m ->> 'nivel' = 'rojo') then 'rojo'
    when exists (select 1 from jsonb_array_elements(v_mot) m where m ->> 'nivel' = 'amarillo') then 'amarillo'
    else 'verde' end;

  update ventas.pedidos_recibidos_renglones set
    semaforo = v_sem, motivos = v_mot, observacion_auto = v_auto
  where id_renglon = p_id_renglon
    and (semaforo, motivos, observacion_auto) is distinct from (v_sem, v_mot, v_auto);
end $$;

-- Reparto de cantidades según la base (NV / PRUEBA / 50/50) para los
-- renglones que la persona no repartió a mano.
create or replace function ventas._repartir_renglones(p_id uuid)
returns void language sql
set search_path = ventas, public as $$
  update ventas.pedidos_recibidos_renglones r set
    cantidad_nv = case pe.reparto when 'NV' then r.cantidad when 'PRUEBA' then 0 else ceil(r.cantidad / 2) end,
    cantidad_prueba = case pe.reparto when 'NV' then 0 when 'PRUEBA' then r.cantidad else r.cantidad - ceil(r.cantidad / 2) end
  from ventas.pedidos_recibidos pe
  where pe.id_pedido_recibido = r.id_pedido_recibido and r.id_pedido_recibido = p_id
    and r.activo and not r.reparto_manual and r.cantidad is not null
    and (r.cantidad_nv, r.cantidad_prueba) is distinct from (
      case pe.reparto when 'NV' then r.cantidad when 'PRUEBA' then 0 else ceil(r.cantidad / 2) end,
      case pe.reparto when 'NV' then 0 when 'PRUEBA' then r.cantidad else r.cantidad - ceil(r.cantidad / 2) end)
$$;

create or replace function ventas._validar_pedido_recibido(p_id uuid)
returns text language plpgsql
set search_path = ventas, produccion, public as $$
declare
  pe       ventas.pedidos_recibidos%rowtype;
  v_mot    jsonb := '[]';
  v_oc     text;
  v_dup    jsonb := '[]';
  v_sem    text;
  v_rojos  integer;
  v_amar   integer;
  x        record;
begin
  select * into pe from ventas.pedidos_recibidos where id_pedido_recibido = p_id;
  if pe.estado in ('leyendo', 'error_lectura') then
    return null;
  end if;

  perform ventas._repartir_renglones(p_id);
  for x in select id_renglon from ventas.pedidos_recibidos_renglones where id_pedido_recibido = p_id and activo loop
    perform ventas._validar_renglon_recibido(x.id_renglon);
  end loop;

  if pe.tipo_detectado is not null and pe.tipo_detectado <> 'pedido' and not pe.tipo_confirmado then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'clave', 'tipo', 'texto',
      'La IA dice que esto es ' || case pe.tipo_detectado when 'consulta' then 'una consulta'
        when 'postventa' then 'una postventa' else 'otra cosa' end
      || ', no un pedido. Abrilo en el cotizador, descartalo o confirmá que es un pedido.');
  end if;
  if pe.id_cliente is null then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'clave', 'cliente', 'texto', 'Falta el cliente: elegilo.');
  elsif pe.cliente_confirmado_por is null then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'clave', 'cliente', 'texto',
      'Confirmá el cliente propuesto (' || pe.cliente_razon_social || ').');
  end if;

  -- OC duplicada: en los pedidos del Dragon o en otro pedido recibido
  v_oc := ventas._norm_oc(pe.oc_numero);
  if v_oc is not null and length(v_oc) >= 3 then
    select coalesce(jsonb_agg(d order by d ->> 'donde'), '[]') into v_dup from (
      select distinct on (p2.base, p2.nro_pedido) jsonb_build_object(
               'donde', 'dragon', 'texto', 'pedido ' || p2.base || ' ' || regexp_replace(p2.nro_pedido, '^PED\s+X\s+', ''),
               'cliente', p2.razon_social) d
      from produccion.pedidos p2
      where p2.id_empresa = pe.id_empresa
        and p2.observaciones ~ ('(^|[^0-9])0*' || v_oc || '([^0-9]|$)')
        and (pe.cliente_codigo is null or p2.cliente = pe.cliente_codigo)
      union all
      select jsonb_build_object('donde', 'recibido', 'texto', o.codigo, 'id', o.id_pedido_recibido, 'cliente', o.cliente_razon_social)
      from ventas.pedidos_recibidos o
      where o.id_empresa = pe.id_empresa and o.activo and o.id_pedido_recibido <> pe.id_pedido_recibido
        and o.estado <> 'descartado' and ventas._norm_oc(o.oc_numero) = v_oc
        and (pe.id_cliente is null or o.id_cliente is null or o.id_cliente = pe.id_cliente)
    ) s;
    if jsonb_array_length(v_dup) > 0 then
      v_mot := v_mot || jsonb_build_object('nivel', case when pe.oc_duplicada_confirmada then 'info' else 'rojo' end,
        'clave', 'oc', 'texto',
        'La OC ' || pe.oc_numero || ' ya está cargada: '
        || (select string_agg(d ->> 'texto', ', ') from jsonb_array_elements(v_dup) d) || '.'
        || case when pe.oc_duplicada_confirmada then ' Confirmado: se carga igual.' else '' end);
    end if;
  end if;

  if pe.fecha_entrega is null then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'texto', 'Falta la fecha de entrega.');
  elsif pe.fecha_entrega_origen = 'urgente' then
    v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
      'Fecha de entrega deducida de "urgente" (hoy): revisala.');
  end if;
  v_mot := v_mot || coalesce((select jsonb_agg(a) from jsonb_array_elements(pe.avisos) a), '[]');

  select count(*) filter (where semaforo = 'rojo'),
         count(*) filter (where semaforo = 'amarillo' and aceptado_en is null)
  into v_rojos, v_amar
  from ventas.pedidos_recibidos_renglones where id_pedido_recibido = p_id and activo;
  if not exists (select 1 from ventas.pedidos_recibidos_renglones where id_pedido_recibido = p_id and activo) then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'texto', 'El pedido no tiene renglones.');
  end if;

  v_sem := case
    when v_rojos > 0 or exists (select 1 from jsonb_array_elements(v_mot) m where m ->> 'nivel' = 'rojo') then 'rojo'
    when v_amar > 0 or exists (select 1 from jsonb_array_elements(v_mot) m where m ->> 'nivel' = 'amarillo') then 'amarillo'
    else 'verde' end;

  update ventas.pedidos_recibidos set semaforo = v_sem, motivos = v_mot, oc_duplicada = v_dup
  where id_pedido_recibido = p_id and (semaforo, motivos, oc_duplicada) is distinct from (v_sem, v_mot, v_dup);
  return v_sem;
end $$;

-- Pedido editable (no leyendo, ni ya enviado al Dragon, ni descartado).
-- Si estaba Controlado, vuelve a Para controlar.
create or replace function ventas._pedido_editable(p_id uuid)
returns ventas.pedidos_recibidos language plpgsql
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  pe ventas.pedidos_recibidos%rowtype;
begin
  select * into pe from ventas.pedidos_recibidos
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'El pedido no existe.';
  end if;
  if pe.estado in ('csv_generado', 'ingresado') then
    raise exception 'El pedido % ya se pasó al Dragon: no se cambia.', pe.codigo;
  elsif pe.estado = 'descartado' then
    raise exception 'El pedido % está descartado.', pe.codigo;
  elsif pe.estado = 'leyendo' then
    raise exception 'El pedido % todavía se está leyendo.', pe.codigo;
  end if;
  if pe.estado = 'controlado' then
    update ventas.pedidos_recibidos set estado = 'para_controlar', controlado_por = null,
      controlado_por_nombre = null, controlado_en = null, actualizado_en = now()
    where id_pedido_recibido = p_id;
    pe.estado := 'para_controlar';
  end if;
  return pe;
end $$;

-- ---------------------------------------------------------------------
-- 8) FUNCIONES DE LA APP
-- ---------------------------------------------------------------------

-- Alta: crea el pedido en "Leyendo" y registra los archivos que el
-- navegador va a subir. Devuelve las rutas de Storage.
-- p: {texto_pegado, origen, archivos: [{nombre, tipo, tamano, clase, lectura}]}
create or replace function ventas.crear_pedido_recibido(p jsonb)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_id      uuid;
  v_codigo  text;
  v_nombre  text;
  a         jsonb;
  i         integer := 0;
  v_seguro  text;
  v_path    text;
  v_arch    jsonb := '[]';
  v_texto   text := nullif(btrim(coalesce(p ->> 'texto_pegado', '')), '');
begin
  if v_texto is null and jsonb_array_length(coalesce(p -> 'archivos', '[]')) = 0 then
    raise exception 'Subí al menos un archivo o pegá el texto del pedido.';
  end if;
  if jsonb_array_length(coalesce(p -> 'archivos', '[]')) > 20 then
    raise exception 'Hasta 20 archivos por pedido.';
  end if;
  select coalesce(u.nombre, 'Usuario') into v_nombre from public.usuarios u where u.id_usuario = auth.uid();

  insert into ventas.pedidos_recibidos (id_empresa, numero, origen, texto_pegado, cargado_por, cargado_por_nombre)
  values (v_empresa, 0, coalesce(nullif(p ->> 'origen', ''), 'pagina'), v_texto, auth.uid(), coalesce(v_nombre, 'Usuario'))
  returning id_pedido_recibido, codigo into v_id, v_codigo;

  for a in select * from jsonb_array_elements(coalesce(p -> 'archivos', '[]')) loop
    i := i + 1;
    v_seguro := left(regexp_replace(extensions.unaccent(coalesce(a ->> 'nombre', 'archivo')), '[^A-Za-z0-9._-]+', '_', 'g'), 80);
    v_path := v_empresa || '/' || v_id || '/' || lpad(i::text, 2, '0') || '-' || v_seguro;
    insert into ventas.pedidos_recibidos_archivos (id_empresa, id_pedido_recibido, orden, nombre, tipo, clase, tamano,
                                                   storage_path, storage_path_lectura)
    values (v_empresa, v_id, i, coalesce(nullif(a ->> 'nombre', ''), 'archivo'), nullif(a ->> 'tipo', ''),
            case when a ->> 'clase' in ('chat', 'pdf', 'imagen', 'planilla', 'texto') then a ->> 'clase' else 'otro' end,
            nullif(a ->> 'tamano', '')::bigint, v_path,
            case when coalesce((a ->> 'lectura')::boolean, false) then v_path || '.lectura.jpg' end);
    v_arch := v_arch || jsonb_build_object('orden', i, 'storage_path', v_path,
      'storage_path_lectura', case when coalesce((a ->> 'lectura')::boolean, false) then v_path || '.lectura.jpg' end);
  end loop;

  return jsonb_build_object('id', v_id, 'codigo', v_codigo, 'archivos', v_arch);
end $$;

-- Pasa a "Leyendo" otra vez (Reintentar).
create or replace function ventas.volver_a_leer_pedido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.pedidos_recibidos set estado = 'leyendo', error_lectura = null, actualizado_en = now()
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo and estado in ('error_lectura', 'leyendo');
  if not found then
    raise exception 'Solo se vuelve a leer un pedido con error de lectura.';
  end if;
end $$;

create or replace function ventas.error_lectura_pedido(p_id uuid, p_mensaje text)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.pedidos_recibidos set estado = 'error_lectura',
    error_lectura = left(coalesce(nullif(btrim(p_mensaje), ''), 'No se pudo leer.'), 500), actualizado_en = now()
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo and estado = 'leyendo';
end $$;

-- Error de lectura → cargar los renglones a mano.
create or replace function ventas.cargar_pedido_a_mano(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_hoy     date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  update ventas.pedidos_recibidos pe set estado = 'para_controlar', tipo_detectado = 'pedido',
    fecha_pedido = coalesce(fecha_pedido, v_hoy),
    fecha_entrega = coalesce(fecha_entrega, v_hoy + (select c.plazo_entrega_dias from ventas.configuracion c where c.id_empresa = v_empresa)),
    fecha_entrega_origen = coalesce(fecha_entrega_origen, 'config'),
    actualizado_en = now()
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo and estado = 'error_lectura';
  if not found then
    raise exception 'Solo se carga a mano un pedido con error de lectura.';
  end if;
  perform ventas._validar_pedido_recibido(p_id);
end $$;

-- Resultado de la IA (JSON del esquema de lectura) → encabezado y
-- renglones. Acá se aplican las reglas: cliente propuesto, códigos,
-- fecha de entrega, reparto, descuento y semáforo.
-- p_avisos: avisos de la carga (ej. documento omitido sin PDF).
create or replace function ventas.guardar_lectura_pedido(p_id uuid, p_resultado jsonb, p_avisos jsonb, p_modelo text)
returns text language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  v_empresa  uuid := ventas._empresa_editor();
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

-- Encabezado. Elegir o confirmar el cliente lo deja confirmado.
-- p: {id_cliente, confirmar_cliente, oc_numero, fecha_entrega, reparto,
--     descuento_pct, observacion, transporte, oc_duplicada_confirmada,
--     tipo_confirmado}  (solo se cambian las claves presentes)
create or replace function ventas.guardar_pedido_recibido(p_id uuid, p jsonb)
returns text language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  pe        ventas.pedidos_recibidos%rowtype := ventas._pedido_editable(p_id);
  v_cli     uuid;
  v_cambia  boolean := false;
  v_ccod    text;
  v_crazon  text;
  v_cdesc   numeric;
  x         record;
  v_reparto text;
  v_fecha   date;
begin
  if p ? 'id_cliente' then
    v_cli := nullif(p ->> 'id_cliente', '')::uuid;
    if v_cli is not null then
      select codigo_gestion, razon_social, descuento_pct into v_ccod, v_crazon, v_cdesc from public.clientes
      where id_cliente = v_cli and id_empresa = pe.id_empresa and activo;
      if not found or v_ccod is null then
        raise exception 'El cliente no existe en el Dragon.';
      end if;
    end if;
    v_cambia := v_cli is distinct from pe.id_cliente;
    update ventas.pedidos_recibidos set
      id_cliente = v_cli, cliente_codigo = v_ccod, cliente_razon_social = v_crazon,
      cliente_confirmado_por = case when v_cli is not null then auth.uid() end,
      cliente_confirmado_en = case when v_cli is not null then now() end,
      reparto = case when v_cambia then coalesce((select reparto from ventas.clientes_ventas_config
                       where id_empresa = pe.id_empresa and id_cliente = v_cli), 'NV') else reparto end,
      descuento_pct = case when v_cambia then coalesce(v_cdesc, 0) else descuento_pct end,
      actualizado_en = now()
    where id_pedido_recibido = p_id;
  end if;

  if p ? 'reparto' then
    v_reparto := p ->> 'reparto';
    if v_reparto not in ('NV', 'PRUEBA', '50/50') then
      raise exception 'Reparto desconocido.';
    end if;
    update ventas.pedidos_recibidos set reparto = v_reparto, actualizado_en = now() where id_pedido_recibido = p_id;
    update ventas.pedidos_recibidos_renglones set reparto_manual = false, aceptado_por = null, aceptado_en = null
    where id_pedido_recibido = p_id and activo;
  end if;
  if p ? 'fecha_entrega' then
    begin v_fecha := (p ->> 'fecha_entrega')::date; exception when others then
      raise exception 'Fecha de entrega inválida.'; end;
    if v_fecha < (now() at time zone 'America/Argentina/Buenos_Aires')::date then
      raise exception 'La fecha de entrega no puede ser anterior a hoy.';
    end if;
    update ventas.pedidos_recibidos set fecha_entrega = v_fecha, fecha_entrega_origen = 'manual', actualizado_en = now()
    where id_pedido_recibido = p_id;
  end if;
  if p ? 'descuento_pct' then
    if coalesce((p ->> 'descuento_pct')::numeric, -1) not between 0 and 100 then
      raise exception 'El descuento va de 0 a 100 %%.';
    end if;
    update ventas.pedidos_recibidos set descuento_pct = (p ->> 'descuento_pct')::numeric, actualizado_en = now()
    where id_pedido_recibido = p_id;
  end if;
  if p ? 'oc_numero' then
    update ventas.pedidos_recibidos set oc_numero = nullif(btrim(p ->> 'oc_numero'), ''),
      oc_duplicada_confirmada = false, actualizado_en = now() where id_pedido_recibido = p_id;
  end if;
  if p ? 'observacion' then
    update ventas.pedidos_recibidos set observacion = nullif(btrim(p ->> 'observacion'), ''), actualizado_en = now()
    where id_pedido_recibido = p_id;
  end if;
  if p ? 'transporte' then
    update ventas.pedidos_recibidos set transporte = nullif(btrim(p ->> 'transporte'), ''), actualizado_en = now()
    where id_pedido_recibido = p_id;
  end if;
  if p ? 'oc_duplicada_confirmada' then
    update ventas.pedidos_recibidos set oc_duplicada_confirmada = coalesce((p ->> 'oc_duplicada_confirmada')::boolean, false),
      actualizado_en = now() where id_pedido_recibido = p_id;
  end if;
  if p ? 'tipo_confirmado' then
    update ventas.pedidos_recibidos set tipo_confirmado = coalesce((p ->> 'tipo_confirmado')::boolean, false),
      actualizado_en = now() where id_pedido_recibido = p_id;
  end if;

  -- Cliente nuevo: se vuelven a proponer los códigos (equivalencias e historial son del cliente)
  if v_cambia then
    for x in select id_renglon from ventas.pedidos_recibidos_renglones where id_pedido_recibido = p_id and activo loop
      perform ventas._proponer_codigo(x.id_renglon);
    end loop;
  end if;
  return ventas._validar_pedido_recibido(p_id);
end $$;

-- Alta o edición de un renglón. Solo cambian las claves presentes.
-- p: {id_renglon, codigo, cantidad, precio, fuerza_n, id_insumo_carter,
--     id_insumo_vastago, observacion, medidas_decision, cantidad_nv,
--     cantidad_prueba}
-- "codigo" escrito por la persona: código NV o artículo del Dragon.
create or replace function ventas.guardar_renglon_recibido(p_id uuid, p jsonb)
returns uuid language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  pe      ventas.pedidos_recibidos%rowtype := ventas._pedido_editable(p_id);
  v_id    uuid := nullif(p ->> 'id_renglon', '')::uuid;
  r       ventas.pedidos_recibidos_renglones%rowtype;
  v_cod   text;
  v_prod  uuid;
  v_art   text;
  v_fz    numeric;
  v_ins   uuid;
  v_cat   text;
begin
  if v_id is null then
    insert into ventas.pedidos_recibidos_renglones (id_empresa, id_pedido_recibido, orden, confianza, origen_codigo)
    values (pe.id_empresa, p_id,
            coalesce((select max(orden) from ventas.pedidos_recibidos_renglones where id_pedido_recibido = p_id), 0) + 1,
            null, 'manual')
    returning id_renglon into v_id;
  end if;
  select * into r from ventas.pedidos_recibidos_renglones
  where id_renglon = v_id and id_pedido_recibido = p_id and activo for update;
  if not found then
    raise exception 'El renglón no existe.';
  end if;

  if p ? 'codigo' then
    v_cod := ventas._norm_codigo(p ->> 'codigo');
    if v_cod is not null then
      v_prod := ventas._producto_por_codigo(pe.id_empresa, v_cod);
      if v_prod is null then
        v_art := ventas._articulo_dragon(pe.id_empresa, v_cod);
      end if;
    end if;
    update ventas.pedidos_recibidos_renglones set
      id_producto = v_prod,
      codigo_nv = case when v_prod is not null then (select codigo_nv from produccion.productos where id_producto = v_prod)
                       when v_art is null then v_cod end,
      articulo_dragon = v_art,
      origen_codigo = 'manual', sugerencias = '[]',
      -- otro código: la decisión sobre las medidas y los cambios eran del anterior
      medidas_decision = case when v_prod is distinct from r.id_producto then null else medidas_decision end,
      fuerza_n = case when v_prod is distinct from r.id_producto then null else fuerza_n end,
      id_insumo_carter = case when v_prod is distinct from r.id_producto then null else id_insumo_carter end,
      id_insumo_vastago = case when v_prod is distinct from r.id_producto then null else id_insumo_vastago end
    where id_renglon = v_id;
    select * into r from ventas.pedidos_recibidos_renglones where id_renglon = v_id;
  end if;

  if p ? 'cantidad' then
    update ventas.pedidos_recibidos_renglones set cantidad = nullif(p ->> 'cantidad', '')::numeric, reparto_manual = false
    where id_renglon = v_id;
  end if;
  if p ? 'precio' then
    update ventas.pedidos_recibidos_renglones set precio = nullif(p ->> 'precio', '')::numeric where id_renglon = v_id;
  end if;
  if p ? 'fuerza_n' then
    v_fz := nullif(p ->> 'fuerza_n', '')::numeric;
    if v_fz is not null and v_fz <= 0 then
      raise exception 'La fuerza tiene que ser mayor que 0.';
    end if;
    -- Igual a la del catálogo = sin cambio
    if v_fz = (select fuerza_n from produccion.productos where id_producto = r.id_producto) then
      v_fz := null;
    end if;
    update ventas.pedidos_recibidos_renglones set fuerza_n = v_fz where id_renglon = v_id;
  end if;
  foreach v_cat in array array['carter', 'vastago'] loop
    if p ? ('id_insumo_' || v_cat) then
      v_ins := nullif(p ->> ('id_insumo_' || v_cat), '')::uuid;
      if v_ins is not null and not exists (select 1 from produccion.insumos i where i.id_insumo = v_ins
           and i.id_empresa = pe.id_empresa and i.activo and i.categoria = 'terminal_' || v_cat) then
        raise exception 'El terminal elegido no es un insumo de %.', case v_cat when 'carter' then 'cárter' else 'vástago' end;
      end if;
      if v_cat = 'carter' then
        update ventas.pedidos_recibidos_renglones set id_insumo_carter = v_ins where id_renglon = v_id;
      else
        update ventas.pedidos_recibidos_renglones set id_insumo_vastago = v_ins where id_renglon = v_id;
      end if;
    end if;
  end loop;
  if p ? 'observacion' then
    update ventas.pedidos_recibidos_renglones set observacion = nullif(btrim(p ->> 'observacion'), '') where id_renglon = v_id;
  end if;
  if p ? 'medidas_decision' then
    if nullif(p ->> 'medidas_decision', '') is not null and p ->> 'medidas_decision' not in ('cambio', 'catalogo') then
      raise exception 'Decisión desconocida.';
    end if;
    update ventas.pedidos_recibidos_renglones set medidas_decision = nullif(p ->> 'medidas_decision', '')
    where id_renglon = v_id;
    -- "Es un cambio pedido": la fuerza del cliente pasa a la observación
    if p ->> 'medidas_decision' = 'cambio' and r.fuerza_pedida_n is not null
       and r.fuerza_pedida_n is distinct from (select fuerza_n from produccion.productos where id_producto = r.id_producto) then
      update ventas.pedidos_recibidos_renglones set fuerza_n = r.fuerza_pedida_n where id_renglon = v_id;
    elsif p ->> 'medidas_decision' = 'catalogo' then
      update ventas.pedidos_recibidos_renglones set fuerza_n = null where id_renglon = v_id;
    end if;
  end if;
  if p ? 'cantidad_nv' or p ? 'cantidad_prueba' then
    update ventas.pedidos_recibidos_renglones set
      cantidad_nv = coalesce(nullif(p ->> 'cantidad_nv', '')::numeric, 0),
      cantidad_prueba = coalesce(nullif(p ->> 'cantidad_prueba', '')::numeric, 0),
      reparto_manual = true
    where id_renglon = v_id;
    if exists (select 1 from ventas.pedidos_recibidos_renglones where id_renglon = v_id
               and (cantidad_nv < 0 or cantidad_prueba < 0)) then
      raise exception 'Las cantidades no pueden ser negativas.';
    end if;
  end if;

  -- Cualquier cambio borra el "Está bien" del amarillo
  update ventas.pedidos_recibidos_renglones set aceptado_por = null, aceptado_en = null, actualizado_en = now()
  where id_renglon = v_id;
  perform ventas._validar_pedido_recibido(p_id);
  return v_id;
end $$;

create or replace function ventas.baja_renglon_recibido(p_id_renglon uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_pedido uuid;
begin
  select id_pedido_recibido into v_pedido from ventas.pedidos_recibidos_renglones
  where id_renglon = p_id_renglon and activo and id_empresa = public.usuario_empresa_id();
  if v_pedido is null then
    raise exception 'El renglón no existe.';
  end if;
  perform ventas._pedido_editable(v_pedido);
  update ventas.pedidos_recibidos_renglones set activo = false, actualizado_en = now() where id_renglon = p_id_renglon;
  perform ventas._validar_pedido_recibido(v_pedido);
end $$;

-- "Está bien" de un renglón amarillo (o deshacerlo).
create or replace function ventas.aceptar_renglon_recibido(p_id_renglon uuid, p_aceptar boolean)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_pedido uuid;
  v_sem    text;
begin
  select id_pedido_recibido, semaforo into v_pedido, v_sem from ventas.pedidos_recibidos_renglones
  where id_renglon = p_id_renglon and activo and id_empresa = public.usuario_empresa_id();
  if v_pedido is null then
    raise exception 'El renglón no existe.';
  end if;
  perform ventas._pedido_editable(v_pedido);
  if coalesce(p_aceptar, false) and v_sem <> 'amarillo' then
    raise exception 'Solo se acepta un renglón amarillo. Lo rojo hay que corregirlo.';
  end if;
  update ventas.pedidos_recibidos_renglones set
    aceptado_por = case when p_aceptar then auth.uid() end,
    aceptado_en = case when p_aceptar then now() end,
    actualizado_en = now()
  where id_renglon = p_id_renglon;
  perform ventas._validar_pedido_recibido(v_pedido);
end $$;

-- Guardar el código del cliente como equivalencia (del cliente del pedido).
-- p_tipo 'codigo': el código del cliente del renglón → su código NV / artículo.
-- p_tipo 'prefijo': p_prefijo + código NV (TA16004 → 16004).
create or replace function ventas.guardar_equivalencia_renglon(p_id_renglon uuid, p_tipo text, p_prefijo text default null)
returns void language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  r        ventas.pedidos_recibidos_renglones%rowtype;
  pe       ventas.pedidos_recibidos%rowtype;
  v_clave  text;
  v_pref   text := upper(btrim(coalesce(p_prefijo, '')));
  x        record;
begin
  select * into r from ventas.pedidos_recibidos_renglones
  where id_renglon = p_id_renglon and activo and id_empresa = public.usuario_empresa_id();
  if not found then
    raise exception 'El renglón no existe.';
  end if;
  pe := ventas._pedido_editable(r.id_pedido_recibido);
  if pe.id_cliente is null or pe.cliente_confirmado_por is null then
    raise exception 'Primero confirmá el cliente del pedido.';
  end if;
  if r.id_producto is null and r.articulo_dragon is null then
    raise exception 'El renglón no tiene un código NV válido.';
  end if;

  if p_tipo = 'codigo' then
    v_clave := ventas._norm_codigo(coalesce(r.codigo_cliente, r.codigo_escrito));
    if v_clave is null then
      raise exception 'El renglón no trae código del cliente.';
    end if;
    update ventas.clientes_equivalencias set activo = false
    where id_empresa = pe.id_empresa and id_cliente = pe.id_cliente and tipo = 'codigo' and codigo_cliente = v_clave and activo;
    insert into ventas.clientes_equivalencias (id_empresa, id_cliente, tipo, codigo_cliente, id_producto, articulo_dragon, creado_por)
    values (pe.id_empresa, pe.id_cliente, 'codigo', v_clave, r.id_producto, r.articulo_dragon, auth.uid());
  elsif p_tipo = 'prefijo' then
    if v_pref !~ '^[A-Z]{1,4}$' then
      raise exception 'El prefijo son de 1 a 4 letras (ej. TA).';
    end if;
    if not exists (select 1 from ventas.clientes_equivalencias where id_empresa = pe.id_empresa
                   and id_cliente = pe.id_cliente and tipo = 'prefijo' and codigo_cliente = v_pref and activo) then
      insert into ventas.clientes_equivalencias (id_empresa, id_cliente, tipo, codigo_cliente, creado_por)
      values (pe.id_empresa, pe.id_cliente, 'prefijo', v_pref, auth.uid());
    end if;
  else
    raise exception 'Tipo de equivalencia desconocido.';
  end if;

  update ventas.pedidos_recibidos_renglones set origen_codigo = 'equivalencia', sugerencias = '[]'
  where id_renglon = p_id_renglon;
  for x in select id_renglon from ventas.pedidos_recibidos_renglones
           where id_pedido_recibido = pe.id_pedido_recibido and activo and id_renglon <> p_id_renglon loop
    perform ventas._proponer_codigo(x.id_renglon);
  end loop;
  perform ventas._validar_pedido_recibido(pe.id_pedido_recibido);
end $$;

create or replace function ventas.guardar_reparto_cliente(p_id_cliente uuid, p_reparto text)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  if p_reparto not in ('NV', 'PRUEBA', '50/50') then
    raise exception 'Reparto desconocido.';
  end if;
  if not exists (select 1 from public.clientes where id_cliente = p_id_cliente and id_empresa = v_empresa) then
    raise exception 'El cliente no existe.';
  end if;
  insert into ventas.clientes_ventas_config (id_empresa, id_cliente, reparto, actualizado_por)
  values (v_empresa, p_id_cliente, p_reparto, auth.uid())
  on conflict (id_empresa, id_cliente) do update set reparto = excluded.reparto,
    actualizado_en = now(), actualizado_por = auth.uid();
end $$;

-- "Controlado": 0 rojos. Registra quién y cuándo y alimenta la agenda de
-- identificadores del cliente.
create or replace function ventas.controlar_pedido_recibido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  pe      ventas.pedidos_recibidos%rowtype := ventas._pedido_editable(p_id);
  v_sem   text;
  v_nom   text;
  v_mail  text := (select lower(empresa_email) from ventas.configuracion where id_empresa = pe.id_empresa);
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
    and not (t.tipo = 'email' and (t.valor like '%@resortesnv.com.ar' or t.valor = v_mail))
  on conflict (id_empresa, tipo, valor) do update set
    id_cliente = excluded.id_cliente,
    confirmaciones = case when i.id_cliente = excluded.id_cliente then i.confirmaciones + 1 else 1 end,
    ultima_confirmacion = now();
end $$;

-- El CSV se bajó: Controlado → CSV generado (se puede volver a bajar).
create or replace function ventas.marcar_csv_pedido_recibido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_estado  text;
begin
  select estado into v_estado from ventas.pedidos_recibidos
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo for update;
  if v_estado is null then
    raise exception 'El pedido no existe.';
  end if;
  if v_estado = 'controlado' then
    update ventas.pedidos_recibidos set estado = 'csv_generado', csv_generado_por = auth.uid(),
      csv_generado_en = now(), actualizado_en = now()
    where id_pedido_recibido = p_id;
  elsif v_estado not in ('csv_generado', 'ingresado') then
    raise exception 'El CSV se genera recién con el pedido Controlado.';
  end if;
end $$;

-- Descartar (con motivo): era consulta, postventa, duplicado…
create or replace function ventas.descartar_pedido_recibido(p_id uuid, p_motivo text)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  if nullif(btrim(coalesce(p_motivo, '')), '') is null then
    raise exception 'Escribí el motivo del descarte.';
  end if;
  update ventas.pedidos_recibidos set estado = 'descartado', motivo_descarte = btrim(p_motivo),
    descartado_por = auth.uid(), descartado_en = now(), actualizado_en = now()
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo
    and estado not in ('ingresado', 'descartado');
  if not found then
    raise exception 'Este pedido no se puede descartar.';
  end if;
end $$;

-- Volver a la lista de pendientes un descartado por error.
create or replace function ventas.recuperar_pedido_recibido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.pedidos_recibidos set
    estado = case when leido_en is null then 'error_lectura' else 'para_controlar' end,
    error_lectura = case when leido_en is null then 'Recuperado: volvé a leerlo o cargalo a mano.' end,
    motivo_descarte = null, descartado_por = null, descartado_en = null, actualizado_en = now()
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo and estado = 'descartado';
  if not found then
    raise exception 'El pedido no está descartado.';
  end if;
  perform ventas._validar_pedido_recibido(p_id);
end $$;

-- Ingresado: el pedido aparece en la exportación del Dragon
-- (produccion.pedidos) con "PED-xxxx" en las observaciones.
create or replace function ventas.actualizar_pedidos_recibidos()
returns integer language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  v_n integer;
begin
  with menciones as (
    select p.id_empresa, p.id_pedido, p.base, p.nro_pedido, p.importado_en, (m[1])::int as numero
    from produccion.pedidos p,
         lateral regexp_matches(p.observaciones, 'PED-0*([0-9]{1,9})(?![0-9])', 'gi') m
    where p.observaciones ilike '%PED-%'
  ), primero as (
    select distinct on (id_empresa, numero) * from menciones order by id_empresa, numero, importado_en, nro_pedido
  )
  update ventas.pedidos_recibidos r set estado = 'ingresado', ingresado_en = now(),
    id_pedido_dragon = pr.id_pedido, pedido_dragon_base = pr.base, pedido_dragon_nro = pr.nro_pedido,
    actualizado_en = now()
  from primero pr
  where pr.id_empresa = r.id_empresa and pr.numero = r.numero and r.activo and r.estado = 'csv_generado';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

select cron.schedule('ventas-pedidos-recibidos', '*/15 * * * *', 'select ventas.actualizar_pedidos_recibidos()');

-- Terminales para los selectores (insumos de cárter / vástago).
create or replace function ventas.insumos_terminal()
returns table (id_insumo uuid, categoria text, codigo text, descripcion text, terminal text)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  select i.id_insumo, i.categoria, i.codigo, ventas._terminal_desc(i.descripcion), t.codigo
  from produccion.insumos i
  left join produccion.terminales t on t.id_terminal = i.id_terminal
  where ventas.puede_leer() and i.id_empresa = public.usuario_empresa_id() and i.activo
    and i.categoria in ('terminal_carter', 'terminal_vastago')
  order by i.categoria, i.codigo
$$;

-- Todo lo que muestra la pantalla de control.
create or replace function ventas.pedido_recibido(p_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = ventas, produccion, public as $$
declare
  v_empresa uuid := public.usuario_empresa_id();
  v_ped     jsonb;
begin
  if not ventas.puede_leer() then
    raise exception 'No tenés permiso para ver Ventas.';
  end if;
  select to_jsonb(pe) || jsonb_build_object(
           'cliente_reparto', (select reparto from ventas.clientes_ventas_config cc
                               where cc.id_empresa = pe.id_empresa and cc.id_cliente = pe.id_cliente),
           'cliente_descuento', (select descuento_pct from public.clientes c where c.id_cliente = pe.id_cliente),
           'obs_max', (select dragon_obs_max from ventas.configuracion c where c.id_empresa = pe.id_empresa))
  into v_ped
  from ventas.pedidos_recibidos pe
  where pe.id_pedido_recibido = p_id and pe.id_empresa = v_empresa and pe.activo;
  if v_ped is null then
    raise exception 'El pedido no existe.';
  end if;

  return v_ped || jsonb_build_object(
    'archivos', coalesce((select jsonb_agg(to_jsonb(a) order by a.orden) from ventas.pedidos_recibidos_archivos a
                          where a.id_pedido_recibido = p_id and a.activo), '[]'),
    'renglones', coalesce((
      select jsonb_agg(to_jsonb(r) || jsonb_build_object(
               'producto', case when p.id_producto is not null then jsonb_build_object(
                 'codigo_nv', p.codigo_nv, 'descripcion', p.descripcion, 'largo', p.largo_abierto,
                 'carrera', p.carrera, 'carter', p.carter, 'fuerza_n', p.fuerza_n,
                 'terminal_carter', tc.codigo, 'terminal_carter_desc', ventas._terminal_desc(tc.descripcion),
                 'terminal_vastago', tv.codigo, 'terminal_vastago_desc', ventas._terminal_desc(tv.descripcion)) end,
               'insumo_carter', ic.codigo, 'insumo_carter_desc', ventas._terminal_desc(ic.descripcion),
               'insumo_vastago', iv.codigo, 'insumo_vastago_desc', ventas._terminal_desc(iv.descripcion))
             order by r.orden)
      from ventas.pedidos_recibidos_renglones r
      left join produccion.productos p on p.id_producto = r.id_producto
      left join produccion.terminales tc on tc.id_terminal = p.id_terminal_carter
      left join produccion.terminales tv on tv.id_terminal = p.id_terminal_vastago
      left join produccion.insumos ic on ic.id_insumo = r.id_insumo_carter
      left join produccion.insumos iv on iv.id_insumo = r.id_insumo_vastago
      where r.id_pedido_recibido = p_id and r.activo), '[]'));
end $$;

-- Lista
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
        where a.id_pedido_recibido = pe.id_pedido_recibido and a.activo)::int as archivos
from ventas.pedidos_recibidos pe
where pe.activo;

-- ---------------------------------------------------------------------
-- 9) SEGURIDAD
-- ---------------------------------------------------------------------
alter table ventas.pedidos_recibidos            enable row level security;
alter table ventas.pedidos_recibidos_archivos   enable row level security;
alter table ventas.pedidos_recibidos_renglones  enable row level security;
alter table ventas.clientes_identificadores     enable row level security;
alter table ventas.clientes_equivalencias       enable row level security;
alter table ventas.clientes_ventas_config       enable row level security;

create policy pedidos_recibidos_lectura on ventas.pedidos_recibidos for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
create policy pedidos_recibidos_archivos_lectura on ventas.pedidos_recibidos_archivos for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
create policy pedidos_recibidos_renglones_lectura on ventas.pedidos_recibidos_renglones for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
create policy clientes_identificadores_lectura on ventas.clientes_identificadores for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
create policy clientes_equivalencias_lectura on ventas.clientes_equivalencias for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
create policy clientes_ventas_config_lectura on ventas.clientes_ventas_config for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));

grant select on ventas.pedidos_recibidos, ventas.pedidos_recibidos_archivos, ventas.pedidos_recibidos_renglones,
  ventas.clientes_identificadores, ventas.clientes_equivalencias, ventas.clientes_ventas_config,
  ventas.pedidos_recibidos_lista to authenticated;

-- Funciones internas: sin permiso para nadie (las llaman las de arriba).
revoke execute on function
  ventas._norm_codigo(text), ventas._norm_telefono(text), ventas._norm_email(text), ventas._norm_cuit(text),
  ventas._norm_texto(text), ventas._norm_razon(text), ventas._num_txt(numeric), ventas._norm_oc(text),
  ventas._producto_por_codigo(uuid, text), ventas._articulo_dragon(uuid, text),
  ventas._historial_cliente(uuid, uuid),
  ventas._productos_por_medidas(uuid, numeric, numeric, numeric, numeric, uuid),
  ventas._sugerir_clientes(uuid, jsonb, text[]), ventas._proponer_codigo(uuid),
  ventas._validar_renglon_recibido(uuid), ventas._repartir_renglones(uuid),
  ventas._validar_pedido_recibido(uuid), ventas._pedido_editable(uuid),
  ventas.tg_historial_pedido(), ventas.tg_numero_pedido_recibido(),
  ventas.actualizar_pedidos_recibidos()
from public, anon, authenticated;

revoke execute on function
  ventas.crear_pedido_recibido(jsonb), ventas.volver_a_leer_pedido(uuid), ventas.error_lectura_pedido(uuid, text),
  ventas.cargar_pedido_a_mano(uuid), ventas.guardar_lectura_pedido(uuid, jsonb, jsonb, text),
  ventas.guardar_pedido_recibido(uuid, jsonb), ventas.guardar_renglon_recibido(uuid, jsonb),
  ventas.baja_renglon_recibido(uuid), ventas.aceptar_renglon_recibido(uuid, boolean),
  ventas.guardar_equivalencia_renglon(uuid, text, text), ventas.guardar_reparto_cliente(uuid, text),
  ventas.controlar_pedido_recibido(uuid), ventas.marcar_csv_pedido_recibido(uuid),
  ventas.descartar_pedido_recibido(uuid, text), ventas.recuperar_pedido_recibido(uuid),
  ventas.insumos_terminal(), ventas.pedido_recibido(uuid)
from public, anon;
grant execute on function
  ventas.crear_pedido_recibido(jsonb), ventas.volver_a_leer_pedido(uuid), ventas.error_lectura_pedido(uuid, text),
  ventas.cargar_pedido_a_mano(uuid), ventas.guardar_lectura_pedido(uuid, jsonb, jsonb, text),
  ventas.guardar_pedido_recibido(uuid, jsonb), ventas.guardar_renglon_recibido(uuid, jsonb),
  ventas.baja_renglon_recibido(uuid), ventas.aceptar_renglon_recibido(uuid, boolean),
  ventas.guardar_equivalencia_renglon(uuid, text, text), ventas.guardar_reparto_cliente(uuid, text),
  ventas.controlar_pedido_recibido(uuid), ventas.marcar_csv_pedido_recibido(uuid),
  ventas.descartar_pedido_recibido(uuid, text), ventas.recuperar_pedido_recibido(uuid),
  ventas.insumos_terminal(), ventas.pedido_recibido(uuid)
to authenticated;
