-- =====================================================================
-- "Ver precios": cómo le cobramos a este cliente.
--
-- El Dragon no guarda en la factura si fue "lista + descuento" o "precio
-- fijo": solo el total. Se deduce comparando lo que pagó cada código con
-- la lista del cliente de HOY:
--   - en una misma factura todos los códigos salen con el mismo % abajo de
--     la lista (±1 punto)  → compra con lista y descuento;
--   - cada código con un % distinto → precio especial por código.
-- Se mira la última factura con 2 o más códigos que estén en su lista (si
-- no hay, la última). Es solo una ayuda para mirar: no cambia nada.
-- Si la factura es vieja la lista subió desde entonces y el % da más alto
-- que el de la ficha: se avisa.
-- =====================================================================

create or replace function ventas._patron_precio_cliente(p_empresa uuid, p_cliente uuid)
returns jsonb
language sql stable
set search_path = ventas, public as $$
  with cli as (
    select upper(trim(c.lista_precio)) as lista, c.descuento_pct
    from public.clientes c
    where c.id_cliente = p_cliente and c.id_empresa = p_empresa
  ),
  lineas as (
    -- Una por factura y código: neto unitario contra la lista de hoy.
    select v.comprobante, max(v.fecha) as fecha, ventas._norm_codigo(v.articulo) as codigo,
           sum(v.total - coalesce(v.iva, 0)) / sum(v.cantidad) as neto,
           max(l.precio_neto) as lista_neto
    from public.ventas v
    cross join cli
    join ventas.dragon_listas_precios l
      on l.id_empresa = v.id_empresa and l.lista = cli.lista
     and ventas._norm_codigo(l.codigo_nv) = ventas._norm_codigo(v.articulo)
    where v.id_empresa = p_empresa and v.id_cliente = p_cliente
      and v.cantidad > 0 and v.total > 0 and l.precio_neto > 0
    group by v.comprobante, ventas._norm_codigo(v.articulo)
  ),
  facturas as (
    select comprobante, max(fecha) as fecha, count(*) as codigos,
           min(100 * (1 - neto / lista_neto)) as desc_min,
           max(100 * (1 - neto / lista_neto)) as desc_max,
           avg(100 * (1 - neto / lista_neto)) as desc_prom
    from lineas
    group by comprobante
  ),
  elegida as (
    select * from facturas
    order by (codigos >= 2) desc, fecha desc, comprobante desc
    limit 1
  )
  select case
    when not exists (select 1 from cli) then null
    when (select lista from cli) is null then jsonb_build_object('tipo', 'sin_lista')
    when not exists (select 1 from elegida) then
      jsonb_build_object('tipo', 'sin_facturas', 'lista', (select lista from cli))
    else (
      select jsonb_build_object(
        'tipo', case
          when e.codigos < 2 then 'un_codigo'
          when e.desc_max - e.desc_min > 1 then 'precio_especial'
          when abs(e.desc_prom) <= 1 then 'lista_sin_descuento'
          else 'lista_descuento' end,
        'lista', c.lista,
        'comprobante', e.comprobante,
        'fecha', e.fecha,
        'codigos', e.codigos,
        'desc_min', round(e.desc_min, 1),
        'desc_max', round(e.desc_max, 1),
        'desc_prom', round(e.desc_prom, 1),
        'descuento_ficha', c.descuento_pct,
        'vieja', e.fecha < current_date - 60)
      from elegida e cross join cli c)
  end
$$;

revoke execute on function ventas._patron_precio_cliente(uuid, uuid) from public, anon, authenticated;

create or replace function ventas.precios_anteriores_renglon(p_id_renglon uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'ventas', 'public'
as $function$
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

  select to_jsonb(l) into v_lista
  from ventas.precios_lista(v_cliente, array[v_codigo]) l
  limit 1;

  -- Facturas: total viene CON IVA; neto = (total − IVA) / cantidad. Ya
  -- incluye el descuento que se le hizo. desc_lista = cuánto abajo de la
  -- lista de HOY quedó. Notas de crédito (cantidad o total ≤ 0) afuera.
  select coalesce(jsonb_agg(f order by f.fecha desc, f.comprobante desc), '[]')
    into v_facturas
  from (
    select v.fecha, v.comprobante, v.cantidad,
           round((v.total - coalesce(v.iva, 0)) / v.cantidad, 2) as precio_neto,
           round(v.total / v.cantidad, 2) as precio_final,
           case when (v_lista ->> 'precio_neto')::numeric > 0 then
             round(100 * (1 - ((v.total - coalesce(v.iva, 0)) / v.cantidad) / (v_lista ->> 'precio_neto')::numeric), 1)
           end as desc_lista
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

  return jsonb_build_object(
    'codigo', v_codigo,
    'facturas', v_facturas,
    'cotizaciones', v_cotiz,
    'lista', v_lista,
    'patron', ventas._patron_precio_cliente(v_empresa, v_cliente)
  );
end;
$function$;
