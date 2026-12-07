"use client";

import { usePathname } from "next/navigation";
import { NAV_ITEMS } from "./nav-config";

/** Título de sección en el header, estilo mono/mayúscula del tema HUD. */
export function PageTitle() {
  const pathname = usePathname();
  const item = NAV_ITEMS.find(
    (i) => pathname === i.href || pathname.startsWith(`${i.href}/`)
  );

  return (
    <p className="text-mono-label hidden text-[13px] font-bold text-muted-foreground sm:block">
      {item?.label ?? "Ventas"}
    </p>
  );
}
