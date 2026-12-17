/* eslint-disable @next/next/no-img-element */
import { partes, type Instructivo, type Rico } from "@/lib/resortes/textos";
import type { HojaPreguntas, Pregunta } from "@/lib/resortes/preguntas";
import { PALETA_PAPEL } from "@/lib/resortes/dibujo";
import { DibujoSvg } from "./dibujo-svg";

/**
 * Vista en pantalla de las hojas para el cliente (instructivo y hoja de
 * medidas). Es el mismo contenido que el PDF (lib/pdf/instructivo-pdf.tsx y
 * medidas-pdf.tsx), sobre papel blanco.
 */

export function Texto({ t }: { t: Rico }) {
  return (
    <>
      {partes(t).map((p, i) => (p.negrita ? <b key={i}>{p.texto}</b> : <span key={i}>{p.texto}</span>))}
    </>
  );
}

function Papel({ titulo, resumen, children }: { titulo: string; resumen: Rico; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-[860px] overflow-hidden rounded-md border border-hud-line bg-white text-[15px] leading-relaxed text-[#121411]">
      <div className="h-1.5 bg-[#92C842]" />
      <header className="px-6 pt-5 pb-4 sm:px-10">
        <div className="flex items-center gap-3">
          <img src="/nv-isotipo.png" alt="" className="size-10" />
          <img src="/nv-logotipo-negro.png" alt="NV Resortes" className="h-5 w-auto" />
        </div>
        <h2 className="mt-4 text-3xl font-extrabold italic leading-tight">{titulo}</h2>
        <p className="mt-2">
          <Texto t={resumen} />
        </p>
      </header>
      <div className="space-y-6 px-6 pb-8 sm:px-10">{children}</div>
    </div>
  );
}

function Seccion({ titulo, children, aviso }: { titulo: string; children: React.ReactNode; aviso?: boolean }) {
  return (
    <section className={aviso ? "rounded-md border-2 border-[#121411] bg-[#fff3ea] p-4" : ""}>
      <h3 className="mb-2 text-xl font-bold">{titulo}</h3>
      {children}
    </section>
  );
}

const P = ({ t }: { t: Rico }) => (
  <p className="mb-2 max-w-[68ch]">
    <Texto t={t} />
  </p>
);

function Numero({ n }: { n: number | string }) {
  // "6.1" va en una pastilla un poco más ancha que el círculo.
  const largo = String(n).includes(".");
  return (
    <span
      className={`flex h-8 ${largo ? "w-11 text-sm" : "w-8 text-base"} shrink-0 items-center justify-center rounded-full border-2 border-[#121411] bg-[#92C842] font-bold`}
    >
      {n}
    </span>
  );
}

export function HojaInstructivo({ ins }: { ins: Instructivo }) {
  return (
    <Papel titulo={ins.encabezado.titulo} resumen={ins.encabezado.resumen}>
      <Seccion titulo="Qué es y qué hace">
        <div className="grid items-center gap-4 sm:grid-cols-2">
          <div>
            {ins.queEs.parrafos.map((p, i) => (
              <P key={i} t={p} />
            ))}
          </div>
          <DibujoSvg dibujo={ins.queEs.figura} paleta={PALETA_PAPEL} />
        </div>
      </Seccion>
      <Seccion titulo="Antes de empezar, por tu seguridad" aviso>
        <ul className="list-disc space-y-1 pl-5">
          {ins.avisos.map((a, i) => (
            <li key={i}>
              <Texto t={a} />
            </li>
          ))}
        </ul>
      </Seccion>
      <Seccion titulo="Qué vas a necesitar">
        {ins.necesita.map((p, i) => (
          <P key={i} t={p} />
        ))}
      </Seccion>
      <Seccion titulo="Paso a paso">
        <ol className="space-y-0">
          {ins.pasos.map((p, i) => (
            <li key={i} className="flex gap-3 border-t border-[#d7dbd2] py-3">
              <Numero n={i + 1} />
              <div className={`min-w-0 flex-1 ${p.figura ? "grid items-center gap-4 sm:grid-cols-2" : ""}`}>
                <div>
                  <h4 className="mb-1 text-lg font-bold">{p.titulo}</h4>
                  {p.parrafos.map((t, j) => (
                    <P key={j} t={t} />
                  ))}
                </div>
                {p.figura && (
                  <figure>
                    <DibujoSvg dibujo={p.figura} paleta={PALETA_PAPEL} />
                    {p.pie && <figcaption className="text-center text-sm font-semibold">{p.pie}</figcaption>}
                  </figure>
                )}
              </div>
            </li>
          ))}
        </ol>
      </Seccion>
      <Seccion titulo="Cómo tiene que funcionar">
        {ins.funciona.map((p, i) => (
          <P key={i} t={p} />
        ))}
      </Seccion>
      <Seccion titulo="Si algo no anda bien">
        <dl>
          {ins.problemas.map((x, i) => (
            <div key={i} className="mb-2">
              <dt className="font-bold">{x.t}</dt>
              <dd className="max-w-[68ch]">
                <Texto t={x.d} />
              </dd>
            </div>
          ))}
        </dl>
      </Seccion>
      <Seccion titulo="Cuidados">
        {ins.cuidados.map((p, i) => (
          <P key={i} t={p} />
        ))}
      </Seccion>
      <footer className="border-t border-[#d7dbd2] pt-3 text-sm">
        {ins.pie.map((p, i) => (
          <P key={i} t={p} />
        ))}
      </footer>
    </Papel>
  );
}

function PreguntaVista({ p, sub }: { p: Pregunta; sub?: boolean }) {
  return (
    <li className={`flex gap-3 border-t border-[#d7dbd2] py-3 ${sub ? "ml-6 sm:ml-11" : ""}`}>
      <Numero n={p.n} />
      <div className="grid min-w-0 flex-1 items-center gap-4 sm:grid-cols-2">
        <div>
          <h4 className="mb-1 text-lg font-bold">{p.titulo}</h4>
          {p.parrafos.map((t, j) => (
            <P key={j} t={t} />
          ))}
          {p.aclaracion && (
            <p className="mb-2 text-sm text-[#555b52]">
              <Texto t={p.aclaracion} />
            </p>
          )}
          <p className="font-bold">{p.respuesta}</p>
        </div>
        <DibujoSvg dibujo={p.figura} paleta={PALETA_PAPEL} />
      </div>
    </li>
  );
}

export function HojaPreguntasVista({ hoja }: { hoja: HojaPreguntas }) {
  const seis = hoja.sinPeso;
  return (
    <Papel titulo={hoja.titulo} resumen={hoja.resumen}>
      <Seccion titulo={hoja.medir.titulo}>
        <P t={hoja.medir.intro} />
        <ol>
          {hoja.medir.preguntas.map((p) => (
            <PreguntaVista key={p.n} p={p} />
          ))}
          <li className="flex gap-3 border-t border-[#d7dbd2] py-3">
            <Numero n={seis.n} />
            <div className="min-w-0 flex-1">
              <h4 className="mb-1 text-lg font-bold">{seis.titulo}</h4>
              <P t={seis.intro} />
            </div>
          </li>
          {seis.preguntas.map((p) => (
            <PreguntaVista key={p.n} p={p} sub />
          ))}
        </ol>
      </Seccion>
      <section className="border-t border-[#d7dbd2] pt-3">
        <h3 className="mb-2 text-xl font-bold">{hoja.fotos.titulo}</h3>
        {hoja.fotos.parrafos.map((p, i) => (
          <P key={i} t={p} />
        ))}
        <div className="mt-2 grid gap-4 sm:grid-cols-2">
          {hoja.fotos.figuras.map((f, i) => (
            <DibujoSvg key={i} dibujo={f} paleta={PALETA_PAPEL} />
          ))}
        </div>
      </section>
      <footer className="border-t border-[#d7dbd2] pt-3 text-sm">
        {hoja.pie.map((p, i) => (
          <P key={i} t={p} />
        ))}
      </footer>
    </Papel>
  );
}
