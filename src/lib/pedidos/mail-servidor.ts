import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Casilla de pedidos: quien llama es el Apps Script de
 * pedidos.resortesnv@gmail.com, no una persona. Se autentica con
 * `Authorization: Bearer <PEDIDOS_MAIL_SECRET>` (variable de Vercel que
 * genera Ruben; nunca en el código ni en logs).
 */
export function autenticarCasilla(request: NextRequest): boolean {
  const secreto = process.env.PEDIDOS_MAIL_SECRET;
  if (!secreto || secreto.length < 16) return false;
  const recibido = Buffer.from(request.headers.get("authorization") ?? "");
  const esperado = Buffer.from(`Bearer ${secreto}`);
  return recibido.length === esperado.length && timingSafeEqual(recibido, esperado);
}

/** Empresa: PEDIDOS_MAIL_EMPRESA_ID, si no DRAGONFISH_EMPRESA_ID, si no la única con Configuración. */
export async function empresaCasilla(admin: SupabaseClient): Promise<string | null> {
  const fija = process.env.PEDIDOS_MAIL_EMPRESA_ID || process.env.DRAGONFISH_EMPRESA_ID;
  if (fija) return fija;
  const { data } = await admin.schema("ventas").from("configuracion").select("id_empresa").limit(2);
  return data?.length === 1 ? (data[0].id_empresa as string) : null;
}
