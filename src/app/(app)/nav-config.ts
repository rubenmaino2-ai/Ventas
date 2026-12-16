import { Calculator, DraftingCompass, FileText, Settings, UserPlus, Users, type LucideIcon } from "lucide-react";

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
  { href: "/fichas", label: "Fichas", icon: DraftingCompass },
  { href: "/asistente", label: "Asistente", icon: Calculator },
  { href: "/clientes", label: "Clientes", icon: Users },
  { href: "/prospectos", label: "Prospectos", icon: UserPlus },
  { href: "/configuracion", label: "Configuración", icon: Settings },
];
