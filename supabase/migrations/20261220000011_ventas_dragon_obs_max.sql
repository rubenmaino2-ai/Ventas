-- El Dragon acepta 50 caracteres de observación en el pedido (dato de Ruben,
-- 19/12/2026). El CSV de pedidos recibidos prioriza PED, OC y cambios, corta
-- con "…" lo que no entra y avisa.
alter table ventas.configuracion alter column dragon_obs_max set default 50;
update ventas.configuracion set dragon_obs_max = 50 where dragon_obs_max is null;
