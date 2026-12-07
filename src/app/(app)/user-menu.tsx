"use client";

import { useRouter } from "next/navigation";
import { ChevronDown, CircleUserRound, LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const PERMISO_LABEL: Record<string, string> = {
  editor: "Editor",
  lector: "Solo lectura",
};

function iniciales(nombre: string) {
  return nombre
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function UserMenu({ nombre, permiso }: { nombre: string; permiso: string | null }) {
  const router = useRouter();

  async function cerrarSesion() {
    await createClient().auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const etiqueta = permiso ? PERMISO_LABEL[permiso] ?? permiso : "Sin acceso";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-auto gap-2 px-2 py-1.5 hover:bg-accent">
          <Avatar size="sm" className="border border-hud-line-strong">
            <AvatarFallback className="bg-hud-cyan-soft font-bold text-hud-cyan">
              {iniciales(nombre) || <CircleUserRound className="size-4" />}
            </AvatarFallback>
          </Avatar>
          <span className="hidden text-left sm:block">
            <span className="block text-sm font-medium leading-tight">{nombre}</span>
            <span className="block text-xs leading-tight text-muted-foreground">{etiqueta}</span>
          </span>
          <ChevronDown className="size-4 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>
          <span className="block truncate font-medium">{nombre}</span>
          <span className="block text-xs font-normal text-muted-foreground">{etiqueta}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={cerrarSesion}>
          <LogOut className="size-4" />
          Cerrar sesión
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
