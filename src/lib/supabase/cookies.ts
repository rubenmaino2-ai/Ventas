import type { NextRequest, NextResponse } from "next/server";

/**
 * Login único entre Producción (produccion.resortesnv.com.ar) y Gestión
 * (gestion.resortesnv.com.ar). Este archivo es IGUAL en los dos repos.
 *
 * Con NEXT_PUBLIC_COOKIE_DOMAIN (en Vercel, solo en Production:
 * ".resortesnv.com.ar") la cookie de sesión de Supabase va al dominio padre
 * y la ven las dos apps: entrar en una sirve para la otra y cerrar sesión en
 * una cierra las dos. Además usa un nombre propio (NOMBRE_COOKIE_COMPARTIDA):
 * así no se confunde con la cookie vieja de cada app, que tenía el mismo
 * nombre pero era solo de su subdominio (el navegador mandaría las dos).
 *
 * Sin la variable (localhost, previews de Vercel) todo funciona como antes:
 * cookie del propio dominio, nombre por defecto de Supabase.
 */
export const COOKIE_DOMAIN = process.env.NEXT_PUBLIC_COOKIE_DOMAIN?.trim() || undefined;

export const NOMBRE_COOKIE_COMPARTIDA = "sb-nv-auth";

/** Opciones de cookie para createServerClient / createBrowserClient. */
export const opcionesCookie = COOKIE_DOMAIN
  ? { name: NOMBRE_COOKIE_COMPARTIDA, domain: COOKIE_DOMAIN, secure: true }
  : undefined;

/**
 * Con el login único activo, borra las cookies de sesión viejas (las de cada
 * subdominio, "sb-<proyecto>-auth-token…"). Se llama desde proxy.ts.
 */
export function borrarCookiesViejas(request: NextRequest, response: NextResponse) {
  if (!COOKIE_DOMAIN) return;
  for (const { name } of request.cookies.getAll()) {
    if (/^sb-.+-auth-token/.test(name) && !name.startsWith(NOMBRE_COOKIE_COMPARTIDA)) {
      response.cookies.delete(name);
    }
  }
}
