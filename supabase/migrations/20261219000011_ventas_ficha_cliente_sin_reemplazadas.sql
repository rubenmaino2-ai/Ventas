-- Ficha comercial del cliente: el "último precio por código" ignora las
-- cotizaciones Reemplazadas (corregidas por una revisión COT-xxxx-R1), igual
-- que ventas.ultimos_precios. Lo demás, igual que antes.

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
             order by l.numero desc, l.revision desc)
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
          and q.estado <> 'reemplazada'
        order by r.codigo_nv, q.fecha desc, q.numero desc, q.revision desc) s), '[]'::jsonb)
  )
  from public.clientes c
  where ventas.puede_leer() and c.id_cliente = p_id_cliente and c.id_empresa = public.usuario_empresa_id()
$$;
