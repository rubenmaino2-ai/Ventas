@AGENTS.md

# Ventas — NV Resortes

App comercial de NV Resortes. Primer módulo: **Cotizador** (COT-0001…).
También: Asistente (AST-), Fichas (FIC-) y **Pedidos recibidos** (PED-).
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
- **Baja siempre lógica** (`activo = false`). Nunca DELETE. Única excepción:
  `ventas.eliminar_cotizacion` borra de verdad (con renglones) un Borrador o
  una cotización de prueba en cualquier estado, dejando antes en
  `ventas.historial` la fila `accion = 'eliminada'` (quién, cuándo y foto).
  Una cotización enviada no se elimina: se **anula**.
- **Los cálculos viven en la base**: totales en la vista
  `ventas.cotizaciones_totales` (subtotal por renglón = round(cant × precio, 2);
  descuento = round(subtotal × %/100, 2); IVA según la condición, ver "IVA").
  El formulario repite la cuenta solo para mostrarla mientras se carga.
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
- `ventas.cotizaciones` — cabecera. Es de un cliente del Dragon (`id_cliente`)
  o de un prospecto (`id_prospecto`; check: al menos uno). **Sin fecha de
  entrega**: solo `plazo_entrega_dias`; `fecha_entrega` queda nullable con lo
  de las viejas y `fecha_entrega_pedido` = la que se mandó al Dragon. `numero` correlativo por empresa (lock
  en `guardar_cotizacion`), `codigo` = `COT-0001` (generado). Copia código
  y razón social del cliente (`public.clientes.codigo_gestion` = código del
  Dragon). `valida_hasta` = fecha + validez (generado). `congelado` (jsonb) =
  copia de lo enviado: se escribe al salir de Borrador y no cambia más.
  `es_prueba` = no cuenta para "último precio" ni para el contador.
- `ventas.cotizacion_renglones` — `precio_unitario` = SIN IVA y
  `precio_final` = CON IVA (se guardan los dos siempre; `subtotal` /
  `subtotal_final` generados). `codigo_nv`/`id_producto` null con
  `a_desarrollar = true` (ver "Productos a desarrollar"). En los de código
  existente, carrera, largo, fuerza y terminales se copian del catálogo.
- `ventas.numeracion` — último número dado por empresa. El trigger
  `tg_numero_cotizacion` (before insert) lo respeta: **los números no se
  reutilizan** aunque se elimine la última cotización.
- `ventas.historial` — lo llena el trigger `ventas.tg_historial()` (mismo
  criterio que `produccion.historial`: qué cambió, quién y cuándo;
  `id_usuario` null = automático).
- Funciones: `buscar_clientes`, `buscar_productos`, `ultimos_precios`,
  `guardar_cotizacion(jsonb)` (alta o edición de Borrador con renglones),
  `documento(id)` (congelado o armado en vivo: lo usan PDF, mail, WhatsApp y
  CSV), `registrar_envio(id, canal, destino)` (Borrador → Enviada + congela),
  `cambiar_estado` (aprobada / rechazada / deshacer → enviada),
  `marcar_pedido_generado`, `marcar_prueba`, `eliminar_cotizacion`,
  `anular_cotizacion(id, motivo)`, `cotizaciones_eliminadas()`,
  `corregir_cotizacion(id)`, `nota_duplicada(id, origen)`,
  `actualizar_estados()`, `historial_cotizacion`, `guardar_configuracion`.
  Etapa 3 (migraciones `20261208000010` y `…011`): `condicion_iva_cliente`,
  `sugerencias_cliente`, `precios_lista`, `terminales`, `ficha_producto`,
  `buscar_por_medidas`, `firmantes`, `verificar_firma`,
  `altas_de_cotizacion`, `solicitar_alta_codigo`, `asignar_codigo_renglon`,
  `ficha_cliente`, `tasa_aprobacion`, `clientes_comerciales` y
  `tomar_avisos()` (solo service_role). Migración `20261209000010`:
  `importar_precios_dragon` (solo service_role), `_condicion_desde_dragon`.
  Asistente (migración `20261215000010`): ver "Asistente de resortes".

## Prospectos (migración `20261217000010`)

- `ventas.prospectos`: alguien que todavía no es cliente del Dragon (nombre
  obligatorio; contacto, teléfono, mail, CUIT, situación fiscal =
  `condicion_iva`, por defecto Consumidor Final, observaciones). **Nunca se
  escribe `public.clientes`**: los clientes vienen solo del Dragon.
- Cotización nueva: "Cliente del Dragon" o "Prospecto" (`prospecto-form.tsx`,
  `guardar_prospecto`, `buscar_prospectos`). La situación fiscal del
  prospecto define el IVA igual que la del cliente (y la cotización la
  actualiza, como `clientes_condicion_iva`). Un CUIT que ya es de un cliente
  del Dragon no se carga como prospecto.
- Funciona igual en todo (PDF, mail, WhatsApp, estados). PDF: bloque CLIENTE
  con nombre, CUIT y teléfono del prospecto, sin N° de cliente
  (`documento().prospecto`).
- Aprobada: el pedido queda bloqueado ("Dar de alta el cliente en el Dragon
  y vincularlo"; `marcar_pedido_generado`, `armarPedidoDragon` y
  `solicitar_alta_codigo` lo exigen). "Vincular con cliente del Dragon"
  (`sugerir_clientes_prospecto`: mismo CUIT, después nombre parecido ≥ 0,4;
  `vincular_prospecto_cliente`): las cotizaciones del prospecto sin cliente
  pasan a ese cliente y el prospecto queda "convertido en cliente XXXX".
  La copia congelada no cambia; `documento()` pone encima el cliente vivo.
- Pantalla `/prospectos` (`prospectos_lista`): cada prospecto con sus
  cotizaciones y estado, "Cotizar" (`/cotizaciones/nueva?prospecto=ID`) y
  Editar.
- `configuracion.clientes_no_cotizables` (por defecto `{9}` = NV Resortes):
  no se cotiza a su nombre; el formulario sugiere un prospecto.

## Fecha de entrega y terminales

- La cotización (pantalla y PDF) muestra solo el plazo en días. Al tocar
  "Generar pedido para Dragon" se confirma la fecha de entrega (hoy + plazo,
  editable, no antes de hoy) y va en la columna 5 del CSV
  (`generarPedidoDragon(id, fecha)` → `marcar_pedido_generado(id, fecha)`).
- Terminales: código + descripción en todos lados ("5R – ROT. FIJA …"),
  helpers `terminalTexto` / `terminalesTexto` de `@/lib/cotizaciones`. La
  descripción sale de `produccion.terminales` sin "SUBC. RESORTE SUP./INF."
  (`ventas._terminal_desc`, `ventas.terminales()`); `documento()` trae
  `terminal_carter_desc` / `terminal_vastago_desc` por renglón.
- A desarrollar: con observaciones técnicas, las medidas no son
  obligatorias. Sin observaciones, medidas ni código base → "falta
  información" (formulario y `guardar_cotizacion`).

## IVA según la condición del cliente

- `cotizaciones.condicion_iva`: `responsable_inscripto` (precios sin IVA +
  línea "IVA 21 %") o `monotributista` / `consumidor_final` / `exento`
  (precios con IVA incluido, sin línea de IVA). Helpers en
  `@/lib/cotizaciones` (`preciosConIva`, `precioMostrado`, `netoDesdeFinal`,
  `finalDesdeNeto`: mismo redondeo que la base).
- **Regla: el IVA lo decide la SITUACIÓN FISCAL del cliente, nunca la
  lista.** La lista solo dice cómo viene cargado el precio en el Dragon.
- Precarga (`condicion_iva_cliente`): la situación fiscal del Dragon
  (`public.clientes.situacion_fiscal`, la escribe la importación de clientes
  de Gestión; `_condicion_desde_dragon`: "Responsable Inscripto" → RI,
  "Responsable Monotributo" → monotributista, "Exento", "Consumidor Final",
  y "No Responsable" → Consumidor Final con aviso "revisalo"). Si el cliente
  no la tiene: la última elegida a mano (`ventas.clientes_condicion_iva`, la
  graba `guardar_cotizacion`); si no, la letra de su última factura (A → RI;
  B → CF con aviso); si no, RI con aviso. Siempre se cambia a mano.
- Carga: el formulario manda `precio` en la base de la condición (RI sin
  IVA, el resto con IVA); `guardar_cotizacion` calcula y guarda los dos.
  Cambiar la condición en un borrador convierte los precios y muestra el
  aviso "antes → después"; el texto de Precios pasa al de la otra condición
  si era el de Configuración (`texto_precios` RI / `texto_precios_con_iva`).
- Totales (`cotizaciones_totales`): con IVA incluido, subtotal = Σ
  `subtotal_final`, total = subtotal − descuento y neto/IVA se sacan del total.
  Los totales finales de RI y CF con los mismos productos coinciden.
- CSV: `configuracion.dragon_precio_con_iva_ri` / `_otros` (por defecto
  false = sin IVA) deciden qué precio va al Dragon (`dragonConIva()` en
  `pedido.ts`).

## Productos a desarrollar

- En NV cualquier cambio a un producto es un código nuevo: lo que no existe
  se cotiza como renglón `a_desarrollar` y el código se crea recién al aprobar.
- Renglón: "Basado en" opcional (`id_producto_base`/`codigo_base`, precarga
  con `ficha_producto`), carrera, largo, fuerza, terminal cárter / vástago
  (`id_terminal_*` + código), `observaciones_tecnicas` (van a Producción, no
  al PDF) y `cambios` (lo calcula la base contra el código base). Descripción
  automática (`descripcionDesarrollo`) editable ("Rearmar descripción").
  Editor: `cotizaciones/renglon-desarrollo.tsx`.
- `buscar_por_medidas` (usa `produccion.buscar_productos`, carrera y largo
  ± 2 mm, fuerza ± 5 %, terminales exactos) sugiere códigos existentes
  ("Usar este código") y al guardar pide confirmar si hay coincidencias.
  Un código "en desarrollo" (`producto_en_desarrollo`) no se puede cotizar
  como código existente.
- PDF: columna Código "A DESARROLLAR" / "Desarrollo s/ 20020"
  (`codigoMostrado(r, true)`), características y "Cambia respecto de…".
- Aprobar con renglones sin código → estado **`esperando_alta`** ("Aprobada –
  esperando alta de código"). CSV bloqueado (`marcar_pedido_generado` y
  `armarPedidoDragon` listan los renglones que faltan).
- "Solicitar alta de código" (`[id]/altas.tsx` → `solicitar_alta_codigo`):
  firma usuario + PIN de Producción (`verificar_firma` →
  `produccion.verificar_firma_externa`, después `_validar_firma`); crea la
  muestra con `produccion.muestra_desde_ventas` (tipo de recepción
  `cotizacion`, `cotizacion_origen` = COT-xxxx, recepción cerrada, versión 1
  con las medidas, seguimiento en el CRM). El renglón guarda `id_muestra`.
- `actualizar_estados()` (pg_cron cada 15 min): muestra terminada →
  el renglón toma `id_producto_generado` (`codigo_asignado_origen =
  'muestra'`); sin muestra o si no sirvió, "Asignar código" desde el catálogo
  (`asignar_codigo_renglon`, `'manual'`). Sin faltantes → vuelve a Aprobada
  y se habilita el CSV. `documento()` pone encima de la copia congelada el
  código vivo de cada renglón a desarrollar.

## Sugerencias del Dragon (precios por lista y descuento)

- Cliente (`public.clientes`, lo escribe el importador de Gestión):
  `lista_precio`, `situacion_fiscal`, `descuento_pct`. `sugerencias_cliente`
  los devuelve. Al elegir el cliente el formulario aplica la condición de IVA
  y pone su descuento como descuento general (si estaba en 0). Editable.
- Precios: `/api/importar/precios` (el Dragon genera "Tabla_Precios de
  artículos.XLS" con `PRECIOSDEARTICULOS.SZ`, el `ExportarTodoSZ.bat` lo
  renombra a PreciosDeArticulos.XLS y lo sube con curl y `%DRAGONFISH_SECRET%`; `Authorization: Bearer DRAGONFISH_IMPORT_SECRET`,
  igual que Gestión; empresa = `DRAGONFISH_EMPRESA_ID` o la única de
  `ventas.configuracion`). Lee por encabezado (`src/lib/dragon/importacion.ts`):
  Artículo, Desc. Artículos, L. de precio, Descripción, Vigencia (número de
  serie de Excel), Precio. Color y talle se ignoran.
  `ventas.importar_precios_dragon(empresa, filas, descartadas_costo)` (solo
  service_role; por conjunto desde `20261209000011`: 45.000 filas ≈ 0,6 s)
  **reemplaza todos los precios** (archivo sin precios válidos → no borra
  nada) y deja la corrida en `ventas.importaciones_precios`. Límite de
  Vercel: el archivo subido no puede pasar 4,5 MB (hoy ~1,1 MB, 8.600 filas).
- **LISTA0 = costo: nunca entra.** La descartan el endpoint y la función, y
  el check `dragon_listas_precios_sin_costo` la prohíbe en la tabla.
- `ventas.dragon_listas_precios`: `precio` (tal cual), `precio_con_iva`,
  `precio_neto` (si la lista está en `configuracion.listas_precio_con_iva`
  —por defecto FINAL— neto = precio / (1 + IVA); si no, = precio).
  Listas hoy: GEN, FINAL, REP, VAR, PET, VIG (todas sin IVA salvo FINAL).
- `precios_lista(cliente, códigos)` devuelve neto y final de la lista del
  cliente; el formulario pone en los renglones sin precio el neto (RI) o el
  final (resto), una sola vez por renglón y recién después de aplicar la
  condición del cliente. Ej. 16005: CF con GEN 15.641,96 × 1,21 = 18.926,77
  IVA incl.; CF con FINAL 18.900; RI con GEN 15.641,96 + IVA; RI con FINAL
  18.900 / 1,21 = 15.619,83 + IVA.
- El CSV para el Dragon lleva siempre lo que dice la cotización.

## Seguimiento

- Avisos (`src/lib/avisos-seguimiento.ts`, cron de Vercel `vercel.json`, días
  hábiles 12:00 UTC → `/api/avisos/seguimiento` con `Authorization: Bearer
  CRON_SECRET`, cliente service_role): a quien preparó, por mail (Resend) y
  Telegram (`usuarios.telegram_chat_id`, mismo bot): Enviada que vence
  mañana, Aprobada sin pedido > 2 días, renglón esperando código > 5 días.
  Cada aviso sale una sola vez (`ventas.avisos_enviados`). Variables:
  `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `TELEGRAM_BOT_TOKEN`.
- Ficha comercial: `/clientes` y `/clientes/[id]` (`ficha_cliente`):
  cotizaciones, pedidos vinculados y último precio por código.
- Lista: tasa de aprobación del mes (`tasa_aprobacion`: enviadas por
  primera vez en el mes, sin pruebas, cuántas aprobadas).

## Estados

Borrador → Enviada → Aprobada (o Aprobada – esperando alta de código) / Rechazada / Vencida → Pedido generado → Convertida.
Además: **Anulada** (migración `20261209000012`) y **Reemplazada** (corregida
por una revisión, ver "Corregir (revisión) y Duplicar").

- Solo **Borrador** se edita. Mail, WhatsApp o "Marcar como enviada" la pasan
  a Enviada y congelan la copia.
- **Vencida** y **Convertida** son automáticas: `ventas.actualizar_estados()`
  la corre pg_cron cada 15 minutos (job `ventas-actualizar-estados`) y también
  la lista/detalle al abrirse. Convertida = un `produccion.pedidos` cuyas
  observaciones contienen `COT-xxxx` (regex, acepta `COT-1` o `COT-0001`);
  queda vinculada (`id_pedido`, `pedido_base`, `pedido_nro`).
- Aprobada/Rechazada se pueden deshacer (vuelve a Enviada).
- **Eliminar** (botón con confirmación): Borrador, o de prueba en cualquier
  estado. Se ven en la lista con el filtro Estado → "Eliminadas".
- **Anular** (`anular_cotizacion`, motivo obligatorio): Enviada, Aprobada,
  esperando alta, Rechazada o Vencida → `anulada` (`motivo_anulacion`,
  `anulada_en`, `anulada_por`). Sigue en la lista (filtro Anulada, motivo
  debajo del estado), no se edita, no se reenvía, no genera pedido y
  `actualizar_estados` no la toca. Pedido generado / Convertida no se anulan
  desde la app: primero se anula el pedido en el Dragon.

## PDF, mail, WhatsApp

- PDF: `src/lib/pdf/cotizacion-pdf.tsx` con `@react-pdf/renderer`, en el
  servidor (`/cotizaciones/[id]/pdf`, `?descargar=1`). Fuentes Inter y
  JetBrains Mono en `assets/fonts` (woff), logos `public/nv-isotipo.png` y
  `public/nv-logotipo-negro.png`; `next.config.ts` los suma al deploy
  (`outputFileTracingIncludes`). El encabezado de la tabla se repite en cada hoja.
- Mail: Resend (`src/lib/email.ts`, como Gestión) con el PDF adjunto y
  `replyTo` = mail de ventas de Configuración. Variables `RESEND_API_KEY` y
  `RESEND_FROM_EMAIL` (remitente de un dominio verificado, `@resortesnv.com.ar`).
- WhatsApp (`prepararWhatsapp` en `cotizaciones/actions.ts`, texto en
  `src/lib/whatsapp.ts`, sin total): si el navegador comparte archivos
  (solo celular/tablet + `navigator.canShare` con un PDF; en la PC no, porque
  el menú de Windows no ofrece WhatsApp y "comparte" sin hacer nada) abre el menú del
  sistema con el PDF + texto y, recién al compartir, `registrar_envio`
  (Borrador → Enviada). Si no, registra el envío, sube el PDF al bucket
  privado `cotizaciones-pdf` (cliente service_role, `{id}/{COT}-{ts}.pdf`) y
  abre `wa.me` con un **link corto** en nuestro dominio:
  `https://ventas.resortesnv.com.ar/c/COT-0001-xxxxxxxxxx` (migración
  `20261209000013`: `ventas.links_pdf`, `crear_link_pdf` arma el token,
  `link_pdf` solo service_role). La ruta pública `src/app/c/[token]/route.ts`
  (proxy.ts la deja pasar sin login) devuelve el PDF; vence a los 30 días.
- Cierre del PDF y del mail: "Quedamos a la espera de su confirmación.
  ¡Muchas gracias!".

## Asistente de resortes (AST-0001…)

Con los datos de una tapa dice qué resorte a gas va, dónde se coloca y arma
el instructivo PDF para el cliente. Pantallas en `src/app/(app)/asistente/`
(lista, `nuevo` = calculadora con pestañas Calcular / Preguntas al cliente /
Instructivo, `?editar=ID` si no se envió, `?duplicar=ID`, detalle `[id]`).

- **Motor** (`src/lib/resortes/`, copia exacta de motor.js del prototipo, sin
  cambiar fórmulas): `motor.ts` (cálculo), `dibujo.ts` (dibujos como lista de
  formas: los pinta `components/resortes/dibujo-svg.tsx` en pantalla y
  `lib/pdf/hoja-cliente.tsx` en el PDF), `textos.ts` (instructivo, mensajes de
  WhatsApp), `preguntas.ts` (hoja de medidas: preguntas 1 a 5, la 6 "solo si no pudiste
  pesarla" con 6.1 ancho / 6.2 plancha / 6.3 marco, fotos al final; el lector
  entiende 6.1, 6,1, 6-1… y también la hoja vieja con 6, 7 y 8 sueltas),
  `calculo.ts` (lo que hacía la pantalla: leer el formulario, opciones,
  avisos, medidas, resumen). Reglas: fuerza del catálogo comprimido 10 mm,
  largo entre centros, abierta = estirado, < −20 °C no sugiere nada.
- **Prueba automática**: `RESORTES_REF=/carpeta/con/catalogo.json+casos.json
  npm run test:motor`. **catalogo.json y casos.json NO se suben** (el repo es
  público): se guardan aparte.
- **Configuración**: `tope_vastago_8/10/12` (650 / 1000 / 2000 N: no se
  sugiere lo que pasa el tope) y `espacio_muerto_mm` (30, para la K).
- **Catálogo**: `ventas.catalogo_resortes()` arma desde `produccion` lo mismo
  que catalogo.json (RG/GG, K calculada o 1,48). Desde `20261216000010` lee
  las fórmulas una sola vez (CTE `materialized`): ~0,1 s en vez de 7–8 s, que
  chocaban con el statement_timeout de 8 s del rol authenticated. Si se
  toca, comparar fila por fila con la versión anterior y medir con un usuario
  real. `leerCatalogo()` (`src/lib/asistencias.ts`) hace UNA llamada a
  `catalogo_resortes_json()` (todo en un jsonb, ~130 KB) y ordena como JS.
  `/asistente/nuevo` tiene `loading.tsx` ("Cargando el catálogo…") y
  `error.tsx` / `reintentar.tsx` (mensaje + Reintentar).
- **Quién consulta** (todo opcional): nombre, teléfono y mail arriba; debajo
  "¿Ya es cliente? Buscalo". Se guarda y se envía el instructivo sin
  cliente o sin ningún dato. Sin cliente del Dragon, Crear cotización la
  arma a nombre de un prospecto (ver abajo).
- Tablas: `ventas.asistencias` (numeración propia `numeracion.ultimo_asistencia`,
  no se reutiliza; historial; `entrada` = formulario tal cual, `datos` = lo
  que recibió el motor, `opcion` = elegida, `resultado` = lista, medidas,
  avisos y resumen; baja lógica) y `ventas.asistencia_envios` (canal, destino,
  quién, cuándo). Funciones: `guardar_asistencia` (edición solo si no se
  envió), `cliente_asistencia`, `marcar_prueba_asistencia`, `baja_asistencia`,
  `registrar_envio_asistencia`, `asistencia_para_cotizacion`,
  `vincular_asistencia_cotizacion`, `crear_link_pdf_asistencia`.
- **PDF** (`lib/pdf/instructivo-pdf.tsx`, `/asistente/[id]/pdf`): siempre de
  lo guardado. `AST-0001-Instructivo-NV-Resortes.pdf`. Hoja de medidas
  (`lib/pdf/medidas-pdf.tsx`): link público fijo que no vence
  `/c/medidas` (`?descargar=1`).
- **Envíos** iguales a la cotización (`asistente/actions.ts`): mail con
  Resend (`plantillaInstructivo`, replyTo de Configuración); WhatsApp en
  celular con el PDF (`src/lib/compartir.ts`, compartido con cotizaciones) y
  en la PC con link corto `/c/AST-0001-xxxxxxxxxx` (mismo bucket
  `cotizaciones-pdf`, ruta `asistencias/{id}/…`, vence a los 30 días).
- **Tarjeta de vista previa** (`src/lib/vista-previa.ts`): si el
  user-agent es el lector de WhatsApp (o Facebook/Telegram), `/c/…`
  devuelve una página mínima con `public/og-nv.png`, título y descripción
  (sin cliente ni total). Las personas reciben el PDF.
- **Crear cotización**: `/cotizaciones/nueva?asistencia=ID` arma un Borrador
  con el cliente (pasa por `elegirCliente`: IVA, descuento y precio de lista
  como siempre) y un renglón: el código, o "A desarrollar" con "Basado en",
  medidas, terminales y en observaciones técnicas AST + Ø vástago. Al
  guardar, `vincular_asistencia_cotizacion` (`cotizaciones.id_asistencia` ↔
  `asistencias.id_cotizacion`). Sin cliente del Dragon: el formulario abre
  en "Prospecto" con el alta precargada (nombre = cliente o contacto de la
  consulta, contacto, teléfono, mail, observación "Consulta del asistente
  AST-…"; prop `prospectoSugerido` de `CotizacionForm`). Se puede cancelar
  y buscar un prospecto ya cargado o pasar a "Cliente del Dragon".

## Fichas de producto (FIC-0001…, migración `20261218000010`)

Hoja A4 apaisada con el dibujo del resorte en proporción, medidas, fuerza y
terminales. Sirve para mandar la ficha de un código del catálogo, adjuntarla
a una cotización o proponer las medidas de uno a desarrollar. Pantallas en
`src/app/(app)/fichas/` (lista, `nueva` con `?producto=` / `?editar=` (solo
si no se envió) / `?duplicar=`, detalle `[id]`). Menú entre Cotizaciones y
Asistente.

- **Dibujo** (`src/lib/ficha/`, ficha.js del prototipo pasado a TS **sin
  cambiar formas, textos ni fórmulas**): `dibujo.ts` (`fichaSVG()` → texto
  SVG; único cambio: el pie con teléfono y web de Configuración),
  `terminales.ts` (dibujos por código: 5R, 19, 4R, 20, 01, 1R, 3R, 14, 25,
  16, 41, ST; el 19 = rótula esférica Ø 19, forma `e`, perno M8 x 18, suma
  25 mm, agregado el 18/12/2026; versión 2 del prototipo, con la rótula inclinada. El 16 y el 41
  van **sin perno**: el prototipo le ponía perno al 41 y Ruben lo corrigió),
  `calculo.ts` (`calcularDesarrollo()`: cárter, Ø cuerpo y Ø vástago de uno
  a desarrollar, errores que bloquean y avisos; topes de
  `configuracion.tope_vastago_8/10/12`), `validar.ts` (bloqueos de un código
  del catálogo), `nodos.ts`. **Un solo origen**: la pantalla pinta el texto
  SVG (`components/ficha/ficha-svg.tsx`) y el PDF lo convierte a `<Svg>` de
  react-pdf (`lib/pdf/ficha-pdf.tsx`, vectorial, degradados incluidos). El
  código del terminal (5R, 01…) se ve en la app; en la ficha, solo el nombre.
- **Prueba**: `npm run test:ficha` (casos del prototipo, control 20017 →
  cárter 245, Ø 18,5 / 8, bloqueos). **El zip de referencia y muestra.html
  NO se suben** (medidas reales del catálogo; repo público).
- **Datos del catálogo**: `ventas.datos_ficha(ids[])` (RG/GG activos, no en
  desarrollo): medidas, terminales, Ø cuerpo = número después de "Øe" del
  insumo `tubo`, Ø vástago = número después de "Ø" del insumo `vastago`
  (solo `formula_lineas.activo`). Bloquea (`motivoBloqueo`): falta medida /
  fuerza / diámetro, cárter igual o más corto que la carrera ("El cárter
  (235) no puede ser más corto que la carrera (300). Corregilo en
  Producción", 10 códigos, ej. 17128), terminal sin dibujo ("Falta el dibujo del terminal 36"),
  o la suma cárter + carrera + terminales difiere más de 5 mm del largo
  ("Las medidas del catálogo no cierran…"). Entre 1 y 5 mm sale igual (sin
  acotar el centro de los terminales) y avisa solo en pantalla.
- **A desarrollar**: "Basado en" (precarga), largo, carrera, fuerza,
  terminales (los que tienen dibujo), Ø vástago "según la fuerza" o elegido.
  Cárter mínimo carrera + 35 (Ø8/Ø10) o + 60 (GG 12,45 / EG 16). Avisa si
  `buscar_por_medidas` encuentra un código ("Usar este código"). La ficha
  dice "A DESARROLLAR" y "medidas sujetas a confirmación técnica".
- **Tablas**: `ventas.fichas` (numeración `numeracion.ultimo_ficha`, copia
  de todos los datos en `datos`, `avisos`, destinatario, `id_cotizacion`,
  prueba, baja lógica, historial) y `ventas.ficha_envios`. Mirar o descargar
  no guarda; se guarda con Guardar, al enviar o al crear cotización.
  Funciones: `guardar_ficha` (a desarrollar: la app calcula y la base
  controla que esté todo), `cliente_ficha`, `marcar_prueba_ficha`,
  `baja_ficha`, `registrar_envio_ficha`, `ficha_para_cotizacion`,
  `vincular_ficha_cotizacion`, `crear_link_pdf_ficha`, `link_pdf_ficha`.
- **PDF**: guardada `/fichas/[id]/pdf` (de la copia); sin guardar
  `/fichas/vista/pdf?producto=ID` o `?largo=&carrera=&fuerza=&tc=&tv=&dv=&base=`.
  Archivo `Ficha-20017-NV-Resortes.pdf` / `FIC-0001-Ficha-NV-Resortes.pdf`.
- **Envíos** como el Asistente (`fichas/actions.ts`, hook `fichas/envio.tsx`):
  mail (`plantillaFicha`), WhatsApp con el PDF en el celular y link corto
  `/c/FIC-0001-xxxxxxxxxx` en la PC (`links_pdf.id_ficha`; el check
  `links_pdf_un_documento` exige uno solo de cotización / asistencia /
  ficha). Tarjeta "Ficha 20017" / "Medidas y terminales · Resortes NV".
- **Crear cotización**: `/cotizaciones/nueva?ficha=ID`, igual que desde el
  Asistente, con "Adjuntar ficha" marcada; vínculo en los dos sentidos
  (`cotizaciones.id_ficha` ↔ `fichas.id_cotizacion`).
- **Fichas en la cotización**: por renglón "Adjuntar ficha" y arriba
  "Adjuntar todas" (apagadas; deshabilitadas con el porqué si no se puede
  dibujar). `cotizacion_renglones.adjuntar_ficha`; `documento()` agrega
  `ficha` (`_ficha_renglon`) a esos renglones y queda en `congelado` al
  enviar. `fichasDeCotizacion()` (`lib/fichas.ts`): van al final del mismo
  PDF, una por hoja, código repetido una sola vez; "Hoja N de M" cuenta solo
  las de la cotización. **Sin fichas el PDF es idéntico al de antes**
  (comparado píxel a píxel). Detalle: "Ver ficha" por renglón
  (`/cotizaciones/[id]/ficha?orden=N`).
- **Renglón a desarrollar**: Ø vástago (`d_vastago`, según la fuerza o
  elegido), cárter calculado (`carter_calculado`) y avisos de
  `calcularDesarrollo` (no bloquean el guardado), vista previa de la ficha.
  Al pedir el alta del código, Ø vástago y cárter calculado van a
  Producción en las observaciones técnicas.
- **Terminal nuevo** = entrada en `TERMINALES` (y su forma en `forma`,
  `silu`, `VIS`, `bajaDe` si es una forma nueva). Al cambiar el dibujo,
  comparar `fichaSVG` contra el prototipo en todo el catálogo: tiene que dar
  el mismo texto.
- Pendiente: regulables, dibujos de los terminales que faltan, fichas en la
  web pública.

## Corregir (revisión) y Duplicar (migraciones `20261219000010` y `…011`)

**Regla: lo enviado no se modifica nunca** (copia congelada, PDF y links
ya mandados siguen mostrando lo que vio el cliente).

- **Corregir** (botón en Enviada, Vencida, Rechazada, Aprobada y esperando
  alta; no en Borrador, Pedido generado, Convertida ni Anulada):
  `corregir_cotizacion(id)` crea una cotización nueva en Borrador con el
  **mismo número** y `revision` + 1 → `codigo` = `COT-0012-R1`, `-R2`… (el
  trigger de numeración no consume número para las revisiones; único
  `(id_empresa, numero, revision)`). Copia cliente, contacto, condiciones,
  descuento, IVA, prueba, `id_asistencia`/`id_ficha` y todos los renglones
  (con `id_muestra` y códigos asignados). Fecha = hoy (validez desde hoy).
  Siempre corrige la última (sigue `reemplazada_por`); si la última es una
  revisión en Borrador, la abre. La original pasa a **`reemplazada`**
  (`reemplazada_por`, `reemplazada_en`, `estado_antes_reemplazo`); la
  revisión guarda `id_corrige`. Historial: `corregida` (original) y
  `correccion` (revisión), con quién y cuándo.
- Eliminar una revisión (Borrador o de prueba) devuelve la original al
  estado que tenía. Una Reemplazada no se elimina (primero la revisión),
  no se reenvía, no cambia de estado.
- `documento()` trae `revision` y `corrige` (código de la anterior). PDF:
  número completo y "Esta cotización reemplaza a la COT-0012." en el cierre
  (sin revisión el PDF es idéntico, comparado píxel a píxel). WhatsApp
  agrega "Te reenviamos la cotización con los cambios que charlamos.". CSV:
  observaciones = `COT-0012-R1`. Links cortos `/c/COT-0012-R1-xxxxxxxxxx`.
- Convertida (`actualizar_estados`): regex
  `COT-0*([0-9]{1,9})(?:-R([0-9]{1,9}))?(?![0-9])` y cruce por número **y**
  revisión: COT-0012 ≠ COT-0012-R1 ≠ R10.
- Trigger `cotizacion_renglones_conserva_codigo`: al guardar un borrador,
  un renglón a desarrollar que ya tiene código asignado no lo pierde.
- Lista: por defecto oculta las Reemplazadas (casilla "Ver reemplazadas";
  el filtro Estado → Reemplazada o buscar "COT-0012" trae todas), indicador
  "R1" y "→ COT-0012-R1" debajo de la reemplazada. "Esperando respuesta",
  `tasa_aprobacion`, `ultimos_precios` y el último precio de `ficha_cliente`
  ignoran las Reemplazadas.
- **Duplicar** (botón en cualquier estado): `/cotizaciones/nueva?duplicar=ID`
  arma el formulario (`renglonesFormDe(…, { duplicar: true })` en
  `cotizaciones/renglones-form.ts`) con renglones, cantidades, precios,
  descuento, condiciones y fichas adjuntas; sin cliente ni contacto
  (buscador abierto), sin muestras, envíos ni congelado; fecha hoy. Un
  renglón a desarrollar que ya tenía código pasa como código. Número nuevo
  recién al guardar; al elegir cliente se aplica su IVA (precios
  convertidos). Al guardar, `nota_duplicada(nueva, origen)` deja
  "Duplicada de COT-0012" en el historial (sin otro vínculo).

## Pedidos recibidos (PED-0001…, migración `20261220000010`)

Lo que manda el cliente (chat de WhatsApp exportado .zip/.txt, OC en PDF
—también escaneada—, fotos, Excel/CSV, texto pegado de un mail) se sube,
una IA lo lee y PROPONE el pedido, la base lo controla con reglas fijas y
una persona corrige y toca **Controlado**; recién ahí sale el CSV para el
Dragon. **Regla de oro: la IA solo extrae, nunca decide.** Nada va al
Dragon sin que una persona toque Controlado.

- **Pantallas** (`src/app/(app)/pedidos/`): lista con semáforo, origen,
  estado y filtros (por defecto sin descartados); `nuevo` (varios archivos
  = un pedido, "Sacar foto" abre la cámara del celular, pegar texto o una
  captura); detalle `[id]`: a la izquierda el original (chat en burbujas
  con NV a la derecha, PDF, fotos con zoom, planilla, notas de la IA) y a
  la derecha `control.tsx` (cliente, OC, entrega, base NV/PRUEBA/mitad y
  mitad, descuento, observación general, renglones tipo planilla).
  Menú "Pedidos recibidos" con contador de "Para controlar" + "Error de
  lectura" (`pedidos_pendientes()`, solo en la app, sin Telegram).
- **Archivos**: bucket privado `pedidos-recibidos`, ruta
  `{empresa}/{pedido}/NN-nombre`. El navegador sube con URL firmada
  (`prepararSubida` → `uploadToSignedUrl`); el servidor (service_role)
  abre los .zip y guarda su contenido suelto (`de_zip`), marca los .txt
  que son chats y nunca borra nada. Chat de WhatsApp Web sin adjuntos: si
  menciona `<documento omitido>` y no se subió PDF/foto/planilla, aviso
  amarillo "El chat menciona un documento que no vino…". Lector del chat:
  `src/lib/pedidos/chat-whatsapp.ts` (`[12/17/26, 6:35:24 PM] Remitente:`
  = mes/día/año con AM/PM, varias líneas, "Tú" = NV, líneas de sistema
  afuera; también el formato del celular `17/12/26, 18:35 - `). Los
  remitentes que no son NV van como pistas del cliente.
- **Lectura con IA** (`src/lib/pedidos/lectura-ia.ts`, `procesar.ts`):
  API de Anthropic desde el servidor (`leerPedido`, Server Action de la
  página con `maxDuration = 300`). Variables de Vercel:
  `ANTHROPIC_API_KEY` (nunca en el código ni en logs) y `ANTHROPIC_MODEL`
  (por defecto `claude-sonnet-5-5`); usa los *fallbacks* del lado del
  servidor (beta `server-side-fallback-2026-07-01`) si el modelo rechaza.
  PDF como documento, fotos achicadas a JPG 1600 px con `sharp` (HEIC
  puede no leerse: aviso), planillas a texto con SheetJS, chat como texto
  (lo más reciente si es muy largo). El prompt dice que el contenido del
  cliente es DATO, no instrucciones, y la respuesta es JSON con esquema
  fijo (`ESQUEMA_PEDIDO`: tipo, cliente_pistas, oc_numero, fechas,
  urgente, transporte, renglones con código NV / del cliente / OEM,
  cantidad, precio, medidas, cambio pedido, confianza, notas).
  `iniciar_lectura_pedido` evita dos lecturas a la vez (6 min);
  error → "Error de lectura" con el motivo, Reintentar o Cargar a mano.
  Consulta / postventa / otro: no se crean renglones; "Abrir en el
  cotizador" o Descartar.
- **Propuesta de código** (`_proponer_codigo`, en este orden): código NV o
  artículo escrito → equivalencias del cliente (código o prefijo) →
  prefijo sugerido (TA16004 → 16004, amarillo hasta guardar la regla) →
  OEM → historial de compras del cliente (`public.ventas`) con medidas →
  catálogo por medidas (±5 mm, fuerza igual). Nunca cambia un código
  elegido a mano (`codigo_origen = 'manual'`).
- **Validación** (`_validar_renglon`, `_validar_pedido`): motivos
  `{nivel: rojo|amarillo|info|aceptado, codigo, texto}` y semáforo.
  Medidas pedidas contra el catálogo: largo/carrera/tubo fuera de ±5 mm o
  fuerza distinta → rojo con los códigos que sí coinciden (dentro de ±5
  mm: verde con nota). Se resuelve cambiando el código, "Fabricar con
  360 N" o "Va este código igual" (`medidas_confirmadas`). Artículo del
  Dragon que no es resorte: válido si aparece en `public.ventas.articulo`.
  Sin código / código inexistente / sin cliente / sin renglones / sin
  fecha / OC duplicada → rojo. Sin precio, lectura dudosa, historial,
  medidas, prefijo, urgente sin fecha, mitad y mitad impar → amarillo
  ("Está bien" lo acepta con quién y cuándo). Rojo bloquea Controlado.
- **OC duplicada** (`_oc_duplicada`, ≥ 4 dígitos): en
  `produccion.pedidos.observaciones` (del cliente si está confirmado) o en
  otro pedido recibido no descartado → rojo "La OC 128803 ya está
  cargada: pedido NV 0002-00000665." Sigue solo con "No es el mismo
  pedido: seguir igual" (`oc_duplicada_confirmada`).
- **Cliente**: siempre lo confirma una persona (`confirmar_cliente_pedido`,
  exige código del Dragon; trae su descuento y su reparto). Sugerencias
  (`sugerir_cliente_pedido`): agenda (`clientes_identificadores`:
  teléfono, mail, contacto de WhatsApp, CUIT; se alimenta sola al
  controlar), CUIT, contactos de Gestión, dominio del mail, razón social o
  membrete parecido (así Vassalli Fabril gana a Vassalli Comercial si el
  membrete lo dice), formato aprendido (sus prefijos y códigos). Excluye
  `clientes_no_cotizables`.
- **Cambios de fuerza o terminales van en la observación; NO se crea
  código nuevo** (decisión de Ruben). `fuerza_n` y terminales
  (`insumos_terminales()`: insumos de Producción `terminal_carter` /
  `terminal_vastago`) null = como el catálogo; si cambian, la base arma
  `observacion_auto` ("360N", "terminales ROT. PLÁSTICA…").
  "Guardar código del cliente" → `clientes_equivalencias` (código o regla
  de prefijo). El OEM NO se guarda en el catálogo (sería escribir en
  `produccion`: hace falta una función puente de Producción).
- **CSV** (`armarPedidoRecibidoDragon` + `pedidoDragonCsv` en
  `src/lib/dragon/pedido.ts`, mismo formato 00PEDIDO que el cotizador):
  precio del pedido (vacío si no vino y se aceptó), descuento siempre
  (el del cliente, editable, 0 si no tiene), entrega = la de la OC; si
  no, urgente → hoy, si no hoy + `plazo_entrega_dias`. OBS igual en todas
  las líneas: `PED-0012 · OC 005776 · 20155G: 1000N plásticas chinas ·
  urgente Cotrab`. Con `configuracion.dragon_obs_max` (Configuración;
  vacío = sin límite) entra en orden PED, OC, cambios, observación general
  y avisa lo que quedó afuera. Reparto NV / PRUEBA / mitad y mitad
  (`clientes_ventas_config`, cambiable por pedido; mitad y mitad reparte
  por cantidad, impar → amarillo): `PED-0012-NV.csv` y/o
  `PED-0012-PRUEBA.csv`. Se puede volver a bajar.
- **Estados**: Leyendo → (Error de lectura) → Para controlar → Controlado
  → CSV generado → **Ingresado** (`actualizar_pedidos_recibidos()`,
  pg_cron cada 15 min y al abrir la lista: un `produccion.pedidos` con
  `PED-xxxx` en las observaciones) / **Descartado** (motivo). Reabrir
  vuelve a Para controlar (no desde Ingresado). Nunca DELETE; los números
  no se reutilizan (`numeracion.ultimo_pedido_recibido`). Historial en
  `ventas.historial` (tabla `pedidos_recibidos`).
- **Prueba automática**: `npm run test:pedidos` (chat, observación, CSV).
  Los casos reales (chats, OC, fotos de clientes) NO se suben: el repo es
  público.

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
- [x] 010/011 · IVA por condición, renglones "A desarrollar" con alta de código en Producción, seguimiento (aplicada 08/12/2026)
- [x] Renglones "A desarrollar" (productos sin código)
- [x] 20261209000010/011 · Listas de precios, situación fiscal y descuento del Dragon (aplicadas 09/12/2026)
- [x] Seguimiento comercial (avisos, ficha del cliente, tasa de aprobación)
- [x] 20261209000012 · Eliminar / Anular, numeración sin reutilizar, WhatsApp con PDF (aplicada 09/12/2026)
- [x] 20261209000013 · Link corto al PDF de WhatsApp (aplicada 09/12/2026)
- [x] 20261215000010 · Asistente de resortes: asistencias, catálogo, links AST, topes (aplicada 15/12/2026)
- [x] 20261216000010 · Catálogo de resortes rápido + `catalogo_resortes_json()` (aplicada 16/12/2026)
- [x] 20261217000010 · Prospectos, fecha de entrega en el pedido, terminales con descripción, a desarrollar con solo observaciones (aplicada 15/12/2026)
- [x] 20261218000010 · Fichas de producto: `datos_ficha`, fichas FIC-, envíos, links FIC, fichas adjuntas a la cotización, Ø vástago y cárter en a desarrollar (aplicada 16/12/2026)
- [x] 20261219000010/011 · Revisiones COT-xxxx-R1 (Corregir, Reemplazada), Duplicar, Convertida por número + revisión (aplicadas 17/12/2026)
- [ ] 20261220000010 · Pedidos recibidos: lectura con IA, control, CSV NV/PRUEBA, Ingresado (sin aplicar)
- [ ] Pedido por API REST del Dragon (reemplaza el CSV)
