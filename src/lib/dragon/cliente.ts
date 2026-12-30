/**
 * Qué es un cliente del Dragon — único lugar de la app donde se define.
 *
 * El código de un cliente del Dragon tiene solo números. Los que empiezan
 * con "P" son prospectos que cargó Gestión: están en public.clientes pero en
 * el Dragon no existen, así que no pueden ir en el archivo de pedidos.
 *
 * La base aplica la misma regla (ventas._es_codigo_dragon y
 * ventas._texto_no_es_del_dragon): si cambia una, cambiar la otra.
 */
export function esCodigoDragon(codigo: string | null | undefined): boolean {
  return /^[0-9]+$/.test((codigo ?? "").trim());
}

/** "el cliente X (P30) es un prospecto de Gestión, no existe en el Dragon. Elegí el cliente del Dragon" */
export function mensajeNoEsDelDragon(codigo: string | null | undefined, razonSocial?: string | null): string {
  const c = (codigo ?? "").trim();
  const nombre = (razonSocial ?? "").trim();
  const quien = nombre ? `${nombre} (${c})` : c;
  const que = /^p/i.test(c) ? "es un prospecto de Gestión, no existe en el Dragon" : "no tiene un código válido del Dragon";
  return `el cliente ${quien} ${que}. Elegí el cliente del Dragon`;
}

/** Corta si el código no es del Dragon. Lo llama todo lo que arma el CSV. */
export function exigirClienteDragon(codigo: string | null | undefined, razonSocial?: string | null): void {
  if (!esCodigoDragon(codigo)) throw new Error(mensajeNoEsDelDragon(codigo, razonSocial));
}
