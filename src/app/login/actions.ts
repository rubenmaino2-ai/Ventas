"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** Solo redirige a rutas propias de la app (evita open-redirect). */
function rutaSegura(next: string | null): string | null {
  if (!next) return null;
  if (!next.startsWith("/") || next.startsWith("//")) return null;
  return next;
}

export async function login(_prevState: unknown, formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const next = rutaSegura(String(formData.get("next") ?? "") || null);

  if (!email || !password) {
    return { error: "Completá email y contraseña." };
  }

  const supabase = await createClient();
  const { data: signInData, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    // Solo "credenciales inválidas" es de verdad una contraseña mal puesta.
    // Cualquier otro error (sin conexión con Supabase, clave del proyecto mal
    // cargada en Vercel, etc.) se muestra tal cual para poder diagnosticarlo.
    if (error.code === "invalid_credentials" || error.status === 400) {
      return { error: "Email o contraseña incorrectos." };
    }
    return { error: `No se pudo ingresar (${error.status ?? "sin respuesta"}): ${error.message}` };
  }

  // Misma regla que Tareas Gerenciales: una cuenta bloqueada no entra
  // aunque la contraseña sea correcta.
  if (signInData.user) {
    const { data: perfil } = await supabase
      .from("usuarios")
      .select("estado")
      .eq("id_usuario", signInData.user.id)
      .maybeSingle();

    if (perfil?.estado === "inactivo") {
      await supabase.auth.signOut();
      return {
        error: "Tu cuenta fue desactivada. Contactá a tu gerente.",
      };
    }
  }

  // Si no tiene acceso a Ventas, el proxy lo manda a /sin-acceso.
  redirect(next ?? "/cotizaciones");
}
