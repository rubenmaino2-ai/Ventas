-- Las observaciones técnicas de cada renglón salen en el PDF de la cotización.
--
-- La copia congelada ya las guardaba, pero el PDF no las mostraba. Para que las
-- cotizaciones ya enviadas salgan igual que antes, desde ahora la copia lleva la
-- marca observaciones_en_pdf: el PDF las muestra solo si está (o en un borrador).
--
-- Único cambio en la función: esa marca. No toca ninguna cotización existente.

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
      congelado = v_doc || jsonb_build_object('congelado_en', now(), 'observaciones_en_pdf', true),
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
