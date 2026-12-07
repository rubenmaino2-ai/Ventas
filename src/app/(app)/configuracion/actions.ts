"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { leerNumero } from "@/lib/formato";

const CAMPOS = [
  "forma_pago",
  "texto_precios",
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
  const p: Record<string, string | number | null> = {};
  for (const c of CAMPOS) p[c] = String(formData.get(c) ?? "").trim();
  p.validez_dias = leerNumero(String(formData.get("validez_dias") ?? ""));
  p.plazo_entrega_dias = leerNumero(String(formData.get("plazo_entrega_dias") ?? ""));
  p.iva_pct = leerNumero(String(formData.get("iva_pct") ?? ""));

  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("guardar_configuracion", { p });
  if (error) return { error: mensajeError(error), ok: false };
  revalidatePath("/configuracion");
  return { error: null, ok: true };
}
