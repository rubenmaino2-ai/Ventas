-- =====================================================================
-- Ventas · Eliminar, anular y PDF compartido por link
--
-- 1) ELIMINAR (ventas.eliminar_cotizacion): un Borrador se borra de verdad,
--    con sus renglones. Las marcadas como prueba se pueden borrar en
--    cualquier estado. Antes de borrar queda en ventas.historial una fila
--    accion = 'eliminada' con quién, cuándo y una foto de la cotización
--    (la lista la muestra con el filtro "Eliminadas").
-- 2) ANULAR (ventas.anular_cotizacion): Enviada, Aprobada (también
--    esperando alta), Rechazada o Vencida pasan a 'anulada' con motivo
--    obligatorio. No se borra, no se edita, no se reenvía ni genera pedido.
--    Pedido generado / Convertida: no se anulan desde la app (primero hay que
--    anular el pedido en el Dragon).
-- 3) NUMERACIÓN: los números no se reutilizan. ventas.numeracion guarda el
--    último número dado por empresa; un trigger lo respeta en cada alta (así
--    borrar la última cotización no hace que la próxima repita su número).
-- 4) STORAGE: bucket privado 'cotizaciones-pdf' para el PDF que se comparte
--    por WhatsApp con un link firmado que vence a los 30 días. Solo lo usa el
--    servidor (service_role); no hay policies para usuarios.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) ESTADO ANULADA
-- ---------------------------------------------------------------------
alter table ventas.cotizaciones drop constraint cotizaciones_estado_check;
alter table ventas.cotizaciones add constraint cotizaciones_estado_check
  check (estado in ('borrador','enviada','aprobada','esperando_alta','rechazada','vencida',
                    'pedido_generado','convertida','anulada'));
alter table ventas.cotizaciones
  add column motivo_anulacion text,
  add column anulada_en timestamptz,
  add column anulada_por uuid;
comment on column ventas.cotizaciones.motivo_anulacion is 'Por qué se anuló (obligatorio al anular).';

-- La lista suma el motivo de anulación (columna nueva al final).
create or replace view ventas.cotizaciones_lista as
select c.id_cotizacion, c.id_empresa, c.numero, c.codigo, c.estado, c.id_cliente, c.cliente_codigo,
       c.cliente_razon_social, c.atencion, c.contacto_email, c.fecha, c.valida_hasta, c.fecha_entrega,
       c.preparo_nombre, c.es_prueba, c.enviada_en, c.pedido_nro, c.creado_en, c.actualizado_en,
       t.renglones,
       coalesce((c.congelado #>> '{totales,total}')::numeric, t.total) as total,
       c.condicion_iva, c.id_preparo, c.respondida_en,
       (c.congelado ->> 'congelado_en')::timestamptz as primer_envio,
       t.pendientes_alta,
       c.motivo_anulacion
from ventas.cotizaciones c
join ventas.cotizaciones_totales t using (id_cotizacion)
where c.activo;

create or replace function ventas.anular_cotizacion(p_id uuid, p_motivo text)
returns void language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_estado  text;
  v_motivo  text := nullif(trim(coalesce(p_motivo, '')), '');
begin
  select estado into v_estado from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = v_empresa and activo for update;
  if not found then
    raise exception 'La cotización no existe.';
  end if;
  if v_estado = 'borrador' then
    raise exception 'Un borrador no se anula: se elimina.';
  elsif v_estado in ('pedido_generado', 'convertida') then
    raise exception 'Esta cotización ya tiene pedido: primero hay que anular el pedido en el Dragon.';
  elsif v_estado = 'anulada' then
    raise exception 'La cotización ya está anulada.';
  elsif v_estado not in ('enviada', 'aprobada', 'esperando_alta', 'rechazada', 'vencida') then
    raise exception 'Una cotización % no se puede anular.', v_estado;
  end if;
  if v_motivo is null then
    raise exception 'Escribí el motivo de la anulación.';
  end if;

  update ventas.cotizaciones set
    estado = 'anulada', motivo_anulacion = v_motivo,
    anulada_en = now(), anulada_por = auth.uid(), actualizado_en = now()
  where id_cotizacion = p_id;
end $$;

-- ---------------------------------------------------------------------
-- 2) ELIMINAR
-- ---------------------------------------------------------------------
create or replace function ventas.eliminar_cotizacion(p_id uuid)
returns text language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_c       ventas.cotizaciones%rowtype;
  v_total   numeric;
  v_n       integer;
begin
  select * into v_c from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = v_empresa for update;
  if not found then
    raise exception 'La cotización no existe.';
  end if;
  if v_c.estado <> 'borrador' and not v_c.es_prueba then
    raise exception 'Solo se elimina un borrador (o una cotización de prueba). Una cotización enviada se anula.';
  end if;

  select t.total, t.renglones into v_total, v_n from ventas.cotizaciones_totales t where t.id_cotizacion = p_id;

  insert into ventas.historial (id_empresa, tabla, id_registro, accion, antes, despues, id_usuario)
  values (v_empresa, 'cotizaciones', p_id, 'eliminada',
          jsonb_build_object('codigo', v_c.codigo, 'numero', v_c.numero, 'estado', v_c.estado,
            'cliente_codigo', v_c.cliente_codigo, 'cliente_razon_social', v_c.cliente_razon_social,
            'fecha', v_c.fecha, 'total', v_total, 'renglones', v_n, 'es_prueba', v_c.es_prueba,
            'preparo_nombre', v_c.preparo_nombre),
          null, auth.uid());

  delete from ventas.cotizacion_renglones where id_cotizacion = p_id;
  delete from ventas.cotizaciones where id_cotizacion = p_id;
  return v_c.codigo;
end $$;

-- Las eliminadas, para el filtro de la lista (quién y cuándo).
create or replace function ventas.cotizaciones_eliminadas(p_limite integer default 200)
returns table (fecha timestamptz, codigo text, numero integer, estado text, cliente_codigo text,
               cliente_razon_social text, total numeric, es_prueba boolean, usuario text)
language sql stable security definer
set search_path = ventas, public as $$
  select h.fecha, h.antes ->> 'codigo', (h.antes ->> 'numero')::integer, h.antes ->> 'estado',
         h.antes ->> 'cliente_codigo', h.antes ->> 'cliente_razon_social', (h.antes ->> 'total')::numeric,
         coalesce((h.antes ->> 'es_prueba')::boolean, false),
         coalesce(u.nombre, 'Usuario')
  from ventas.historial h
  left join public.usuarios u on u.id_usuario = h.id_usuario
  where ventas.puede_leer() and h.id_empresa = public.usuario_empresa_id()
    and h.tabla = 'cotizaciones' and h.accion = 'eliminada'
  order by h.fecha desc
  limit least(greatest(coalesce(p_limite, 200), 1), 1000)
$$;

-- La vieja "baja lógica de borradores" queda reemplazada por eliminar.
drop function if exists ventas.dar_de_baja(uuid);

-- ---------------------------------------------------------------------
-- 3) NUMERACIÓN SIN REUTILIZAR
-- ---------------------------------------------------------------------
create table ventas.numeracion (
  id_empresa uuid primary key references public.empresas(id_empresa),
  ultimo     integer not null default 0
);
comment on table ventas.numeracion is
  'Último número de cotización dado por empresa. Los números no se reutilizan aunque se elimine la cotización.';
alter table ventas.numeracion enable row level security;

insert into ventas.numeracion (id_empresa, ultimo)
select id_empresa, max(numero) from ventas.cotizaciones group by id_empresa
on conflict (id_empresa) do update set ultimo = greatest(ventas.numeracion.ultimo, excluded.ultimo);

-- guardar_cotizacion calcula max(numero) + 1 (bajo su lock por empresa);
-- este trigger lo sube si ese número ya se usó antes y anota el último.
create or replace function ventas.tg_numero_cotizacion()
returns trigger language plpgsql security definer
set search_path = ventas, public as $$
declare
  v_ultimo integer;
begin
  insert into ventas.numeracion (id_empresa, ultimo) values (new.id_empresa, 0)
  on conflict (id_empresa) do nothing;
  select ultimo into v_ultimo from ventas.numeracion where id_empresa = new.id_empresa for update;
  if new.numero <= v_ultimo then
    new.numero := v_ultimo + 1;
  end if;
  update ventas.numeracion set ultimo = new.numero where id_empresa = new.id_empresa;
  return new;
end $$;

create trigger cotizaciones_numero before insert on ventas.cotizaciones
  for each row execute function ventas.tg_numero_cotizacion();

-- ---------------------------------------------------------------------
-- 4) STORAGE PARA EL PDF COMPARTIDO
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cotizaciones-pdf', 'cotizaciones-pdf', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 5) PERMISOS
-- ---------------------------------------------------------------------
revoke execute on function ventas.anular_cotizacion(uuid, text), ventas.eliminar_cotizacion(uuid),
  ventas.cotizaciones_eliminadas(integer), ventas.tg_numero_cotizacion() from public, anon;
revoke execute on function ventas.tg_numero_cotizacion() from authenticated;
grant execute on function ventas.anular_cotizacion(uuid, text), ventas.eliminar_cotizacion(uuid),
  ventas.cotizaciones_eliminadas(integer) to authenticated;
grant select on ventas.cotizaciones_lista to authenticated;
