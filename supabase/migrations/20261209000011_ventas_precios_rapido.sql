-- =====================================================================
-- Ventas · Importación de precios más rápida (pensada para ~48.000 filas)
--
-- importar_precios_dragon() procesaba fila por fila (con un bloque de
-- excepción por fila). Ahora lo hace todo de una (consultas por conjunto):
-- valida, separa las filas con error, borra y vuelve a cargar en una sola
-- pasada. Mismo resultado y mismas reglas:
--   * LISTA0 (costo) nunca entra (además lo prohíbe el check de la tabla).
--   * Cada importación reemplaza todos los precios de la empresa.
--   * Archivo sin ningún precio válido → error y no se borra nada.
--   * Neto = precio / (1 + IVA) si la lista está en
--     configuracion.listas_precio_con_iva (FINAL); si no, = precio.
-- Nuevo: p_descartadas_costo = filas LISTA0 que el endpoint ya descartó,
-- para que el registro de la corrida diga cuántas fueron.
-- =====================================================================

drop function ventas.importar_precios_dragon(uuid, jsonb);

create or replace function ventas.importar_precios_dragon(
  p_id_empresa uuid,
  p_filas jsonb,
  p_descartadas_costo integer default 0
)
returns jsonb language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_inicio    timestamptz := clock_timestamp();
  v_iva       numeric;
  v_con_iva   text[];
  v_total     integer := coalesce(jsonb_array_length(p_filas), 0);
  v_costo     integer;
  v_errores   jsonb;
  v_ok        integer;
  v_por_lista jsonb;
  v_ms        integer;
begin
  if p_id_empresa is null or not exists (select 1 from public.empresas where id_empresa = p_id_empresa) then
    raise exception 'La empresa indicada no existe.';
  end if;
  select iva_pct, listas_precio_con_iva into v_iva, v_con_iva
  from ventas.configuracion where id_empresa = p_id_empresa;
  if v_iva is null then
    raise exception 'Falta la Configuración de Ventas de esta empresa (IVA).';
  end if;

  create temporary table _filas on commit drop as
  select (f ->> 'fila')::integer                       as fila,
         upper(trim(coalesce(f ->> 'lista', '')))       as lista,
         trim(coalesce(f ->> 'codigo', ''))             as codigo_nv,
         case when jsonb_typeof(f -> 'precio') = 'number' then (f ->> 'precio')::numeric end as precio,
         nullif(trim(f ->> 'descripcion'), '')          as descripcion,
         nullif(trim(f ->> 'descripcion_lista'), '')    as descripcion_lista,
         case when (f ->> 'vigencia') ~ '^\d{4}-\d{2}-\d{2}$' then (f ->> 'vigencia')::date end as vigente_desde
  from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) f;

  select count(*) into v_costo from _filas where lista = 'LISTA0';
  v_costo := v_costo + coalesce(p_descartadas_costo, 0);

  select coalesce(jsonb_agg(jsonb_build_object(
           'fila', fila, 'codigo', nullif(codigo_nv, ''), 'lista', nullif(lista, ''),
           'mensaje', case when lista = '' then 'Falta la lista de precio.'
                           when codigo_nv = '' then 'Falta el código de artículo.'
                           else 'Precio vacío o negativo.' end) order by fila), '[]'::jsonb)
  into v_errores
  from _filas
  where lista <> 'LISTA0' and (lista = '' or codigo_nv = '' or precio is null or precio < 0);

  delete from _filas
  where lista = 'LISTA0' or lista = '' or codigo_nv = '' or precio is null or precio < 0;

  select count(*) into v_ok from _filas;
  if v_ok = 0 then
    raise exception 'El archivo no trae ningún precio válido: no se reemplazó nada.';
  end if;

  -- Reemplazo completo: cada exportación del Dragon es la foto vigente.
  delete from ventas.dragon_listas_precios where id_empresa = p_id_empresa;
  insert into ventas.dragon_listas_precios
    (id_empresa, lista, codigo_nv, precio, precio_con_iva, precio_neto,
     descripcion, descripcion_lista, vigente_desde, importado_en)
  select distinct on (lista, codigo_nv)
    p_id_empresa, lista, codigo_nv, round(precio, 2), lista = any (v_con_iva),
    case when lista = any (v_con_iva) then round(round(precio, 2) * 100 / (100 + v_iva), 2) else round(precio, 2) end,
    descripcion, descripcion_lista, vigente_desde, now()
  from _filas
  order by lista, codigo_nv, fila desc;

  select coalesce(jsonb_object_agg(lista, n), '{}'::jsonb), coalesce(sum(n), 0)::integer
  into v_por_lista, v_ok
  from (select lista, count(*) n from ventas.dragon_listas_precios
        where id_empresa = p_id_empresa group by lista) x;

  v_ms := (extract(epoch from clock_timestamp() - v_inicio) * 1000)::integer;
  insert into ventas.importaciones_precios
    (id_empresa, total_filas, importadas, descartadas_costo, por_lista, errores, detalle_errores, duracion_ms)
  values (p_id_empresa, v_total + coalesce(p_descartadas_costo, 0), v_ok, v_costo, v_por_lista,
          jsonb_array_length(v_errores), v_errores, v_ms);

  return jsonb_build_object('total', v_total + coalesce(p_descartadas_costo, 0), 'importadas', v_ok,
    'descartadas_costo', v_costo, 'por_lista', v_por_lista, 'errores', v_errores, 'duracion_ms', v_ms);
end $$;

revoke execute on function ventas.importar_precios_dragon(uuid, jsonb, integer) from public, anon, authenticated;
grant execute on function ventas.importar_precios_dragon(uuid, jsonb, integer) to service_role;
