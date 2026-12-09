-- =====================================================================
-- Ventas · Link corto al PDF para WhatsApp
--
-- En vez del link larguísimo de Storage, el mensaje lleva
--   https://ventas.resortesnv.com.ar/c/COT-0001-k7Hq2pXa4m
-- (dominio de NV + número de cotización + 10 caracteres al azar).
-- La ruta pública /c/[token] busca el token con ventas.link_pdf (solo
-- service_role), controla que no haya vencido (30 días) y devuelve el PDF.
-- =====================================================================

create table ventas.links_pdf (
  token         text primary key,
  id_empresa    uuid not null references public.empresas(id_empresa),
  id_cotizacion uuid not null,
  codigo        text not null,
  ruta          text not null,
  creado_en     timestamptz not null default now(),
  vence_en      timestamptz not null default now() + interval '30 days',
  creado_por    uuid
);
comment on table ventas.links_pdf is
  'Links cortos al PDF compartido por WhatsApp (ruta pública /c/token, vencen a los 30 días).';
create index links_pdf_cotizacion on ventas.links_pdf (id_cotizacion);
alter table ventas.links_pdf enable row level security;

-- Lo llama el servidor después de subir el PDF (con la sesión del usuario).
create or replace function ventas.crear_link_pdf(p_id uuid, p_ruta text)
returns text language plpgsql security definer
set search_path = ventas, public, extensions as $$
declare
  v_empresa uuid := ventas._empresa_editor();
  v_codigo  text;
  v_token   text;
begin
  select codigo into v_codigo from ventas.cotizaciones
  where id_cotizacion = p_id and id_empresa = v_empresa and activo;
  if not found then
    raise exception 'La cotización no existe.';
  end if;
  if coalesce(p_ruta, '') !~ ('^' || p_id::text || '/[^/]+\.pdf$') then
    raise exception 'Ruta del PDF inválida.';
  end if;
  loop
    v_token := v_codigo || '-' ||
      substr(translate(encode(extensions.gen_random_bytes(15), 'base64'), '+/=', ''), 1, 10);
    exit when not exists (select 1 from ventas.links_pdf where token = v_token);
  end loop;
  insert into ventas.links_pdf (token, id_empresa, id_cotizacion, codigo, ruta, creado_por)
  values (v_token, v_empresa, p_id, v_codigo, p_ruta, auth.uid());
  return v_token;
end $$;

-- Lo usa la ruta pública /c/[token] (cliente service_role).
create or replace function ventas.link_pdf(p_token text)
returns table (ruta text, codigo text, vencido boolean)
language sql stable security definer
set search_path = ventas, public as $$
  select l.ruta, l.codigo, l.vence_en < now()
  from ventas.links_pdf l
  where l.token = p_token
$$;

revoke execute on function ventas.crear_link_pdf(uuid, text), ventas.link_pdf(text) from public, anon;
revoke execute on function ventas.link_pdf(text) from authenticated;
grant execute on function ventas.crear_link_pdf(uuid, text) to authenticated;
grant execute on function ventas.link_pdf(text) to service_role;
