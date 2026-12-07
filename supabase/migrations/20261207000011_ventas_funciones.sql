-- =====================================================================
-- 002 · Ventas — Funciones del Cotizador
-- Lectura de clientes / catálogo, guardado, estados, documento (PDF/CSV),
-- automáticos (vencida / convertida) y configuración.
-- =====================================================================

-- Empresa de quien llama, validando que pueda editar Ventas.
create or replace function ventas._empresa_editor()
returns uuid language plpgsql stable security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := public.usuario_empresa_id();
begin
  if v_empresa is null or not ventas.puede_editar() then
    raise exception 'No tenés permiso para editar en Ventas.';
  end if;
  return v_empresa;
end $$;

-- ---------------------------------------------------------------------
-- Buscadores (clientes de public, catálogo de produccion: solo lectura)
-- ---------------------------------------------------------------------
create or replace function ventas.buscar_clientes(p_texto text, p_limite integer default 20)
returns table (id_cliente uuid, codigo text, razon_social text, ciudad text)
language sql stable security definer
set search_path = ventas, public as $$
  select c.id_cliente, c.codigo_gestion, c.razon_social, c.ciudad
  from public.clientes c
  where ventas.puede_leer()
    and c.id_empresa = public.usuario_empresa_id()
    and c.activo
    and c.codigo_gestion is not null
    and (coalesce(trim(p_texto), '') = ''
         or c.codigo_gestion ilike trim(p_texto) || '%'
         or extensions.unaccent(c.razon_social) ilike '%' || extensions.unaccent(trim(p_texto)) || '%')
  order by (c.codigo_gestion = trim(p_texto)) desc, c.razon_social
  limit least(greatest(p_limite, 1), 50)
$$;

create or replace function ventas.buscar_productos(p_texto text, p_limite integer default 20)
returns table (id_producto uuid, codigo_nv text, descripcion text, carrera numeric,
               largo numeric, fuerza_n numeric, terminal_carter text, terminal_vastago text)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  select p.id_producto, p.codigo_nv, p.descripcion, p.carrera, p.largo_abierto, p.fuerza_n,
         tc.descripcion, tv.descripcion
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

-- Último precio cotizado a un cliente por cada código (referencia al cargar).
-- No cuenta las cotizaciones de prueba ni la que se está editando.
create or replace function ventas.ultimos_precios(p_id_cliente uuid, p_codigos text[], p_excluir uuid default null)
returns table (codigo_nv text, precio_unitario numeric, fecha date, cotizacion text, estado text)
language sql stable security definer
set search_path = ventas, public as $$
  select distinct on (r.codigo_nv)
         r.codigo_nv, r.precio_unitario, c.fecha, c.codigo, c.estado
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
-- Guardar (alta o edición de un borrador, con sus renglones)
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
  v_codigo   text;
  v_desc     text;
  v_carrera  numeric;
  v_largo    numeric;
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

  if v_id is null then
    perform pg_advisory_xact_lock(hashtext('ventas.cotizaciones.numero'), hashtext(v_empresa::text));
    select coalesce(max(numero), 0) + 1 into v_numero from ventas.cotizaciones where id_empresa = v_empresa;
    select nombre into v_nombre from public.usuarios where id_usuario = auth.uid();

    insert into ventas.cotizaciones (
      id_empresa, numero, id_cliente, cliente_codigo, cliente_razon_social,
      atencion, contacto_email, contacto_telefono, fecha, validez_dias,
      plazo_entrega_dias, fecha_entrega, forma_pago, texto_precios, observaciones,
      descuento_pct, iva_pct, id_preparo, preparo_nombre, es_prueba)
    values (
      v_empresa, v_numero, v_cliente.id_cliente, trim(v_cliente.codigo_gestion), v_cliente.razon_social,
      nullif(trim(p ->> 'atencion'), ''), nullif(trim(p ->> 'contacto_email'), ''),
      nullif(trim(p ->> 'contacto_telefono'), ''), v_fecha, (p ->> 'validez_dias')::int,
      (p ->> 'plazo_entrega_dias')::int, (p ->> 'fecha_entrega')::date,
      coalesce(nullif(trim(p ->> 'forma_pago'), ''), '-'),
      coalesce(nullif(trim(p ->> 'texto_precios'), ''), 'Precios en pesos, más IVA.'),
      nullif(trim(p ->> 'observaciones'), ''),
      coalesce(nullif(p ->> 'descuento_pct', '')::numeric, 0), (p ->> 'iva_pct')::numeric,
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
      iva_pct = (p ->> 'iva_pct')::numeric,
      es_prueba = coalesce((p ->> 'es_prueba')::boolean, es_prueba),
      actualizado_en = now()
    where id_cotizacion = v_id;
  end if;

  -- Renglones: los que traen id se actualizan, los nuevos se insertan y los
  -- que ya no vienen se dan de baja (activo = false).
  for v_r in select * from jsonb_array_elements(coalesce(p -> 'renglones', '[]'::jsonb)) loop
    v_orden := v_orden + 1;
    v_codigo := null; v_carrera := null; v_largo := null;
    v_desc := nullif(trim(v_r ->> 'descripcion'), '');

    if nullif(v_r ->> 'id_producto', '') is not null then
      select p2.id_producto, p2.codigo_nv, p2.descripcion, p2.carrera, p2.largo_abierto into v_prod
      from produccion.productos p2
      where p2.id_producto = (v_r ->> 'id_producto')::uuid and p2.id_empresa = v_empresa;
      if not found then
        raise exception 'Renglón %: el código no está en el catálogo.', v_orden;
      end if;
      v_codigo := v_prod.codigo_nv;
      v_desc := coalesce(v_desc, v_prod.descripcion);
      v_carrera := v_prod.carrera;
      v_largo := v_prod.largo_abierto;
    elsif not coalesce((v_r ->> 'a_desarrollar')::boolean, false) then
      raise exception 'Renglón %: elegí un código del catálogo.', v_orden;
    end if;

    if v_desc is null then
      raise exception 'Renglón %: falta la descripción.', v_orden;
    end if;
    if coalesce(nullif(v_r ->> 'cantidad', '')::numeric, 0) <= 0 then
      raise exception 'Renglón % (%): la cantidad tiene que ser mayor a cero.', v_orden, coalesce(v_codigo, v_desc);
    end if;
    if nullif(v_r ->> 'precio_unitario', '') is null or (v_r ->> 'precio_unitario')::numeric < 0 then
      raise exception 'Renglón % (%): falta el precio unitario.', v_orden, coalesce(v_codigo, v_desc);
    end if;

    v_id_r := nullif(v_r ->> 'id_renglon', '')::uuid;
    if v_id_r is not null and exists (select 1 from ventas.cotizacion_renglones
                                      where id_renglon = v_id_r and id_cotizacion = v_id and activo) then
      update ventas.cotizacion_renglones set
        orden = v_orden,
        id_producto = (v_r ->> 'id_producto')::uuid,
        codigo_nv = v_codigo,
        a_desarrollar = v_codigo is null,
        descripcion = v_desc,
        carrera = v_carrera,
        largo = v_largo,
        cantidad = (v_r ->> 'cantidad')::numeric,
        precio_unitario = (v_r ->> 'precio_unitario')::numeric,
        actualizado_en = now()
      where id_renglon = v_id_r;
    else
      insert into ventas.cotizacion_renglones (
        id_empresa, id_cotizacion, orden, id_producto, codigo_nv, a_desarrollar,
        descripcion, carrera, largo, cantidad, precio_unitario)
      values (
        v_empresa, v_id, v_orden, nullif(v_r ->> 'id_producto', '')::uuid, v_codigo, v_codigo is null,
        v_desc, v_carrera, v_largo, (v_r ->> 'cantidad')::numeric, (v_r ->> 'precio_unitario')::numeric)
      returning id_renglon into v_id_r;
    end if;
    v_ids := v_ids || v_id_r;
  end loop;

  update ventas.cotizacion_renglones set activo = false, actualizado_en = now()
  where id_cotizacion = v_id and activo and id_renglon <> all (v_ids);

  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- Documento: todo lo que va al PDF, al mail y al pedido del Dragon.
-- Si ya salió de borrador devuelve la copia congelada.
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
    'cliente', jsonb_build_object('id', c.id_cliente, 'codigo', c.cliente_codigo,
                                  'razon_social', c.cliente_razon_social),
    'atencion', c.atencion,
    'contacto_email', c.contacto_email,
    'contacto_telefono', c.contacto_telefono,
    'preparo', c.preparo_nombre,
    'renglones', coalesce((
      select jsonb_agg(jsonb_build_object(
               'orden', r.orden, 'codigo_nv', r.codigo_nv, 'a_desarrollar', r.a_desarrollar,
               'descripcion', r.descripcion, 'carrera', r.carrera, 'largo', r.largo,
               'cantidad', r.cantidad, 'precio_unitario', r.precio_unitario, 'subtotal', r.subtotal)
             order by r.orden)
      from ventas.cotizacion_renglones r where r.id_cotizacion = c.id_cotizacion and r.activo), '[]'::jsonb),
    'totales', jsonb_build_object('subtotal', t.subtotal, 'descuento', t.descuento, 'neto', t.neto,
                                  'iva', t.iva, 'total', t.total),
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

create or replace function ventas.documento(p_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = ventas, public as $$
declare
  v_c ventas.cotizaciones%rowtype;
begin
  select * into v_c from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = public.usuario_empresa_id() and activo;
  if not found or not ventas.puede_leer() then
    raise exception 'La cotización no existe.';
  end if;
  return coalesce(v_c.congelado, ventas._armar_documento(p_id))
         || jsonb_build_object('estado', v_c.estado, 'congelada', v_c.congelado is not null);
end $$;

-- ---------------------------------------------------------------------
-- Estados
-- ---------------------------------------------------------------------
-- Envío (mail, WhatsApp o "marcar como enviada"). Desde Borrador: valida,
-- congela la copia y pasa a Enviada. Si ya estaba enviada, solo registra.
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

  if v_c.estado in ('enviada', 'vencida', 'aprobada') then
    update ventas.cotizaciones set
      enviada_en = now(), enviada_por = p_canal, enviada_a = nullif(trim(p_destino), ''),
      actualizado_en = now()
    where id_cotizacion = p_id;
    return v_c.estado;
  end if;

  raise exception 'Una cotización % no se vuelve a enviar.', v_c.estado;
end $$;

-- Respuesta del cliente: aprobada / rechazada, o deshacer la respuesta
-- (vuelve a enviada). Vencida y Convertida son automáticas.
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
    update ventas.cotizaciones set estado = p_estado, respondida_en = now(),
      motivo_rechazo = case when p_estado = 'rechazada' then nullif(trim(p_motivo), '') end,
      actualizado_en = now()
    where id_cotizacion = p_id;
  elsif p_estado = 'enviada' and v_estado in ('aprobada', 'rechazada') then
    update ventas.cotizaciones set estado = 'enviada', respondida_en = null, motivo_rechazo = null,
      actualizado_en = now()
    where id_cotizacion = p_id;
  else
    raise exception 'No se puede pasar de % a %.', v_estado, p_estado;
  end if;
end $$;

-- "Generar pedido para Dragon": solo desde Aprobada (o volver a bajarlo).
-- Devuelve el documento congelado: el archivo lo arma la app (un solo lugar,
-- src/lib/dragon/pedido.ts).
create or replace function ventas.marcar_pedido_generado(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_c       ventas.cotizaciones%rowtype;
begin
  select * into v_c from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'La cotización no existe.';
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

create or replace function ventas.marcar_prueba(p_id uuid, p_valor boolean)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.cotizaciones set es_prueba = p_valor, actualizado_en = now()
  where id_cotizacion = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La cotización no existe.';
  end if;
end $$;

-- Baja lógica: solo borradores.
create or replace function ventas.dar_de_baja(p_id uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.cotizaciones set activo = false, actualizado_en = now()
  where id_cotizacion = p_id and id_empresa = v_empresa and activo and estado = 'borrador';
  if not found then
    raise exception 'Solo se puede borrar una cotización en Borrador.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Automáticos: Vencida y Convertida. Los corre pg_cron cada 15 minutos y
-- también la lista al abrirse. id_usuario del historial = null (sistema).
-- ---------------------------------------------------------------------
create or replace function ventas.actualizar_estados()
returns jsonb language plpgsql security definer
set search_path = ventas, produccion, public as $$
declare
  v_hoy  date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_conv integer;
  v_venc integer;
begin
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
    and c.activo and c.estado in ('enviada', 'aprobada', 'vencida', 'pedido_generado');
  get diagnostics v_conv = row_count;

  -- Vencida: enviada sin respuesta y pasada la fecha de validez.
  update ventas.cotizaciones set estado = 'vencida', actualizado_en = now()
  where activo and estado = 'enviada' and valida_hasta < v_hoy;
  get diagnostics v_venc = row_count;

  return jsonb_build_object('convertidas', v_conv, 'vencidas', v_venc);
end $$;

-- ---------------------------------------------------------------------
-- Historial de una cotización (cabecera + renglones), con nombres.
-- ---------------------------------------------------------------------
create or replace function ventas.historial_cotizacion(p_id uuid)
returns table (fecha timestamptz, tabla text, accion text, antes jsonb, despues jsonb, usuario text)
language sql stable security definer
set search_path = ventas, public as $$
  select h.fecha, h.tabla, h.accion, h.antes, h.despues,
         coalesce(u.nombre, case when h.id_usuario is null then 'Automático' else 'Usuario' end)
  from ventas.historial h
  left join public.usuarios u on u.id_usuario = h.id_usuario
  where ventas.puede_leer()
    and h.id_empresa = public.usuario_empresa_id()
    and (h.id_registro = p_id
         or h.id_registro in (select id_renglon from ventas.cotizacion_renglones where id_cotizacion = p_id))
  order by h.fecha desc
$$;

-- ---------------------------------------------------------------------
-- Configuración
-- ---------------------------------------------------------------------
create or replace function ventas.guardar_configuracion(p jsonb)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  k text;
begin
  foreach k in array array['forma_pago','texto_precios','banco','titular','cuenta','cbu','alias',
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
-- Permisos de ejecución: nada para anon/public, todo lo público a
-- authenticated. Las internas (_empresa_editor, _armar_documento) no.
-- ---------------------------------------------------------------------
revoke execute on all functions in schema ventas from public, anon, authenticated;
grant execute on function
  ventas.puede_leer(), ventas.puede_editar(),
  ventas.buscar_clientes(text, integer), ventas.buscar_productos(text, integer),
  ventas.ultimos_precios(uuid, text[], uuid),
  ventas.guardar_cotizacion(jsonb), ventas.documento(uuid),
  ventas.registrar_envio(uuid, text, text), ventas.cambiar_estado(uuid, text, text),
  ventas.marcar_pedido_generado(uuid), ventas.marcar_prueba(uuid, boolean),
  ventas.dar_de_baja(uuid), ventas.actualizar_estados(),
  ventas.historial_cotizacion(uuid), ventas.guardar_configuracion(jsonb)
  to authenticated;

-- Cada 15 minutos: vencidas y convertidas.
select cron.schedule('ventas-actualizar-estados', '*/15 * * * *', 'select ventas.actualizar_estados()');
