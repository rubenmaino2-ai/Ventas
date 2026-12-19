-- =====================================================================
-- Pedidos recibidos: "Ver precios" de un renglón.
-- Últimas 3 compras del cliente de ese código (facturas del Dragon,
-- public.ventas), últimas 3 cotizaciones y el precio de su lista.
-- Solo lectura: no cambia nada del pedido.
-- =====================================================================

create or replace function ventas.precios_anteriores_renglon(p_id_renglon uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := public.usuario_empresa_id();
  v_cliente uuid;
  v_codigo  text;
  v_facturas jsonb;
  v_cotiz    jsonb;
  v_lista    jsonb;
begin
  if not ventas.puede_leer() then
    raise exception 'Sin permiso.';
  end if;

  select p.id_cliente, coalesce(r.articulo_dragon, r.codigo_nv)
    into v_cliente, v_codigo
  from ventas.pedidos_recibidos_renglones r
  join ventas.pedidos_recibidos p on p.id_pedido_recibido = r.id_pedido_recibido
  where r.id_renglon = p_id_renglon and p.id_empresa = v_empresa;

  if not found then
    raise exception 'No se encontró el renglón.';
  end if;
  if v_cliente is null then
    return jsonb_build_object('sin_cliente', true, 'codigo', v_codigo);
  end if;
  if v_codigo is null then
    return jsonb_build_object('sin_codigo', true);
  end if;

  -- Facturas: total viene CON IVA; neto = (total − IVA) / cantidad. Ya
  -- incluye el descuento que se le hizo. Notas de crédito (cantidad o
  -- total ≤ 0) afuera.
  select coalesce(jsonb_agg(f order by f.fecha desc, f.comprobante desc), '[]')
    into v_facturas
  from (
    select v.fecha, v.comprobante, v.cantidad,
           round((v.total - coalesce(v.iva, 0)) / v.cantidad, 2) as precio_neto,
           round(v.total / v.cantidad, 2) as precio_final
    from public.ventas v
    where v.id_empresa = v_empresa
      and v.id_cliente = v_cliente
      and ventas._norm_codigo(v.articulo) = ventas._norm_codigo(v_codigo)
      and v.cantidad > 0 and v.total > 0
    order by v.fecha desc, v.comprobante desc
    limit 3
  ) f;

  -- Cotizaciones enviadas (sin pruebas, borradores, anuladas ni reemplazadas).
  select coalesce(jsonb_agg(c order by c.fecha desc, c.codigo desc), '[]')
    into v_cotiz
  from (
    select c.fecha, c.codigo, c.estado, r.cantidad, c.descuento_pct,
           r.precio_unitario as precio_neto, r.precio_final
    from ventas.cotizacion_renglones r
    join ventas.cotizaciones c on c.id_cotizacion = r.id_cotizacion
    where c.id_empresa = v_empresa
      and c.id_cliente = v_cliente
      and c.activo and r.activo and not c.es_prueba
      and c.estado not in ('borrador', 'anulada', 'reemplazada')
      and ventas._norm_codigo(r.codigo_nv) = ventas._norm_codigo(v_codigo)
    order by c.fecha desc, c.numero desc, c.revision desc
    limit 3
  ) c;

  select to_jsonb(l) into v_lista
  from ventas.precios_lista(v_cliente, array[v_codigo]) l
  limit 1;

  return jsonb_build_object(
    'codigo', v_codigo,
    'facturas', v_facturas,
    'cotizaciones', v_cotiz,
    'lista', v_lista
  );
end;
$$;

revoke execute on function ventas.precios_anteriores_renglon(uuid) from public, anon;
grant execute on function ventas.precios_anteriores_renglon(uuid) to authenticated;
