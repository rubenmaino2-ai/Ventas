"use client";

import { usePathname } from "next/navigation";
import { itemActivo } from "./nav-config";

/** Título de sección en el header, estilo mono/mayúscula del tema HUD. */
export function PageTitle() {
  const pathname = usePathname();
  const item = itemActivo(pathname);

  return (
    <p className="text-mono-label hidden text-[13px] font-bold text-muted-foreground sm:block">
      {item?.label ?? "Ventas"}
    </p>
  );
}
