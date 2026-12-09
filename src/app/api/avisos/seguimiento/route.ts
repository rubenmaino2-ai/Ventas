import { NextResponse, type NextRequest } from "next/server";
import { enviarAvisosSeguimiento } from "@/lib/avisos-seguimiento";

// Cron de Vercel (vercel.json): días hábiles a las 9 de Argentina (12 UTC).
// Vercel manda "Authorization: Bearer <CRON_SECRET>". Sin CRON_SECRET
// configurada, la ruta no hace nada.
export async function GET(request: NextRequest) {
  const secreto = process.env.CRON_SECRET;
  if (!secreto || request.headers.get("authorization") !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const r = await enviarAvisosSeguimiento();
  return NextResponse.json(r, { status: r.error ? 500 : 200 });
}
