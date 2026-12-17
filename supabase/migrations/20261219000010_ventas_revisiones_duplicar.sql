-- =====================================================================
-- Cotizaciones: corregir una enviada (revisión COT-0012-R1) y duplicar.
--
-- Regla: lo enviado no se toca. La original queda con su copia congelada,
-- su PDF y sus links; solo cambia su estado a "reemplazada".
--
-- * revision (0 = la original), codigo = COT-0012 / COT-0012-R1 (generado).
--   Único por (empresa, número, revisión). Las revisiones no piden número
--   nuevo (tg_numero_cotizacion las deja pasar).
-- * id_corrige → la que corrige; reemplazada_por / reemplazada_en /
--   estado_antes_reemplazo en la reemplazada (para volver si la revisión se
--   elimina).
-- * corregir_cotizacion(id): copia todo a un Borrador nuevo (siempre desde
--   la última; si la última ya es un Borrador, la devuelve).
-- * nota_duplicada(id, origen): "Duplicada de COT-0012" en el historial.
-- * Convertida: reconoce COT-0012-R1 y no la confunde con COT-0012 ni R1
--   con R10.
-- * Un renglón "A desarrollar" con código ya asignado no lo pierde al
--   guardar el borrador de una revisión (trigger).
--
-- Datos existentes: solo agrega columnas (revisión 0 = como están) y
-- recalcula codigo con la misma fórmula para revisión 0 (no cambia).
-- =====================================================================

-- 1) Columnas, código y estado -----------------------------------------
alter table ventas.cotizaciones
  add column revision               integer not null default 0 check (revision >= 0),
  add column id_corrige             uuid references ventas.cotizaciones(id_cotizacion),
  add column reemplazada_por        uuid references ventas.cotizaciones(id_cotizacion),
  add column reemplazada_en         timestamptz,
  add column estado_antes_reemplazo text;

alter table ventas.cotizaciones alter column codigo set expression as
  ('COT-' || lpad(numero::text, 4, '0') || case when revision > 0 then '-R' || revision::text else '' end);

alter table ventas.cotizaciones drop constraint cotizaciones_id_empresa_numero_key;
alter table ventas.cotizaciones add constraint cotizaciones_empresa_numero_revision_key
  unique (id_empresa, numero, revision);

alter table ventas.cotizaciones drop constraint cotizaciones_estado_check;
alter table ventas.cotizaciones add constraint cotizaciones_estado_check check (estado = any (array[
  'borrador', 'enviada', 'aprobada', 'esperando_alta', 'rechazada', 'vencida',
  'pedido_generado', 'convertida', 'anulada', 'reemplazada']));

comment on column ventas.cotizaciones.revision is
  '0 = original; 1, 2… = revisiones (COT-0012-R1). Mismo número, sin pedir uno nuevo.';
comment on column ventas.cotizaciones.estado_antes_reemplazo is
  'Estado que tenía al ser reemplazada: vuelve a él si la revisión se elimina.';

-- Las revisiones conservan el número de la original.
create or replace function ventas.tg_numero_cotizacion()
returns trigger language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_ultimo integer;
begin
  if coalesce(new.revision, 0) > 0 then
    return new;
  end if;
  insert into ventas.numeracion (id_empresa, ultimo) values (new.id_empresa, 0)
  on conflict (id_empresa) do nothing;
  select ultimo into v_ultimo from ventas.numeracion where id_empresa = new.id_empresa for update;
  if new.numero <= v_ultimo then
    new.numero := v_ultimo + 1;
  end if;
  update ventas.numeracion set ultimo = new.numero where id_empresa = new.id_empresa;
  return new;
end $$;

-- 2) Vista de la lista: + revisión y vínculos (columnas al final) -------
create or replace view ventas.cotizaciones_lista as
 SELECT c.id_cotizacion,
    c.id_empresa,
    c.numero,
    c.codigo,
    c.estado,
    c.id_cliente,
    c.cliente_codigo,
    c.cliente_razon_social,
    c.atencion,
    c.contacto_email,
    c.fecha,
    c.valida_hasta,
    c.fecha_entrega,
    c.preparo_nombre,
    c.es_prueba,
    c.enviada_en,
    c.pedido_nro,
    c.creado_en,
    c.actualizado_en,
    t.renglones,
    COALESCE(((c.congelado #>> '{totales,total}'::text[]))::numeric, t.total) AS total,
    c.condicion_iva,
    c.id_preparo,
    c.respondida_en,
    ((c.congelado ->> 'congelado_en'::text))::timestamp with time zone AS primer_envio,
    t.pendientes_alta,
    c.motivo_anulacion,
    c.id_prospecto,
    c.revision,
    c.id_corrige,
    c.reemplazada_por,
    (select r.codigo from ventas.cotizaciones r where r.id_cotizacion = c.reemplazada_por) AS reemplazada_por_codigo
   FROM (ventas.cotizaciones c
     JOIN ventas.cotizaciones_totales t USING (id_cotizacion))
  WHERE c.activo;

-- 3) El documento lleva la revisión y a cuál corrige --------------------
-- (queda en la copia congelada al enviar: el PDF dice "Esta cotización
-- reemplaza a la COT-0012").
create or replace function ventas._armar_documento(p_id uuid)
returns jsonb language sql stable security definer
set search_path = ventas, public as $$
  select jsonb_build_object(
    'id_cotizacion', c.id_cotizacion,
    'codigo', c.codigo,
    'numero', c.numero,
    'revision', c.revision,
    'corrige', (select o.codigo from ventas.cotizaciones o where o.id_cotizacion = c.id_corrige),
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

-- 4) Corregir ------------------------------------------------------------
-- Devuelve {id, codigo, nueva}. Siempre sobre la última revisión: si se pide
-- desde una vieja, sigue reemplazada_por hasta la última; si esa ya es un
-- Borrador, la devuelve (nueva = false) para seguir editándola.
create or replace function ventas.corregir_cotizacion(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_c       ventas.cotizaciones%rowtype;
  v_rev     integer;
  v_nuevo   uuid;
  v_nombre  text;
  v_hoy     date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_vueltas integer := 0;
begin
  -- Un corregir a la vez por número (dos clicks seguidos no crean dos revisiones).
  select * into v_c from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La cotización no existe.';
  end if;
  perform pg_advisory_xact_lock(hashtext('ventas.corregir'), v_c.numero);

  loop
    select * into v_c from ventas.cotizaciones
    where id_cotizacion = coalesce(v_c.reemplazada_por, v_c.id_cotizacion) and id_empresa = v_empresa
    for update;
    exit when v_c.reemplazada_por is null;
    v_vueltas := v_vueltas + 1;
    if v_vueltas > 100 then raise exception 'Cadena de revisiones inválida.'; end if;
  end loop;

  if v_c.estado = 'borrador' then
    if v_c.revision > 0 then
      return jsonb_build_object('id', v_c.id_cotizacion, 'codigo', v_c.codigo, 'nueva', false);
    end if;
    raise exception 'Un borrador no se corrige: se edita directamente.';
  end if;
  if v_c.estado not in ('enviada', 'vencida', 'rechazada', 'aprobada', 'esperando_alta') then
    raise exception 'Una cotización % no se corrige.', replace(v_c.estado, '_', ' ');
  end if;

  select coalesce(max(revision), 0) + 1 into v_rev
  from ventas.cotizaciones where id_empresa = v_empresa and numero = v_c.numero;
  select nombre into v_nombre from public.usuarios where id_usuario = auth.uid();

  insert into ventas.cotizaciones (
    id_empresa, numero, revision, id_corrige, estado,
    id_cliente, id_prospecto, cliente_codigo, cliente_razon_social,
    atencion, contacto_email, contacto_telefono, fecha, validez_dias,
    plazo_entrega_dias, forma_pago, texto_precios, observaciones,
    descuento_pct, iva_pct, condicion_iva, id_preparo, preparo_nombre, es_prueba,
    id_asistencia, id_ficha)
  values (
    v_empresa, v_c.numero, v_rev, v_c.id_cotizacion, 'borrador',
    v_c.id_cliente, v_c.id_prospecto, v_c.cliente_codigo, v_c.cliente_razon_social,
    v_c.atencion, v_c.contacto_email, v_c.contacto_telefono, v_hoy, v_c.validez_dias,
    v_c.plazo_entrega_dias, v_c.forma_pago, v_c.texto_precios, v_c.observaciones,
    v_c.descuento_pct, v_c.iva_pct, v_c.condicion_iva, auth.uid(), coalesce(v_nombre, 'Usuario'), v_c.es_prueba,
    v_c.id_asistencia, v_c.id_ficha)
  returning id_cotizacion into v_nuevo;

  -- Renglones tal cual (incluidos los "A desarrollar" con su muestra).
  insert into ventas.cotizacion_renglones (
    id_empresa, id_cotizacion, orden, id_producto, codigo_nv, a_desarrollar, descripcion,
    carrera, largo, cantidad, precio_unitario, precio_final, id_producto_base, codigo_base,
    fuerza_n, id_terminal_carter, terminal_carter, id_terminal_vastago, terminal_vastago,
    observaciones_tecnicas, cambios, id_muestra, muestra_codigo, alta_solicitada_en,
    alta_solicitada_por, codigo_asignado_en, codigo_asignado_origen, d_vastago,
    carter_calculado, adjuntar_ficha)
  select
    id_empresa, v_nuevo, orden, id_producto, codigo_nv, a_desarrollar, descripcion,
    carrera, largo, cantidad, precio_unitario, precio_final, id_producto_base, codigo_base,
    fuerza_n, id_terminal_carter, terminal_carter, id_terminal_vastago, terminal_vastago,
    observaciones_tecnicas, cambios, id_muestra, muestra_codigo, alta_solicitada_en,
    alta_solicitada_por, codigo_asignado_en, codigo_asignado_origen, d_vastago,
    carter_calculado, adjuntar_ficha
  from ventas.cotizacion_renglones
  where id_cotizacion = v_c.id_cotizacion and activo
  order by orden;

  -- La original: reemplazada (su copia congelada no se toca).
  update ventas.cotizaciones set
    estado_antes_reemplazo = estado,
    estado = 'reemplazada',
    reemplazada_por = v_nuevo,
    reemplazada_en = now(),
    actualizado_en = now()
  where id_cotizacion = v_c.id_cotizacion;

  -- Quién corrigió y cuándo, en las dos.
  insert into ventas.historial (id_empresa, tabla, id_registro, accion, antes, despues, id_usuario)
  values
    (v_empresa, 'cotizaciones', v_c.id_cotizacion, 'corregida', null,
     jsonb_build_object('reemplazada_por', 'COT-' || lpad(v_c.numero::text, 4, '0') || '-R' || v_rev), auth.uid()),
    (v_empresa, 'cotizaciones', v_nuevo, 'correccion', null,
     jsonb_build_object('corrige', v_c.codigo), auth.uid());

  return jsonb_build_object('id', v_nuevo, 'codigo', 'COT-' || lpad(v_c.numero::text, 4, '0') || '-R' || v_rev, 'nueva', true);
end $$;

-- 5) Duplicar: la nota en el historial de la nueva ------------------------
create or replace function ventas.nota_duplicada(p_id uuid, p_origen uuid)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_origen  text;
begin
  select codigo into v_origen from ventas.cotizaciones where id_cotizacion = p_origen and id_empresa = v_empresa;
  if not found then
    raise exception 'La cotización original no existe.';
  end if;
  if not exists (select 1 from ventas.cotizaciones
                 where id_cotizacion = p_id and id_empresa = v_empresa and estado = 'borrador') then
    raise exception 'La cotización nueva no existe.';
  end if;
  if exists (select 1 from ventas.historial where id_registro = p_id and accion = 'duplicada') then
    return;
  end if;
  insert into ventas.historial (id_empresa, tabla, id_registro, accion, antes, despues, id_usuario)
  values (v_empresa, 'cotizaciones', p_id, 'duplicada', null,
          jsonb_build_object('duplicada_de', v_origen), auth.uid());
end $$;

-- 6) Eliminar: si era una revisión, la original vuelve a su estado ---------
create or replace function ventas.eliminar_cotizacion(p_id uuid)
returns text language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_c       ventas.cotizaciones%rowtype;
  v_total   numeric;
  v_n       integer;
begin
  select * into v_c from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = v_empresa for update;
  if not found then
    raise exception 'La cotización no existe.';
  end if;
  if v_c.estado <> 'borrador' and not v_c.es_prueba then
    raise exception 'Solo se elimina un borrador (o una cotización de prueba). Una cotización enviada se anula.';
  end if;
  if v_c.reemplazada_por is not null then
    raise exception 'Esta cotización fue reemplazada por %: eliminá primero esa.',
      (select codigo from ventas.cotizaciones where id_cotizacion = v_c.reemplazada_por);
  end if;

  select t.total, t.renglones into v_total, v_n from ventas.cotizaciones_totales t where t.id_cotizacion = p_id;

  insert into ventas.historial (id_empresa, tabla, id_registro, accion, antes, despues, id_usuario)
  values (v_empresa, 'cotizaciones', p_id, 'eliminada',
          jsonb_build_object('codigo', v_c.codigo, 'numero', v_c.numero, 'estado', v_c.estado,
            'cliente_codigo', v_c.cliente_codigo, 'cliente_razon_social', v_c.cliente_razon_social,
            'fecha', v_c.fecha, 'total', v_total, 'renglones', v_n, 'es_prueba', v_c.es_prueba,
            'preparo_nombre', v_c.preparo_nombre, 'revision', v_c.revision,
            'corrige', (select codigo from ventas.cotizaciones where id_cotizacion = v_c.id_corrige)),
          null, auth.uid());

  -- Revisión: la que corregía vuelve al estado que tenía.
  if v_c.id_corrige is not null then
    update ventas.cotizaciones set
      estado = coalesce(estado_antes_reemplazo, 'enviada'),
      reemplazada_por = null, reemplazada_en = null, estado_antes_reemplazo = null,
      actualizado_en = now()
    where id_cotizacion = v_c.id_corrige and reemplazada_por = p_id;
  end if;

  delete from ventas.cotizacion_renglones where id_cotizacion = p_id;
  delete from ventas.cotizaciones where id_cotizacion = p_id;
  return v_c.codigo;
end $$;

-- 7) Convertida: número completo con revisión ------------------------------
-- "COT-0012" = revisión 0; "COT-0012-R1" = revisión 1 ("-R10" no es R1).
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

  with menciones as (
    select p.id_empresa, p.id_pedido, p.base, p.nro_pedido, p.importado_en,
           (m[1])::int as numero, coalesce((m[2])::int, 0) as revision
    from produccion.pedidos p,
         lateral regexp_matches(p.observaciones, 'COT-0*([0-9]{1,9})(?:-R([0-9]{1,9}))?(?![0-9])', 'gi') m
    where p.observaciones ilike '%COT-%'
  ), primero as (
    select distinct on (id_empresa, numero, revision) *
    from menciones order by id_empresa, numero, revision, importado_en, nro_pedido
  )
  update ventas.cotizaciones c set
    estado = 'convertida', convertida_en = now(),
    id_pedido = pr.id_pedido, pedido_base = pr.base, pedido_nro = pr.nro_pedido,
    actualizado_en = now()
  from primero pr
  where pr.id_empresa = c.id_empresa and pr.numero = c.numero and pr.revision = c.revision
    and c.activo and c.estado in ('enviada', 'aprobada', 'esperando_alta', 'vencida', 'pedido_generado');
  get diagnostics v_conv = row_count;

  update ventas.cotizaciones set estado = 'vencida', actualizado_en = now()
  where activo and estado = 'enviada' and valida_hasta < v_hoy;
  get diagnostics v_venc = row_count;

  return jsonb_build_object('convertidas', v_conv, 'vencidas', v_venc,
                            'codigos_asignados', v_codigo, 'altas_completas', v_alta);
end $$;

-- 8) Último precio y tasa: sin las reemplazadas ------------------------------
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
    and c.estado <> 'reemplazada'
    and c.id_cotizacion is distinct from p_excluir
    and r.codigo_nv = any (p_codigos)
  order by r.codigo_nv, c.fecha desc, c.numero desc, c.revision desc
$$;

create or replace function ventas.tasa_aprobacion(p_desde date, p_hasta date)
returns table (enviadas integer, aprobadas integer)
language sql stable security definer
set search_path = ventas, public as $$
  select count(*)::int,
         count(*) filter (where estado in ('aprobada', 'esperando_alta', 'pedido_generado', 'convertida'))::int
  from ventas.cotizaciones
  where ventas.puede_leer() and id_empresa = public.usuario_empresa_id()
    and activo and not es_prueba and congelado is not null
    and estado <> 'reemplazada'
    and ((congelado ->> 'congelado_en')::timestamptz at time zone 'America/Argentina/Buenos_Aires')::date
        between p_desde and p_hasta
$$;

-- 9) Renglón "A desarrollar" con código ya asignado (viene de una revisión):
-- guardar el borrador no le borra el código.
create or replace function ventas.tg_renglon_conserva_codigo()
returns trigger language plpgsql
set search_path = ventas, public as $$
begin
  if old.a_desarrollar and new.a_desarrollar and old.codigo_asignado_origen is not null
     and old.id_producto is not null and new.id_producto is null then
    new.id_producto := old.id_producto;
    new.codigo_nv := old.codigo_nv;
  end if;
  return new;
end $$;

create trigger cotizacion_renglones_conserva_codigo
  before update on ventas.cotizacion_renglones
  for each row execute function ventas.tg_renglon_conserva_codigo();

-- 10) Permisos ----------------------------------------------------------------
revoke execute on function ventas.corregir_cotizacion(uuid), ventas.nota_duplicada(uuid, uuid)
  from public, anon;
grant execute on function ventas.corregir_cotizacion(uuid), ventas.nota_duplicada(uuid, uuid)
  to authenticated;
