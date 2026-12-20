-- =====================================================================
-- Pedidos recibidos: precio de la lista del cliente.
--
-- Si el pedido no trae precio, el renglón toma el de la lista del cliente
-- en el Dragon (public.clientes.lista_precio → ventas.dragon_listas_precios,
-- precio SIN IVA = precio_neto). El precio va SIN descontar: el descuento
-- del cliente viaja aparte en la columna de descuento del CSV y lo aplica
-- el Dragon (descontarlo también en el precio sería doble descuento).
--
-- precio_lista = el precio de lista que se puso. Mientras precio =
-- precio_lista, el renglón "viene de la lista": si cambia el cliente o el
-- código se vuelve a buscar. Si alguien escribe otro precio a mano, deja de
-- venir de la lista y no se toca más.
--
-- Se hace en ventas._validar_renglon_recibido, por donde pasan la lectura,
-- el cambio de cliente, el cambio de código y todas las ediciones.
-- =====================================================================

alter table ventas.pedidos_recibidos_renglones
  add column if not exists precio_lista numeric(14, 2),
  add column if not exists precio_lista_nombre text;

create or replace function ventas._validar_renglon_recibido(p_id_renglon uuid)
 returns void
 language plpgsql
 set search_path to 'ventas', 'produccion', 'public'
as $function$
declare
r       ventas.pedidos_recibidos_renglones%rowtype;
pe      ventas.pedidos_recibidos%rowtype;
p       record;
ic      record;
iv      record;
pl      record;
v_mot   jsonb := '[]';
v_dif   text[] := '{}';
v_leve  text[] := '{}';
v_obs   text[] := '{}';
v_tc    text;
v_tv    text;
v_sug   jsonb;
v_sem   text;
v_auto  text;
begin
select * into r from ventas.pedidos_recibidos_renglones where id_renglon = p_id_renglon;
if not found or not r.activo then return; end if;
select * into pe from ventas.pedidos_recibidos where id_pedido_recibido = r.id_pedido_recibido;

-- Precio de la lista del cliente: sin precio, o el que se había puesto de la lista.
if r.precio is null or (r.precio_lista is not null and r.precio = r.precio_lista) then
  select l.precio_neto, l.lista into pl
  from public.clientes c
  join ventas.dragon_listas_precios l
    on l.id_empresa = c.id_empresa and l.lista = upper(trim(c.lista_precio))
  where c.id_cliente = pe.id_cliente
    and l.lista <> 'LISTA0'
    and l.codigo_nv = coalesce(r.articulo_dragon, r.codigo_nv)
  limit 1;
  if pl.precio_neto is not null and pl.precio_neto > 0 then
    if r.precio is distinct from pl.precio_neto or r.precio_lista_nombre is distinct from pl.lista then
      update ventas.pedidos_recibidos_renglones
      set precio = pl.precio_neto, precio_lista = pl.precio_neto, precio_lista_nombre = pl.lista,
          actualizado_en = now()
      where id_renglon = p_id_renglon;
      r.precio := pl.precio_neto;
      r.precio_lista := pl.precio_neto;
      r.precio_lista_nombre := pl.lista;
    end if;
  elsif r.precio_lista is not null then
    -- Ya no corresponde (cambió el cliente o el código): se saca el de lista.
    update ventas.pedidos_recibidos_renglones
    set precio = null, precio_lista = null, precio_lista_nombre = null, actualizado_en = now()
    where id_renglon = p_id_renglon;
    r.precio := null;
    r.precio_lista := null;
    r.precio_lista_nombre := null;
  end if;
end if;

select pr.codigo_nv, pr.descripcion, pr.largo_abierto, pr.carrera, pr.carter, pr.fuerza_n,
pr.id_terminal_carter, pr.id_terminal_vastago
into p from (select 1) uno
left join produccion.productos pr on pr.id_producto = r.id_producto and pr.activo;
if r.id_producto is null and r.articulo_dragon is null then
v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'texto',
case when r.codigo_nv is not null
then 'El código ' || r.codigo_nv || ' no existe en el catálogo ni como artículo del Dragon.'
else 'Falta el código NV.' end);
elsif r.id_producto is not null and p.codigo_nv is null then
v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'texto', 'El código ya no está activo en el catálogo.');
end if;
case r.origen_codigo
when 'prefijo_deducido' then
v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
'Código deducido: ' || coalesce(r.codigo_cliente, r.codigo_escrito) || ' → ' || r.codigo_nv
|| ' (prefijo ' || coalesce(r.sugerencias -> 0 ->> 'prefijo', '?') || '). Guardá la regla para que la próxima vez salga verde.');
when 'oem' then
v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
'Encontrado por OEM (' || coalesce(r.oem, r.codigo_cliente, r.codigo_escrito) || ').');
when 'historial' then
v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
'Sin código: propuesto por lo que compra el cliente.');
when 'medidas' then
v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
'Sin código: propuesto por medidas del catálogo.');
else null;
end case;
if r.id_producto is not null and p.codigo_nv is not null then
if r.fuerza_pedida_n is not null and p.fuerza_n is not null and r.fuerza_pedida_n <> p.fuerza_n then
v_dif := v_dif || ('fuerza ' || ventas._num_txt(r.fuerza_pedida_n) || ' N (catálogo ' || ventas._num_txt(p.fuerza_n) || ' N)');
end if;
if r.largo_mm is not null and p.largo_abierto is not null then
if abs(r.largo_mm - p.largo_abierto) > 5 then
v_dif := v_dif || ('largo ' || ventas._num_txt(r.largo_mm) || ' (catálogo ' || ventas._num_txt(p.largo_abierto) || ')');
elsif r.largo_mm <> p.largo_abierto then
v_leve := v_leve || ('largo ' || ventas._num_txt(r.largo_mm) || ' vs ' || ventas._num_txt(p.largo_abierto));
end if;
end if;
if r.carrera_mm is not null and p.carrera is not null then
if abs(r.carrera_mm - p.carrera) > 5 then
v_dif := v_dif || ('carrera ' || ventas._num_txt(r.carrera_mm) || ' (catálogo ' || ventas._num_txt(p.carrera) || ')');
elsif r.carrera_mm <> p.carrera then
v_leve := v_leve || ('carrera ' || ventas._num_txt(r.carrera_mm) || ' vs ' || ventas._num_txt(p.carrera));
end if;
end if;
if r.tubo_mm is not null and p.carter is not null then
if abs(r.tubo_mm - p.carter) > 5 then
v_dif := v_dif || ('tubo ' || ventas._num_txt(r.tubo_mm) || ' (catálogo ' || ventas._num_txt(p.carter) || ')');
elsif r.tubo_mm <> p.carter then
v_leve := v_leve || ('tubo ' || ventas._num_txt(r.tubo_mm) || ' vs ' || ventas._num_txt(p.carter));
end if;
end if;
if array_length(v_dif, 1) > 0 then
if r.medidas_decision is null then
select coalesce(jsonb_agg(jsonb_build_object('id_producto', m.id_producto, 'codigo_nv', m.codigo_nv,
'descripcion', m.descripcion, 'largo', m.largo, 'carrera', m.carrera, 'carter', m.carter,
'fuerza_n', m.fuerza_n)), '[]')
into v_sug
from ventas._productos_por_medidas(r.id_empresa, r.largo_mm, r.carrera_mm, r.tubo_mm, r.fuerza_pedida_n, pe.id_cliente) m
where m.id_producto <> r.id_producto;
v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'clave', 'medidas', 'texto',
'Las medidas no coinciden con el ' || p.codigo_nv || ': ' || array_to_string(v_dif, ', ') || '.'
|| case when jsonb_array_length(v_sug) > 0
then ' Coincide: ' || (select string_agg(x ->> 'codigo_nv', ', ') from jsonb_array_elements(v_sug) x) || '.'
else '' end,
'codigos', v_sug);
else
v_mot := v_mot || jsonb_build_object('nivel', 'info', 'texto',
case r.medidas_decision when 'cambio' then 'Cambio pedido por el cliente: ' else 'Se usa el catálogo (descripción vieja del cliente): ' end
|| array_to_string(v_dif, ', ') || '.');
end if;
end if;
if array_length(v_leve, 1) > 0 then
v_mot := v_mot || jsonb_build_object('nivel', 'info', 'texto',
'Dentro de la tolerancia (±5 mm): ' || array_to_string(v_leve, ', ') || '.');
end if;
if r.fuerza_n is not null and r.fuerza_n is distinct from p.fuerza_n then
v_obs := v_obs || (ventas._num_txt(r.fuerza_n) || 'N');
end if;
if r.id_insumo_carter is not null then
select i.id_terminal, ventas._terminal_desc(coalesce(i.descripcion, i.codigo)) d into ic
from produccion.insumos i where i.id_insumo = r.id_insumo_carter;
if ic.id_terminal is distinct from p.id_terminal_carter then v_tc := ic.d; end if;
end if;
if r.id_insumo_vastago is not null then
select i.id_terminal, ventas._terminal_desc(coalesce(i.descripcion, i.codigo)) d into iv
from produccion.insumos i where i.id_insumo = r.id_insumo_vastago;
if iv.id_terminal is distinct from p.id_terminal_vastago then v_tv := iv.d; end if;
end if;
if v_tc is not null and v_tv is not null and v_tc = v_tv then
v_obs := v_obs || ('terminales ' || v_tc);
else
if v_tc is not null then v_obs := v_obs || ('terminal cárter ' || v_tc); end if;
if v_tv is not null then v_obs := v_obs || ('terminal vástago ' || v_tv); end if;
end if;
if array_length(v_obs, 1) > 0 then
v_auto := p.codigo_nv || ': ' || array_to_string(v_obs, ', ');
end if;
end if;
if r.cantidad is null or r.cantidad <= 0 then
v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'texto', 'Falta la cantidad.');
elsif r.cantidad <> trunc(r.cantidad) then
v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto', 'La cantidad no es entera.');
end if;
if r.precio is null then
v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
case when pe.id_cliente is null then 'Sin precio: elegí el cliente para tomar el de su lista, o cargalo a mano.'
else 'Sin precio: el código no está en la lista del cliente. Cargalo a mano.' end);
elsif r.precio_lista is not null and r.precio = r.precio_lista then
v_mot := v_mot || jsonb_build_object('nivel', 'info', 'texto',
'Precio de la lista ' || coalesce(r.precio_lista_nombre, '') || ' (sin IVA, sin descontar: el descuento '
|| ventas._num_txt(coalesce(pe.descuento_pct, 0)) || ' % lo aplica el Dragon).');
end if;
if r.confianza in ('media', 'baja') then
v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
'La IA leyó este renglón con confianza ' || r.confianza || ': revisalo contra el original.');
end if;
if pe.reparto = '50/50' and r.cantidad is not null and not r.reparto_manual
and r.cantidad = trunc(r.cantidad) and r.cantidad::bigint % 2 = 1 then
v_mot := v_mot || jsonb_build_object('nivel', 'amarillo', 'texto',
'Cantidad impar en un reparto 50/50: elegí cuánto va a cada base.');
end if;
if r.cantidad is not null and coalesce(r.cantidad_nv, 0) + coalesce(r.cantidad_prueba, 0) <> r.cantidad then
v_mot := v_mot || jsonb_build_object('nivel', 'rojo', 'texto',
'NV + PRUEBA no suman la cantidad del renglón.');
end if;
v_sem := case
when exists (select 1 from jsonb_array_elements(v_mot) m where m ->> 'nivel' = 'rojo') then 'rojo'
when exists (select 1 from jsonb_array_elements(v_mot) m where m ->> 'nivel' = 'amarillo') then 'amarillo'
else 'verde' end;
update ventas.pedidos_recibidos_renglones set
semaforo = v_sem, motivos = v_mot, observacion_auto = v_auto
where id_renglon = p_id_renglon
and (semaforo, motivos, observacion_auto) is distinct from (v_sem, v_mot, v_auto);
end $function$;

-- Los pedidos que esperan control toman ya el precio de lista que les falta.
select ventas._validar_pedido_recibido(id_pedido_recibido)
from ventas.pedidos_recibidos
where activo and estado = 'para_controlar';
