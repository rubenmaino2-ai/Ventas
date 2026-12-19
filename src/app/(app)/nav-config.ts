import { Calculator, DraftingCompass, FileText, Inbox, Settings, UserPlus, Users, type LucideIcon } from "lucide-react";

/** Números al lado de una entrada del menú (ej. pedidos "Para controlar"), por href. */
export type ContadoresNav = Partial<Record<string, number>>;

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Solo para gerentes de Tareas. Cosmético: la base lo valida igual. */
  soloGerente?: boolean;
};

// Cada módulo nuevo de Ventas (seguimiento comercial, listas de precios…)
// suma su entrada acá.
export const NAV_ITEMS: NavItem[] = [
  { href: "/cotizaciones", label: "Cotizaciones", icon: FileText },
  { href: "/pedidos", label: "Pedidos recibidos", icon: Inbox },
  { href: "/fichas", label: "Fichas", icon: DraftingCompass },
  { href: "/asistente", label: "Asistente", icon: Calculator },
  { href: "/clientes", label: "Clientes", icon: Users },
  { href: "/prospectos", label: "Prospectos", icon: UserPlus },
  { href: "/configuracion", label: "Configuración", icon: Settings },
];
