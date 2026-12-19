-- Lector simple de pedidos (sin IA): antes de proponer un renglón pregunta
-- si el código existe (producto del catálogo o artículo del Dragon), con
-- las mismas reglas que _proponer_codigo. Si alguno no existe, la lectura
-- pasa a la IA. Solo lectura.

create or replace function ventas.codigos_conocidos(p_codigos text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ventas, public
as $$
declare
  v_empresa uuid := ventas._empresa_editor();
begin
  return array(
    select distinct c from unnest(coalesce(p_codigos, '{}')) c
    where c is not null
      and (ventas._producto_por_codigo(v_empresa, c) is not null or ventas._articulo_dragon(v_empresa, c) is not null)
  );
end $$;

-- La misma, para los pedidos que llegan por mail (sin sesión: solo service_role).
create or replace function ventas.mail_codigos_conocidos(p_empresa uuid, p_codigos text[])
returns text[]
language sql
stable
security definer
set search_path = ventas, public
as $$
  select array(
    select distinct c from unnest(coalesce(p_codigos, '{}')) c
    where c is not null
      and (ventas._producto_por_codigo(p_empresa, c) is not null or ventas._articulo_dragon(p_empresa, c) is not null)
  );
$$;

revoke execute on function ventas.codigos_conocidos(text[]) from public, anon;
grant execute on function ventas.codigos_conocidos(text[]) to authenticated;
revoke execute on function ventas.mail_codigos_conocidos(uuid, text[]) from public, anon, authenticated;
grant execute on function ventas.mail_codigos_conocidos(uuid, text[]) to service_role;
