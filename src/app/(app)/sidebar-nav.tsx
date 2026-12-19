"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { HudRing } from "@/components/hud-ring";
import { NAV_ITEMS, type ContadoresNav } from "./nav-config";
import { SelectorApps } from "@/components/selector-apps";
import type { DatosSelector } from "@/lib/apps";

export function SidebarNav({
  esGerente,
  onNavigate,
  apps = null,
  contadores = {},
}: {
  esGerente: boolean;
  onNavigate?: () => void;
  apps?: DatosSelector | null;
  contadores?: ContadoresNav;
}) {
  const pathname = usePathname();

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 border-b border-hud-line px-4 pb-4.5 pt-4">
        <HudRing size="sm" />
        <div className="leading-tight">
          <p className="text-mono-label text-[12.5px] font-extrabold text-foreground">Ventas</p>
          <p className="mt-0.5 text-[10.5px] text-muted-foreground">NV Resortes · Comercial</p>
        </div>
      </div>

      <div className="border-b border-hud-line px-3 py-2.5">
        <SelectorApps actual="ventas" datos={apps} />
      </div>

      <nav className="flex flex-1 flex-col gap-1 px-3 pt-3">
        {NAV_ITEMS.filter((item) => !item.soloGerente || esGerente).map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex items-center gap-2.5 rounded-[3px] px-3 py-2.5 text-[13px] font-semibold transition-colors",
                active
                  ? "bg-hud-cyan-soft text-hud-cyan shadow-[inset_0_0_0_1px_var(--hud-line-strong)]"
                  : "text-muted-foreground hover:bg-white/5 hover:text-foreground"
              )}
            >
              <Icon className="size-4 shrink-0" />
              <span className="flex-1">{item.label}</span>
              {(contadores[item.href] ?? 0) > 0 && (
                <span
                  className="rounded-full bg-hud-warn/20 px-1.5 text-[11px] font-bold tabular-nums text-hud-warn"
                  title="Para controlar"
                >
                  {contadores[item.href]}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
