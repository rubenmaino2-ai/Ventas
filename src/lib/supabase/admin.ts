import { createClient } from "@supabase/supabase-js";

/**
 * Cliente con la llave service_role: saltea RLS. Solo para el cron de avisos
 * (/api/avisos/seguimiento, protegido con CRON_SECRET), donde no hay sesión
 * de usuario. Nunca importarlo desde un componente de cliente.
 *
 * null si falta SUPABASE_SERVICE_ROLE_KEY: los avisos quedan deshabilitados.
 */
export function createAdminClient() {
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!llave) return null;
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, llave, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
