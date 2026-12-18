"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { leerNumero } from "@/lib/formato";

const CAMPOS = [
  "forma_pago",
  "texto_precios",
  "texto_precios_con_iva",
  "banco",
  "titular",
  "cuenta",
  "cbu",
  "alias",
  "empresa_direccion",
  "empresa_ciudad",
  "empresa_telefono",
  "empresa_whatsapp",
  "empresa_email",
  "empresa_web",
] as const;

export async function guardarConfiguracion(_prev: unknown, formData: FormData) {
  const p: Record<string, string | number | boolean | string[] | null> = {};
  for (const c of CAMPOS) p[c] = String(formData.get(c) ?? "").trim();
  p.validez_dias = leerNumero(String(formData.get("validez_dias") ?? ""));
  p.plazo_entrega_dias = leerNumero(String(formData.get("plazo_entrega_dias") ?? ""));
  p.iva_pct = leerNumero(String(formData.get("iva_pct") ?? ""));
  // Asistente de resortes.
  for (const c of ["tope_vastago_8", "tope_vastago_10", "tope_vastago_12", "espacio_muerto_mm"]) {
    p[c] = leerNumero(String(formData.get(c) ?? ""));
  }
  p.dragon_precio_con_iva_ri = formData.get("dragon_precio_con_iva_ri") === "con";
  p.dragon_precio_con_iva_otros = formData.get("dragon_precio_con_iva_otros") === "con";
  const listas = String(formData.get("listas_precio_con_iva") ?? "")
    .split(/[,;\s]+/)
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);

  p.listas_precio_con_iva = listas;

  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("guardar_configuracion", { p });
  if (error) return { error: mensajeError(error), ok: false };
  // Pedidos recibidos: largo máximo de la OBS del Dragon (vacío = sin límite).
  const obsMax = leerNumero(String(formData.get("dragon_obs_max") ?? ""));
  const { error: e2 } = await supabase.schema("ventas").rpc("guardar_config_pedidos", { p: { dragon_obs_max: obsMax } });
  if (e2) return { error: mensajeError(e2), ok: false };
  revalidatePath("/configuracion");
  return { error: null, ok: true };
}
