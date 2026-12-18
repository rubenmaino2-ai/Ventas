-- =====================================================================
-- Ventas · Pedidos recibidos, etapa 1 (PED-0001…)
--
-- Lo que manda el cliente (chat de WhatsApp, mail, OC en PDF, Excel,
-- fotos) se sube a la app, una IA lo lee y PROPONE el pedido, y la base
-- lo controla con reglas fijas (este archivo). Una persona corrige, toca
-- "Controlado" y recién ahí sale el CSV para el Dragon.
--
-- Regla de oro: la IA solo extrae. Todo lo que se decide (qué código es,
-- si coinciden las medidas, si la OC ya está cargada) lo decide la base.
--
-- 1) Tablas: pedidos_recibidos, _archivos, _renglones; agenda de
--    identificadores del cliente, equivalencias de códigos, reparto por
--    cliente. Configuración: largo máximo de OBS del Dragon.
-- 2) Normalizadores.
-- 3) Propuesta de código por renglón (escrito → equivalencias → OEM →
--    historial → medidas).
-- 4) Validación: semáforo y motivos por renglón y por pedido.
-- 5) Funciones de la pantalla (alta, lectura, guardar, cliente, controlado,
--    CSV, descartar, reabrir, equivalencias, lista, detalle).
-- 6) Ingresado: el pedido aparece en produccion.pedidos con PED-xxxx.
-- 7) Storage privado 'pedidos-recibidos'. Permisos.
--
-- Nunca escribe en public ni en produccion: de ahí solo lee.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) TABLAS
-- ---------------------------------------------------------------------
alter table ventas.numeracion add column ultimo_pedido_recibido integer not null default 0;
comment on column ventas.numeracion.ultimo_pedido_recibido is
  'Último número de pedido recibido (PED-) dado por empresa. No se reutiliza.';

alter table ventas.configuracion
  add column dragon_obs_max integer check (dragon_obs_max between 10 and 2000);
comment on column ventas.configuracion.dragon_obs_max is
  'Largo máximo de la observación (OBS) que acepta el Dragon al importar un pedido. Vacío = sin límite conocido.';

create table ventas.pedidos_recibidos (
  id_pedido               uuid primary key default gen_random_uuid(),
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
  resultado_ia            jsonb,
  notas_ia                text,
  error_lectura           text,
  lectura_iniciada_en     timestamptz,
  lecturas                integer not null default 0,
  -- Pistas para encontrar al cliente: {razon_social:[], emails:[], telefonos:[], contactos:[], cuit:[]}
  cliente_pistas          jsonb not null default '{}'::jsonb,
  -- Cliente (lo confirma siempre una persona)
  id_cliente              uuid references public.clientes(id_cliente),
  cliente_codigo          text,
  cliente_nombre          text,
  cliente_confirmado_por  uuid references public.usuarios(id_usuario),
  cliente_confirmado_en   timestamptz,
  -- Encabezado
  oc_numero               text,
  oc_duplicada            jsonb,
  oc_duplicada_confirmada boolean not null default false,
  fecha_pedido            date,
  fecha_entrega           date,
  fecha_entrega_origen    text check (fecha_entrega_origen in ('pedido', 'urgente', 'plazo', 'manual')),
  urgente                 boolean not null default false,
  transporte              text,
  reparto                 text not null default 'NV' check (reparto in ('NV', 'PRUEBA', '50/50')),
  descuento_pct           numeric(5,2) not null default 0 check (descuento_pct between 0 and 100),
  observacion             text,
  -- Avisos que arma el servidor al cargar (ej. documento omitido en el chat)
  avisos_carga            jsonb not null default '[]'::jsonb,
  -- Semáforo (lo calcula la base)
  semaforo                text,
  motivos                 jsonb not null default '[]'::jsonb,
  aceptados               text[] not null default '{}',
  -- Quién y cuándo
  cargado_por             uuid not null references public.usuarios(id_usuario),
  cargado_nombre          text not null,
  cargado_en              timestamptz not null default now(),
  controlado_por          uuid references public.usuarios(id_usuario),
  controlado_en           timestamptz,
  csv_generado_por        uuid references public.usuarios(id_usuario),
  csv_generado_en         timestamptz,
  csv_veces               integer not null default 0,
  -- Ingresado (vuelve del Dragon con PED-xxxx en las observaciones)
  id_pedido_dragon        uuid,
  pedido_base             text,
  pedido_nro              text,
  ingresado_en            timestamptz,
  motivo_descarte         text,
  descartado_por          uuid references public.usuarios(id_usuario),
  descartado_en           timestamptz,
  activo                  boolean not null default true,
  actualizado_en          timestamptz not null default now(),
  unique (id_empresa, numero)
);
comment on table ventas.pedidos_recibidos is
  'Pedidos que mandan los clientes (WhatsApp, mail, OC, Excel, fotos): lectura con IA, control de una persona y CSV para el Dragon. PED-0001…';
create index pedidos_recibidos_empresa_idx on ventas.pedidos_recibidos (id_empresa, numero desc) where activo;
create index pedidos_recibidos_estado_idx on ventas.pedidos_recibidos (id_empresa, estado) where activo;
create index pedidos_recibidos_cliente_idx on ventas.pedidos_recibidos (id_empresa, id_cliente) where activo;

create or replace function ventas.tg_numero_pedido_recibido()
returns trigger language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_ultimo integer;
begin
  insert into ventas.numeracion (id_empresa, ultimo) values (new.id_empresa, 0)
  on conflict (id_empresa) do nothing;
  select ultimo_pedido_recibido into v_ultimo from ventas.numeracion
  where id_empresa = new.id_empresa for update;
  if coalesce(new.numero, 0) <= v_ultimo then
    new.numero := v_ultimo + 1;
  end if;
  update ventas.numeracion set ultimo_pedido_recibido = new.numero where id_empresa = new.id_empresa;
  return new;
end $$;

create trigger pedidos_recibidos_numero before insert on ventas.pedidos_recibidos
  for each row execute function ventas.tg_numero_pedido_recibido();

create table ventas.pedidos_recibidos_archivos (
  id_archivo   uuid primary key default gen_random_uuid(),
  id_empresa   uuid not null references public.empresas(id_empresa),
  id_pedido    uuid not null references ventas.pedidos_recibidos(id_pedido),
  storage_path text not null,
  nombre       text not null,
  tipo         text not null check (tipo in ('chat', 'texto', 'pdf', 'imagen', 'planilla', 'zip', 'otro')),
  mime         text,
  tamano       bigint,
  de_zip       boolean not null default false,
  orden        integer not null,
  creado_en    timestamptz not null default now()
);
comment on table ventas.pedidos_recibidos_archivos is
  'Archivos de cada pedido recibido (bucket privado pedidos-recibidos). Se guardan siempre: son el respaldo de lo que pidió el cliente. Lo que venía dentro de un .zip se guarda suelto (de_zip).';
create index pedidos_recibidos_archivos_idx on ventas.pedidos_recibidos_archivos (id_pedido, orden);

create table ventas.pedidos_recibidos_renglones (
  id_renglon                uuid primary key default gen_random_uuid(),
  id_empresa                uuid not null references public.empresas(id_empresa),
  id_pedido                 uuid not null references ventas.pedidos_recibidos(id_pedido),
  orden                     integer not null,
  -- Lo que leyó la IA (tal cual)
  texto_original            text,
  codigo_escrito            text,
  codigo_cliente            text,
  oem                       text,
  descripcion               text,
  confianza                 text check (confianza in ('alta', 'media', 'baja')),
  -- Código elegido: un producto del catálogo o un artículo del Dragon que no es resorte
  id_producto               uuid,
  articulo_dragon           text,
  codigo_origen             text check (codigo_origen in ('escrito', 'articulo', 'equivalencia', 'equivalencia_prefijo',
                                                          'prefijo_sugerido', 'oem', 'historial', 'medidas', 'manual')),
  codigo_no_encontrado      text,
  prefijo_sugerido          text,
  historial_compras         integer,
  sugerencias               jsonb not null default '[]'::jsonb,
  -- Cantidades y precio
  cantidad                  numeric(12,2) not null default 1 check (cantidad > 0),
  cantidad_nv               numeric(12,2) not null default 0 check (cantidad_nv >= 0),
  cantidad_prueba           numeric(12,2) not null default 0 check (cantidad_prueba >= 0),
  precio                    numeric(16,2) check (precio >= 0),
  -- Lo que pidió el cliente (para comparar con el catálogo)
  fuerza_pedida             numeric(10,1),
  largo_pedido              numeric(10,1),
  carrera_pedida            numeric(10,1),
  tubo_pedido               numeric(10,1),
  terminales_texto          text,
  cambio_pedido             text,
  -- Lo que se fabrica: null = como el catálogo. Los cambios van a la observación.
  fuerza_n                  numeric(10,1) check (fuerza_n > 0),
  id_insumo_terminal_carter uuid,
  id_insumo_terminal_vastago uuid,
  observacion               text,
  observacion_auto          text,
  medidas_confirmadas       boolean not null default false,
  -- Semáforo
  semaforo                  text,
  motivos                   jsonb not null default '[]'::jsonb,
  aceptados                 text[] not null default '{}',
  aceptado_por              uuid references public.usuarios(id_usuario),
  aceptado_en               timestamptz,
  activo                    boolean not null default true,
  actualizado_en            timestamptz not null default now(),
  check (id_producto is null or articulo_dragon is null)
);
comment on table ventas.pedidos_recibidos_renglones is
  'Renglones de un pedido recibido. id_producto (catálogo) o articulo_dragon (acople, flete…). fuerza_n y terminales null = como el catálogo; si cambian, la base arma observacion_auto.';
create index pedidos_recibidos_renglones_idx on ventas.pedidos_recibidos_renglones (id_pedido, orden) where activo;

create table ventas.clientes_identificadores (
  id_identificador uuid primary key default gen_random_uuid(),
  id_empresa       uuid not null references public.empresas(id_empresa),
  id_cliente       uuid not null references public.clientes(id_cliente),
  tipo             text not null check (tipo in ('telefono', 'email', 'contacto_whatsapp', 'cuit')),
  valor            text not null,
  confirmaciones   integer not null default 1,
  creado_por       uuid references public.usuarios(id_usuario),
  creado_en        timestamptz not null default now(),
  actualizado_en   timestamptz not null default now(),
  unique (id_empresa, tipo, valor)
);
comment on table ventas.clientes_identificadores is
  'Agenda: teléfono, mail, nombre de contacto de WhatsApp o CUIT → cliente. Se alimenta sola al controlar cada pedido recibido. valor normalizado.';

create table ventas.clientes_equivalencias (
  id_equivalencia uuid primary key default gen_random_uuid(),
  id_empresa      uuid not null references public.empresas(id_empresa),
  id_cliente      uuid not null references public.clientes(id_cliente),
  tipo            text not null check (tipo in ('prefijo', 'codigo')),
  valor           text not null,
  id_producto     uuid,
  articulo_dragon text,
  activo          boolean not null default true,
  creado_por      uuid references public.usuarios(id_usuario),
  creado_en       timestamptz not null default now(),
  check (tipo = 'prefijo' or id_producto is not null or articulo_dragon is not null)
);
comment on table ventas.clientes_equivalencias is
  'Códigos propios del cliente. tipo prefijo: valor + código NV (TA16004 → 16004). tipo codigo: su código (normalizado: solo letras y números) → código NV o artículo del Dragon.';
create unique index clientes_equivalencias_unica on ventas.clientes_equivalencias (id_empresa, id_cliente, tipo, valor) where activo;

create table ventas.clientes_ventas_config (
  id_empresa     uuid not null references public.empresas(id_empresa),
  id_cliente     uuid not null references public.clientes(id_cliente),
  reparto        text not null default 'NV' check (reparto in ('NV', 'PRUEBA', '50/50')),
  actualizado_por uuid references public.usuarios(id_usuario),
  actualizado_en timestamptz not null default now(),
  primary key (id_empresa, id_cliente)
);
comment on table ventas.clientes_ventas_config is
  'Configuración comercial por cliente. reparto: base del Dragon a la que va su pedido por defecto (NV, PRUEBA o mitad y mitad).';

-- ---------------------------------------------------------------------
-- 2) NORMALIZADORES
-- ---------------------------------------------------------------------
-- Códigos y OEM: solo letras y números, en mayúscula ("4L0 823359" = "4L0823359").
create or replace function ventas._norm_codigo(p text)
returns text language sql immutable
set search_path = ventas, public as $$
  select nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '')
$$;

-- Teléfono: los últimos 10 dígitos (+54 9 11 5883-4240 → 1158834240). Menos de 8 dígitos: nada.
create or replace function ventas._norm_tel(p text)
returns text language sql immutable
set search_path = ventas, public as $$
  select case when length(regexp_replace(coalesce(p, ''), '\D', '', 'g')) >= 8
              then right(regexp_replace(p, '\D', '', 'g'), 10) end
$$;

-- Texto: minúscula, sin acentos, espacios simples.
create or replace function ventas._norm_txt(p text)
returns text language sql stable
set search_path = ventas, public as $$
  select nullif(btrim(regexp_replace(lower(extensions.unaccent(coalesce(p, ''))), '\s+', ' ', 'g')), '')
$$;

create or replace function ventas._norm_identificador(p_tipo text, p_valor text)
returns text language sql stable
set search_path = ventas, public as $$
  select case p_tipo
    when 'telefono' then ventas._norm_tel(p_valor)
    when 'email' then nullif(lower(btrim(coalesce(p_valor, ''))), '')
    when 'cuit' then case when length(regexp_replace(coalesce(p_valor, ''), '\D', '', 'g')) = 11
                          then regexp_replace(p_valor, '\D', '', 'g') end
    else ventas._norm_txt(p_valor)
  end
$$;

-- Lista de textos de una pista ({"emails": [...]}), sin vacíos.
create or replace function ventas._pistas(p jsonb, p_clave text)
returns setof text language sql immutable
set search_path = ventas, public as $$
  select btrim(x) from jsonb_array_elements_text(
    case when jsonb_typeof(p -> p_clave) = 'array' then p -> p_clave else '[]'::jsonb end) x
  where btrim(x) <> ''
$$;

-- Registro en ventas.historial (quién, cuándo, qué).
create or replace function ventas._log_pedido(p_id uuid, p_accion text, p_detalle jsonb default null)
returns void language sql security definer
set search_path = ventas, public as $$
  insert into ventas.historial (id_empresa, tabla, id_registro, accion, antes, despues, id_usuario)
  select p.id_empresa, 'pedidos_recibidos', p.id_pedido, p_accion, null, p_detalle, auth.uid()
  from ventas.pedidos_recibidos p where p.id_pedido = p_id
$$;

-- ---------------------------------------------------------------------
-- 3) PROPUESTA DE CÓDIGO POR RENGLÓN
--
-- En este orden, y se queda con el primero que encuentra:
--   1. Código NV escrito que existe (activo). Si no es del catálogo pero
--      aparece en public.ventas.articulo, es un artículo del Dragon.
--   2. Equivalencias guardadas del cliente: código exacto o prefijo.
--   2b. Prefijo que parece agregado al código NV (TA16004 → 16004):
--      se propone en amarillo para que la persona guarde la regla.
--   3. OEM (produccion.producto_oem, sin espacios ni guiones).
--   4. Compras del cliente (public.ventas y produccion.pedidos), más cerca
--      de las medidas pedidas primero. Solo si el renglón trae alguna
--      medida o dice "resorte".
--   5. Catálogo por medidas: largo, carrera y tubo ±5 mm, fuerza igual
--      (con al menos dos datos). Se propone si hay uno solo, o uno solo
--      que el cliente ya compró.
-- Un renglón con código elegido a mano no se toca.
-- Siempre deja en "sugerencias" los del catálogo que coinciden en medidas.
-- ---------------------------------------------------------------------
create or replace function ventas._proponer_codigo(p_id_renglon uuid)
returns void language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  r          ventas.pedidos_recibidos_renglones%rowtype;
  v_emp      uuid;
  v_cli      uuid;
  v_cli_cod  text;
  v_prod     uuid;
  v_art      text;
  v_origen   text;
  v_no_enc   text;
  v_prefijo  text;
  v_hist     integer;
  v_cod      text;
  v_cc       text;
  v_m        text[];
  v_ids      uuid[];
  v_sug      jsonb := '[]'::jsonb;
  v_hsug     jsonb;
  v_medidas  integer;
  v_es_resorte boolean;
begin
  select * into r from ventas.pedidos_recibidos_renglones where id_renglon = p_id_renglon;
  if not found or r.codigo_origen = 'manual' then
    return;
  end if;
  select p.id_empresa, p.id_cliente, p.cliente_codigo into v_emp, v_cli, v_cli_cod
  from ventas.pedidos_recibidos p where p.id_pedido = r.id_pedido;

  v_cod := nullif(upper(btrim(coalesce(r.codigo_escrito, ''))), '');
  v_cc := ventas._norm_codigo(r.codigo_cliente);
  v_medidas := (r.largo_pedido is not null)::int + (r.carrera_pedida is not null)::int
             + (r.tubo_pedido is not null)::int + (r.fuerza_pedida is not null)::int;
  v_es_resorte := v_medidas > 0
    or coalesce(r.descripcion, '') ~* '(resorte|amortig|piston|pistón|gas)'
    or coalesce(r.texto_original, '') ~* '(resorte|amortig|piston|pistón)';

  -- 1) Código escrito
  if v_cod is not null then
    select p.id_producto into v_prod from produccion.productos p
    where p.id_empresa = v_emp and p.activo and upper(p.codigo_nv) = v_cod limit 1;
    if v_prod is not null then
      v_origen := 'escrito';
    else
      select max(v.articulo) into v_art from public.ventas v
      where v.id_empresa = v_emp and upper(btrim(v.articulo)) = v_cod;
      if v_art is not null then
        v_origen := 'articulo';
      else
        v_no_enc := v_cod;
      end if;
    end if;
  elsif r.codigo_cliente is not null then
    -- El "código del cliente" es directamente un código NV.
    select p.id_producto into v_prod from produccion.productos p
    where p.id_empresa = v_emp and p.activo and upper(p.codigo_nv) = upper(btrim(r.codigo_cliente)) limit 1;
    if v_prod is not null then
      v_origen := 'escrito';
    end if;
  end if;

  -- 2) Equivalencias guardadas del cliente
  if v_origen is null and v_no_enc is null and v_cli is not null and v_cc is not null then
    select e.id_producto, e.articulo_dragon into v_prod, v_art
    from ventas.clientes_equivalencias e
    where e.id_empresa = v_emp and e.id_cliente = v_cli and e.activo and e.tipo = 'codigo' and e.valor = v_cc
    limit 1;
    if found then
      v_origen := 'equivalencia';
    else
      select p.id_producto into v_prod
      from ventas.clientes_equivalencias e
      join produccion.productos p on p.id_empresa = v_emp and p.activo
        and upper(p.codigo_nv) = substr(v_cc, length(e.valor) + 1)
      where e.id_empresa = v_emp and e.id_cliente = v_cli and e.activo and e.tipo = 'prefijo'
        and v_cc like e.valor || '%' and length(v_cc) > length(e.valor)
      order by length(e.valor) desc
      limit 1;
      if v_prod is not null then
        v_origen := 'equivalencia_prefijo';
      end if;
    end if;
  end if;

  -- 2b) Prefijo pegado al código NV (sin regla guardada)
  if v_origen is null and v_no_enc is null and v_cc ~ '^[A-Z]{1,4}[0-9]{4,5}[A-Z]{0,2}$' then
    v_m := regexp_match(v_cc, '^([A-Z]{1,4})([0-9]{4,5}[A-Z]{0,2})$');
    select p.id_producto into v_prod from produccion.productos p
    where p.id_empresa = v_emp and p.activo and upper(p.codigo_nv) = v_m[2] limit 1;
    if v_prod is not null then
      v_origen := 'prefijo_sugerido';
      v_prefijo := v_m[1];
    end if;
  end if;

  -- 3) OEM
  if v_origen is null and coalesce(ventas._norm_codigo(r.oem), v_cc, ventas._norm_codigo(v_no_enc)) is not null then
    select array_agg(distinct o.id_producto) into v_ids
    from produccion.producto_oem o
    join produccion.productos p on p.id_producto = o.id_producto and p.activo
    where o.id_empresa = v_emp and o.activo
      and ventas._norm_codigo(o.codigo_oem) in (ventas._norm_codigo(r.oem), v_cc, ventas._norm_codigo(v_no_enc));
    if cardinality(v_ids) = 1 and v_no_enc is null then
      v_prod := v_ids[1];
      v_origen := 'oem';
    elsif cardinality(v_ids) >= 1 then
      v_sug := v_sug || coalesce((select jsonb_agg(jsonb_build_object('id_producto', p.id_producto,
                 'codigo', p.codigo_nv, 'motivo', 'mismo OEM') order by p.codigo_nv)
               from produccion.productos p where p.id_producto = any (v_ids)), '[]'::jsonb);
    end if;
  end if;

  -- 4) Compras del cliente
  if v_origen is null and v_no_enc is null and v_cli is not null and v_es_resorte then
    with compras as (
      select upper(btrim(v.articulo)) as cod, count(*)::int as n
      from public.ventas v where v.id_empresa = v_emp and v.id_cliente = v_cli
      group by 1
      union all
      select upper(btrim(pd.codigo_nv)), count(*)::int
      from produccion.pedidos pd
      where v_cli_cod is not null and pd.id_empresa = v_emp and pd.cliente = v_cli_cod
      group by 1
    ), c as (
      select cod, sum(n)::int as n from compras group by cod
    ), cand as (
      select p.id_producto, p.codigo_nv, c.n,
             coalesce(abs(p.largo_abierto - r.largo_pedido) / greatest(p.largo_abierto, 1), 0)
           + coalesce(abs(p.carrera - r.carrera_pedida) / greatest(p.carrera, 1), 0)
           + coalesce(abs(p.carter - r.tubo_pedido) / greatest(p.carter, 1), 0)
           + coalesce(abs(p.fuerza_n - r.fuerza_pedida) / greatest(p.fuerza_n, 1), 0) as dist
      from c join produccion.productos p on p.id_empresa = v_emp and p.activo and upper(p.codigo_nv) = c.cod
    )
    select coalesce(jsonb_agg(jsonb_build_object('id_producto', id_producto, 'codigo', codigo_nv,
             'motivo', 'lo compró ' || n || (case when n = 1 then ' vez' else ' veces' end), 'n', n)
             order by dist, n desc), '[]'::jsonb)
    into v_hsug
    from (select * from cand order by dist, n desc limit 5) x;
    if jsonb_array_length(v_hsug) > 0 then
      v_prod := (v_hsug -> 0 ->> 'id_producto')::uuid;
      v_hist := (v_hsug -> 0 ->> 'n')::int;
      v_origen := 'historial';
      v_sug := v_sug || (v_hsug - 0);
    end if;
  end if;

  -- 5) Catálogo por medidas (sugerencias siempre; propuesta si no hay otra)
  if v_medidas >= 2 then
    with m as (
      select p.id_producto, p.codigo_nv,
             exists (select 1 from public.ventas v where v.id_empresa = v_emp and v.id_cliente = v_cli
                     and upper(btrim(v.articulo)) = upper(p.codigo_nv)) as comprado,
             coalesce(abs(p.largo_abierto - r.largo_pedido), 0) + coalesce(abs(p.carrera - r.carrera_pedida), 0)
           + coalesce(abs(p.carter - r.tubo_pedido), 0) as dif
      from produccion.productos p
      where p.id_empresa = v_emp and p.activo
        and (r.largo_pedido is null or abs(p.largo_abierto - r.largo_pedido) <= 5)
        and (r.carrera_pedida is null or abs(p.carrera - r.carrera_pedida) <= 5)
        and (r.tubo_pedido is null or abs(p.carter - r.tubo_pedido) <= 5)
        and (r.fuerza_pedida is null or p.fuerza_n = r.fuerza_pedida)
      order by comprado desc, dif, p.codigo_nv
      limit 6
    )
    select array_agg(id_producto order by comprado desc, dif, codigo_nv) into v_ids from m;
    if v_origen is null and v_no_enc is null and cardinality(v_ids) >= 1 then
      if cardinality(v_ids) = 1
         or (select count(*) from produccion.productos p join public.ventas v
               on v.id_empresa = v_emp and v.id_cliente = v_cli and upper(btrim(v.articulo)) = upper(p.codigo_nv)
             where p.id_producto = any (v_ids)
             having count(distinct p.id_producto) = 1) is not null then
        v_prod := v_ids[1];
        v_origen := 'medidas';
      end if;
    end if;
    v_sug := v_sug || coalesce((select jsonb_agg(jsonb_build_object('id_producto', p.id_producto,
               'codigo', p.codigo_nv, 'motivo', 'coincide en medidas') order by array_position(v_ids, p.id_producto))
             from produccion.productos p where p.id_producto = any (v_ids)), '[]'::jsonb);
  end if;

  -- Sin repetidos ni el elegido
  select coalesce(jsonb_agg(s order by ord), '[]'::jsonb) into v_sug
  from (select distinct on (s ->> 'id_producto') s, ord
        from jsonb_array_elements(v_sug) with ordinality t(s, ord)
        where (s ->> 'id_producto')::uuid is distinct from v_prod
        order by s ->> 'id_producto', ord) x;
  select coalesce(jsonb_agg(s), '[]'::jsonb) into v_sug
  from (select s from jsonb_array_elements(v_sug) s limit 5) x;

  update ventas.pedidos_recibidos_renglones set
    id_producto = case when v_origen = 'articulo' or v_origen = 'equivalencia' and v_art is not null then null else v_prod end,
    articulo_dragon = case when v_origen in ('articulo', 'equivalencia') then v_art end,
    codigo_origen = v_origen,
    codigo_no_encontrado = v_no_enc,
    prefijo_sugerido = v_prefijo,
    historial_compras = v_hist,
    sugerencias = v_sug,
    actualizado_en = now()
  where id_renglon = p_id_renglon;
end $$;

-- ---------------------------------------------------------------------
-- 4) VALIDACIÓN (semáforo con reglas fijas)
--
-- Motivo = {nivel: rojo | amarillo | info, codigo, texto}. Un amarillo
-- aceptado por una persona queda como "aceptado". Rojo no se acepta: se
-- corrige (o se confirma explícitamente, como la OC duplicada o las
-- medidas distintas, que pasan a ser decisión de la persona).
-- ---------------------------------------------------------------------
create or replace function ventas._validar_renglon(p_id_renglon uuid)
returns void language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  r        ventas.pedidos_recibidos_renglones%rowtype;
  v_ped    ventas.pedidos_recibidos%rowtype;
  p        record;
  v_mot    jsonb := '[]'::jsonb;
  v_fuera  text[] := '{}';
  v_dentro text[] := '{}';
  v_auto   text[] := '{}';
  v_tc     record;
  v_tv     record;
  v_sem    text;
  v_cod    text;
  m        jsonb;
  v_final  jsonb := '[]'::jsonb;
begin
  select * into r from ventas.pedidos_recibidos_renglones where id_renglon = p_id_renglon;
  select * into v_ped from ventas.pedidos_recibidos where id_pedido = r.id_pedido;

  if r.id_producto is not null then
    select pr.codigo_nv, pr.largo_abierto, pr.carrera, pr.carter, pr.fuerza_n,
           pr.id_terminal_carter, pr.id_terminal_vastago
    into p from produccion.productos pr where pr.id_producto = r.id_producto;
    v_cod := p.codigo_nv;
  else
    v_cod := r.articulo_dragon;
  end if;

  -- Código
  if r.id_producto is null and r.articulo_dragon is null then
    if r.codigo_no_encontrado is not null then
      v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'codigo', 'codigo_inexistente',
        'texto', 'El código ' || r.codigo_no_encontrado || ' no existe en el catálogo ni como artículo del Dragon.');
    else
      v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'codigo', 'sin_codigo',
        'texto', 'Falta el código: elegilo del catálogo o como artículo del Dragon.');
    end if;
  elsif r.articulo_dragon is not null then
    v_mot := v_mot || jsonb_build_object('nivel', 'info', 'codigo', 'articulo',
      'texto', r.articulo_dragon || ' es un artículo del Dragon (no es un resorte).');
  end if;

  case r.codigo_origen
    when 'prefijo_sugerido' then
      v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'codigo', 'prefijo',
        'texto', r.codigo_cliente || ' → ' || v_cod || ' quitando el prefijo ' || r.prefijo_sugerido
                 || '. Guardá la regla y la próxima vez sale verde.');
    when 'historial' then
      v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'codigo', 'historial',
        'texto', 'Sin código: propuesto por las compras del cliente (' || coalesce(r.historial_compras, 0)
                 || case when r.historial_compras = 1 then ' vez).' else ' veces).' end);
    when 'medidas' then
      v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'codigo', 'por_medidas',
        'texto', 'Sin código: propuesto porque coincide en medidas con lo pedido.');
    else null;
  end case;

  if r.confianza in ('media', 'baja') and r.codigo_origen is distinct from 'manual' then
    v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'codigo', 'confianza',
      'texto', 'La lectura de este renglón es dudosa (confianza ' || r.confianza || '): revisá el original.');
  end if;

  -- Medidas pedidas contra el catálogo
  if r.id_producto is not null then
    if r.largo_pedido is not null and p.largo_abierto is not null and r.largo_pedido <> p.largo_abierto then
      if abs(r.largo_pedido - p.largo_abierto) > 5 then
        v_fuera := v_fuera || ('largo ' || r.largo_pedido::float8 || ' vs ' || p.largo_abierto::float8);
      else
        v_dentro := v_dentro || ('largo ' || r.largo_pedido::float8 || ' vs ' || p.largo_abierto::float8);
      end if;
    end if;
    if r.carrera_pedida is not null and p.carrera is not null and r.carrera_pedida <> p.carrera then
      if abs(r.carrera_pedida - p.carrera) > 5 then
        v_fuera := v_fuera || ('carrera ' || r.carrera_pedida::float8 || ' vs ' || p.carrera::float8);
      else
        v_dentro := v_dentro || ('carrera ' || r.carrera_pedida::float8 || ' vs ' || p.carrera::float8);
      end if;
    end if;
    if r.tubo_pedido is not null and p.carter is not null and r.tubo_pedido <> p.carter then
      if abs(r.tubo_pedido - p.carter) > 5 then
        v_fuera := v_fuera || ('tubo ' || r.tubo_pedido::float8 || ' vs ' || p.carter::float8);
      else
        v_dentro := v_dentro || ('tubo ' || r.tubo_pedido::float8 || ' vs ' || p.carter::float8);
      end if;
    end if;
    if r.fuerza_pedida is not null and p.fuerza_n is not null and r.fuerza_pedida <> p.fuerza_n then
      v_fuera := v_fuera || ('fuerza ' || r.fuerza_pedida::float8 || ' N vs ' || p.fuerza_n::float8 || ' N');
    end if;

    if cardinality(v_fuera) > 0 and not r.medidas_confirmadas then
      v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'codigo', 'medidas',
        'texto', 'No coincide con el ' || v_cod || ': ' || array_to_string(v_fuera, ', ') || ' (pedido vs catálogo).'
          || case when jsonb_array_length(r.sugerencias) > 0
                  then ' Coincide: ' || (select string_agg(s ->> 'codigo', ', ') from jsonb_array_elements(r.sugerencias) s
                                         where s ->> 'motivo' = 'coincide en medidas') || '.'
                  else '' end);
    elsif cardinality(v_fuera) > 0 then
      v_mot := v_mot || jsonb_build_object('nivel', 'info', 'codigo', 'medidas_confirmadas',
        'texto', 'Medidas distintas confirmadas por una persona: ' || array_to_string(v_fuera, ', ') || '.');
    end if;
    if cardinality(v_dentro) > 0 then
      v_mot := v_mot || jsonb_build_object('nivel', 'info', 'codigo', 'tolerancia',
        'texto', 'Dentro de la tolerancia de ±5 mm: ' || array_to_string(v_dentro, ', ') || '.');
    end if;

    -- Cambios respecto del catálogo → observación automática
    if r.fuerza_n is not null and r.fuerza_n is distinct from p.fuerza_n then
      v_auto := v_auto || (r.fuerza_n::float8 || 'N');
    end if;
    select i.codigo, coalesce(ventas._terminal_desc(i.descripcion), i.codigo) as descr, i.id_terminal
    into v_tc from produccion.insumos i where i.id_insumo = r.id_insumo_terminal_carter;
    select i.codigo, coalesce(ventas._terminal_desc(i.descripcion), i.codigo) as descr, i.id_terminal
    into v_tv from produccion.insumos i where i.id_insumo = r.id_insumo_terminal_vastago;
    if r.id_insumo_terminal_carter is not null and r.id_insumo_terminal_vastago is not null
       and v_tc.descr = v_tv.descr
       and (v_tc.id_terminal is distinct from p.id_terminal_carter or v_tv.id_terminal is distinct from p.id_terminal_vastago) then
      v_auto := v_auto || ('terminales ' || v_tc.descr);
    else
      if r.id_insumo_terminal_carter is not null and v_tc.id_terminal is distinct from p.id_terminal_carter then
        v_auto := v_auto || ('terminal cárter ' || v_tc.descr);
      end if;
      if r.id_insumo_terminal_vastago is not null and v_tv.id_terminal is distinct from p.id_terminal_vastago then
        v_auto := v_auto || ('terminal vástago ' || v_tv.descr);
      end if;
    end if;
  end if;

  -- Precio
  if r.precio is null then
    v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'codigo', 'sin_precio',
      'texto', 'No vino precio: cargalo a mano (o aceptá para mandarlo sin precio).');
  end if;

  -- Reparto
  if r.cantidad_nv + r.cantidad_prueba <> r.cantidad then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'codigo', 'reparto_suma',
      'texto', 'NV (' || r.cantidad_nv::float8 || ') + PRUEBA (' || r.cantidad_prueba::float8
               || ') no suman la cantidad (' || r.cantidad::float8 || ').');
  elsif v_ped.reparto = '50/50' and r.cantidad_nv <> r.cantidad_prueba then
    v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'codigo', 'reparto_impar',
      'texto', 'Mitad y mitad con cantidad impar: quedó ' || r.cantidad_nv::float8 || ' NV y '
               || r.cantidad_prueba::float8 || ' PRUEBA. Cambialo si hace falta.');
  end if;

  -- Aceptados (solo amarillos)
  for m in select * from jsonb_array_elements(v_mot) loop
    if m ->> 'nivel' = 'amarillo' and (m ->> 'codigo') = any (r.aceptados) then
      m := jsonb_set(m, '{nivel}', '"aceptado"');
    end if;
    v_final := v_final || m;
  end loop;

  v_sem := case
    when exists (select 1 from jsonb_array_elements(v_final) x where x ->> 'nivel' = 'rojo') then 'rojo'
    when exists (select 1 from jsonb_array_elements(v_final) x where x ->> 'nivel' = 'amarillo') then 'amarillo'
    else 'verde' end;

  update ventas.pedidos_recibidos_renglones set
    motivos = v_final,
    semaforo = v_sem,
    observacion_auto = nullif(array_to_string(v_auto, ', '), '')
  where id_renglon = p_id_renglon;
end $$;

-- OC ya cargada: en un pedido del Dragon (produccion.pedidos.observaciones,
-- ej. "o.c 128803") o en otro pedido recibido no descartado. Si el cliente
-- está confirmado, solo los suyos.
create or replace function ventas._oc_duplicada(p_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = ventas, produccion, public as $$
declare
  v   ventas.pedidos_recibidos%rowtype;
  v_n text;
  v_r jsonb;
begin
  select * into v from ventas.pedidos_recibidos where id_pedido = p_id;
  v_n := ltrim(regexp_replace(coalesce(v.oc_numero, ''), '\D', '', 'g'), '0');
  if length(v_n) < 4 then
    return null;
  end if;

  select jsonb_build_object('origen', 'dragon', 'base', pd.base,
           'nro', btrim(regexp_replace(pd.nro_pedido, '^\s*PED\s*X?\s*', '', 'i')),
           'texto', 'La OC ' || v.oc_numero || ' ya está cargada: pedido ' || pd.base || ' '
                    || btrim(regexp_replace(pd.nro_pedido, '^\s*PED\s*X?\s*', '', 'i')) || '.')
  into v_r
  from produccion.pedidos pd
  where pd.id_empresa = v.id_empresa
    and pd.observaciones ~ ('(^|[^0-9])0*' || v_n || '([^0-9]|$)')
    and pd.observaciones !~* ('PED-0*' || v.numero || '([^0-9]|$)')
    and (v.cliente_codigo is null or pd.cliente = v.cliente_codigo)
  order by pd.importado_en desc nulls last
  limit 1;
  if v_r is not null then
    return v_r;
  end if;

  select jsonb_build_object('origen', 'recibido', 'id_pedido', o.id_pedido, 'codigo', o.codigo,
           'texto', 'La OC ' || v.oc_numero || ' ya está en el pedido recibido ' || o.codigo || '.')
  into v_r
  from ventas.pedidos_recibidos o
  where o.id_empresa = v.id_empresa and o.activo and o.id_pedido <> v.id_pedido
    and o.estado not in ('descartado')
    and ltrim(regexp_replace(coalesce(o.oc_numero, ''), '\D', '', 'g'), '0') = v_n
    and (v.id_cliente is null or o.id_cliente is null or o.id_cliente = v.id_cliente)
  order by o.numero desc
  limit 1;
  return v_r;
end $$;

create or replace function ventas._validar_pedido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v     ventas.pedidos_recibidos%rowtype;
  v_mot jsonb := '[]'::jsonb;
  v_dup jsonb;
  m     jsonb;
  v_fin jsonb := '[]'::jsonb;
  v_sem text;
  r_id  uuid;
begin
  select * into v from ventas.pedidos_recibidos where id_pedido = p_id;
  if v.estado in ('leyendo', 'error_lectura') then
    return;
  end if;

  for r_id in select id_renglon from ventas.pedidos_recibidos_renglones where id_pedido = p_id and activo loop
    perform ventas._validar_renglon(r_id);
  end loop;

  if v.tipo_detectado is not null and v.tipo_detectado <> 'pedido' then
    v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'codigo', 'tipo',
      'texto', 'La lectura dice que esto es una ' || v.tipo_detectado
               || ', no un pedido. Si es una consulta, abrila en el cotizador o descartala.');
  end if;
  if v.id_cliente is null then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'codigo', 'cliente',
      'texto', 'Falta confirmar el cliente.');
  end if;
  if not exists (select 1 from ventas.pedidos_recibidos_renglones where id_pedido = p_id and activo) then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'codigo', 'sin_renglones',
      'texto', 'El pedido no tiene renglones.');
  end if;

  v_dup := ventas._oc_duplicada(p_id);
  if v_dup is not null and not v.oc_duplicada_confirmada then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'codigo', 'oc_duplicada', 'texto', v_dup ->> 'texto');
  elsif v_dup is not null then
    v_mot := v_mot || jsonb_build_object('nivel', 'info', 'codigo', 'oc_duplicada',
      'texto', (v_dup ->> 'texto') || ' Se confirmó seguir igual.');
  end if;

  if v.fecha_entrega_origen = 'urgente' then
    v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'codigo', 'fecha_urgente',
      'texto', 'Sin fecha de entrega: como dice "urgente", se puso hoy. Revisala.');
  end if;
  if v.fecha_entrega is null then
    v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'codigo', 'sin_fecha', 'texto', 'Falta la fecha de entrega.');
  end if;

  for m in select * from jsonb_array_elements(v.avisos_carga) loop
    v_mot := v_mot || m;
  end loop;

  for m in select * from jsonb_array_elements(v_mot) loop
    if m ->> 'nivel' = 'amarillo' and (m ->> 'codigo') = any (v.aceptados) then
      m := jsonb_set(m, '{nivel}', '"aceptado"');
    end if;
    v_fin := v_fin || m;
  end loop;

  v_sem := case
    when exists (select 1 from jsonb_array_elements(v_fin) x where x ->> 'nivel' = 'rojo')
      or exists (select 1 from ventas.pedidos_recibidos_renglones where id_pedido = p_id and activo and semaforo = 'rojo')
      then 'rojo'
    when exists (select 1 from jsonb_array_elements(v_fin) x where x ->> 'nivel' = 'amarillo')
      or exists (select 1 from ventas.pedidos_recibidos_renglones where id_pedido = p_id and activo and semaforo = 'amarillo')
      then 'amarillo'
    else 'verde' end;

  update ventas.pedidos_recibidos set motivos = v_fin, semaforo = v_sem, oc_duplicada = v_dup
  where id_pedido = p_id;
end $$;

-- Cantidades por base según el reparto (cuando no cierran con la cantidad).
create or replace function ventas._repartir(p_id uuid, p_forzar boolean default false)
returns void language sql security definer
set search_path = ventas, public as $$
  update ventas.pedidos_recibidos_renglones r set
    cantidad_nv = case p.reparto when 'NV' then r.cantidad when 'PRUEBA' then 0 else ceil(r.cantidad / 2) end,
    cantidad_prueba = case p.reparto when 'NV' then 0 when 'PRUEBA' then r.cantidad else r.cantidad - ceil(r.cantidad / 2) end
  from ventas.pedidos_recibidos p
  where p.id_pedido = r.id_pedido and r.id_pedido = p_id and r.activo
    and (p_forzar or r.cantidad_nv + r.cantidad_prueba <> r.cantidad
         or (p.reparto = 'NV' and r.cantidad_prueba <> 0) or (p.reparto = 'PRUEBA' and r.cantidad_nv <> 0))
$$;

-- ---------------------------------------------------------------------
-- 5) FUNCIONES DE LA PANTALLA
-- ---------------------------------------------------------------------
-- Antes de subir los archivos: empresa y un id nuevo para la carpeta.
create or replace function ventas.preparar_pedido_recibido()
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  return jsonb_build_object('id_empresa', v_empresa, 'id_pedido', gen_random_uuid());
end $$;

-- Alta: queda "Leyendo". p = {id_pedido, origen, texto_pegado, archivos: [...], avisos: [...], pistas: {...}}
create or replace function ventas.crear_pedido_recibido(p jsonb)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_id      uuid := coalesce(nullif(p ->> 'id_pedido', '')::uuid, gen_random_uuid());
  v_nombre  text;
  v_codigo  text;
  a         jsonb;
  v_orden   integer := 0;
begin
  if coalesce(jsonb_array_length(p -> 'archivos'), 0) = 0 and nullif(btrim(coalesce(p ->> 'texto_pegado', '')), '') is null then
    raise exception 'Subí al menos un archivo o pegá el texto del pedido.';
  end if;
  select coalesce(u.nombre, 'Usuario') into v_nombre from public.usuarios u where u.id_usuario = auth.uid();

  insert into ventas.pedidos_recibidos (id_pedido, id_empresa, numero, origen, texto_pegado, avisos_carga,
    cliente_pistas, cargado_por, cargado_nombre)
  values (v_id, v_empresa, 0, coalesce(nullif(p ->> 'origen', ''), 'pagina'),
    nullif(btrim(coalesce(p ->> 'texto_pegado', '')), ''),
    coalesce(p -> 'avisos', '[]'::jsonb), coalesce(p -> 'pistas', '{}'::jsonb),
    auth.uid(), coalesce(v_nombre, 'Usuario'))
  returning codigo into v_codigo;

  for a in select * from jsonb_array_elements(coalesce(p -> 'archivos', '[]'::jsonb)) loop
    v_orden := v_orden + 1;
    if (a ->> 'storage_path') not like v_empresa::text || '/' || v_id::text || '/%' then
      raise exception 'Archivo fuera de la carpeta del pedido.';
    end if;
    insert into ventas.pedidos_recibidos_archivos (id_empresa, id_pedido, storage_path, nombre, tipo, mime,
      tamano, de_zip, orden)
    values (v_empresa, v_id, a ->> 'storage_path', coalesce(nullif(a ->> 'nombre', ''), 'archivo'),
      coalesce(nullif(a ->> 'tipo', ''), 'otro'), a ->> 'mime', nullif(a ->> 'tamano', '')::bigint,
      coalesce((a ->> 'de_zip')::boolean, false), v_orden);
  end loop;

  perform ventas._log_pedido(v_id, 'alta', jsonb_build_object('archivos', v_orden));
  return jsonb_build_object('id_pedido', v_id, 'codigo', v_codigo);
end $$;

-- Toma la lectura (evita que dos pantallas lean el mismo pedido a la vez).
-- true = esta llamada lee; false = ya hay una lectura en curso o no corresponde.
create or replace function ventas.iniciar_lectura_pedido(p_id uuid)
returns boolean language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.pedidos_recibidos set
    estado = 'leyendo', lectura_iniciada_en = now(), lecturas = lecturas + 1, error_lectura = null,
    actualizado_en = now()
  where id_pedido = p_id and id_empresa = v_empresa and activo
    and estado in ('leyendo', 'error_lectura')
    and (lectura_iniciada_en is null or lectura_iniciada_en < now() - interval '6 minutes' or estado = 'error_lectura');
  return found;
end $$;

create or replace function ventas.error_lectura_pedido(p_id uuid, p_mensaje text)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.pedidos_recibidos set estado = 'error_lectura', lectura_iniciada_en = null,
    error_lectura = left(coalesce(nullif(btrim(p_mensaje), ''), 'No se pudo leer.'), 1000), actualizado_en = now()
  where id_pedido = p_id and id_empresa = v_empresa and estado = 'leyendo';
  perform ventas._log_pedido(p_id, 'error_lectura', jsonb_build_object('error', left(p_mensaje, 300)));
end $$;

-- Número que vino del texto de la IA (acepta "1.234,56", "1234.5", 700).
create or replace function ventas._num(p jsonb)
returns numeric language plpgsql immutable
set search_path = ventas, public as $$
declare
  t text;
begin
  if p is null or jsonb_typeof(p) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p) = 'number' then
    return (p #>> '{}')::numeric;
  end if;
  t := regexp_replace(p #>> '{}', '[^0-9,.\-]', '', 'g');
  if t = '' then
    return null;
  end if;
  if t ~ ',' then
    t := replace(replace(t, '.', ''), ',', '.');
  elsif t !~ '^-?\d+\.\d{1,2}$' then
    t := replace(t, '.', '');
  end if;
  return t::numeric;
exception when others then
  return null;
end $$;

-- Fecha AAAA-MM-DD de la IA, o null.
create or replace function ventas._fecha(p text)
returns date language plpgsql immutable
set search_path = ventas, public as $$
begin
  if p ~ '^\d{4}-\d{2}-\d{2}$' then
    return p::date;
  end if;
  return null;
exception when others then
  return null;
end $$;

-- Guarda lo que leyó la IA y arma la propuesta. p_pistas = pistas del
-- servidor (remitentes del chat), se suman a las de la IA.
create or replace function ventas.guardar_lectura_pedido(p_id uuid, p_resultado jsonb, p_pistas jsonb default '{}'::jsonb)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v         ventas.pedidos_recibidos%rowtype;
  v_tipo    text := coalesce(nullif(p_resultado ->> 'tipo', ''), 'otro');
  v_pistas  jsonb := '{}'::jsonb;
  k         text;
  r         jsonb;
  v_orden   integer := 0;
  v_hoy     date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_plazo   integer;
  v_entrega date;
  v_origen  text;
  v_conf    text;
  v_rid     uuid;
  v_obs     text;
begin
  select * into v from ventas.pedidos_recibidos where id_pedido = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'El pedido no existe.';
  end if;
  if v.estado <> 'leyendo' then
    raise exception 'Este pedido ya se leyó.';
  end if;
  if v_tipo not in ('pedido', 'consulta', 'postventa', 'otro') then
    v_tipo := 'otro';
  end if;

  -- Pistas: las de la IA + las del servidor + las que ya tenía.
  foreach k in array array['razon_social', 'emails', 'telefonos', 'contactos', 'cuit'] loop
    v_pistas := v_pistas || jsonb_build_object(k, coalesce((
      select jsonb_agg(distinct x) from (
        select ventas._pistas(p_resultado -> 'cliente_pistas', k) x
        union select ventas._pistas(p_pistas, k)
        union select ventas._pistas(v.cliente_pistas, k)) s where x is not null), '[]'::jsonb));
  end loop;

  select c.plazo_entrega_dias into v_plazo from ventas.configuracion c where c.id_empresa = v_empresa;
  v_entrega := ventas._fecha(p_resultado ->> 'fecha_entrega');
  v_origen := 'pedido';
  if v_entrega is null and coalesce((p_resultado ->> 'urgente')::boolean, false) then
    v_entrega := v_hoy;
    v_origen := 'urgente';
  elsif v_entrega is null then
    v_entrega := v_hoy + coalesce(v_plazo, 15);
    v_origen := 'plazo';
  end if;

  v_obs := nullif(btrim(concat_ws(' ',
    case when coalesce((p_resultado ->> 'urgente')::boolean, false) then 'urgente' end,
    nullif(btrim(coalesce(p_resultado ->> 'transporte', '')), ''))), '');

  update ventas.pedidos_recibidos set
    resultado_ia = p_resultado,
    tipo_detectado = v_tipo,
    notas_ia = nullif(btrim(coalesce(p_resultado ->> 'notas', '')), ''),
    cliente_pistas = v_pistas,
    oc_numero = nullif(btrim(coalesce(p_resultado ->> 'oc_numero', '')), ''),
    fecha_pedido = ventas._fecha(p_resultado ->> 'fecha_pedido'),
    fecha_entrega = v_entrega,
    fecha_entrega_origen = v_origen,
    urgente = coalesce((p_resultado ->> 'urgente')::boolean, false),
    transporte = nullif(btrim(coalesce(p_resultado ->> 'transporte', '')), ''),
    observacion = coalesce(observacion, v_obs),
    estado = 'para_controlar',
    lectura_iniciada_en = null,
    error_lectura = null,
    actualizado_en = now()
  where id_pedido = p_id;

  -- Renglones: solo si es un pedido (una consulta no inventa renglones).
  update ventas.pedidos_recibidos_renglones set activo = false where id_pedido = p_id and activo;
  if v_tipo = 'pedido' then
    for r in select * from jsonb_array_elements(coalesce(p_resultado -> 'renglones', '[]'::jsonb)) loop
      v_orden := v_orden + 1;
      v_conf := coalesce(nullif(r ->> 'confianza', ''), 'media');
      if v_conf not in ('alta', 'media', 'baja') then
        v_conf := 'media';
      end if;
      insert into ventas.pedidos_recibidos_renglones (id_empresa, id_pedido, orden, texto_original,
        codigo_escrito, codigo_cliente, oem, descripcion, confianza, cantidad, precio,
        fuerza_pedida, largo_pedido, carrera_pedida, tubo_pedido, terminales_texto, cambio_pedido, observacion)
      values (v_empresa, p_id, v_orden, nullif(btrim(coalesce(r ->> 'texto_original', '')), ''),
        nullif(btrim(coalesce(r ->> 'codigo_nv', '')), ''), nullif(btrim(coalesce(r ->> 'codigo_cliente', '')), ''),
        nullif(btrim(coalesce(r ->> 'oem', '')), ''), nullif(btrim(coalesce(r ->> 'descripcion', '')), ''),
        v_conf, greatest(coalesce(ventas._num(r -> 'cantidad'), 1), 0.01), ventas._num(r -> 'precio_unitario'),
        ventas._num(r -> 'fuerza_n'), ventas._num(r -> 'largo_mm'), ventas._num(r -> 'carrera_mm'),
        ventas._num(r -> 'tubo_mm'), nullif(btrim(coalesce(r ->> 'terminales_texto', '')), ''),
        nullif(btrim(coalesce(r ->> 'cambio_pedido', '')), ''), nullif(btrim(coalesce(r ->> 'cambio_pedido', '')), ''))
      returning id_renglon into v_rid;
      perform ventas._proponer_codigo(v_rid);
    end loop;
  end if;

  perform ventas._repartir(p_id, true);
  perform ventas._validar_pedido(p_id);
  perform ventas._log_pedido(p_id, 'lectura', jsonb_build_object('tipo', v_tipo, 'renglones', v_orden));
end $$;

-- Sin lectura (error o a propósito): se carga a mano.
create or replace function ventas.cargar_a_mano_pedido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_hoy     date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  update ventas.pedidos_recibidos p set estado = 'para_controlar', lectura_iniciada_en = null,
    tipo_detectado = coalesce(tipo_detectado, 'pedido'),
    fecha_entrega = coalesce(fecha_entrega, v_hoy + coalesce((select c.plazo_entrega_dias from ventas.configuracion c
                                                             where c.id_empresa = p.id_empresa), 15)),
    fecha_entrega_origen = coalesce(fecha_entrega_origen, 'plazo'),
    actualizado_en = now()
  where id_pedido = p_id and id_empresa = v_empresa and activo and estado in ('leyendo', 'error_lectura');
  if not found then
    raise exception 'Este pedido no está esperando lectura.';
  end if;
  perform ventas._validar_pedido(p_id);
  perform ventas._log_pedido(p_id, 'a_mano', null);
end $$;

-- Cliente confirmado por una persona. Trae su descuento y su reparto, y
-- vuelve a proponer los códigos (sus equivalencias y su historial).
create or replace function ventas.confirmar_cliente_pedido(p_id uuid, p_id_cliente uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_cli     public.clientes%rowtype;
  v         ventas.pedidos_recibidos%rowtype;
  v_rid     uuid;
begin
  select * into v from ventas.pedidos_recibidos where id_pedido = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'El pedido no existe.';
  end if;
  if v.estado not in ('para_controlar') then
    raise exception 'Solo se cambia el cliente de un pedido para controlar.';
  end if;
  select * into v_cli from public.clientes c where c.id_cliente = p_id_cliente and c.id_empresa = v_empresa;
  if not found then
    raise exception 'El cliente no existe.';
  end if;
  if v_cli.codigo_gestion is null then
    raise exception 'Ese cliente no tiene código del Dragon: no se le puede cargar un pedido.';
  end if;

  update ventas.pedidos_recibidos set
    id_cliente = v_cli.id_cliente, cliente_codigo = v_cli.codigo_gestion, cliente_nombre = v_cli.razon_social,
    cliente_confirmado_por = auth.uid(), cliente_confirmado_en = now(),
    descuento_pct = case when v.id_cliente is distinct from v_cli.id_cliente
                         then coalesce(v_cli.descuento_pct, 0) else descuento_pct end,
    reparto = case when v.id_cliente is distinct from v_cli.id_cliente
                   then coalesce((select cv.reparto from ventas.clientes_ventas_config cv
                                  where cv.id_empresa = v_empresa and cv.id_cliente = v_cli.id_cliente), 'NV')
                   else reparto end,
    oc_duplicada_confirmada = false,
    actualizado_en = now()
  where id_pedido = p_id;

  for v_rid in select id_renglon from ventas.pedidos_recibidos_renglones where id_pedido = p_id and activo loop
    perform ventas._proponer_codigo(v_rid);
  end loop;
  perform ventas._repartir(p_id, v.id_cliente is distinct from v_cli.id_cliente);
  perform ventas._validar_pedido(p_id);
  perform ventas._log_pedido(p_id, 'cliente', jsonb_build_object('cliente', v_cli.codigo_gestion || ' ' || v_cli.razon_social));
end $$;

-- Guardar lo que corrigió la persona: encabezado y todos los renglones.
-- p.renglones = lista completa (con id_renglon = existente; sin id = nuevo;
-- los que no vienen se dan de baja lógica).
create or replace function ventas.guardar_pedido_recibido(p_id uuid, p jsonb)
returns void language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v         ventas.pedidos_recibidos%rowtype;
  r         jsonb;
  v_rid     uuid;
  v_ids     uuid[] := '{}';
  v_orden   integer := 0;
  v_prod    uuid;
  v_art     text;
  v_reparto text;
  v_viejo   ventas.pedidos_recibidos_renglones%rowtype;
  v_ac      text[];
begin
  select * into v from ventas.pedidos_recibidos where id_pedido = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'El pedido no existe.';
  end if;
  if v.estado <> 'para_controlar' then
    raise exception 'Este pedido ya está controlado. Tocá "Reabrir" para corregirlo.';
  end if;

  v_reparto := coalesce(nullif(p ->> 'reparto', ''), v.reparto);
  if v_reparto not in ('NV', 'PRUEBA', '50/50') then
    raise exception 'Reparto inválido.';
  end if;
  if (p ? 'fecha_entrega') and ventas._fecha(p ->> 'fecha_entrega') is null then
    raise exception 'Falta la fecha de entrega.';
  end if;

  update ventas.pedidos_recibidos set
    oc_numero = case when p ? 'oc_numero' then nullif(btrim(coalesce(p ->> 'oc_numero', '')), '') else oc_numero end,
    fecha_entrega = case when p ? 'fecha_entrega' then ventas._fecha(p ->> 'fecha_entrega') else fecha_entrega end,
    fecha_entrega_origen = case when p ? 'fecha_entrega' and ventas._fecha(p ->> 'fecha_entrega') is distinct from fecha_entrega
                                then 'manual' else fecha_entrega_origen end,
    reparto = v_reparto,
    descuento_pct = case when p ? 'descuento_pct' then coalesce(ventas._num(p -> 'descuento_pct'), 0) else descuento_pct end,
    observacion = case when p ? 'observacion' then nullif(btrim(coalesce(p ->> 'observacion', '')), '') else observacion end,
    oc_duplicada_confirmada = case when p ? 'oc_duplicada_confirmada' then coalesce((p ->> 'oc_duplicada_confirmada')::boolean, false)
                                   else oc_duplicada_confirmada end,
    aceptados = case when p ? 'aceptados' then array(select distinct jsonb_array_elements_text(p -> 'aceptados'))
                     else aceptados end,
    actualizado_en = now()
  where id_pedido = p_id;
  -- La OC cambió: la confirmación anterior ya no vale.
  update ventas.pedidos_recibidos set oc_duplicada_confirmada = false
  where id_pedido = p_id and oc_numero is distinct from v.oc_numero and not coalesce((p ->> 'oc_duplicada_confirmada')::boolean, false);

  if p ? 'renglones' then
    for r in select * from jsonb_array_elements(p -> 'renglones') loop
      v_orden := v_orden + 1;
      v_rid := nullif(r ->> 'id_renglon', '')::uuid;
      v_prod := nullif(r ->> 'id_producto', '')::uuid;
      v_art := nullif(upper(btrim(coalesce(r ->> 'articulo_dragon', ''))), '');
      if v_prod is not null then
        v_art := null;
        perform 1 from produccion.productos pr where pr.id_producto = v_prod and pr.id_empresa = v_empresa and pr.activo;
        if not found then
          raise exception 'Renglón %: el código no existe en el catálogo.', v_orden;
        end if;
      elsif v_art is not null then
        perform 1 from public.ventas ve where ve.id_empresa = v_empresa and upper(btrim(ve.articulo)) = v_art;
        if not found then
          raise exception 'Renglón %: % no es un artículo del Dragon (no aparece en ninguna venta).', v_orden, v_art;
        end if;
      end if;
      if coalesce(ventas._num(r -> 'cantidad'), 0) <= 0 then
        raise exception 'Renglón %: la cantidad tiene que ser mayor que 0.', v_orden;
      end if;
      select array(select distinct jsonb_array_elements_text(coalesce(r -> 'aceptados', '[]'::jsonb))) into v_ac;

      if v_rid is not null then
        select * into v_viejo from ventas.pedidos_recibidos_renglones
        where id_renglon = v_rid and id_pedido = p_id and activo;
        if not found then
          raise exception 'Renglón %: no existe.', v_orden;
        end if;
        update ventas.pedidos_recibidos_renglones set
          orden = v_orden,
          id_producto = v_prod,
          articulo_dragon = v_art,
          codigo_origen = case when v_prod is not distinct from v_viejo.id_producto
                                 and v_art is not distinct from v_viejo.articulo_dragon then codigo_origen
                               else 'manual' end,
          codigo_no_encontrado = case when v_prod is null and v_art is null then codigo_no_encontrado end,
          cantidad = ventas._num(r -> 'cantidad'),
          cantidad_nv = coalesce(ventas._num(r -> 'cantidad_nv'), 0),
          cantidad_prueba = coalesce(ventas._num(r -> 'cantidad_prueba'), 0),
          precio = ventas._num(r -> 'precio'),
          fuerza_pedida = ventas._num(r -> 'fuerza_pedida'),
          largo_pedido = ventas._num(r -> 'largo_pedido'),
          carrera_pedida = ventas._num(r -> 'carrera_pedida'),
          tubo_pedido = ventas._num(r -> 'tubo_pedido'),
          fuerza_n = ventas._num(r -> 'fuerza_n'),
          id_insumo_terminal_carter = nullif(r ->> 'id_insumo_terminal_carter', '')::uuid,
          id_insumo_terminal_vastago = nullif(r ->> 'id_insumo_terminal_vastago', '')::uuid,
          observacion = nullif(btrim(coalesce(r ->> 'observacion', '')), ''),
          -- Cambió el código: la confirmación de medidas ya no vale.
          medidas_confirmadas = case when v_prod is distinct from v_viejo.id_producto then false
                                     else coalesce((r ->> 'medidas_confirmadas')::boolean, false) end,
          aceptados = v_ac,
          aceptado_por = case when v_ac is distinct from v_viejo.aceptados then auth.uid() else aceptado_por end,
          aceptado_en = case when v_ac is distinct from v_viejo.aceptados then now() else aceptado_en end,
          actualizado_en = now()
        where id_renglon = v_rid;
      else
        insert into ventas.pedidos_recibidos_renglones (id_empresa, id_pedido, orden, id_producto, articulo_dragon,
          codigo_origen, cantidad, cantidad_nv, cantidad_prueba, precio, fuerza_pedida, largo_pedido, carrera_pedida,
          tubo_pedido, fuerza_n, id_insumo_terminal_carter, id_insumo_terminal_vastago, observacion, confianza,
          aceptados, codigo_cliente, descripcion)
        values (v_empresa, p_id, v_orden, v_prod, v_art,
          case when v_prod is not null or v_art is not null then 'manual' end,
          ventas._num(r -> 'cantidad'), coalesce(ventas._num(r -> 'cantidad_nv'), 0),
          coalesce(ventas._num(r -> 'cantidad_prueba'), 0), ventas._num(r -> 'precio'),
          ventas._num(r -> 'fuerza_pedida'), ventas._num(r -> 'largo_pedido'), ventas._num(r -> 'carrera_pedida'),
          ventas._num(r -> 'tubo_pedido'), ventas._num(r -> 'fuerza_n'),
          nullif(r ->> 'id_insumo_terminal_carter', '')::uuid, nullif(r ->> 'id_insumo_terminal_vastago', '')::uuid,
          nullif(btrim(coalesce(r ->> 'observacion', '')), ''), 'alta', v_ac,
          nullif(btrim(coalesce(r ->> 'codigo_cliente', '')), ''), nullif(btrim(coalesce(r ->> 'descripcion', '')), ''))
        returning id_renglon into v_rid;
      end if;
      v_ids := v_ids || v_rid;
    end loop;

    update ventas.pedidos_recibidos_renglones set activo = false, actualizado_en = now()
    where id_pedido = p_id and activo and id_renglon <> all (v_ids);

    -- Renglones sin código elegido a mano: se vuelve a proponer (puede haber
    -- cambiado una medida pedida).
    for v_rid in select id_renglon from ventas.pedidos_recibidos_renglones
                 where id_pedido = p_id and activo and id_producto is null and articulo_dragon is null
                   and codigo_origen is distinct from 'manual' loop
      perform ventas._proponer_codigo(v_rid);
    end loop;
  end if;

  perform ventas._repartir(p_id, v_reparto is distinct from v.reparto);
  perform ventas._validar_pedido(p_id);
end $$;

-- Reparto por defecto del cliente (NV / PRUEBA / 50/50).
create or replace function ventas.guardar_reparto_cliente(p_id_cliente uuid, p_reparto text)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  if p_reparto not in ('NV', 'PRUEBA', '50/50') then
    raise exception 'Reparto inválido.';
  end if;
  perform 1 from public.clientes c where c.id_cliente = p_id_cliente and c.id_empresa = v_empresa;
  if not found then
    raise exception 'El cliente no existe.';
  end if;
  insert into ventas.clientes_ventas_config (id_empresa, id_cliente, reparto, actualizado_por)
  values (v_empresa, p_id_cliente, p_reparto, auth.uid())
  on conflict (id_empresa, id_cliente) do update
    set reparto = excluded.reparto, actualizado_por = auth.uid(), actualizado_en = now();
end $$;

-- Código del cliente → código NV (o regla de prefijo). Después vuelve a
-- proponer los renglones de ese pedido que no se eligieron a mano.
-- p = {id_cliente, tipo: 'codigo' | 'prefijo', valor, id_producto?, articulo_dragon?, id_pedido?}
create or replace function ventas.guardar_equivalencia_cliente(p jsonb)
returns void language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_cli     uuid := nullif(p ->> 'id_cliente', '')::uuid;
  v_tipo    text := p ->> 'tipo';
  v_valor   text := ventas._norm_codigo(p ->> 'valor');
  v_prod    uuid := nullif(p ->> 'id_producto', '')::uuid;
  v_art     text := nullif(upper(btrim(coalesce(p ->> 'articulo_dragon', ''))), '');
  v_ped     uuid := nullif(p ->> 'id_pedido', '')::uuid;
  v_rid     uuid;
begin
  perform 1 from public.clientes c where c.id_cliente = v_cli and c.id_empresa = v_empresa;
  if not found then
    raise exception 'Confirmá el cliente antes de guardar sus códigos.';
  end if;
  if v_tipo not in ('codigo', 'prefijo') or v_valor is null then
    raise exception 'Falta el código del cliente.';
  end if;
  if v_tipo = 'prefijo' and v_valor !~ '^[A-Z]{1,6}$' then
    raise exception 'El prefijo tiene que ser de letras (ej. TA).';
  end if;
  if v_tipo = 'codigo' and v_prod is null and v_art is null then
    raise exception 'Elegí el código NV al que corresponde.';
  end if;
  if v_prod is not null then
    perform 1 from produccion.productos pr where pr.id_producto = v_prod and pr.id_empresa = v_empresa and pr.activo;
    if not found then
      raise exception 'El código NV no existe.';
    end if;
    v_art := null;
  end if;

  update ventas.clientes_equivalencias set activo = false
  where id_empresa = v_empresa and id_cliente = v_cli and tipo = v_tipo and valor = v_valor and activo;
  insert into ventas.clientes_equivalencias (id_empresa, id_cliente, tipo, valor, id_producto, articulo_dragon, creado_por)
  values (v_empresa, v_cli, v_tipo, v_valor, case when v_tipo = 'codigo' then v_prod end,
          case when v_tipo = 'codigo' then v_art end, auth.uid());

  if v_ped is not null then
    perform 1 from ventas.pedidos_recibidos where id_pedido = v_ped and id_empresa = v_empresa and estado = 'para_controlar';
    if found then
      for v_rid in select id_renglon from ventas.pedidos_recibidos_renglones
                   where id_pedido = v_ped and activo and codigo_cliente is not null
                     and (codigo_origen is null or codigo_origen in ('prefijo_sugerido', 'historial', 'medidas', 'manual')) loop
        -- El renglón que se corrigió a mano y ahora tiene regla: pasa a "equivalencia".
        update ventas.pedidos_recibidos_renglones set codigo_origen = null
        where id_renglon = v_rid and codigo_origen = 'manual'
          and (v_tipo = 'prefijo' and ventas._norm_codigo(codigo_cliente) like v_valor || '%'
               or v_tipo = 'codigo' and ventas._norm_codigo(codigo_cliente) = v_valor);
        perform ventas._proponer_codigo(v_rid);
      end loop;
      perform ventas._validar_pedido(v_ped);
    end if;
  end if;
end $$;

create or replace function ventas.baja_equivalencia_cliente(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.clientes_equivalencias set activo = false where id_equivalencia = p_id and id_empresa = v_empresa;
end $$;

-- Controlado: exige 0 rojos. Los amarillos sin revisar se aceptan solo si
-- la persona lo confirma (p_aceptar_amarillos). Aprende los identificadores
-- del cliente (agenda).
create or replace function ventas.marcar_controlado_pedido(p_id uuid, p_aceptar_amarillos boolean default false)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v         ventas.pedidos_recibidos%rowtype;
  v_rojos   integer;
  v_amar    integer;
  k         text;
  x         text;
  v_val     text;
  v_tipo    text;
begin
  select * into v from ventas.pedidos_recibidos where id_pedido = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'El pedido no existe.';
  end if;
  if v.estado <> 'para_controlar' then
    raise exception 'Este pedido no está para controlar.';
  end if;
  perform ventas._validar_pedido(p_id);
  select * into v from ventas.pedidos_recibidos where id_pedido = p_id;

  select (select count(*) from jsonb_array_elements(v.motivos) m where m ->> 'nivel' = 'rojo')
       + (select count(*) from ventas.pedidos_recibidos_renglones where id_pedido = p_id and activo and semaforo = 'rojo')
  into v_rojos;
  if v_rojos > 0 then
    raise exception 'Hay % % en rojo: corregilos antes de marcar como controlado.', v_rojos,
      case when v_rojos = 1 then 'aviso' else 'avisos' end;
  end if;
  select (select count(*) from jsonb_array_elements(v.motivos) m where m ->> 'nivel' = 'amarillo')
       + (select count(*) from ventas.pedidos_recibidos_renglones r, jsonb_array_elements(r.motivos) m
          where r.id_pedido = p_id and r.activo and m ->> 'nivel' = 'amarillo')
  into v_amar;
  if v_amar > 0 and not p_aceptar_amarillos then
    raise exception 'Quedan % % en amarillo sin revisar.', v_amar, case when v_amar = 1 then 'aviso' else 'avisos' end
      using hint = 'Confirmá para aceptarlos.';
  end if;

  -- Acepta los amarillos que quedaban (quién y cuándo).
  update ventas.pedidos_recibidos_renglones r set
    aceptados = array(select distinct unnest(r.aceptados || array(
      select m ->> 'codigo' from jsonb_array_elements(r.motivos) m where m ->> 'nivel' = 'amarillo'))),
    aceptado_por = auth.uid(), aceptado_en = now()
  where r.id_pedido = p_id and r.activo and r.semaforo = 'amarillo';
  update ventas.pedidos_recibidos set aceptados = array(select distinct unnest(aceptados || array(
      select m ->> 'codigo' from jsonb_array_elements(motivos) m where m ->> 'nivel' = 'amarillo')))
  where id_pedido = p_id;
  perform ventas._validar_pedido(p_id);

  update ventas.pedidos_recibidos set estado = 'controlado', controlado_por = auth.uid(), controlado_en = now(),
    actualizado_en = now()
  where id_pedido = p_id;

  -- Agenda: lo que trajo el pedido queda asociado al cliente.
  foreach k in array array['telefonos', 'emails', 'contactos', 'cuit'] loop
    v_tipo := case k when 'telefonos' then 'telefono' when 'emails' then 'email'
                     when 'contactos' then 'contacto_whatsapp' else 'cuit' end;
    for x in select ventas._pistas(v.cliente_pistas, k) loop
      v_val := ventas._norm_identificador(v_tipo, x);
      continue when v_val is null;
      insert into ventas.clientes_identificadores (id_empresa, id_cliente, tipo, valor, creado_por)
      values (v_empresa, v.id_cliente, v_tipo, v_val, auth.uid())
      on conflict (id_empresa, tipo, valor) do update set
        confirmaciones = case when ventas.clientes_identificadores.id_cliente = excluded.id_cliente
                              then ventas.clientes_identificadores.confirmaciones + 1 else 1 end,
        id_cliente = excluded.id_cliente,
        actualizado_en = now();
    end loop;
  end loop;

  perform ventas._log_pedido(p_id, 'controlado', jsonb_build_object('amarillos_aceptados', v_amar));
end $$;

-- Vuelve a "Para controlar" (para corregir). Un pedido ya ingresado en el
-- Dragon no se reabre.
create or replace function ventas.reabrir_pedido_recibido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.pedidos_recibidos set estado = 'para_controlar', controlado_por = null, controlado_en = null,
    actualizado_en = now()
  where id_pedido = p_id and id_empresa = v_empresa and activo and estado in ('controlado', 'csv_generado');
  if not found then
    raise exception 'Solo se reabre un pedido controlado o con CSV generado (no uno ingresado o descartado).';
  end if;
  perform ventas._validar_pedido(p_id);
  perform ventas._log_pedido(p_id, 'reabierto', null);
end $$;

-- CSV generado (se puede volver a bajar).
create or replace function ventas.registrar_csv_pedido(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.pedidos_recibidos set estado = 'csv_generado', csv_generado_por = auth.uid(), csv_generado_en = now(),
    csv_veces = csv_veces + 1, actualizado_en = now()
  where id_pedido = p_id and id_empresa = v_empresa and activo and estado in ('controlado', 'csv_generado');
  if not found then
    raise exception 'El CSV sale recién cuando el pedido está controlado.';
  end if;
  perform ventas._log_pedido(p_id, 'csv', null);
end $$;

create or replace function ventas.descartar_pedido_recibido(p_id uuid, p_motivo text)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  if nullif(btrim(coalesce(p_motivo, '')), '') is null then
    raise exception 'Escribí el motivo (era una consulta, postventa, duplicado…).';
  end if;
  update ventas.pedidos_recibidos set estado = 'descartado', motivo_descarte = btrim(p_motivo),
    descartado_por = auth.uid(), descartado_en = now(), lectura_iniciada_en = null, actualizado_en = now()
  where id_pedido = p_id and id_empresa = v_empresa and activo and estado not in ('ingresado', 'descartado');
  if not found then
    raise exception 'Este pedido no se puede descartar (ya está ingresado en el Dragon o descartado).';
  end if;
  perform ventas._log_pedido(p_id, 'descartado', jsonb_build_object('motivo', btrim(p_motivo)));
end $$;

-- Clientes posibles, en orden: agenda (teléfono, mail, contacto de
-- WhatsApp, CUIT), CUIT y contactos de Gestión, razón social o membrete
-- parecido, formato aprendido (sus prefijos en los códigos del pedido).
create or replace function ventas.sugerir_cliente_pedido(p_id uuid)
returns table (id_cliente uuid, codigo text, razon_social text, motivo text, puntaje numeric)
language sql stable security definer
set search_path = ventas, public as $$
  with v as (
    select p.* from ventas.pedidos_recibidos p
    where ventas.puede_leer() and p.id_pedido = p_id and p.id_empresa = public.usuario_empresa_id()
  ), pistas as (
    select 'telefono'::text as tipo, ventas._norm_tel(x) as valor, x as original
      from v, ventas._pistas(v.cliente_pistas, 'telefonos') x
    union all select 'email', lower(x), x from v, ventas._pistas(v.cliente_pistas, 'emails') x
    union all select 'contacto_whatsapp', ventas._norm_txt(x), x from v, ventas._pistas(v.cliente_pistas, 'contactos') x
    union all select 'cuit', ventas._norm_identificador('cuit', x), x from v, ventas._pistas(v.cliente_pistas, 'cuit') x
  ), cand as (
    -- Agenda
    select i.id_cliente, 100 + least(i.confirmaciones, 20)::numeric as puntaje,
           'agenda: ' || replace(i.tipo, '_', ' ') || ' ' || pi.original as motivo
    from pistas pi join ventas.clientes_identificadores i
      on i.id_empresa = public.usuario_empresa_id() and i.tipo = pi.tipo and i.valor = pi.valor
    union all
    -- CUIT del cliente
    select c.id_cliente, 95, 'CUIT ' || c.cuit
    from pistas pi join public.clientes c on c.id_empresa = public.usuario_empresa_id() and c.activo
      and pi.tipo = 'cuit' and regexp_replace(coalesce(c.cuit, ''), '\D', '', 'g') = pi.valor
    union all
    -- Teléfono o mail de un contacto (Gestión) o del cliente
    select co.id_cliente, 85, 'contacto ' || co.nombre || ' (' || pi.original || ')'
    from pistas pi join public.contactos co on co.id_empresa = public.usuario_empresa_id() and co.activo
      and ((pi.tipo = 'telefono' and ventas._norm_tel(co.telefono) = pi.valor)
        or (pi.tipo = 'email' and lower(btrim(co.email)) = pi.valor))
    union all
    select c.id_cliente, 80, 'teléfono ' || pi.original
    from pistas pi join public.clientes c on c.id_empresa = public.usuario_empresa_id() and c.activo
      and pi.tipo = 'telefono' and ventas._norm_tel(c.telefono) = pi.valor
    union all
    -- Dominio del mail de un contacto (no gmail, hotmail…)
    select co.id_cliente, 60, 'mismo dominio de mail (' || split_part(pi.valor, '@', 2) || ')'
    from pistas pi join public.contactos co on co.id_empresa = public.usuario_empresa_id() and co.activo
      and pi.tipo = 'email' and split_part(pi.valor, '@', 2) <> ''
      and split_part(pi.valor, '@', 2) !~ '^(gmail|hotmail|yahoo|outlook|live|icloud|msn|fibertel|arnet|speedy)\.'
      and lower(split_part(btrim(co.email), '@', 2)) = split_part(pi.valor, '@', 2)
    union all
    -- Razón social / membrete / nombre del contacto de WhatsApp
    select c.id_cliente,
           40 + round((extensions.similarity(ventas._norm_txt(c.razon_social), ventas._norm_txt(x)) * 50)::numeric, 1),
           'nombre parecido a "' || x || '"'
    from v, ventas._pistas(v.cliente_pistas, 'razon_social') x
    join public.clientes c on c.id_empresa = public.usuario_empresa_id() and c.activo and c.codigo_gestion is not null
    where extensions.similarity(ventas._norm_txt(c.razon_social), ventas._norm_txt(x)) >= 0.3
    union all
    select c.id_cliente,
           30 + round((extensions.word_similarity(ventas._norm_txt(c.razon_social), ventas._norm_txt(x)) * 30)::numeric, 1),
           'el contacto "' || x || '" nombra al cliente'
    from v, ventas._pistas(v.cliente_pistas, 'contactos') x
    join public.clientes c on c.id_empresa = public.usuario_empresa_id() and c.activo and c.codigo_gestion is not null
    where length(ventas._norm_txt(c.razon_social)) >= 4
      and extensions.word_similarity(ventas._norm_txt(c.razon_social), ventas._norm_txt(x)) >= 0.6
    union all
    -- Formato aprendido: el cliente tiene una regla de prefijo que calza con los códigos del pedido
    select e.id_cliente, 70, 'sus códigos empiezan con ' || e.valor
    from v join ventas.pedidos_recibidos_renglones r on r.id_pedido = v.id_pedido and r.activo
    join ventas.clientes_equivalencias e on e.id_empresa = v.id_empresa and e.activo and e.tipo = 'prefijo'
      and ventas._norm_codigo(r.codigo_cliente) like e.valor || '%'
    union all
    select e.id_cliente, 75, 'código del cliente ' || r.codigo_cliente
    from v join ventas.pedidos_recibidos_renglones r on r.id_pedido = v.id_pedido and r.activo
    join ventas.clientes_equivalencias e on e.id_empresa = v.id_empresa and e.activo and e.tipo = 'codigo'
      and ventas._norm_codigo(r.codigo_cliente) = e.valor
  ), agrupado as (
    select cand.id_cliente, max(cand.puntaje) + (count(distinct cand.motivo) - 1) * 2 as puntaje,
           string_agg(distinct cand.motivo, ' · ') as motivo
    from cand group by cand.id_cliente
  )
  select c.id_cliente, c.codigo_gestion, c.razon_social, a.motivo, a.puntaje
  from agrupado a join public.clientes c on c.id_cliente = a.id_cliente
  where c.codigo_gestion is not null
    and c.codigo_gestion <> all (coalesce((select cf.clientes_no_cotizables from ventas.configuracion cf
                                           where cf.id_empresa = public.usuario_empresa_id()), '{}'))
  order by a.puntaje desc, c.razon_social
  limit 6
$$;

-- Terminales para elegir en un renglón: insumos de Producción de las
-- categorías terminal_carter / terminal_vastago (sin "SUBC. RESORTE …").
create or replace function ventas.insumos_terminales()
returns table (id_insumo uuid, categoria text, codigo text, descripcion text, terminal text)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  select i.id_insumo, i.categoria, i.codigo, coalesce(ventas._terminal_desc(i.descripcion), i.codigo), t.codigo
  from produccion.insumos i
  left join produccion.terminales t on t.id_terminal = i.id_terminal
  where ventas.puede_leer() and i.id_empresa = public.usuario_empresa_id() and i.activo
    and i.categoria in ('terminal_carter', 'terminal_vastago') and i.descripcion is not null
  order by i.categoria, t.codigo nulls last, i.codigo
$$;

-- Artículos del Dragon que no son del catálogo (acoples, fletes…): los que
-- aparecen en public.ventas.
create or replace function ventas.buscar_articulos_dragon(p_texto text, p_limite integer default 15)
returns table (articulo text, descripcion text, veces integer)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  select upper(btrim(v.articulo)), max(v.articulo_descripcion), count(*)::int
  from public.ventas v
  where ventas.puede_leer() and v.id_empresa = public.usuario_empresa_id()
    and coalesce(btrim(p_texto), '') <> ''
    and (v.articulo ilike btrim(p_texto) || '%'
         or extensions.unaccent(coalesce(v.articulo_descripcion, '')) ilike '%' || extensions.unaccent(btrim(p_texto)) || '%')
    and not exists (select 1 from produccion.productos p where p.id_empresa = v.id_empresa
                    and upper(p.codigo_nv) = upper(btrim(v.articulo)))
  group by 1
  order by (upper(btrim(v.articulo)) = upper(btrim(p_texto))) desc, count(*) desc
  limit least(greatest(p_limite, 1), 50)
$$;

-- Todo lo que necesita la pantalla de control (y el CSV) en un jsonb.
create or replace function ventas.pedido_recibido_detalle(p_id uuid)
returns jsonb language sql stable security definer
set search_path = ventas, produccion, public as $$
  select jsonb_build_object(
    'pedido', to_jsonb(p) - 'resultado_ia' || jsonb_build_object(
      'tiene_resultado_ia', p.resultado_ia is not null,
      'controlado_nombre', (select u.nombre from public.usuarios u where u.id_usuario = p.controlado_por),
      'csv_nombre', (select u.nombre from public.usuarios u where u.id_usuario = p.csv_generado_por),
      'descartado_nombre', (select u.nombre from public.usuarios u where u.id_usuario = p.descartado_por),
      'cliente_confirmado_nombre', (select u.nombre from public.usuarios u where u.id_usuario = p.cliente_confirmado_por)),
    'cliente', (select jsonb_build_object('id_cliente', c.id_cliente, 'codigo', c.codigo_gestion,
                  'razon_social', c.razon_social, 'cuit', c.cuit, 'descuento_pct', c.descuento_pct,
                  'lista_precio', c.lista_precio,
                  'reparto_config', (select cv.reparto from ventas.clientes_ventas_config cv
                                     where cv.id_empresa = p.id_empresa and cv.id_cliente = c.id_cliente))
                from public.clientes c where c.id_cliente = p.id_cliente),
    'archivos', coalesce((select jsonb_agg(to_jsonb(a) order by a.orden)
                          from ventas.pedidos_recibidos_archivos a where a.id_pedido = p.id_pedido), '[]'::jsonb),
    'renglones', coalesce((
      select jsonb_agg(to_jsonb(r) || jsonb_build_object(
        'producto', (select jsonb_build_object('id_producto', pr.id_producto, 'codigo_nv', pr.codigo_nv,
                       'descripcion', pr.descripcion, 'largo', pr.largo_abierto, 'carrera', pr.carrera,
                       'carter', pr.carter, 'fuerza_n', pr.fuerza_n,
                       'terminal_carter', tc.codigo, 'terminal_carter_desc', ventas._terminal_desc(tc.descripcion),
                       'terminal_vastago', tv.codigo, 'terminal_vastago_desc', ventas._terminal_desc(tv.descripcion),
                       'id_terminal_carter', pr.id_terminal_carter, 'id_terminal_vastago', pr.id_terminal_vastago)
                     from produccion.productos pr
                     left join produccion.terminales tc on tc.id_terminal = pr.id_terminal_carter
                     left join produccion.terminales tv on tv.id_terminal = pr.id_terminal_vastago
                     where pr.id_producto = r.id_producto),
        'articulo_descripcion', (select max(ve.articulo_descripcion) from public.ventas ve
                                 where ve.id_empresa = r.id_empresa and upper(btrim(ve.articulo)) = r.articulo_dragon))
        order by r.orden)
      from ventas.pedidos_recibidos_renglones r where r.id_pedido = p.id_pedido and r.activo), '[]'::jsonb),
    'config', (select jsonb_build_object('dragon_obs_max', cf.dragon_obs_max, 'plazo_entrega_dias', cf.plazo_entrega_dias)
               from ventas.configuracion cf where cf.id_empresa = p.id_empresa),
    'historial', coalesce((select jsonb_agg(jsonb_build_object('fecha', h.fecha, 'accion', h.accion, 'detalle', h.despues,
                             'usuario', coalesce(u.nombre, case when h.id_usuario is null then 'Automático' else 'Usuario' end))
                             order by h.fecha desc)
                           from ventas.historial h left join public.usuarios u on u.id_usuario = h.id_usuario
                           where h.id_registro = p.id_pedido and h.tabla = 'pedidos_recibidos'), '[]'::jsonb))
  from ventas.pedidos_recibidos p
  where ventas.puede_leer() and p.id_pedido = p_id and p.id_empresa = public.usuario_empresa_id()
$$;

-- Lo que la IA devolvió tal cual (para el servidor y para mirar).
create or replace function ventas.pedido_recibido_resultado_ia(p_id uuid)
returns jsonb language sql stable security definer
set search_path = ventas, public as $$
  select p.resultado_ia from ventas.pedidos_recibidos p
  where ventas.puede_leer() and p.id_pedido = p_id and p.id_empresa = public.usuario_empresa_id()
$$;

-- Lista.
create or replace view ventas.pedidos_recibidos_lista
with (security_invoker = true) as
select p.id_pedido, p.id_empresa, p.numero, p.codigo, p.estado, p.origen, p.tipo_detectado,
       p.id_cliente, p.cliente_codigo, p.cliente_nombre, p.oc_numero, p.fecha_entrega, p.reparto,
       p.semaforo, p.cargado_nombre, p.cargado_en, p.motivo_descarte, p.pedido_base, p.pedido_nro,
       p.cliente_pistas, p.activo,
       (select count(*)::int from ventas.pedidos_recibidos_renglones r where r.id_pedido = p.id_pedido and r.activo) as renglones,
       (select coalesce(sum(r.cantidad), 0) from ventas.pedidos_recibidos_renglones r where r.id_pedido = p.id_pedido and r.activo) as unidades,
       (select count(*)::int from ventas.pedidos_recibidos_archivos a where a.id_pedido = p.id_pedido) as archivos
from ventas.pedidos_recibidos p
where p.activo;

-- Contador del menú: pedidos para controlar (y los que siguen leyéndose o con error).
create or replace function ventas.pedidos_pendientes()
returns integer language sql stable security definer
set search_path = ventas, public as $$
  select count(*)::int from ventas.pedidos_recibidos p
  where ventas.puede_leer() and p.id_empresa = public.usuario_empresa_id() and p.activo
    and p.estado in ('para_controlar', 'error_lectura')
$$;

create or replace function ventas.guardar_config_pedidos(p jsonb)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_max     integer := nullif(p ->> 'dragon_obs_max', '')::integer;
begin
  if v_max is not null and (v_max < 10 or v_max > 2000) then
    raise exception 'El largo máximo de OBS tiene que estar entre 10 y 2000 caracteres (o vacío si no hay límite).';
  end if;
  update ventas.configuracion set dragon_obs_max = v_max, actualizado_en = now(), actualizado_por = auth.uid()
  where id_empresa = v_empresa;
end $$;

-- ---------------------------------------------------------------------
-- 6) INGRESADO: el pedido volvió del Dragon con PED-xxxx en las
--    observaciones (mismo mecanismo que "Convertida" de las cotizaciones).
-- ---------------------------------------------------------------------
create or replace function ventas.actualizar_pedidos_recibidos()
returns integer language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  v_n integer;
begin
  with menciones as (
    select pd.id_empresa, pd.id_pedido, pd.base, pd.nro_pedido, pd.importado_en, (m[1])::int as numero
    from produccion.pedidos pd,
         lateral regexp_matches(pd.observaciones, 'PED-0*([0-9]{1,9})(?![0-9])', 'gi') m
    where pd.observaciones ilike '%PED-%'
  ), primero as (
    select distinct on (id_empresa, numero) * from menciones order by id_empresa, numero, importado_en, nro_pedido
  )
  update ventas.pedidos_recibidos p set
    estado = 'ingresado', ingresado_en = now(), id_pedido_dragon = pr.id_pedido,
    pedido_base = pr.base, pedido_nro = pr.nro_pedido, actualizado_en = now()
  from primero pr
  where pr.id_empresa = p.id_empresa and pr.numero = p.numero
    and p.activo and p.estado in ('controlado', 'csv_generado');
  get diagnostics v_n = row_count;
  return v_n;
end $$;

select cron.schedule('ventas-pedidos-recibidos', '*/15 * * * *', 'select ventas.actualizar_pedidos_recibidos()');

-- ---------------------------------------------------------------------
-- 7) STORAGE Y PERMISOS
-- ---------------------------------------------------------------------
-- Privado; solo lo usa el servidor (service_role): sube con URL firmada y
-- muestra con URL firmada de pocos minutos.
insert into storage.buckets (id, name, public, file_size_limit)
values ('pedidos-recibidos', 'pedidos-recibidos', false, 52428800)
on conflict (id) do nothing;

alter table ventas.pedidos_recibidos enable row level security;
alter table ventas.pedidos_recibidos_archivos enable row level security;
alter table ventas.pedidos_recibidos_renglones enable row level security;
alter table ventas.clientes_identificadores enable row level security;
alter table ventas.clientes_equivalencias enable row level security;
alter table ventas.clientes_ventas_config enable row level security;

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

revoke execute on function
  ventas.tg_numero_pedido_recibido(), ventas._norm_codigo(text), ventas._norm_tel(text), ventas._norm_txt(text),
  ventas._norm_identificador(text, text), ventas._pistas(jsonb, text), ventas._log_pedido(uuid, text, jsonb),
  ventas._proponer_codigo(uuid), ventas._validar_renglon(uuid), ventas._oc_duplicada(uuid),
  ventas._validar_pedido(uuid), ventas._repartir(uuid, boolean), ventas._num(jsonb), ventas._fecha(text),
  ventas.preparar_pedido_recibido(), ventas.crear_pedido_recibido(jsonb), ventas.iniciar_lectura_pedido(uuid),
  ventas.error_lectura_pedido(uuid, text), ventas.guardar_lectura_pedido(uuid, jsonb, jsonb),
  ventas.cargar_a_mano_pedido(uuid), ventas.confirmar_cliente_pedido(uuid, uuid),
  ventas.guardar_pedido_recibido(uuid, jsonb), ventas.guardar_reparto_cliente(uuid, text),
  ventas.guardar_equivalencia_cliente(jsonb), ventas.baja_equivalencia_cliente(uuid),
  ventas.marcar_controlado_pedido(uuid, boolean), ventas.reabrir_pedido_recibido(uuid),
  ventas.registrar_csv_pedido(uuid), ventas.descartar_pedido_recibido(uuid, text),
  ventas.sugerir_cliente_pedido(uuid), ventas.insumos_terminales(), ventas.buscar_articulos_dragon(text, integer),
  ventas.pedido_recibido_detalle(uuid), ventas.pedido_recibido_resultado_ia(uuid), ventas.pedidos_pendientes(),
  ventas.guardar_config_pedidos(jsonb), ventas.actualizar_pedidos_recibidos()
from public, anon;
revoke execute on function
  ventas.tg_numero_pedido_recibido(), ventas._log_pedido(uuid, text, jsonb), ventas._proponer_codigo(uuid),
  ventas._validar_renglon(uuid), ventas._oc_duplicada(uuid), ventas._validar_pedido(uuid), ventas._repartir(uuid, boolean)
from authenticated;
grant execute on function
  ventas._norm_codigo(text), ventas._norm_tel(text), ventas._norm_txt(text), ventas._norm_identificador(text, text),
  ventas._pistas(jsonb, text), ventas._num(jsonb), ventas._fecha(text),
  ventas.preparar_pedido_recibido(), ventas.crear_pedido_recibido(jsonb), ventas.iniciar_lectura_pedido(uuid),
  ventas.error_lectura_pedido(uuid, text), ventas.guardar_lectura_pedido(uuid, jsonb, jsonb),
  ventas.cargar_a_mano_pedido(uuid), ventas.confirmar_cliente_pedido(uuid, uuid),
  ventas.guardar_pedido_recibido(uuid, jsonb), ventas.guardar_reparto_cliente(uuid, text),
  ventas.guardar_equivalencia_cliente(jsonb), ventas.baja_equivalencia_cliente(uuid),
  ventas.marcar_controlado_pedido(uuid, boolean), ventas.reabrir_pedido_recibido(uuid),
  ventas.registrar_csv_pedido(uuid), ventas.descartar_pedido_recibido(uuid, text),
  ventas.sugerir_cliente_pedido(uuid), ventas.insumos_terminales(), ventas.buscar_articulos_dragon(text, integer),
  ventas.pedido_recibido_detalle(uuid), ventas.pedido_recibido_resultado_ia(uuid), ventas.pedidos_pendientes(),
  ventas.guardar_config_pedidos(jsonb), ventas.actualizar_pedidos_recibidos()
to authenticated;
