-- =====================================================================
-- "Para el Dragon": una sola pantalla para todo lo que va al Dragon
-- (pedidos recibidos Controlados y cotizaciones Aprobadas) y UN archivo
-- por base (NV / PRUEBA) con todo junto.
--
-- Probado en el Dragon (base PRUEBA, 19/12/2026, pedidos 167 a 170): la
-- importación 00PEDIDO arma UN pedido por cada combinación cliente +
-- observación. Cada pedido recibido (PED-xxxx · OC…) y cada cotización
-- (COT-xxxx) lleva su propia observación, así que pueden ir todos en el
-- mismo archivo y el Dragon los separa solo.
-- =====================================================================

-- Archivos generados (se guardan para volver a bajarlos y saber qué llevaba
-- cada uno). Un "lote" = una vez que se tocó "Generar archivo": uno o dos
-- archivos (NV y PRUEBA).
create table if not exists ventas.archivos_dragon (
  id_archivo    uuid primary key default gen_random_uuid(),
  id_empresa    uuid not null,
  id_lote       uuid not null,
  base          text not null check (base in ('NV', 'PRUEBA')),
  nombre        text not null,
  contenido     text not null,
  lineas        integer not null default 0,
  creado_por    uuid,
  creado_por_nombre text,
  creado_en     timestamptz not null default now()
);
create index if not exists archivos_dragon_empresa_idx on ventas.archivos_dragon (id_empresa, creado_en desc);

-- Qué pedido o cotización fue en cada archivo.
create table if not exists ventas.archivos_dragon_items (
  id_item            uuid primary key default gen_random_uuid(),
  id_archivo         uuid not null references ventas.archivos_dragon (id_archivo),
  id_pedido_recibido uuid references ventas.pedidos_recibidos (id_pedido_recibido),
  id_cotizacion      uuid references ventas.cotizaciones (id_cotizacion),
  codigo             text not null,
  constraint archivos_dragon_items_uno check ((id_pedido_recibido is null) <> (id_cotizacion is null))
);
create index if not exists archivos_dragon_items_pedido_idx on ventas.archivos_dragon_items (id_pedido_recibido);
create index if not exists archivos_dragon_items_cotizacion_idx on ventas.archivos_dragon_items (id_cotizacion);

alter table ventas.archivos_dragon enable row level security;
alter table ventas.archivos_dragon_items enable row level security;
drop policy if exists archivos_dragon_leer on ventas.archivos_dragon;
create policy archivos_dragon_leer on ventas.archivos_dragon for select to authenticated
  using (ventas.puede_leer() and id_empresa = public.usuario_empresa_id());
drop policy if exists archivos_dragon_items_leer on ventas.archivos_dragon_items;
create policy archivos_dragon_items_leer on ventas.archivos_dragon_items for select to authenticated
  using (exists (select 1 from ventas.archivos_dragon a
                 where a.id_archivo = archivos_dragon_items.id_archivo
                   and ventas.puede_leer() and a.id_empresa = public.usuario_empresa_id()));
grant select on ventas.archivos_dragon, ventas.archivos_dragon_items to authenticated;

-- ---------------------------------------------------------------------
-- Lista unificada. estado_dragon:
--   listo      = se puede poner en un archivo
--   en_archivo = ya salió en un archivo y todavía no se ve en el Dragon
--   ingresado  = ya está en el Dragon (se ve al día siguiente: la
--                exportación de pedidos es a las 6 am). Solo los últimos 7 días.
--   bloqueado  = aprobada pero falta algo (cliente del Dragon, código)
-- ---------------------------------------------------------------------
create or replace function ventas.para_dragon()
returns jsonb
language sql stable security definer
set search_path = ventas, public as $$
  with emp as (select public.usuario_empresa_id() as id where ventas.puede_leer()),
  ult as (
    select distinct on (coalesce(i.id_pedido_recibido, i.id_cotizacion))
           coalesce(i.id_pedido_recibido, i.id_cotizacion) as id,
           a.id_archivo, a.nombre, a.creado_en, a.creado_por_nombre
    from ventas.archivos_dragon_items i
    join ventas.archivos_dragon a on a.id_archivo = i.id_archivo
    join emp on a.id_empresa = emp.id
    order by coalesce(i.id_pedido_recibido, i.id_cotizacion), a.creado_en desc
  ),
  peds as (
    select jsonb_build_object(
      'tipo', 'pedido',
      'id', p.id_pedido_recibido,
      'codigo', p.codigo,
      'cliente_codigo', p.cliente_codigo,
      'cliente', p.cliente_razon_social,
      'detalle', nullif(concat_ws(' · ', 'OC ' || p.oc_numero, case when p.urgente then 'urgente' end), ''),
      'reparto', p.reparto,
      'fecha_entrega', p.fecha_entrega,
      'renglones', (select count(*) from ventas.pedidos_recibidos_renglones r
                    where r.id_pedido_recibido = p.id_pedido_recibido and r.activo),
      'estado_dragon', case p.estado when 'controlado' then 'listo'
                                     when 'csv_generado' then 'en_archivo'
                                     else 'ingresado' end,
      'motivo', null,
      'listo_en', p.controlado_en,
      'listo_por', p.controlado_por_nombre,
      'archivo', case when u.id is not null then jsonb_build_object('id', u.id_archivo, 'nombre', u.nombre, 'en', u.creado_en, 'por', u.creado_por_nombre)
                      when p.csv_generado_en is not null then jsonb_build_object('id', null, 'nombre', p.codigo || ' (archivo suelto)', 'en', p.csv_generado_en, 'por', null) end,
      'dragon', case when p.pedido_dragon_nro is not null then concat_ws(' ', p.pedido_dragon_base, p.pedido_dragon_nro) end,
      'ingresado_en', p.ingresado_en
    ) as fila, coalesce(p.controlado_en, p.actualizado_en) as orden
    from ventas.pedidos_recibidos p
    join emp on p.id_empresa = emp.id
    left join ult u on u.id = p.id_pedido_recibido
    where p.activo
      and (p.estado in ('controlado', 'csv_generado')
           or (p.estado = 'ingresado' and p.ingresado_en > now() - interval '7 days'))
  ),
  cots as (
    select jsonb_build_object(
      'tipo', 'cotizacion',
      'id', c.id_cotizacion,
      'codigo', c.codigo,
      'cliente_codigo', c.cliente_codigo,
      'cliente', coalesce(c.cliente_razon_social, pr.nombre),
      'detalle', null,
      'reparto', 'NV',
      'fecha_entrega', c.fecha_entrega_pedido,
      'plazo_entrega_dias', c.plazo_entrega_dias,
      'renglones', (select count(*) from ventas.cotizacion_renglones r
                    where r.id_cotizacion = c.id_cotizacion and r.activo),
      'estado_dragon', case
          when c.estado = 'convertida' then 'ingresado'
          when c.estado = 'pedido_generado' then 'en_archivo'
          when c.estado = 'esperando_alta' or c.id_cliente is null then 'bloqueado'
          else 'listo' end,
      'motivo', case
          when c.id_cliente is null then 'Dar de alta el cliente en el Dragon y vincularlo.'
          when c.estado = 'esperando_alta' then 'Esperando el alta de código de los renglones a desarrollar.' end,
      'listo_en', c.respondida_en,
      'listo_por', null,
      'archivo', case when u.id is not null then jsonb_build_object('id', u.id_archivo, 'nombre', u.nombre, 'en', u.creado_en, 'por', u.creado_por_nombre)
                      when c.pedido_generado_en is not null then jsonb_build_object('id', null, 'nombre', c.codigo || '.csv (desde la cotización)', 'en', c.pedido_generado_en, 'por', null) end,
      'dragon', case when c.pedido_nro is not null then concat_ws(' ', c.pedido_base, c.pedido_nro) end,
      'ingresado_en', c.convertida_en
    ) as fila, coalesce(c.respondida_en, c.actualizado_en) as orden
    from ventas.cotizaciones c
    join emp on c.id_empresa = emp.id
    left join ventas.prospectos pr on pr.id_prospecto = c.id_prospecto
    left join ult u on u.id = c.id_cotizacion
    where c.activo and not c.es_prueba
      and (c.estado in ('aprobada', 'esperando_alta', 'pedido_generado')
           or (c.estado = 'convertida' and c.convertida_en > now() - interval '7 days'))
  )
  select coalesce(jsonb_agg(fila order by orden desc), '[]'::jsonb)
  from (select * from peds union all select * from cots) t
$$;

-- ---------------------------------------------------------------------
-- Registrar un archivo generado. La app arma el contenido (el formato
-- vive en src/lib/dragon/pedido.ts) y lo manda acá con qué lleva:
--   p = { archivos: [{base, nombre, contenido, lineas, pedidos: [ids], cotizaciones: [ids]}],
--         pedidos: [id_pedido_recibido…],
--         cotizaciones: [{id, fecha_entrega}…] }
-- Marca cada pedido como "CSV generado" y cada cotización como "Pedido
-- generado" con las funciones de siempre (mismos controles) y guarda los
-- archivos con lo que llevó cada uno. Todo o nada.
-- ---------------------------------------------------------------------
create or replace function ventas.registrar_archivo_dragon(p jsonb)
returns jsonb
language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_lote    uuid := gen_random_uuid();
  v_nombre  text;
  v_a       jsonb;
  v_id_arch uuid;
  v_ids     jsonb := '[]'::jsonb;
  v_id      uuid;
  v_c       jsonb;
begin
  if jsonb_array_length(coalesce(p -> 'archivos', '[]')) = 0 then
    raise exception 'No hay nada para el archivo.';
  end if;
  select nombre into v_nombre from public.usuarios where id_usuario = auth.uid();

  -- Pedidos recibidos: tienen que estar Controlados (o volver a bajarse).
  for v_id in select (x #>> '{}')::uuid from jsonb_array_elements(coalesce(p -> 'pedidos', '[]')) x loop
    perform 1 from ventas.pedidos_recibidos where id_pedido_recibido = v_id and id_empresa = v_empresa;
    if not found then raise exception 'No se encontró el pedido.'; end if;
    perform ventas.marcar_csv_pedido_recibido(v_id);
  end loop;

  -- Cotizaciones: Aprobada (o Pedido generado para volver a bajarla) con fecha de entrega.
  for v_c in select x from jsonb_array_elements(coalesce(p -> 'cotizaciones', '[]')) x loop
    v_id := (v_c ->> 'id')::uuid;
    perform 1 from ventas.cotizaciones where id_cotizacion = v_id and id_empresa = v_empresa;
    if not found then raise exception 'No se encontró la cotización.'; end if;
    perform ventas.marcar_pedido_generado(v_id, (v_c ->> 'fecha_entrega')::date);
  end loop;

  for v_a in select x from jsonb_array_elements(p -> 'archivos') x loop
    insert into ventas.archivos_dragon (id_empresa, id_lote, base, nombre, contenido, lineas, creado_por, creado_por_nombre)
    values (v_empresa, v_lote, v_a ->> 'base', v_a ->> 'nombre', v_a ->> 'contenido',
            coalesce((v_a ->> 'lineas')::int, 0), auth.uid(), v_nombre)
    returning id_archivo into v_id_arch;
    v_ids := v_ids || to_jsonb(v_id_arch);

    -- Lo que lleva este archivo (la app lo arma: un 50/50 va en los dos).
    insert into ventas.archivos_dragon_items (id_archivo, id_pedido_recibido, codigo)
    select v_id_arch, pr.id_pedido_recibido, pr.codigo
    from jsonb_array_elements(coalesce(v_a -> 'pedidos', '[]')) x
    join ventas.pedidos_recibidos pr on pr.id_pedido_recibido = (x #>> '{}')::uuid and pr.id_empresa = v_empresa;
    insert into ventas.archivos_dragon_items (id_archivo, id_cotizacion, codigo)
    select v_id_arch, c.id_cotizacion, c.codigo
    from jsonb_array_elements(coalesce(v_a -> 'cotizaciones', '[]')) x
    join ventas.cotizaciones c on c.id_cotizacion = (x #>> '{}')::uuid and c.id_empresa = v_empresa;
  end loop;

  return jsonb_build_object('id_lote', v_lote, 'archivos', v_ids);
end;
$$;

-- Archivos generados (para la lista y volver a bajarlos).
create or replace function ventas.archivos_dragon_lista(p_limite integer default 30)
returns jsonb
language sql stable security definer
set search_path = ventas, public as $$
  select coalesce(jsonb_agg(f order by f.creado_en desc), '[]'::jsonb)
  from (
    select a.id_archivo, a.base, a.nombre, a.lineas, a.creado_en, a.creado_por_nombre,
           (select coalesce(jsonb_agg(i.codigo order by i.codigo), '[]') from ventas.archivos_dragon_items i
            where i.id_archivo = a.id_archivo) as codigos
    from ventas.archivos_dragon a
    where ventas.puede_leer() and a.id_empresa = public.usuario_empresa_id()
    order by a.creado_en desc
    limit greatest(1, least(coalesce(p_limite, 30), 200))
  ) f
$$;

revoke execute on function ventas.para_dragon() from public, anon;
revoke execute on function ventas.registrar_archivo_dragon(jsonb) from public, anon;
revoke execute on function ventas.archivos_dragon_lista(integer) from public, anon;
grant execute on function ventas.para_dragon() to authenticated;
grant execute on function ventas.registrar_archivo_dragon(jsonb) to authenticated;
grant execute on function ventas.archivos_dragon_lista(integer) to authenticated;
