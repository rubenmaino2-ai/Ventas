-- Pedidos recibidos, arreglo de la lectura:
-- 1) el error de lectura para una persona (error_lectura) y el detalle
--    técnico aparte (error_detalle: lo que dijo la API, el archivo que no
--    abrió…). La pantalla muestra solo error_lectura.
-- 2) cliente por razón social abreviada del Dragon (más abajo).

alter table ventas.pedidos_recibidos add column if not exists error_detalle text;

drop function if exists ventas.error_lectura_pedido(uuid, text);
create or replace function ventas.error_lectura_pedido(p_id uuid, p_mensaje text, p_detalle text default null)
returns void
language plpgsql
security definer
set search_path = ventas, public
as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.pedidos_recibidos set estado = 'error_lectura',
    error_lectura = left(coalesce(nullif(btrim(p_mensaje), ''), 'No se pudo leer.'), 500),
    error_detalle = left(nullif(btrim(p_detalle), ''), 2000),
    actualizado_en = now()
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo and estado = 'leyendo';
end $$;

drop function if exists ventas.mail_error_lectura(uuid, text);
create or replace function ventas.mail_error_lectura(p_id uuid, p_mensaje text, p_detalle text default null)
returns void
language plpgsql
security definer
set search_path = ventas, public
as $$
begin
  update ventas.pedidos_recibidos set estado = 'error_lectura',
    error_lectura = left(coalesce(nullif(btrim(p_mensaje), ''), 'No se pudo leer.'), 500),
    error_detalle = left(nullif(btrim(p_detalle), ''), 2000),
    actualizado_en = now()
  where id_pedido_recibido = p_id and activo and estado = 'leyendo';
end $$;

-- Reintentar limpia también el detalle.
create or replace function ventas.volver_a_leer_pedido(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ventas, public
as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  update ventas.pedidos_recibidos set estado = 'leyendo', error_lectura = null, error_detalle = null, actualizado_en = now()
  where id_pedido_recibido = p_id and id_empresa = v_empresa and activo
    and estado in ('error_lectura', 'leyendo', 'recibiendo');
  if not found then
    raise exception 'Solo se vuelve a leer un pedido con error de lectura.';
  end if;
end $$;

revoke execute on function ventas.error_lectura_pedido(uuid, text, text) from public, anon;
grant execute on function ventas.error_lectura_pedido(uuid, text, text) to authenticated;
revoke execute on function ventas.mail_error_lectura(uuid, text, text) from public, anon, authenticated;
grant execute on function ventas.mail_error_lectura(uuid, text, text) to service_role;

-- Cliente: la razón social del Dragon suele venir abreviada ("IND MET
-- FRANCISCO ARRIOLA E HI") y el contacto de WhatsApp o el membrete entero
-- ("Industrias Metalúrgicas Francisco Arriola SA"). Coinciden si cada palabra
-- (de 3 letras o más) de una es el comienzo de una palabra de la otra, en las
-- dos direcciones (al menos 75 % de cada lado) y con al menos una palabra
-- larga (5+ letras) en común: "CF INDUSTRIA METALURGICA" no alcanza.

create or replace function ventas._abreviatura_coincide(p_razon text, p_texto text)
returns boolean
language sql
stable
set search_path = ventas, public
as $$
  with r as (select array(select t from regexp_split_to_table(coalesce(ventas._norm_razon(p_razon), ''), ' ') t where length(t) >= 3) a),
       k as (select array(select t from regexp_split_to_table(coalesce(ventas._norm_razon(p_texto), ''), ' ') t where length(t) >= 3) a)
  select coalesce(
    cardinality(r.a) >= 2 and cardinality(k.a) >= 2
    and (select count(*) from unnest(r.a) t
         where exists (select 1 from unnest(k.a) u where u like t || '%' or t like u || '%'))::numeric / cardinality(r.a) >= 0.75
    and (select count(*) from unnest(k.a) u
         where exists (select 1 from unnest(r.a) t where u like t || '%' or t like u || '%'))::numeric / cardinality(k.a) >= 0.75
    and exists (select 1 from unnest(r.a) t
                where length(t) >= 5 and exists (select 1 from unnest(k.a) u where u like t || '%' or t like u || '%')),
    false)
  from r, k
$$;

revoke execute on function ventas._abreviatura_coincide(text, text) from public, anon, authenticated;

create or replace function ventas._sugerir_clientes(p_empresa uuid, p_pistas jsonb, p_codigos_cliente text[] default '{}')
returns jsonb language sql stable
set search_path = ventas, public as $$
  with
  tels as (select distinct ventas._norm_telefono(t) v from jsonb_array_elements_text(coalesce(p_pistas -> 'telefonos', '[]')) t),
  mails as (select distinct ventas._norm_email(t) v from jsonb_array_elements_text(coalesce(p_pistas -> 'emails', '[]')) t),
  cuit as (select ventas._norm_cuit(p_pistas ->> 'cuit') v),
  wsp as (select ventas._norm_texto(p_pistas ->> 'contacto_whatsapp') v),
  razon as (select ventas._norm_razon(p_pistas ->> 'razon_social') v),
  -- Dominio del mail del cliente (@vassalli.com.ar), sin los genéricos (los saca la app).
  doms as (select distinct lower(btrim(ltrim(btrim(t), '@'))) v from jsonb_array_elements_text(coalesce(p_pistas -> 'dominios', '[]')) t
           where btrim(t) <> '' and lower(btrim(t)) not like '%resortesnv.com.ar'),
  cand as (
    -- 1) Agenda de identificadores
    select i.id_cliente, 1.0 as puntaje,
           case i.tipo when 'telefono' then 'Teléfono ya usado por este cliente'
                       when 'email' then 'Mail ya usado por este cliente'
                       when 'cuit' then 'CUIT ya usado por este cliente'
                       else 'Contacto de WhatsApp ya usado por este cliente' end as motivo
    from ventas.clientes_identificadores i
    where i.id_empresa = p_empresa
      and ((i.tipo = 'telefono' and i.valor in (select v from tels where v is not null))
        or (i.tipo = 'email' and i.valor in (select v from mails where v is not null))
        or (i.tipo = 'cuit' and i.valor = (select v from cuit))
        or (i.tipo = 'contacto_whatsapp' and i.valor = (select v from wsp)))
    union all
    -- Mismo dominio que un mail ya usado por el cliente o de un contacto de Gestión (solo pista)
    select i.id_cliente, 0.8, 'Mismo dominio de mail (@' || split_part(i.valor, '@', 2) || ')'
    from ventas.clientes_identificadores i
    where i.id_empresa = p_empresa and i.tipo = 'email' and split_part(i.valor, '@', 2) in (select v from doms)
    union all
    select k.id_cliente, 0.8, 'Mismo dominio de mail que un contacto de Gestión (@' || split_part(lower(k.email), '@', 2) || ')'
    from public.contactos k
    where k.id_empresa = p_empresa and k.activo and k.id_cliente is not null and k.email is not null
      and split_part(lower(btrim(k.email)), '@', 2) in (select v from doms)
    union all
    -- CUIT del Dragon
    select c.id_cliente, 0.98, 'CUIT del cliente en el Dragon'
    from public.clientes c, cuit
    where c.id_empresa = p_empresa and c.activo and cuit.v is not null and ventas._norm_cuit(c.cuit) = cuit.v
    union all
    -- Contactos cargados en Gestión
    select k.id_cliente, 0.9, 'Contacto cargado en Gestión'
    from public.contactos k
    where k.id_empresa = p_empresa and k.activo and k.id_cliente is not null
      and (ventas._norm_email(k.email) in (select v from mails where v is not null)
           or ventas._norm_telefono(k.telefono) in (select v from tels where v is not null))
    union all
    -- Teléfono de la ficha del cliente (texto libre)
    select c.id_cliente, 0.7, 'Teléfono de la ficha del cliente'
    from public.clientes c
    where c.id_empresa = p_empresa and c.activo and c.telefono is not null
      and exists (select 1 from tels where tels.v is not null
                  and regexp_replace(c.telefono, '\D', '', 'g') like '%' || right(tels.v, 7) || '%')
    union all
    -- 2) Razón social / membrete
    select c.id_cliente, round((extensions.similarity(ventas._norm_razon(c.razon_social), razon.v) * 0.92)::numeric, 2),
           'Razón social parecida'
    from public.clientes c, razon
    where c.id_empresa = p_empresa and c.activo and c.codigo_gestion is not null and razon.v is not null
      and extensions.similarity(ventas._norm_razon(c.razon_social), razon.v) >= 0.45
    union all
    -- Nombre del contacto de WhatsApp ("Ojeda Luisana COMAT")
    select c.id_cliente, 0.6, 'El contacto de WhatsApp nombra a la empresa'
    from public.clientes c, wsp
    where c.id_empresa = p_empresa and c.activo and c.codigo_gestion is not null and wsp.v is not null
      and length(ventas._norm_razon(c.razon_social)) >= 4
      and extensions.word_similarity(ventas._norm_razon(c.razon_social), wsp.v) >= 0.8
    union all
    -- Razón social abreviada en el Dragon ("IND MET FRANCISCO ARRIOLA E HI")
    -- contra el contacto de WhatsApp o el membrete escrito entero
    -- ("Industrias Metalúrgicas Francisco Arriola SA"). Sugiere, no precarga.
    select c.id_cliente, 0.75, 'El contacto de WhatsApp es la razón social (abreviada en el Dragon)'
    from public.clientes c
    where c.id_empresa = p_empresa and c.activo and c.codigo_gestion is not null
      and nullif(btrim(p_pistas ->> 'contacto_whatsapp'), '') is not null
      and ventas._abreviatura_coincide(c.razon_social, p_pistas ->> 'contacto_whatsapp')
    union all
    select c.id_cliente, 0.75, 'Razón social abreviada en el Dragon'
    from public.clientes c
    where c.id_empresa = p_empresa and c.activo and c.codigo_gestion is not null
      and nullif(btrim(p_pistas ->> 'razon_social'), '') is not null
      and ventas._abreviatura_coincide(c.razon_social, p_pistas ->> 'razon_social')
    union all
    -- 3) Formato aprendido (prefijo de sus códigos)
    select e.id_cliente, 0.6, 'Sus códigos empiezan con ' || e.codigo_cliente
    from ventas.clientes_equivalencias e
    where e.id_empresa = p_empresa and e.activo and e.tipo = 'prefijo'
      and exists (select 1 from unnest(p_codigos_cliente) x where ventas._norm_codigo(x) like e.codigo_cliente || '%')
  ),
  mejor as (
    select distinct on (id_cliente) id_cliente, puntaje, motivo
    from cand order by id_cliente, puntaje desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id_cliente', m.id_cliente, 'codigo', c.codigo_gestion, 'razon_social', c.razon_social,
           'puntaje', m.puntaje, 'motivo', m.motivo) order by m.puntaje desc, c.razon_social), '[]')
  from (select * from mejor order by puntaje desc limit 6) m
  join public.clientes c on c.id_cliente = m.id_cliente
$$;
