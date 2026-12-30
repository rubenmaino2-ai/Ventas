-- Que a un cliente que no es Responsable Inscripto no le salga un precio sin IVA.
--
-- 1. precios_de_listas: el precio de un código en TODAS las listas del Dragon,
--    para avisar en el cotizador cuando se carga uno en la base equivocada.
-- 2. ultimos_precios: ya no ofrece el precio de una cotización anulada.
-- 3. registrar_envio: la copia congelada lleva la marca precios_finales_en_pdf.
--    Solo con esa marca (o en borrador) el PDF dice "Precios finales con IVA
--    incluido": lo ya enviado se sigue viendo igual.
--
-- No modifica ninguna cotización existente.

create or replace function ventas.precios_de_listas(p_codigos text[])
returns table(codigo_nv text, lista text, precio_con_iva boolean, precio_neto numeric, precio_final numeric)
language sql stable security definer set search_path to 'ventas', 'public'
as $$
  select l.codigo_nv, l.lista, l.precio_con_iva, l.precio_neto,
         case when l.precio_con_iva then l.precio else round(l.precio_neto * (1 + k.iva_pct / 100), 2) end
  from ventas.dragon_listas_precios l
  join ventas.configuracion k on k.id_empresa = l.id_empresa
  where ventas.puede_leer() and l.id_empresa = public.usuario_empresa_id()
    and l.lista <> 'LISTA0' and l.precio_neto > 0
    and l.codigo_nv = any (p_codigos)
$$;
revoke execute on function ventas.precios_de_listas(text[]) from public, anon;
grant execute on function ventas.precios_de_listas(text[]) to authenticated;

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
    and c.estado not in ('reemplazada', 'anulada')
    and c.id_cotizacion is distinct from p_excluir
    and r.codigo_nv = any (p_codigos)
  order by r.codigo_nv, c.fecha desc, c.numero desc, c.revision desc
$$;

CREATE OR REPLACE FUNCTION ventas.registrar_envio(p_id uuid, p_canal text, p_destino text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'ventas', 'public'
AS $function$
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
      congelado = v_doc || jsonb_build_object('congelado_en', now(), 'observaciones_en_pdf', true,
                                               'precios_finales_en_pdf', true),
      enviada_en = now(), enviada_por = p_canal, enviada_a = nullif(trim(p_destino), ''),
      actualizado_en = now()
    where id_cotizacion = p_id;
    return 'enviada';
  end if;

  if v_c.estado in ('enviada', 'vencida', 'aprobada', 'esperando_alta') then
    update ventas.cotizaciones set
      enviada_en = now(), enviada_por = p_canal, enviada_a = nullif(trim(p_destino), ''),
      actualizado_en = now()
    where id_cotizacion = p_id;
    return v_c.estado;
  end if;

  raise exception 'Una cotización % no se vuelve a enviar.', v_c.estado;
end $function$;
