"use client";

import { useState } from "react";
import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { SidebarNav } from "./sidebar-nav";
import type { DatosSelector } from "@/lib/apps";
import type { ContadoresNav } from "./nav-config";

export function MobileNav({
  esGerente,
  apps = null,
  contadores = {},
}: {
  esGerente: boolean;
  apps?: DatosSelector | null;
  contadores?: ContadoresNav;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <Button
        variant="ghost"
        size="icon"
        className="relative lg:hidden"
        onClick={() => setOpen(true)}
      >
        <Menu className="size-5" />
        {Object.values(contadores).some((n) => (n ?? 0) > 0) && (
          <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-hud-warn" />
        )}
        <span className="sr-only">Abrir navegación</span>
      </Button>
      <SheetContent
        side="left"
        className="w-72 border-hud-line-strong bg-hud-panel-alt p-0"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Navegación</SheetTitle>
        </SheetHeader>
        <SidebarNav esGerente={esGerente} apps={apps} contadores={contadores} onNavigate={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}
