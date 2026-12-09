-- Texto de la muestra pedida desde Ventas: "terminal cárter" / "terminal vástago" en lugar de los nombres internos.
create or replace function ventas.solicitar_alta_codigo(
  p_id_renglon uuid, p_aplicacion text, p_firma_usuario uuid, p_firma_pin text)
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
    concat_ws(' · ',
      case when r.carrera is not null then format('Carrera %s mm', r.carrera) end,
      case when r.largo is not null then format('Largo %s mm', r.largo) end,
      case when r.fuerza_n is not null then format('%s N', r.fuerza_n) end,
      case when r.terminal_carter is not null or r.terminal_vastago is not null then
        format('Terminales %s / %s', coalesce(r.terminal_carter, '—'), coalesce(r.terminal_vastago, '—')) end),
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
