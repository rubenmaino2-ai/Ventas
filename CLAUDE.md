@AGENTS.md

# Ventas — NV Resortes

App comercial de NV Resortes. Primer módulo: **Cotizador** (COT-0001…).
Next.js 16 (App Router) + Supabase + Vercel. Dominio: `ventas.resortesnv.com.ar`.
Repo hecho con la estructura de Finanzas (`rubenmaino2-ai/finanzas`).

Comparte el proyecto de Supabase "Tareas Gerenciales" con Gestión
(`rubenmaino2-ai/tareas-gerenciales`), Producción (`rubenmaino2-ai/produccion`)
y Finanzas: mismos usuarios, mismo login. Todas las tablas de este sistema
viven en el esquema **`ventas`**. De `public` (clientes, contactos, usuarios)
y `produccion` (catálogo `productos`/`terminales`, `pedidos` del Dragon)
**solo se lee**. Nunca escribir en otro esquema.

Ruben lee código pero no lo escribe: explicar cada cambio en simple y en
castellano, y cómo probarlo.

## Reglas

- **Toda escritura pasa por una función de Postgres** (`SECURITY DEFINER`,
  `search_path` fijo, valida `ventas._empresa_editor()`). No hay policies de
  escritura. Nunca `.insert()` / `.update()` desde el frontend: siempre
  `supabase.schema("ventas").rpc(...)`.
- **Baja siempre lógica** (`activo = false`). Nunca DELETE. (Única excepción
  aceptada: borrar a mano por SQL cotizaciones de prueba, si Ruben lo pide.)
- **Los cálculos viven en la base**: totales en la vista
  `ventas.cotizaciones_totales` (subtotal por renglón = round(cant × precio, 2);
  descuento = round(subtotal × %/100, 2); IVA sobre el neto). El formulario
  repite la cuenta solo para mostrarla mientras se carga.
- **Nada fijo en el código** de lo que es configurable: validez, plazo,
  forma de pago, IVA, texto de precios, datos bancarios y de la empresa salen
  de `ventas.configuracion` (pantalla Configuración).
- **Fechas**: zona `America/Argentina/Buenos_Aires`; fechas de calendario
  como `AAAA-MM-DD` y en pantalla dd/mm/aaaa (`@/lib/formato`, `@/lib/fechas`).
  Plata: `$ 1.234,56` (`formatPesos`).
- **Funciones nuevas**: `revoke execute ... from public, anon` y `grant` solo
  a `authenticated`.
- **Secretos nunca en el código ni en el chat.** Van en variables de entorno de Vercel.

## Acceso

Hoy entra **todo usuario activo** de `public.usuarios` (`ventas.puede_leer()`
y `ventas.puede_editar()`), igual que `public.apps.acceso = 'todos'`. Si más
adelante hace falta una tabla `ventas.accesos`, solo cambian esas dos
funciones (y el `case` de `public.apps_visibles()`).

## Base de datos

Migraciones en `supabase/migrations/`, fuente de verdad. Cambio nuevo =
archivo nuevo; no se edita una migración aplicada. El esquema `ventas` tiene
que estar en *Exposed schemas* de la Data API de Supabase.

- `ventas.configuracion` — una fila por empresa (valores por defecto + datos del PDF).
- `ventas.cotizaciones` — cabecera. `numero` correlativo por empresa (lock
  en `guardar_cotizacion`), `codigo` = `COT-0001` (generado). Copia código
  y razón social del cliente (`public.clientes.codigo_gestion` = código del
  Dragon). `valida_hasta` = fecha + validez (generado). `congelado` (jsonb) =
  copia de lo enviado: se escribe al salir de Borrador y no cambia más.
  `es_prueba` = no cuenta para "último precio" ni para el contador.
- `ventas.cotizacion_renglones` — `codigo_nv`/`id_producto` pueden ser null
  con `a_desarrollar = true` (renglones "A desarrollar": modelo listo, sin
  pantallas todavía). Carrera y largo se copian del catálogo (informativos).
- `ventas.historial` — lo llena el trigger `ventas.tg_historial()` (mismo
  criterio que `produccion.historial`: qué cambió, quién y cuándo;
  `id_usuario` null = automático).
- Funciones: `buscar_clientes`, `buscar_productos`, `ultimos_precios`,
  `guardar_cotizacion(jsonb)` (alta o edición de Borrador con renglones),
  `documento(id)` (congelado o armado en vivo: lo usan PDF, mail, WhatsApp y
  CSV), `registrar_envio(id, canal, destino)` (Borrador → Enviada + congela),
  `cambiar_estado` (aprobada / rechazada / deshacer → enviada),
  `marcar_pedido_generado`, `marcar_prueba`, `dar_de_baja` (solo borradores),
  `actualizar_estados()`, `historial_cotizacion`, `guardar_configuracion`.

## Estados

Borrador → Enviada → Aprobada / Rechazada / Vencida → Pedido generado → Convertida.

- Solo **Borrador** se edita. Mail, WhatsApp o "Marcar como enviada" la pasan
  a Enviada y congelan la copia.
- **Vencida** y **Convertida** son automáticas: `ventas.actualizar_estados()`
  la corre pg_cron cada 15 minutos (job `ventas-actualizar-estados`) y también
  la lista/detalle al abrirse. Convertida = un `produccion.pedidos` cuyas
  observaciones contienen `COT-xxxx` (regex, acepta `COT-1` o `COT-0001`);
  queda vinculada (`id_pedido`, `pedido_base`, `pedido_nro`).
- Aprobada/Rechazada se pueden deshacer (vuelve a Enviada).

## PDF, mail, WhatsApp

- PDF: `src/lib/pdf/cotizacion-pdf.tsx` con `@react-pdf/renderer`, en el
  servidor (`/cotizaciones/[id]/pdf`, `?descargar=1`). Fuentes Inter y
  JetBrains Mono en `assets/fonts` (woff), logos `public/nv-isotipo.png` y
  `public/nv-logotipo-negro.png`; `next.config.ts` los suma al deploy
  (`outputFileTracingIncludes`). El encabezado de la tabla se repite en cada hoja.
- Mail: Resend (`src/lib/email.ts`, como Gestión) con el PDF adjunto y
  `replyTo` = mail de ventas de Configuración. Variables `RESEND_API_KEY` y
  `RESEND_FROM_EMAIL` (remitente de un dominio verificado, `@resortesnv.com.ar`).
- WhatsApp: link `wa.me` con texto corto (`src/lib/whatsapp.ts`); el PDF se
  adjunta a mano. Abrirlo marca la cotización como Enviada.

## Pedido para el Dragon

**Un solo lugar: `src/lib/dragon/pedido.ts`.** `armarPedidoDragon(doc)` (qué
lleva cada línea) + `pedidoDragonCsv(lineas)` (formato del archivo). Cuando
se pase a la API REST del Dragon, se reemplaza solo `pedidoDragonCsv`.
Formato 00PEDIDO: `;`, sin encabezado, CRLF, columnas fecha AAAAMMDD;
cliente; código NV; cantidad; entrega AAAAMMDD; precio con PUNTO; COT-xxxx;
% descuento con punto (siempre, aunque sea 0). Solo con la cotización
Aprobada; pasa a Pedido generado (se puede volver a bajar).

## Integración con las otras apps

- **Login único**: `src/lib/supabase/cookies.ts` IGUAL en todos los repos
  (`NEXT_PUBLIC_COOKIE_DOMAIN=.resortesnv.com.ar` en Vercel, solo Production).
- **Selector de apps**: `src/components/selector-apps.tsx` y `src/lib/apps.ts`
  son copia IGUAL de los de Finanzas/Producción/Gestión (si cambiás uno,
  copiá los otros). Acá solo cambia `actual="ventas"` en `sidebar-nav.tsx`.
  La lista sale de `public.apps` / `public.apps_visibles()` (fila `ventas`,
  `acceso = 'todos'`).

## Convenciones

Las mismas que Finanzas, Producción y Gestión: Server Actions en `actions.ts`,
código y mensajes en español, shadcn + Tailwind v4, tema HUD oscuro,
`lucide-react`, `sonner`. Listados como filas tipo planilla.

## Estado

- [x] 001 · Esquema `ventas`: configuración, cotizaciones, renglones, historial (aplicada 07/12/2026)
- [x] 002 · Funciones del cotizador + pg_cron de vencidas/convertidas (aplicada 07/12/2026)
- [x] App base (login compartido, selector, menú)
- [x] Cotizador: lista con filtros y "esperando respuesta", alta/edición,
      último precio, PDF, mail, WhatsApp, estados, CSV para el Dragon,
      historial, Configuración
- [ ] Renglones "A desarrollar" (productos sin código) — paso siguiente
- [ ] Listas de precios y descuento por cliente del Dragon
- [ ] Seguimiento comercial
- [ ] Pedido por API REST del Dragon (reemplaza el CSV)
