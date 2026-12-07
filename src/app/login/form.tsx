"use client";

import { useActionState } from "react";
import { login } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { HudRing } from "@/components/hud-ring";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

// Los usuarios y contraseñas son los mismos de Tareas Gerenciales (mismo
// Supabase Auth). Por eso no hay registro acá, y "olvidé mi contraseña" se
// resuelve allá.
const URL_RECUPERAR = "https://gestion.resortesnv.com.ar/recuperar-contrasena";

export function LoginForm({ next }: { next: string | null }) {
  const [state, formAction, pending] = useActionState(login, null);

  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <Card className="corner-bracket w-full max-w-sm">
        <CardHeader>
          <div className="mb-2 flex items-center gap-2.5">
            <HudRing size="sm" />
            <span className="text-mono-label text-[12.5px] font-extrabold">
              Ventas · NV Resortes
            </span>
          </div>
          <CardTitle>Ingresar</CardTitle>
          <CardDescription>
            Usá el mismo email y contraseña que en Tareas Gerenciales.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={formAction} className="space-y-4">
            {next && <input type="hidden" name="next" value={next} />}
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Contraseña</Label>
                <a
                  href={URL_RECUPERAR}
                  className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
                >
                  ¿Olvidaste tu contraseña?
                </a>
              </div>
              <PasswordInput
                id="password"
                name="password"
                autoComplete="current-password"
                required
              />
            </div>
            {state?.error && (
              <p className="text-sm text-destructive">{state.error}</p>
            )}
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? "Ingresando..." : "Ingresar"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
