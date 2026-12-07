/**
 * Marca "anillo HUD" del prototipo Órdenes de Trabajo — un anillo cian
 * animado, puramente decorativo (CSS en globals.css). Sirve de logo
 * chico en el sidebar y de marca grande en pantallas de login/registro.
 */
export function HudRing({
  size = "sm",
  className,
}: {
  size?: "sm" | "lg";
  className?: string;
}) {
  return (
    <div
      className={`hud-ring${size === "lg" ? " hud-ring-lg" : ""}${
        className ? ` ${className}` : ""
      }`}
      aria-hidden="true"
    >
      <div className="r-outer" />
      <div className="r-mid" />
      <div className="r-core" />
    </div>
  );
}
