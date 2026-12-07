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

export function MobileNav({
  esGerente,
  apps = null,
}: {
  esGerente: boolean;
  apps?: DatosSelector | null;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <Button
        variant="ghost"
        size="icon"
        className="lg:hidden"
        onClick={() => setOpen(true)}
      >
        <Menu className="size-5" />
        <span className="sr-only">Abrir navegación</span>
      </Button>
      <SheetContent
        side="left"
        className="w-72 border-hud-line-strong bg-hud-panel-alt p-0"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Navegación</SheetTitle>
        </SheetHeader>
        <SidebarNav esGerente={esGerente} apps={apps} onNavigate={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}
