import { Calculator, DraftingCompass, FileText, Inbox, Settings, UserPlus, Users, type LucideIcon } from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Solo para gerentes de Tareas. Cosmético: la base lo valida igual. */
  soloGerente?: boolean;
  /** Clave del contador que se muestra al lado (ver `ContadoresNav`). */
  contador?: keyof ContadoresNav;
};

/** Números del menú (los lee el layout en cada página). */
export type ContadoresNav = {
  /** Pedidos recibidos para controlar (o con error de lectura). */
  pedidos?: number;
};

// Cada módulo nuevo de Ventas (seguimiento comercial, listas de precios…)
// suma su entrada acá.
export const NAV_ITEMS: NavItem[] = [
  { href: "/cotizaciones", label: "Cotizaciones", icon: FileText },
  { href: "/pedidos", label: "Pedidos recibidos", icon: Inbox, contador: "pedidos" },
  { href: "/fichas", label: "Fichas", icon: DraftingCompass },
  { href: "/asistente", label: "Asistente", icon: Calculator },
  { href: "/clientes", label: "Clientes", icon: Users },
  { href: "/prospectos", label: "Prospectos", icon: UserPlus },
  { href: "/configuracion", label: "Configuración", icon: Settings },
];
