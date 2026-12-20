import { redirect } from "next/navigation";
import { obtenerSesion } from "@/lib/sesion";
import { createClient } from "@/lib/supabase/server";
import { leerSelectorApps } from "@/lib/apps";
import { SidebarNav } from "./sidebar-nav";
import { MobileNav } from "./mobile-nav";
import { UserMenu } from "./user-menu";
import { PageTitle } from "./page-title";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const sesion = await obtenerSesion();
  if (!sesion) redirect("/login");

  // Selector de apps: lista (public.apps) + contadores (solo lo propio).
  const supabase = await createClient();
  const apps = await leerSelectorApps(supabase);

  // Pedidos recibidos "Para controlar" (aviso solo dentro de la app).
  // "Para el Dragon": pedidos Controlados + cotizaciones Aprobadas de clientes del Dragon.
  const [{ count: paraControlar }, { count: pedidosListos }, { count: cotizacionesListas }] = await Promise.all([
    supabase
      .schema("ventas")
      .from("pedidos_recibidos")
      .select("id_pedido_recibido", { count: "exact", head: true })
      .eq("activo", true)
      .eq("estado", "para_controlar"),
    supabase
      .schema("ventas")
      .from("pedidos_recibidos")
      .select("id_pedido_recibido", { count: "exact", head: true })
      .eq("activo", true)
      .eq("estado", "controlado"),
    supabase
      .schema("ventas")
      .from("cotizaciones")
      .select("id_cotizacion", { count: "exact", head: true })
      .eq("activo", true)
      .eq("es_prueba", false)
      .eq("estado", "aprobada")
      .not("id_cliente", "is", null),
  ]);
  const contadores = {
    "/pedidos": paraControlar ?? 0,
    "/pedidos/dragon": (pedidosListos ?? 0) + (cotizacionesListas ?? 0),
  };

  return (
    <div className="min-h-screen bg-background">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[230px] overflow-y-auto border-r border-hud-line-strong bg-hud-panel-alt shadow-[1px_0_20px_-8px_var(--hud-cyan-glow)] lg:block">
        <SidebarNav esGerente={sesion.esGerente} apps={apps} contadores={contadores} />
      </aside>

      <div className="flex min-h-screen flex-col lg:pl-[230px]">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-hud-line bg-hud-panel-alt/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-hud-panel-alt/80 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <MobileNav esGerente={sesion.esGerente} apps={apps} contadores={contadores} />
            <PageTitle />
          </div>
          <UserMenu nombre={sesion.nombre} permiso={sesion.puedeEditar ? "editor" : "lector"} />
        </header>

        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
