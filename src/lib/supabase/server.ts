import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { opcionesCookie } from "./cookies";

// Next.js 16: cookies() is async-only, no sync fallback.
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: opcionesCookie,
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // setAll called from a Server Component — safe to ignore
            // as long as proxy.ts is also refreshing the session.
          }
        },
      },
    }
  );
}
