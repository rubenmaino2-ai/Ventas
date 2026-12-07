"use client";

import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

export function CerrarSesionButton() {
  const router = useRouter();

  async function cerrarSesion() {
    await createClient().auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <Button variant="outline" onClick={cerrarSesion}>
      <LogOut className="size-4" />
      Cerrar sesión
    </Button>
  );
}
