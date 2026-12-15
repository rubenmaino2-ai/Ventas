/**
 * Texto del instructivo para el cliente: el mismo texto y los mismos pasos
 * de tutorial() del prototipo (motor.js), armado como datos para que lo
 * muestren igual la pantalla (vista previa) y el PDF.
 *
 * Los textos usan **negrita** (único formato). Los datos de contacto del pie
 * salen de Configuración.
 */
import { cm, estado, n0, rangoB, seSostiene, tipoTerm, type Entrada, type Solucion } from "./motor";
import { PARTES_RESORTE, dibujo, type Dibujo } from "./dibujo";

/** Párrafo con **negritas**. */
export type Rico = string;

export type Paso = { titulo: string; parrafos: Rico[]; figura?: Dibujo; pie?: string };

export type Contacto = { whatsapp: string; email: string; web: string };

export type Instructivo = {
  encabezado: { titulo: string; resumen: Rico };
  queEs: { parrafos: Rico[]; figura: Dibujo };
  avisos: Rico[];
  necesita: Rico[];
  pasos: Paso[];
  funciona: Rico[];
  problemas: { t: string; d: Rico }[];
  cuidados: Rico[];
  pie: Rico[];
};

/** Partes de un texto con **negritas**. */
export function partes(t: Rico): { texto: string; negrita: boolean }[] {
  return t
    .split("**")
    .map((texto, i) => ({ texto, negrita: i % 2 === 1 }))
    .filter((p) => p.texto);
}

const limpio = (t: string) => t.replace(/\*/g, "");

export function instructivo(q: Entrada, s: Solucion, ref: string, contacto: Contacto): Instructivo {
  const ce = estado(q, s, q.a0),
    vB = ce.B[1] <= ce.A[1],
    kg = n0(s.f / 9.81),
    dos = s.n > 1,
    P = q.forma === "porton";
  const term = s.tc ? [tipoTerm(s.tc), tipoTerm(s.tv)] : ["", ""],
    rb = rangoB(q, s),
    sost = seSostiene(q, s),
    cae = s.abre > 60;
  const enc = term.includes("rotula")
    ? "**Si termina en rótula** (una bolita que entra en un casquillo): atornillá la bolita en el soporte. Si el casquillo trae un clip de alambre, aflojalo un poco con un destornillador chico, presioná hasta que encastre y volvé a cerrar el clip."
    : "";
  const oj = term.includes("ojal")
    ? "**Si termina en ojal** (un aro): pasá el perno por el aro y cerralo con arandela y tuerca autofrenante. Tiene que quedar firme pero girar libre: no la aprietes a fondo contra el aro."
    : "";
  const pts = [enc, oj].filter(Boolean);
  if (!pts.length)
    pts.push(
      "Si termina en rótula (bolita y casquillo), presioná hasta que encastre. Si termina en ojal (aro), pasá el perno y poné tuerca autofrenante, sin apretar el aro: tiene que poder girar."
    );
  const fijo = P ? "el marco o lateral" : "el lateral del cajón",
    margen =
      rb[1] - rb[0] >= 10
        ? `Lo ideal son ${cm(-s.y)} cm. Funciona entre ${cm(rb[0])} y ${cm(rb[1])} cm: fuera de eso no.`
        : `Respetá esos ${cm(-s.y)} cm: acá medio centímetro se nota.`;

  const pasos: Paso[] = [
    {
      titulo: "Abrí la tapa y apuntalala",
      parrafos: ["Llevala hasta la posición en la que querés que quede abierta. Poné el puntal y comprobá que no se mueve."],
    },
    {
      titulo: "Colocá el punto A, en la tapa",
      parrafos: [
        `Medí **${cm(s.a)} cm** desde el **centro del eje de la bisagra**, a lo largo de la tapa, y atornillá ahí el soporte.`,
        ...(q.e > 0 ? [`El centro del encastre tiene que quedar separado unos ${cm(q.e)} cm de la tapa, del lado de adentro.`] : []),
      ],
    },
    {
      titulo: "Enganchá el resorte en A",
      parrafos: [
        `Enganchá ${vB ? "el **tubo** (la parte gruesa)" : "la **varilla**"} en A y dejá ${vB ? "la **varilla**" : "el **tubo**"} libre. Así, ${
          s.acostado ? "con la tapa abierta" : "con la tapa cerrada"
        }, la varilla queda hacia abajo: el aceite de adentro lubrica el sello y el resorte dura más.`,
        ...pts,
      ],
    },
    {
      titulo: "Marcá el punto B con el resorte puesto",
      parrafos: [
        `Dibujá en ${fijo} una **línea horizontal a ${cm(-s.y)} cm** hacia abajo del centro de la bisagra.`,
        `Con el resorte **estirado, sin apretarlo**, movelo hasta que el centro del terminal libre toque la línea. **Ahí va B.** Tiene que quedar a unos ${n0(
          Math.abs(s.x) / 10
        )} cm de la bisagra, medidos en horizontal.`,
        margen,
      ],
      figura: dibujo(q, s, { ang: q.a1, cotas: true, arco: true, zoom: true, w: 480, h: 440 }),
    },
    {
      titulo: "Comprobá que cierre, antes de agujerear B",
      parrafos: [
        "Sacá el resorte de A. Entre dos personas, bajá la tapa y medí en línea recta de A a B.",
        `Tiene que dar unos **${cm(ce.L)} cm** y **nunca menos de ${cm(s.l - s.s)} cm**. Si da menos, el resorte hace tope y la tapa no cierra: revisá las medidas y no agujerees.`,
        "Volvé a abrirla y apuntalala.",
      ],
      figura: dibujo(q, s, { ang: q.a0, dist: true, sola: true, zoom: true, w: 420, h: 260 }),
      pie: "Tapa cerrada",
    },
    {
      titulo: "Colocá el soporte B",
      parrafos: [
        "Agujereá y atornillalo. El resorte tiene que quedar **derecho visto de frente**, en el mismo plano en que se mueve la tapa, sin torcerse hacia un costado.",
        ...(dos ? ["Repetí lo mismo del otro lado, a las mismas medidas."] : []),
      ],
    },
    {
      titulo: "Enganchá el resorte en los dos puntos",
      parrafos: [
        `Con la tapa abierta entra estirado, sin hacer fuerza. **No intentes comprimirlo con las manos: empuja como ${kg} kg.** Si falta un poquito, mové apenas la tapa entre dos personas hasta que coincida.`,
        ...(dos ? ["Enganchá los dos resortes antes de sacar el puntal."] : []),
      ],
    },
    ...(q.a1 >= 80
      ? [
          {
            titulo: "Poné un tope",
            parrafos: [
              "Con la tapa vertical el resorte sigue empujando. Colocá un tope firme o una cadena que la frene en la posición abierta, para que no se pase hacia atrás ni fuerce las bisagras.",
            ],
          },
        ]
      : []),
    {
      titulo: "Probá despacio",
      parrafos: [
        "Sacá el puntal sosteniendo la tapa con la mano. Bajala muy despacio la primera vez y mirá que nada roce.",
        ...(cae
          ? [`**No la sueltes al final:** cuando faltan unos ${sost}° para cerrar, el resorte deja de frenarla. Acompañala hasta abajo.`]
          : []),
        "Si antes de cerrar se pone dura de golpe, **pará y no la fuerces**: el resorte llegó a su tope y hay que revisar las medidas.",
        "Abrí y cerrá cinco veces y volvé a ajustar los tornillos.",
      ],
    },
  ];

  const arranque =
    ce.Mr > ce.Mp * 1.02 && q.a0 > -80
      ? "Al destrabarla, la tapa sube sola: necesita una traba para quedar cerrada, y conviene acompañarla con la mano."
      : cae
        ? `Al principio la levantás vos, haciendo unos ${n0(s.abre / 9.81)} kg en el borde. Desde los ${sost}° de apertura se sostiene sola.`
        : "Levantás un poco con la mano y después sigue sola.";

  return {
    encabezado: {
      titulo: "Cómo colocar tu resorte a gas",
      resumen: `${ref ? `Para: **${limpio(ref)}**. ` : ""}${s.cod ? `Resorte **NV ${limpio(s.cod)}**` : "Resorte **a medida**"}, ${
        s.n === 1 ? "1 unidad" : s.n + " unidades"
      }, ${n0(s.f)} N cada una (empuja como ${kg} kg).`,
    },
    queEs: {
      parrafos: [
        "Es un tubo cerrado con gas a presión y una varilla que entra y sale. **Siempre está empujando para estirarse.** Eso es lo que ayuda a levantar la tapa y la sostiene abierta.",
        "Viene estirado y con la mano casi no se puede apretar. Es normal, no está trabado.",
      ],
      figura: PARTES_RESORTE,
    },
    avisos: [
      "**Sostené la tapa** con un puntal firme o con otra persona durante todo el trabajo. Sin los resortes conectados se puede caer.",
      "**Nunca abras, perfores, cortes, sueldes ni calientes el resorte.** Tiene gas a alta presión aunque sea viejo o no empuje.",
      "No pongas las manos entre la tapa y el marco, ni la cara delante del resorte.",
      ...(cae
        ? [`**Cuidado con los dedos al cerrar:** en los últimos ${sost}° el resorte no frena la tapa y baja con casi todo su peso.`]
        : []),
      "Usá anteojos de seguridad y alejá a los chicos.",
    ],
    necesita: [
      `Cinta métrica, lápiz, nivel, agujereadora con mechas, llaves, destornillador chico, un puntal para la tapa, ${
        s.n * 2
      } soportes con sus tornillos y otra persona que te ayude.`,
      "Los soportes tienen que ir en una parte **firme** (caño, refuerzo o madera maciza). En chapa fina o aglomerado poné un refuerzo del otro lado.",
    ],
    pasos,
    funciona: [
      `${arranque} Abierta, se queda quieta. Para cerrarla hay que hacer unos ${n0(Math.max(1, s.cierra / 9.81))} kg de fuerza en el borde, en el punto más duro.`,
      "Con frío empuja un poco menos. Con mucho calor empuja más: a 60 °C, cerca de un 14%, y cuesta más cerrarla.",
    ],
    problemas: [
      {
        t: "La tapa no se queda abierta",
        d: "Revisá las medidas de A y de la línea de B, y pesá la tapa: puede pesar más de lo que nos pasaste.",
      },
      {
        t: "Cuesta mucho cerrarla",
        d: "Compará las medidas de A y B con las de esta hoja. Si están bien, consultanos: puede ir con menos carga.",
      },
      { t: "No cierra del todo", d: "No la fuerces. La distancia entre A y B con la tapa cerrada quedó corta." },
      {
        t: "La tapa se tuerce",
        d: dos
          ? "Los dos lados no están a la misma medida, o un resorte está vencido. Se cambian siempre de a pares."
          : "Con un solo resorte puede pasar en tapas anchas. Consultanos para poner dos.",
      },
      { t: "Tiene aceite en la varilla", d: "Una película muy fina es normal. Si gotea, hay que cambiarlo." },
    ],
    cuidados: [
      "No pintes, rayes, engrases ni agarres la varilla con pinza: una marca rompe el sello. Limpiala con un trapo seco. No cuelgues peso extra de la tapa. Cuando el resorte se venza, no lo tires al fuego ni lo desarmes: consultanos cómo descartarlo.",
    ],
    pie: [
      "**¿Dudas? Mandanos una foto antes de agujerear.**",
      `WhatsApp ${contacto.whatsapp} · ${contacto.email} · ${contacto.web}`,
      "Las medidas valen para la tapa y los datos informados. Si cambia el peso o el tamaño, hay que calcular de nuevo.",
    ],
  };
}

/** Lo que dice el mensaje de WhatsApp del instructivo. `link` null = se comparte el archivo. */
export function mensajeInstructivo(nombre: string, s: { n: number; cod: string | null }, link?: string | null): string {
  const n = nombre.trim();
  return `Hola${n ? " " + n : ""}, ¿cómo estás? Te enviamos el instructivo para colocar ${s.n === 1 ? "el resorte" : "los resortes"} a gas${
    s.cod ? " NV " + s.cod : ""
  } en tu tapa, con todas las medidas.\n${link ? `Podés verlo y descargarlo acá: ${link}\n` : ""}Ante cualquier duda, mandanos una foto antes de agujerear. ¡Muchas gracias!`;
}

/** Mensaje corto con la hoja de medidas (sin la lista de preguntas). */
export function mensajePreguntas(link?: string | null): string {
  return `Hola, ¿cómo estás? Para calcular el resorte a gas de tu tapa necesitamos unas medidas. Te enviamos una hoja con dibujos que muestra cómo tomarlas.\n${
    link ? `Podés verla y descargarla acá: ${link}\n` : ""
  }Contestanos por este chat con el número de cada pregunta. ¡Muchas gracias!`;
}
