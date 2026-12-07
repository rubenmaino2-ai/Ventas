import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export type Sesion = {
  idUsuario: string;
  nombre: string;
  email: string | null;
  /** Rol en Tareas Gerenciales. */
  rol: "gerente" | "colaborador" | null;
  /** Puede editar en Ventas (hoy: todo usuario activo). */
  puedeEditar: boolean;
  /** Error al leer el permiso (ej. esquema no expuesto). null = sin error. */
  errorPermiso: string | null;
  esGerente: boolean;
};

/**
 * Quién está mirando y qué puede hacer. Envuelto en cache(): el layout y la
 * página lo piden en el mismo request y la consulta se hace una sola vez.
 *
 * Es solo para decidir qué mostrar. La seguridad real está en la base: si
 * alguien fuerza un botón, la función de Postgres lo rechaza.
 */
export const obtenerSesion = cache(async (): Promise<Sesion | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const [{ data: perfil }, { data: puedeEditar, error }] = await Promise.all([
    supabase.from("usuarios").select("nombre, rol, email").eq("id_usuario", user.id).maybeSingle(),
    supabase.schema("ventas").rpc("puede_editar"),
  ]);

  return {
    idUsuario: user.id,
    nombre: perfil?.nombre ?? user.email ?? "Usuario",
    email: perfil?.email ?? user.email ?? null,
    rol: perfil?.rol ?? null,
    puedeEditar: puedeEditar === true,
    errorPermiso: error ? mensajeError(error) : null,
    esGerente: perfil?.rol === "gerente",
  };
});

/**
 * Mensaje para mostrarle a la persona. Los errores de las funciones de la
 * base ya están redactados en castellano; si traen "hint", se suma.
 */
export function mensajeError(error: { code?: string; message: string; hint?: string | null } | null): string {
  if (!error) return "";
  if (error.code === "PGRST106" || /schema must be one of/i.test(error.message) || /Invalid schema/i.test(error.message)) {
    return "El esquema ventas no está expuesto en la API de Supabase (Data API → Settings → Exposed schemas).";
  }
  return error.hint ? `${error.message} ${error.hint}` : error.message;
}
