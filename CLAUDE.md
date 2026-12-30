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

## Clientes del Dragon y prospectos "P" (migración `20261230000010`)

- **Un código del Dragon tiene solo números** (`^[0-9]+$`). Los "P…" son
  prospectos que cargó Gestión en `public.clientes`: no existen en el Dragon.
  La regla está en un solo lugar de la app, `src/lib/dragon/cliente.ts`
  (`esCodigoDragon`, `mensajeNoEsDelDragon`), y en su gemela de la base
  (`ventas._es_codigo_dragon`, `_texto_no_es_del_dragon`, `_exigir_cliente_dragon`):
  si cambia una, cambiar la otra.
- La exigen `armarPedidoDragon` y `armarArchivosPedido` (todo CSV pasa por
  ahí) y, en la base, `marcar_csv_pedido_recibido`, `marcar_pedido_generado`,
  `controlar_pedido_recibido` y `vincular_prospecto_cliente`. "Para el Dragon"
  arma todo primero: con un solo cliente "P" no sale ningún archivo y dice cuál es.
- `buscar_clientes` trae los del Dragon primero y, en los "P", el del Dragon
  que se le parece (`_cliente_dragon_parecido`: nombre casi igual, o misma
  ciudad y nombre contenido). Pantallas: `cotizaciones/cliente-dragon.tsx`
  (`OpcionCliente`, `MarcaProspecto`, `AvisoProspectoDragon`).
- La identificación automática propone siempre uno del Dragon antes que un
  "P", nunca precarga un "P" ni lo aprende en `clientes_identificadores`.
- **Cambiar el cliente con el CSV generado** (`cambiar_cliente_pedido_recibido`):
  solo si no figura en `produccion.pedidos`. Toma descuento, lista y base del
  cliente nuevo y vuelve a Controlado, o a Para controlar con el motivo si
  quedó algo en rojo, sin precio o cambió un código. En una cotización
  aprobada el cliente se cambia con "Corregir".

## Precio en la base equivocada (migración `20261230000011`)

- Renglón: "Precio final con IVA" + "Neto sin IVA: $ …" (no RI) o "Precio sin
  IVA" + "Con IVA: $ …" (RI).
- `avisoPrecioLista` (`@/lib/cotizaciones`): si lo cargado coincide (±1 peso)
  con el precio de cualquier lista en la otra base, avisa y ofrece "Usar $ …".
  Los precios de todas las listas salen de `ventas.precios_de_listas(códigos)`.
- `textoPreciosPdf`: al que no es RI el PDF le dice siempre "Precios finales
  con IVA incluido", aunque el texto esté vacío. Lo enviado antes no cambia:
  le falta la marca `congelado.precios_finales_en_pdf` (la pone `registrar_envio`).
- `ultimos_precios` no ofrece precios de cotizaciones anuladas.

## Fecha de entrega y terminales

- La cotización (pantalla y PDF) muestra solo el plazo en días. Al generar
  el archivo en "Para el Dragon" se confirma la fecha de entrega de cada
  cotización (hoy + plazo, editable, no antes de hoy) y va en la columna 5
  del CSV (`generarArchivoDragon` → `registrar_archivo_dragon` →
  `marcar_pedido_generado(id, fecha)`).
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
  (`id_terminal_*` + código), `observaciones_tecnicas` (van a Producción y,
  desde el 28/12/2026, al PDF: `observacionesPdf`; las enviadas antes no las
  muestran, les falta `congelado.observaciones_en_pdf`) y `cambios` (lo calcula la base contra el código base). Descripción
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

Lo que manda el cliente (WhatsApp, mail, OC en PDF/foto, Excel) se sube,
la IA lo lee y PROPONE el pedido, la base lo valida con semáforo, una
persona lo controla y sale el CSV para el Dragon. **Regla de oro: la IA
solo extrae; nunca decide.** Todo lo que dice si algo está bien vive en las
funciones de la base. Nada sale al Dragon sin "Controlado".

- **Pantallas** (`src/app/(app)/pedidos/`): lista `/pedidos` (por defecto
  los pendientes; filtro estado, búsqueda PED/cliente/OC), carga
  `/pedidos/nuevo` (varios archivos = un pedido, o texto pegado; cámara en
  el celular), control `/pedidos/[id]` (izquierda el original: chat en
  burbujas con NV a la derecha, PDF, foto con zoom, Excel como tabla;
  derecha encabezado + renglones tipo planilla). Menú con contador de
  "Para controlar" (`layout.tsx` → `SidebarNav contadores`). Nada por Telegram.
- **Archivos**: bucket privado `pedidos-recibidos`, ruta
  `{empresa}/{pedido}/{NN}-{nombre}`; se guardan siempre (respaldo). El
  navegador sube directo con permiso firmado (`crearPedido` →
  `createSignedUploadUrl`; Vercel no acepta más de 4,5 MB). HEIC y fotos de
  más de 3,5 MB: el navegador sube además `….lectura.jpg` para la IA.
- **Lectura** (`/api/pedidos/[id]/leer`, la dispara la pantalla de control
  mientras el pedido está "Leyendo…"): `src/lib/pedidos/material.ts` arma lo
  que va a la IA (del .zip de WhatsApp el `chat.txt`, no el `.md`, más las
  fotos/PDF que traiga; PDF como documento; imágenes; Excel/CSV como tabla
  con SheetJS; Word `.docx`/`.odt` y el `.doc` viejo como texto con las tablas
  fila por fila, encabezado y cuadros de texto: `word.ts`, el `.doc` con
  `word-extractor`) y el aviso amarillo "El chat menciona un documento que no
  vino…" si hay `<documento omitido>` y ningún PDF/imagen.
  `whatsapp-chat.ts` lee el chat (`[12/17/26, 6:35:24 PM] Remitente: texto`,
  mes/día/año, varias líneas, `Tú` = NV, líneas de sistema afuera).
  `lectura-ia.ts`: Anthropic con salida estructurada (esquema
  `ESQUEMA_LECTURA`), el material va dentro de `<material_del_cliente>` y el
  sistema dice que es dato, no instrucciones. Variables `ANTHROPIC_API_KEY`
  (nunca en código ni logs) y `ANTHROPIC_MODEL` (por defecto
  `claude-sonnet-5-5`); fallback del lado del servidor activado. Si falla:
  "Error de lectura" con Reintentar o "Cargar los renglones a mano".
  Remitente y teléfono del chat se suman solos a las pistas del cliente.
  **Gemini** (`lectura-gemini.ts`, API REST, mismas instrucciones y esquema;
  si Google no acepta el esquema va como JSON libre): con `GEMINI_API_KEY`
  en Vercel lee primero Gemini (`GEMINI_MODEL`, por defecto
  `gemini-flash-latest`; si está saturado o no existe prueba los
  siguientes: `GEMINI_MODEL` admite varios con coma, después
  `GEMINI_MODEL_RESPALDO`, `gemini-flash-latest` y `gemini-flash-lite-latest`)
  y, si falla y hay `ANTHROPIC_API_KEY`, Claude de
  respaldo (`ia.ts` → `leerPedidoConIA`). Sin `GEMINI_API_KEY`, solo Claude.
  Plan gratis de Google: lo enviado puede usarse para mejorar sus productos
  (Ruben decidió probarlo igual) y tiene límite por minuto/día (429 →
  "Se pasó el límite gratis de Gemini").
  **Esquema de la IA: sin tipos unión** (`["string","null"]`): la API acepta
  hasta 16 en todo el esquema y con 22 rechazaba TODA lectura con un 400
  (PED-0001/0002, 19/12/2026). Textos = string ("" = no figura), números
  opcionales; `normalizarLectura` los pasa a null. La prueba lo controla.
- **Tipo de archivo** (`detectarTipo` en `material.ts`): primero el
  contenido (PK = zip, %PDF, JPG/PNG/GIF/WEBP, HEIC, .xls viejo), después el
  MIME (`application/zip`, `x-zip-compressed` de Windows, `x-zip`,
  `multipart/x-zip`…) y la extensión; sin tipo y legible = texto. A la IA
  solo van texto, PDF e imágenes jpg/png/gif/webp; lo demás se convierte o
  queda como respaldo con aviso.
- **Errores**: `error_lectura` = mensaje para la persona ("No se pudo
  descomprimir el .zip", "El chat exportado está vacío", "La IA no
  respondió, probá de nuevo", "Falta configurar la clave de la IA"…);
  `error_detalle` = lo técnico (respuesta de la API, archivos), también en
  el log de Vercel (`[pedidos]`). Migración `20261222000010`.
- **Base**: `ventas.guardar_lectura_pedido` (resultado → encabezado y
  renglones, aplica todas las reglas), `guardar_pedido_recibido`,
  `guardar_renglon_recibido`, `baja_renglon_recibido`,
  `aceptar_renglon_recibido` ("Está bien" de un amarillo),
  `guardar_equivalencia_renglon`, `guardar_reparto_cliente`,
  `controlar_pedido_recibido`, `marcar_csv_pedido_recibido`,
  `descartar_pedido_recibido` (motivo), `recuperar_pedido_recibido`,
  `volver_a_leer_pedido`, `error_lectura_pedido`, `cargar_pedido_a_mano`,
  `insumos_terminal()`, `pedido_recibido(id)` (detalle en jsonb), vista
  `pedidos_recibidos_lista`. Internas: `_proponer_codigo`,
  `_validar_renglon_recibido`, `_validar_pedido_recibido`, `_sugerir_clientes`…
  Cualquier cambio en un pedido Controlado lo vuelve a "Para controlar".
- **Cliente** (siempre lo confirma una persona; sin confirmar = rojo):
  `ventas.clientes_identificadores` (teléfono, mail, contacto de WhatsApp,
  CUIT → cliente; se alimenta sola al marcar Controlado, sin los mails de
  NV) → CUIT de la ficha → contactos de Gestión → razón social parecida
  (`_norm_razon` saca S.A., S.R.L., "Sociedad Anónima"…; ej. "Vassalli
  Fabril SA" → Vassalli Fabril, no Comercial) → contacto de WhatsApp que
  nombra la empresa → razón social abreviada del Dragon contra el contacto
  de WhatsApp o el membrete ("IND MET FRANCISCO ARRIOLA E HI" ↔ "Industrias
  Metalúrgicas Francisco Arriola SA", `_abreviatura_coincide`, 0,75) →
  prefijo de códigos aprendido. Se precarga solo con
  puntaje ≥ 0,85 y sin empate.
- **Código del renglón**, en orden: código NV escrito y activo (o artículo
  del Dragon en `public.ventas.articulo`, ej. SITER053) → equivalencias del
  cliente (`ventas.clientes_equivalencias`: `codigo` IM-030324 → 20155G;
  `prefijo` TA16004 → 16004) → prefijo deducido (amarillo, "Guardá la
  regla") → OEM (`produccion.producto_oem`, normalizado) → historial del
  cliente (`public.ventas` + `produccion.pedidos`) + medidas → búsqueda por
  medidas. **El código del cliente es solo una referencia de ese cliente,
  NO es OEM** (decisión de Ruben): "Guardar código del cliente" lo guarda
  como equivalencia del cliente; nunca se escribe `produccion.producto_oem`.
- **Medidas** (siempre que el renglón las trae): largo, carrera y tubo ±5 mm,
  fuerza exacta. Distinto → rojo con las diferencias y los códigos que sí
  coinciden ("Usar 24710"). La persona decide: "Es un cambio pedido" (la
  fuerza pedida va a la observación: "20283: 360N") o "Descripción vieja:
  usar catálogo". Dentro de la tolerancia solo informa.
- **Ver precios** (botón debajo del precio de cada renglón, migración
  `20261223000010`): `ventas.precios_anteriores_renglon(id_renglon)` →
  últimas 3 facturas del cliente de ese código (`public.ventas`; neto =
  (total − IVA) / cantidad, ya con su descuento; notas de crédito afuera),
  últimas 3 cotizaciones enviadas y el precio de su lista. Solo lectura;
  "Usar" copia el precio sin IVA al renglón (cotizaciones y lista; las
  facturas NO tienen "Usar": ya vienen descontadas y el CSV manda el % aparte,
  sería doble descuento). Sin cliente elegido avisa. Cada factura dice
  cuánto quedó abajo de la lista de HOY (`desc_lista`).
- **Cómo le cobramos** (arriba de "Ver precios", migración
  `20261226000010`, `ventas._patron_precio_cliente`): el Dragon no guarda si
  fue lista + descuento o precio fijo; se deduce de la última factura del
  cliente con 2 o más códigos de su lista. Todos con el mismo % abajo de la
  lista de hoy (±1 punto) → "Compra con lista GEN y descuento" (verde);
  cada código con distinto % → "Precio especial por código" (amarillo,
  revisar); un solo código → no alcanza. Factura de más de 2 meses → aviso
  (la lista subió, el % da más alto que el de la ficha). Solo muestra.
- **Precio de lista** (migración `20261225000010`): si el pedido no trae
  precio, `_validar_renglon_recibido` pone el de la lista del cliente
  (`public.clientes.lista_precio` → `dragon_listas_precios.precio_neto`, sin
  IVA y **sin descontar**: el descuento del cliente va en su columna del CSV
  y lo aplica el Dragon). `precio_lista` / `precio_lista_nombre` = lo que puso
  la base: mientras `precio = precio_lista` se recalcula al cambiar cliente
  o código; un precio escrito a mano no se toca. Info "Precio de la lista
  GEN (sin IVA, sin descontar…)"; si el código no está en la lista, amarillo.
- **Cambios de fuerza o terminales NO crean código** (decisión de Ruben): la
  base arma `observacion_auto` ("20155G: 1000N, terminal cárter ROTULA
  PLASTICA CHINA R8x1.25") y se suma lo escrito a mano.
- **Semáforo**: rojo bloquea (código inexistente, medidas, cliente sin
  confirmar, falta cantidad o fecha, OC duplicada sin confirmar, NV +
  PRUEBA ≠ cantidad, es consulta/postventa sin confirmar); amarillo
  (confianza media/baja, sin precio, código deducido, cantidad impar en
  50/50, fecha por "urgente", avisos de la carga) se acepta renglón por
  renglón. "Controlado" exige 0 rojos y deja quién y cuándo.
- **OC duplicada**: el número (sin ceros adelante) en
  `produccion.pedidos.observaciones` del mismo cliente o en otro pedido
  recibido no descartado → rojo "La OC 128803 ya está cargada: pedido NV
  0002-00000665"; se sigue solo tildando la confirmación.
- **Consultas/postventas**: la IA las marca (`tipo_detectado`), no arma
  renglones; la pantalla ofrece "Abrir en el cotizador", Descartar o "Sí es
  un pedido".
- **CSV** (`src/lib/pedidos/csv.ts` arma las líneas; el archivo lo escribe
  `pedidoDragonCsv` del cotizador): un archivo por base,
  `PED-0012-NV.csv` / `PED-0012-PRUEBA.csv`. Reparto por cliente en
  `ventas.clientes_ventas_config` (NV por defecto / PRUEBA / 50/50),
  cambiable en el pedido ("Usar siempre … con este cliente"); 50/50 parte
  cada renglón (impar → amarillo, se elige a mano). Observación única con
  el PED primero: `PED-0012 - OC 005776 - 20155G: 1000N plasticas chinas -
  urgente Cotrab`. **El Dragon acepta 50 caracteres**
  (`configuracion.dragon_obs_max`, migración `20261220000011`): si no entra,
  PED, OC y cambios se cortan con "..." ("PED-0012 - OC 005776 - 20155G:
  1000N plasticas..."), observación general y transporte se sacan, y la
  pantalla avisa cómo quedó. % descuento siempre (el de la
  ficha, editable). Precio el del pedido. Entrega: la de la OC, si no hoy +
  plazo de Configuración.
- **Estados**: Leyendo → Para controlar → Controlado → CSV generado →
  Ingresado (`actualizar_pedidos_recibidos()`, pg_cron
  `ventas-pedidos-recibidos` cada 15 min: "PED-0012" en las observaciones de
  `produccion.pedidos`) / Error de lectura / Descartado (con motivo, se
  puede recuperar). Nunca DELETE.
- **Prueba**: `npm run test:pedidos` (chat, zip, planilla, HEIC, CSV,
  observación y mails; chats y mails inventados: los de clientes no se
  suben, el repo es público).

### Casilla de mail (etapa 2, migración `20261221000010`)

Los pedidos que llegan a `pedidos.resortesnv@gmail.com` (reenviados por el
equipo o escritos por el cliente) entran solos con origen `mail`, ya leídos
y "Para controlar". Validación, control y CSV: lo de arriba, sin cambios.

- **Apps Script** (`scripts/apps-script-pedidos-mail.gs`, con las
  instrucciones arriba): en la cuenta de la casilla, activador cada 5 min.
  Busca `in:inbox -label:Procesado` (sin avisos de Google), y por cada
  mensaje: `iniciar` → sube los adjuntos con las URL firmadas (PUT) →
  `listo`. Bien = etiqueta `Procesado`; mal = `Error` y reintenta; a los 3
  fallos `Error/Revisar a mano` (ya no reintenta; sacarle la etiqueta para
  probar de nuevo). URL y secreto en las Propiedades del script
  (`VENTAS_URL`, `PEDIDOS_SECRET`), nunca en el código. Mensajes de la
  propia casilla se saltean.
- **Endpoints** (`src/app/api/pedidos-recibidos/mail/`, sin sesión:
  `Authorization: Bearer PEDIDOS_MAIL_SECRET`, comparación de tiempo
  constante, 401 si no; `src/lib/pedidos/mail-servidor.ts`). Empresa =
  `PEDIDOS_MAIL_EMPRESA_ID`, si no `DRAGONFISH_EMPRESA_ID`, si no la única
  de Configuración. `iniciar`: datos del mail + lista de adjuntos (sin
  contenido, por el límite de 4,5 MB) → `ventas.mail_iniciar_pedido` crea
  el pedido en **`recibiendo`** y devuelve una URL firmada por adjunto
  (bucket `pedidos-recibidos`, upsert). `listo`: `mail_pedido_listo`
  (Recibiendo → Leyendo), contesta enseguida y la lectura corre con
  `after()` (`maxDuration` 300) → `mail_guardar_lectura` o
  `mail_error_lectura`. Las funciones `mail_*` son **solo service_role**.
- **Un mail entra una sola vez**: `mail_message_id` = cabecera
  Message-ID (si no, `gmail:<id>`), único por empresa. Si llega de nuevo
  devuelve el mismo PED (y si quedó "Recibiendo", deja volver a subir).
- **Adjuntos ignorados** (`src/lib/pedidos/mail.ts`): imágenes de menos de
  5 KB (logos de firma, `image001.jpg`), `.p7s`, `.ics`, `.vcf`,
  `winmail.dat`.
- **Lectura**: una sola para página y mail (`src/lib/pedidos/leer.ts`;
  en la base `ventas._guardar_lectura(empresa, …)`, que usan
  `guardar_lectura_pedido` y `mail_guardar_lectura`). El cuerpo va primero
  como texto ("De / Para / Asunto" + cuerpo con el hilo); los adjuntos como
  archivos. Un archivo que no llegó queda como aviso amarillo. La IA sabe
  que en un hilo largo la OC adjunta manda y que sin OC ni cantidades es
  consulta.
- **Cliente** (además de la etapa 1): remitente directo → su mail como
  pista (agenda de identificadores) y su dominio (`dominios`, solo si no
  es gmail/hotmail/…): `_sugerir_clientes` suma "Mismo dominio de mail"
  (0,8: sugiere, no precarga) contra la agenda y los contactos de Gestión.
  **Reenviado por NV** (`mail_reenviado`: remitente `@resortesnv.com.ar` o
  mail de un usuario de `public.usuarios`): el cliente es el remitente
  original del cuerpo (`De: … [mailto:…]`, `From:`, `El … escribió:`;
  `remitenteOriginal`), y quien reenvió queda como "cargado por" si es
  usuario (si no, "Casilla de pedidos"; `cargado_por` ahora acepta null).
  Ni la casilla (`configuracion.pedidos_mail_casilla`) ni los mails de NV
  o de usuarios van nunca a la agenda del cliente (`controlar_pedido_recibido`).
- **Pantalla**: lista con ícono de mail, asunto y remitente ("de X
  (reenvió Juan)"), búsqueda también por asunto y mail, y aviso arriba si
  hay pedidos "Recibiendo", "Leyendo" o con error hace más de 15 minutos
  (`pedidos_recibidos_lista.trabado`). Control: a la izquierda la pestaña
  "Mail" (encabezado, lo nuevo, el hilo citado plegado, adjuntos) y una
  pestaña por adjunto. Un mail "Leyendo" lo lee el servidor: la pantalla
  espera (refresca cada 8 s) y lo lee ella solo si pasan 5 minutos;
  "Recibiendo" ofrece "Leer con lo que llegó".
- **Variables**: `PEDIDOS_MAIL_SECRET` (la genera Ruben; Vercel y
  Propiedades del script) y opcional `PEDIDOS_MAIL_EMPRESA_ID`.

## Pedido para el Dragon

**Un solo lugar: `src/lib/dragon/pedido.ts`.** `armarPedidoDragon(doc)` (qué
lleva cada línea) + `pedidoDragonCsv(lineas)` (formato del archivo). Cuando
se pase a la API REST del Dragon, se reemplaza solo `pedidoDragonCsv`.
Formato 00PEDIDO: `;`, sin encabezado, CRLF, columnas fecha AAAAMMDD;
cliente; código NV; cantidad; entrega AAAAMMDD; precio con PUNTO; COT-xxxx;
% descuento con punto (siempre, aunque sea 0). **Solo caracteres comunes
(ASCII)**: `textoDragon` (`src/lib/dragon/texto.ts`) saca acentos y símbolos.
**Un archivo por base, y se bajan por separado** (`pedidos/archivos-por-base.tsx`:
un botón para NV y otro para PRUEBA, con los pedidos que lleva cada uno). Antes
se bajaban los dos juntos y el de PRUEBA se perdía o se mezclaba (30/12/2026).
Ojo: el Dragon borra el archivo de la carpeta y lo mueve a otra tanto si
entró como si no. Solo con la cotización
Aprobada; pasa a Pedido generado (se puede volver a bajar).

**El Dragon arma UN pedido por cada combinación cliente + observación**
(probado el 19/12/2026 en la base PRUEBA, pedidos 167 a 170). La base (NV /
PRUEBA) es la que está abierta al importar. Importar dos veces el mismo
archivo duplica los pedidos.

### Para el Dragon (`/pedidos/dragon`, migración `20261224000010`)

Una sola pantalla y **un solo archivo por base** con todo lo que va al
Dragon: pedidos recibidos Controlados y cotizaciones Aprobadas (de clientes
del Dragon, sin pruebas). Menú "Para el Dragon" con contador de listos.

- `ventas.para_dragon()`: filas unificadas con `estado_dragon` = `listo`
  (Controlado / Aprobada), `en_archivo` (CSV generado / Pedido generado),
  `ingresado` (Ingresado / Convertida, últimos 7 días; se ve al día
  siguiente, la exportación del Dragon es a las 6 am) o `bloqueado`
  (prospecto sin vincular, esperando alta de código) con el motivo.
- Se tildan (o "Tildar todos los listos") → confirmación con la fecha de
  entrega de cada cotización → `generarArchivoDragon` (`pedidos/dragon/actions.ts`)
  arma TODO primero (`armarPedidoRecibido` de `lib/pedidos/armar-servidor.ts`
  = `armarArchivosPedido`, y `armarPedidoDragon`); si algo falla no se marca
  nada. Sale `DRAGON-AAAAMMDD-HHMM-NV.csv` y, si hay, `…-PRUEBA.csv` (un
  50/50 va en los dos).
- `ventas.registrar_archivo_dragon(p)` marca con las funciones de siempre
  (`marcar_csv_pedido_recibido`, `marcar_pedido_generado`) y guarda
  `ventas.archivos_dragon` (contenido, base, quién, cuándo, lote) y
  `ventas.archivos_dragon_items` (qué PED / COT llevó cada archivo).
  Historial con "Bajar" (`archivos_dragon_lista`, el archivo tal cual salió).
- Contra duplicados: lo que está "En archivo" se puede volver a tildar, pero
  la confirmación avisa en rojo ("Sí, generar igual"). Aviso arriba si algo
  está "En archivo" hace más de 2 días y no aparece en el Dragon.
- En la cotización el botón es "Ver en Pedidos (para el Dragon)" (ya no baja
  su CSV). El pedido recibido conserva "CSV solo de este pedido".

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
- [x] 20261220000010 · Pedidos recibidos: lectura con IA, validación con semáforo, control y CSV NV/PRUEBA (aplicada 19/12/2026)
- [x] 20261220000011 · Observación del Dragon: máximo 50 caracteres (aplicada 19/12/2026)
- [x] 20261221000010 · Pedidos recibidos por mail: casilla de pedidos, estado Recibiendo, funciones mail_* (aplicada 19/12/2026)
- [x] 20261222000010 · Pedidos recibidos: error_detalle, razón social abreviada (aplicada 19/12/2026)
- [x] 20261223000010 · Pedidos recibidos: "Ver precios" por renglón (aplicada 19/12/2026)
- [x] 20261224000010 · Para el Dragon: un archivo por base con pedidos y cotizaciones, historial de archivos (aplicada 19/12/2026)
- [x] 20261225000010 · Pedidos recibidos: precio de la lista del cliente cuando el pedido no lo trae (aplicada 20/12/2026)
- [x] 20261226000010 · "Ver precios": cómo le cobramos (lista + descuento o precio especial) y % contra la lista (aplicada 20/12/2026)
- [x] 20261228000010 · Observaciones de los renglones en el PDF: marca `observaciones_en_pdf` en la copia congelada (aplicada 28/12/2026)
- [x] 20261230000010 · Clientes que no son del Dragon ("P"): no salen en el CSV, búsqueda y sugerencias, cambiar cliente con CSV generado (aplicada 30/12/2026)
- [x] 20261230000011 · Precio final con IVA: aviso de precio en la base equivocada, texto del PDF (aplicada 30/12/2026)
- [ ] Pedido por API REST del Dragon (reemplaza el CSV)
