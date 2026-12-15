-- =====================================================================
-- Ventas · Prospectos, fecha de entrega en el pedido, terminales con
-- descripción y renglones a desarrollar con solo observaciones técnicas.
--
-- 1) FECHA DE ENTREGA: sale de la cotización (pantalla y PDF); queda el
--    plazo en días. La fecha se elige al generar el pedido para el Dragon
--    (hoy + plazo, editable) y se guarda en fecha_entrega_pedido.
--    La columna fecha_entrega queda (nullable) con lo que ya tenían las
--    cotizaciones viejas: no se borra nada.
-- 2) A DESARROLLAR: con observaciones técnicas no hacen falta medidas. Sin
--    observaciones, medidas ni código base: "falta información".
-- 3) TERMINALES: descripción de produccion.terminales (sin los prefijos
--    "SUBC. RESORTE SUP./INF."), al lado del código.
-- 4) PROSPECTOS: ventas.prospectos (no se toca public.clientes, que viene
--    solo del Dragon). Una cotización es de un cliente del Dragon o de un
--    prospecto. Aprobada → para el pedido hay que vincularla con el cliente
--    ya importado del Dragon (vincular_prospecto_cliente).
--    Configuración: clientes_no_cotizables (por defecto el 9, NV Resortes).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) CONFIGURACIÓN
-- ---------------------------------------------------------------------
alter table ventas.configuracion
  add column if not exists clientes_no_cotizables text[] not null default array['9'];
comment on column ventas.configuracion.clientes_no_cotizables is
  'Códigos del Dragon a cuyo nombre no se cotiza (ej. 9 = NV Resortes). Para alguien que no es cliente: prospecto.';

-- ---------------------------------------------------------------------
-- 2) PROSPECTOS
-- ---------------------------------------------------------------------
create table ventas.prospectos (
  id_prospecto              uuid primary key default gen_random_uuid(),
  id_empresa                uuid not null references public.empresas(id_empresa),
  nombre                    text not null check (btrim(nombre) <> ''),
  contacto                  text,
  telefono                  text,
  email                     text,
  cuit                      text,
  condicion_iva             text not null default 'consumidor_final' check (ventas._condicion_valida(condicion_iva)),
  observaciones             text,
  id_cliente_convertido     uuid references public.clientes(id_cliente),
  cliente_convertido_codigo text,
  convertido_en             timestamptz,
  convertido_por            uuid references public.usuarios(id_usuario),
  creado_por                uuid not null references public.usuarios(id_usuario),
  activo                    boolean not null default true,
  creado_en                 timestamptz not null default now(),
  actualizado_en            timestamptz not null default now()
);
comment on table ventas.prospectos is
  'Personas o empresas que todavía no son clientes del Dragon. Se les cotiza igual; al aprobar se vinculan con el cliente ya importado.';
create index prospectos_empresa_idx on ventas.prospectos (id_empresa, nombre) where activo;

create trigger prospectos_historial after insert or update on ventas.prospectos
  for each row execute function ventas.tg_historial('id_prospecto');

alter table ventas.prospectos enable row level security;
create policy prospectos_lectura on ventas.prospectos for select to authenticated
  using (id_empresa = (select public.usuario_empresa_id()) and (select ventas.puede_leer()));
grant select on ventas.prospectos to authenticated;

-- ---------------------------------------------------------------------
-- 3) COTIZACIONES: cliente o prospecto; fecha de entrega del pedido
-- ---------------------------------------------------------------------
alter table ventas.cotizaciones
  alter column id_cliente drop not null,
  alter column cliente_codigo drop not null,
  alter column fecha_entrega drop not null,
  add column if not exists id_prospecto uuid references ventas.prospectos(id_prospecto),
  add column if not exists fecha_entrega_pedido date;
alter table ventas.cotizaciones
  add constraint cotizaciones_cliente_o_prospecto check (id_cliente is not null or id_prospecto is not null);
comment on column ventas.cotizaciones.fecha_entrega is
  'Histórico: hasta dic-2026 la cotización llevaba fecha de entrega. Ahora solo el plazo; la fecha va en fecha_entrega_pedido.';
comment on column ventas.cotizaciones.fecha_entrega_pedido is
  'Fecha de entrega que se mandó al Dragon en el pedido (hoy + plazo, editable al generarlo).';
comment on column ventas.cotizaciones.id_prospecto is
  'Cotización a un prospecto. Si después se vincula, id_cliente toma el cliente del Dragon y esto queda como origen.';
create index cotizaciones_prospecto_idx on ventas.cotizaciones (id_prospecto) where id_prospecto is not null;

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
    c.id_prospecto
   FROM (ventas.cotizaciones c
     JOIN ventas.cotizaciones_totales t USING (id_cotizacion))
  WHERE c.activo;

-- ---------------------------------------------------------------------
-- 4) TERMINALES CON DESCRIPCIÓN
-- ---------------------------------------------------------------------
create or replace function ventas._terminal_desc(p text)
returns text language sql immutable
set search_path = ventas, public as $$
  select nullif(btrim(regexp_replace(coalesce(p, ''),
           '^\s*SUB?C?\.?\s*RES(ORTE)?\.?\s*(SUP|INF)\.?\s*', '', 'i')), '')
$$;
comment on function ventas._terminal_desc(text) is
  'Descripción de un terminal sin el prefijo "SUBC. RESORTE SUP./INF." (por si viene así).';

create or replace function ventas.terminales()
returns table(id_terminal uuid, codigo text, descripcion text)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  select t.id_terminal, t.codigo, ventas._terminal_desc(t.descripcion)
  from produccion.terminales t
  where ventas.puede_leer() and t.id_empresa = public.usuario_empresa_id() and t.activo
  order by t.codigo
$$;

-- ---------------------------------------------------------------------
-- 5) DOCUMENTO: prospecto, descripción de terminales, fecha del pedido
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
               'precio_final', r.precio_final, 'subtotal_final', r.subtotal_final)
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

  -- Encima de la copia: código vivo de los renglones a desarrollar y
  -- descripción de los terminales (las copias viejas no la traen).
  select coalesce(jsonb_agg(
           e
           || case when coalesce((e ->> 'a_desarrollar')::boolean, false) and r.id_renglon is not null
                   then jsonb_build_object('codigo_nv', r.codigo_nv, 'id_muestra', r.id_muestra,
                                           'muestra_codigo', r.muestra_codigo)
                   else '{}'::jsonb end
           || jsonb_build_object(
                'terminal_carter_desc', coalesce(e ->> 'terminal_carter_desc', ventas._terminal_desc(tc.descripcion)),
                'terminal_vastago_desc', coalesce(e ->> 'terminal_vastago_desc', ventas._terminal_desc(tv.descripcion)))
           order by x.ord), '[]'::jsonb)
    into v_ren
  from jsonb_array_elements(coalesce(v_doc -> 'renglones', '[]'::jsonb)) with ordinality x(e, ord)
  left join ventas.cotizacion_renglones r
    on r.id_renglon = nullif(e ->> 'id_renglon', '')::uuid and r.id_cotizacion = p_id
  left join produccion.terminales tc on tc.id_terminal = r.id_terminal_carter
  left join produccion.terminales tv on tv.id_terminal = r.id_terminal_vastago;

  select * into k from ventas.configuracion where id_empresa = v_c.id_empresa;

  return v_doc
    || jsonb_build_object(
         'renglones', v_ren,
         'estado', v_c.estado,
         'congelada', v_c.congelado is not null,
         'condicion_iva', coalesce(v_doc ->> 'condicion_iva', 'responsable_inscripto'),
         'precios_con_iva', coalesce((v_doc ->> 'precios_con_iva')::boolean, false),
         'id_prospecto', v_c.id_prospecto,
         -- Sin cliente del Dragon todavía: no se genera el pedido.
         'falta_cliente', v_c.id_cliente is null,
         'fecha_entrega_pedido', v_c.fecha_entrega_pedido,
         'dragon', jsonb_build_object(
           'precio_con_iva_ri', coalesce(k.dragon_precio_con_iva_ri, false),
           'precio_con_iva_otros', coalesce(k.dragon_precio_con_iva_otros, false)))
    -- Prospecto ya vinculado: el pedido va al cliente del Dragon.
    || case when v_c.id_cliente is not null and coalesce(v_doc #>> '{cliente,codigo}', '') = ''
            then jsonb_build_object('cliente', jsonb_build_object(
                   'id', v_c.id_cliente, 'codigo', v_c.cliente_codigo, 'razon_social', v_c.cliente_razon_social))
            else '{}'::jsonb end;
end $$;

-- ---------------------------------------------------------------------
-- 6) PROSPECTOS: alta / edición, búsqueda, lista, sugerencias, vincular
-- ---------------------------------------------------------------------
create or replace function ventas._cuit_digitos(p text)
returns text language sql immutable
set search_path = ventas, public as $$
  select nullif(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '')
$$;

create or replace function ventas.guardar_prospecto(p jsonb)
returns uuid language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_id      uuid := nullif(p ->> 'id_prospecto', '')::uuid;
  v_nombre  text := nullif(btrim(p ->> 'nombre'), '');
  v_cuit    text := nullif(btrim(p ->> 'cuit'), '');
  v_cond    text := coalesce(nullif(p ->> 'condicion_iva', ''), 'consumidor_final');
  v_email   text := nullif(btrim(p ->> 'email'), '');
  v_otro    text;
  v_cli     record;
begin
  if v_nombre is null then
    raise exception 'Falta el nombre o la razón social del prospecto.';
  end if;
  if not ventas._condicion_valida(v_cond) then
    raise exception 'Elegí la situación fiscal.';
  end if;
  if v_email is not null and v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'Revisá el mail del prospecto.';
  end if;
  if v_cuit is not null and length(ventas._cuit_digitos(v_cuit)) not in (11) then
    raise exception 'El CUIT tiene que tener 11 números.';
  end if;

  -- Si el CUIT ya es de un cliente del Dragon, no es un prospecto.
  if v_cuit is not null then
    select c.codigo_gestion, c.razon_social into v_cli
    from public.clientes c
    left join ventas.configuracion k on k.id_empresa = c.id_empresa
    where c.id_empresa = v_empresa and c.activo and c.codigo_gestion is not null
      and ventas._cuit_digitos(c.cuit) = ventas._cuit_digitos(v_cuit)
      and not (btrim(c.codigo_gestion) = any (coalesce(k.clientes_no_cotizables, '{}')))
    limit 1;
    if found then
      raise exception 'Ese CUIT ya es cliente del Dragon: % (código %). Cotizale como cliente.',
        v_cli.razon_social, btrim(v_cli.codigo_gestion);
    end if;
  end if;

  select x.nombre into v_otro from ventas.prospectos x
  where x.id_empresa = v_empresa and x.activo and x.id_prospecto is distinct from v_id
    and lower(extensions.unaccent(btrim(x.nombre))) = lower(extensions.unaccent(v_nombre))
  limit 1;
  if found then
    raise exception 'Ya hay un prospecto llamado "%": buscalo y usalo.', v_otro;
  end if;

  if v_id is null then
    insert into ventas.prospectos (id_empresa, nombre, contacto, telefono, email, cuit, condicion_iva,
                                   observaciones, creado_por)
    values (v_empresa, v_nombre, nullif(btrim(p ->> 'contacto'), ''), nullif(btrim(p ->> 'telefono'), ''),
            v_email, v_cuit, v_cond, nullif(btrim(p ->> 'observaciones'), ''), auth.uid())
    returning id_prospecto into v_id;
  else
    update ventas.prospectos set
      nombre = v_nombre,
      contacto = nullif(btrim(p ->> 'contacto'), ''),
      telefono = nullif(btrim(p ->> 'telefono'), ''),
      email = v_email,
      cuit = v_cuit,
      condicion_iva = v_cond,
      observaciones = nullif(btrim(p ->> 'observaciones'), ''),
      actualizado_en = now()
    where id_prospecto = v_id and id_empresa = v_empresa and activo;
    if not found then
      raise exception 'El prospecto no existe.';
    end if;
  end if;
  return v_id;
end $$;

create or replace function ventas.buscar_prospectos(p_texto text, p_limite integer default 15)
returns table(id_prospecto uuid, nombre text, contacto text, telefono text, email text, cuit text,
              condicion_iva text, observaciones text, id_cliente_convertido uuid,
              cliente_convertido_codigo text, cliente_convertido_nombre text)
language sql stable security definer
set search_path = ventas, public as $$
  select x.id_prospecto, x.nombre, x.contacto, x.telefono, x.email, x.cuit, x.condicion_iva,
         x.observaciones, x.id_cliente_convertido, x.cliente_convertido_codigo, c.razon_social
  from ventas.prospectos x
  left join public.clientes c on c.id_cliente = x.id_cliente_convertido
  where ventas.puede_leer() and x.id_empresa = public.usuario_empresa_id() and x.activo
    and (coalesce(btrim(p_texto), '') = ''
         or extensions.unaccent(x.nombre) ilike '%' || extensions.unaccent(btrim(p_texto)) || '%'
         or extensions.unaccent(coalesce(x.contacto, '')) ilike '%' || extensions.unaccent(btrim(p_texto)) || '%'
         or (ventas._cuit_digitos(p_texto) is not null
             and ventas._cuit_digitos(x.cuit) like '%' || ventas._cuit_digitos(p_texto) || '%'))
  order by x.id_cliente_convertido is not null, x.nombre
  limit least(greatest(p_limite, 1), 50)
$$;

-- Lista para seguimiento: cada prospecto con sus cotizaciones.
create or replace function ventas.prospectos_lista(p_texto text default null)
returns jsonb language sql stable security definer
set search_path = ventas, public as $$
  select coalesce(jsonb_agg(fila order by convertido, ultima desc nulls last, nombre), '[]'::jsonb)
  from (
    select x.nombre, x.id_cliente_convertido is not null as convertido,
           max(q.fecha) as ultima,
           jsonb_build_object(
             'id_prospecto', x.id_prospecto, 'nombre', x.nombre, 'contacto', x.contacto,
             'telefono', x.telefono, 'email', x.email, 'cuit', x.cuit,
             'condicion_iva', x.condicion_iva, 'observaciones', x.observaciones,
             'creado_en', x.creado_en,
             'id_cliente_convertido', x.id_cliente_convertido,
             'cliente_convertido_codigo', x.cliente_convertido_codigo,
             'cliente_convertido_nombre', c.razon_social,
             'convertido_en', x.convertido_en,
             'cotizaciones', coalesce(jsonb_agg(jsonb_build_object(
                 'id_cotizacion', q.id_cotizacion, 'codigo', q.codigo, 'estado', q.estado,
                 'fecha', q.fecha, 'total', q.total, 'es_prueba', q.es_prueba)
               order by q.numero desc) filter (where q.id_cotizacion is not null), '[]'::jsonb)) as fila
    from ventas.prospectos x
    left join public.clientes c on c.id_cliente = x.id_cliente_convertido
    left join ventas.cotizaciones_lista q on q.id_prospecto = x.id_prospecto
    where ventas.puede_leer() and x.id_empresa = public.usuario_empresa_id() and x.activo
      and (coalesce(btrim(p_texto), '') = ''
           or extensions.unaccent(x.nombre) ilike '%' || extensions.unaccent(btrim(p_texto)) || '%'
           or extensions.unaccent(coalesce(x.contacto, '')) ilike '%' || extensions.unaccent(btrim(p_texto)) || '%')
    group by x.id_prospecto, c.razon_social
  ) s
$$;

-- Clientes del Dragon que podrían ser el prospecto de la cotización:
-- mismo CUIT primero, después nombre parecido.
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
    join public.clientes c on c.id_empresa = pr.id_empresa and c.activo and c.codigo_gestion is not null
    where not (btrim(c.codigo_gestion) = any (coalesce(pr.bloqueados, '{}')))
      and (ventas._cuit_digitos(c.cuit) = ventas._cuit_digitos(pr.cuit)
           or extensions.similarity(lower(extensions.unaccent(c.razon_social)),
                                    lower(extensions.unaccent(pr.nombre))) >= 0.4)
  )
  select id_cliente, codigo, razon_social, cuit, ciudad, motivo from cand
  order by puntaje desc, razon_social
  limit 8
$$;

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
  if not found or v_cli.codigo_gestion is null then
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

-- ---------------------------------------------------------------------
-- 7) GUARDAR COTIZACIÓN: cliente o prospecto, sin fecha de entrega,
--    a desarrollar con solo observaciones técnicas
-- ---------------------------------------------------------------------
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
    v_id_prod := null; v_base_id := null; v_base_cod := null;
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
        v_obs_tec, v_cambios,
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
-- 8) PEDIDO: fecha de entrega al generarlo; sin cliente del Dragon, no
-- ---------------------------------------------------------------------
drop function if exists ventas.marcar_pedido_generado(uuid);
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

-- ---------------------------------------------------------------------
-- 9) ALTA DE CÓDIGO: la muestra de Producción necesita el cliente
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 10) PERMISOS
-- ---------------------------------------------------------------------
revoke execute on function
  ventas._terminal_desc(text), ventas._cuit_digitos(text),
  ventas.terminales(), ventas._armar_documento(uuid), ventas.documento(uuid),
  ventas.guardar_prospecto(jsonb), ventas.buscar_prospectos(text, integer), ventas.prospectos_lista(text),
  ventas.sugerir_clientes_prospecto(uuid), ventas.vincular_prospecto_cliente(uuid, uuid),
  ventas.guardar_cotizacion(jsonb), ventas.marcar_pedido_generado(uuid, date),
  ventas.solicitar_alta_codigo(uuid, text, uuid, text)
from public, anon;
grant execute on function
  ventas._terminal_desc(text), ventas._cuit_digitos(text),
  ventas.terminales(), ventas.documento(uuid),
  ventas.guardar_prospecto(jsonb), ventas.buscar_prospectos(text, integer), ventas.prospectos_lista(text),
  ventas.sugerir_clientes_prospecto(uuid), ventas.vincular_prospecto_cliente(uuid, uuid),
  ventas.guardar_cotizacion(jsonb), ventas.marcar_pedido_generado(uuid, date),
  ventas.solicitar_alta_codigo(uuid, text, uuid, text)
to authenticated;
