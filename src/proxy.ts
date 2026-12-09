import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { borrarCookiesViejas, opcionesCookie } from "@/lib/supabase/cookies";

// Next.js 16: middleware.ts fue renombrado a proxy.ts, y la función debe
// llamarse "proxy" (no "middleware").
//
// Dos puertas, en orden:
// 1. Sin sesión → /login.
// 2. Con sesión pero sin acceso a Ventas (ventas.puede_leer() = false)
//    → /sin-acceso. Hoy entra todo usuario activo de public.usuarios
//    (mismo criterio que public.apps.acceso = 'todos').
//
// Esto es solo para la navegación. La seguridad real está en RLS y en las
// funciones de la base.

const RUTAS_PUBLICAS = ["/login"];
const INICIO = "/cotizaciones";

export async function proxy(request: NextRequest) {
  // Login único: en cada respuesta (también en las redirecciones) se borran
  // las cookies de sesión viejas de este subdominio (ver lib/supabase/cookies).
  const respuesta = await puertas(request);
  borrarCookiesViejas(request, respuesta);
  return respuesta;
}

async function puertas(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: opcionesCookie,
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // IMPORTANTE: no eliminar esta llamada. Refresca el token de sesión
  // en las cookies antes de que llegue a los Server Components.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Las rutas /api/ validan quién llama por su cuenta (sesión o token del
  // script de importación) y contestan JSON: nunca redirigir al login.
  if (pathname.startsWith("/api/")) return supabaseResponse;
  // Link corto y público al PDF compartido por WhatsApp (/c/COT-0001-xxxx).
  if (pathname.startsWith("/c/")) return supabaseResponse;

  const esPublica = RUTAS_PUBLICAS.includes(pathname);

  function redirigir(destino: string) {
    const url = request.nextUrl.clone();
    url.pathname = destino;
    url.search = "";
    return NextResponse.redirect(url);
  }

  if (!user) {
    if (esPublica) return supabaseResponse;
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }

  const { data: puedeLeer, error } = await supabase.schema("ventas").rpc("puede_leer");

  // Si la base no contesta (ej. esquema no expuesto), se deja pasar a
  // /cotizaciones para que la pantalla muestre el error en vez de un "sin acceso"
  // engañoso. Igual no se ve ningún dato: RLS no devuelve nada.
  if (error) {
    return pathname === INICIO ? supabaseResponse : redirigir(INICIO);
  }

  if (!puedeLeer) {
    return pathname === "/sin-acceso" ? supabaseResponse : redirigir("/sin-acceso");
  }

  if (esPublica || pathname === "/sin-acceso" || pathname === "/") {
    return redirigir(INICIO);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
