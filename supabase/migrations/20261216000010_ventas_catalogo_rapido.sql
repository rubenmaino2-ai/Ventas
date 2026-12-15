-- =====================================================================
-- Asistente: catálogo de resortes más rápido.
--
-- La versión de 20261215000010 tardaba 7–8 s (las subconsultas por
-- producto de tubo, vástago y aceite se repetían en cada CTE) y a veces
-- la cortaba el statement_timeout de 8 s del rol authenticated. Esta lee
-- las fórmulas una sola vez: mismas 1.675 filas, en medio segundo.
-- Además, catalogo_resortes_json() devuelve todo en UNA llamada (un jsonb),
-- sin el límite de 1.000 filas de PostgREST.
-- =====================================================================

create or replace function ventas.catalogo_resortes()
returns table (codigo text, descripcion text, largo float8, carrera float8, fuerza float8,
               terminal_carter text, terminal_vastago text, k float8, vastago float8, k_calculada integer)
language sql stable security definer
set search_path = ventas, produccion, public as $$
  with cfg as materialized (
    select e.emp,
           coalesce((select c.espacio_muerto_mm::float8 from ventas.configuracion c where c.id_empresa = e.emp), 30) as em
    from (select public.usuario_empresa_id() as emp) e
    where e.emp is not null and ventas.puede_leer()
  ), base as materialized (
    select p.id_producto, p.codigo_nv, p.descripcion, p.largo_abierto::float8 as l, p.carrera::float8 as s,
           p.fuerza_n::float8 as f, p.carter::float8 as c, tc.codigo as tc, tv.codigo as tv, cfg.em
    from cfg
    join produccion.productos p on p.id_empresa = cfg.emp
    join produccion.tipos_armado ta on ta.id_tipo_armado = p.id_tipo_armado and ta.codigo in ('RG', 'GG')
    join produccion.terminales tc on tc.id_terminal = p.id_terminal_carter and tc.codigo not in ('', 'ST', 'SM', '17')
    join produccion.terminales tv on tv.id_terminal = p.id_terminal_vastago and tv.codigo not in ('', 'ST', 'SM', '17')
    where p.activo and p.largo_abierto > 0 and p.carrera > 0 and p.fuerza_n > 0
      and p.largo_abierto - 2 * p.carrera >= 50
      and not (p.largo_abierto - p.carrera < 0.9 * p.carter)
      and not exists (select 1 from produccion.muestras m
                      where m.id_producto_generado = p.id_producto and m.activo and m.estado = 'en_curso')
  ), ins as materialized (
    select i.id_insumo, i.categoria,
           case i.codigo when 'M03001' then 16 when 'M03002' then 19 when 'M03015' then 24 when 'M03004' then 29 end::float8 as dt,
           case when i.categoria = 'vastago'
                then replace(substring(i.descripcion from 'Ø\s*([0-9]+(?:[.,][0-9]+)?)'), ',', '.')::float8 end as dv
    from produccion.insumos i
    where i.categoria in ('vastago', 'aceite') or i.codigo in ('M03001', 'M03002', 'M03015', 'M03004')
  ), piezas as materialized (
    select fl.id_producto, max(ins.dt) as dt, max(ins.dv) as dv,
           max(fl.cantidad::float8) filter (where ins.categoria = 'aceite') as ac
    from produccion.formula_lineas fl
    join ins on ins.id_insumo = fl.id_insumo
    where fl.activo and fl.id_producto is not null
    group by fl.id_producto
  ), v as materialized (
    select b.*, z.dv, pi() * z.dv * z.dv / 4 as av,
           pi() * z.dt * z.dt / 4 * (b.c - b.em) - z.ac * 1000 - pi() * z.dv * z.dv / 4 * b.em as vol
    from base b left join piezas z using (id_producto)
  ), kk as materialized (
    select v.*, case when vol > av * s then vol / (vol - av * s) end as kcalc from v
  )
  select codigo_nv, coalesce(descripcion, ''), l, s, f, tc, tv,
         case when kcalc between 1.05 and 2.2 then round(kcalc::numeric, 2)::float8 else 1.48::float8 end,
         coalesce(dv, 0),
         case when kcalc between 1.05 and 2.2 then 1 else 0 end
  from kk
  order by codigo_nv
$$;

-- Todo el catálogo en una sola respuesta, con el formato de catalogo.json:
-- [código, descripción, largo, carrera, fuerza, terminal cárter,
--  terminal vástago, K, Ø vástago, 1/0 K calculada].
create or replace function ventas.catalogo_resortes_json()
returns jsonb
language sql stable security definer
set search_path = ventas, public as $$
  select coalesce(jsonb_agg(jsonb_build_array(c.codigo, c.descripcion, c.largo, c.carrera, c.fuerza,
                                              c.terminal_carter, c.terminal_vastago, c.k, c.vastago, c.k_calculada)
                            order by c.codigo), '[]'::jsonb)
  from ventas.catalogo_resortes() c
$$;
comment on function ventas.catalogo_resortes_json() is
  'Asistente: catálogo de resortes a gas en un solo jsonb (una llamada, sin el límite de 1000 filas).';

revoke execute on function ventas.catalogo_resortes(), ventas.catalogo_resortes_json() from public, anon;
grant execute on function ventas.catalogo_resortes(), ventas.catalogo_resortes_json() to authenticated;
