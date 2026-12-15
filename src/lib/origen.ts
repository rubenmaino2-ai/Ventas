import { headers } from "next/headers";

/** https://ventas.resortesnv.com.ar (o el dominio desde donde se usa la app). */
export async function origenApp(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "ventas.resortesnv.com.ar";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
