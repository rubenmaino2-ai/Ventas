import { ShieldOff } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { CerrarSesionButton } from "@/components/cerrar-sesion-button";
import { Button } from "@/components/ui/button";
import { INICIO_APP } from "@/lib/apps";

export default function SinAccesoPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <Card className="corner-bracket w-full max-w-sm">
        <CardContent className="flex flex-col items-center gap-4 py-8 text-center">
          <ShieldOff className="size-10 text-warning" />
          <p className="text-mono-label text-sm font-bold">Sin acceso</p>
          <p className="text-sm text-muted-foreground">
            No tenés acceso a Ventas. Si lo necesitás, pedíselo a un gerente.
          </p>
          <Button asChild className="w-full">
            <a href={INICIO_APP.gestion}>Volver a Gestión</a>
          </Button>
          <CerrarSesionButton />
        </CardContent>
      </Card>
    </main>
  );
}
