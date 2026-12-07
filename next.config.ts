import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // El PDF de la cotización se arma en el servidor con @react-pdf/renderer.
  serverExternalPackages: ["@react-pdf/renderer"],
  // Fuentes y logos que lee el PDF (fs): que entren en el deploy de Vercel.
  outputFileTracingIncludes: {
    "/**": ["./assets/fonts/**/*", "./public/nv-isotipo.png", "./public/nv-logotipo-negro.png"],
  },
};

export default nextConfig;
