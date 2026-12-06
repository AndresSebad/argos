"use client";

import { type CSSProperties, useState } from "react";

import { type AlertaComuna, colorCentral, hace, type IncidenteVista, resumenPatrullas } from "@/argos/adaptadores";
import { type ErrorArgos, liberarUnidad } from "@/argos/api";
import { useAhora } from "@/argos/estado";
import type { MovilPublico, ReporteSosafe, Tablero } from "@/argos/tipos";
import { nombreUnidad, siglaUnidad } from "@/argos/unidades";

import { Icono } from "./icono";
import type { Foco } from "./mapa";

import "./panel-ciudad.css";

interface Props {
  tablero: Tablero | null;
  errorTablero: ErrorArgos | undefined;
  incidentes: IncidenteVista[];
  alertas: AlertaComuna[];
  errorCiudad: ErrorArgos | undefined;
  reportes: ReporteSosafe[];
  /** La D1 de SoSafe no respondió: se dice en su bloque; el resto de la ciudad sigue. */
  errorSosafe?: ErrorArgos;
  verSosafe: boolean;
  /** Incidentes recién llegados por una llamada: la fila entra iluminada. */
  recientes?: ReadonlySet<string>;
  alAbrirCaso: (id: string) => void;
  alEnfocar: (foco: Foco) => void;
  /** Tras liberar una unidad: refrescar el tablero. */
  alLiberar?: () => void;
}

const RANGO = { critica: 0, alta: 1, media: 2, baja: 3 } as const;

export function PanelCiudad(p: Props) {
  const ahora = useAhora();
  // En escena de un caso cerrado no es «en misión»: espera que su central la libere.
  const moviles = p.tablero?.moviles ?? [];
  const patrullas = resumenPatrullas(moviles.filter((m) => !m.en_escena));
  const porCentral = resumenPatrullas(moviles).por_central.map((c) => ({
    ...c,
    con_mision: patrullas.por_central.find((x) => x.central === c.central)?.con_mision ?? 0,
  }));
  const enEscena = moviles.filter((m) => m.en_escena).length;
  // En curso arriba; los cerrados (atrapado o escapó) van aparte, para que «En curso» no los cuente.
  const enCurso = p.incidentes.filter((i) => i.estado !== "cerrado");
  const cerrados = p.incidentes.filter((i) => i.estado === "cerrado");
  const enVeto = enCurso.reduce((n, i) => n + i.pendientes, 0);
  const fila = (i: IncidenteVista) => {
    const cerrado = i.estado === "cerrado";
    const detalle = cerrado
      ? [i.comuna, i.resultado === "atrapado" ? "atrapado" : "escapó"]
      : [i.comuna, i.arma ? "con arma" : "", i.pendientes > 0 ? `${i.pendientes} en veto` : i.estado === "en_atencion" ? "unidades en camino" : "sin unidad aún"];
    return (
      <li key={i.id} className={p.recientes?.has(i.id) ? "entrante" : undefined}>
        <button type="button" className={`fila${cerrado ? " cerrado" : ""}`} onClick={() => p.alAbrirCaso(i.id)}>
          <span className={`punto ${cerrado ? "apagado" : i.nivel}`} />
          <span className="tipo">
            {i.llamadas > 0 ? <Icono nombre="llamada" /> : null}
            {i.tipo === "Incidente en curso" && cerrado ? "Avistamiento" : i.tipo}
          </span>
          <span className="detalle">{detalle.filter(Boolean).join(" · ")}</span>
          <span className="cuando">{hace(i.desde, ahora)}</span>
        </button>
      </li>
    );
  };
  const reportes = [...p.reportes]
    .sort((a, b) => RANGO[a.gravedad] - RANGO[b.gravedad] || Date.parse(b.reportado_en) - Date.parse(a.reportado_en))
    .slice(0, 6);

  return (
    <>
      <header className="cabeza-panel">
        <Icono nombre="escudo" className="bloque-icono" />
        <div className="titulos">
          <h1 className="pregunta">¿Qué pasa ahora en la ciudad?</h1>
          <p className="ficha">Las Condes, Vitacura, Lo Barnechea y Providencia</p>
        </div>
      </header>

      {p.errorTablero ? (
        <p className="aviso" role="alert">
          {p.errorTablero.message} {p.tablero ? "Muestro el último tablero que llegó." : "Reintento cada 5 s."}
        </p>
      ) : null}

      <dl className="contadores">
        <div className="contador">
          <dt>En curso</dt>
          <dd>{enCurso.length}</dd>
        </div>
        <div className={`contador${enVeto > 0 ? " alerta" : ""}`}>
          <dt>En veto</dt>
          <dd>{enVeto}</dd>
        </div>
        <div className="contador">
          <dt>En misión</dt>
          <dd>
            {patrullas.con_mision}
            <small>/{moviles.length}</small>
          </dd>
        </div>
        <div className="contador">
          <dt>Cerrados</dt>
          <dd>{cerrados.length}</dd>
        </div>
      </dl>

      <section className="bloque">
        <h2>
          En curso <Cuenta n={enCurso.length} />
        </h2>
        {enCurso.length === 0 ? (
          <p className="vacio">
            {p.tablero ? "Sin casos en curso. Una llamada a la central abre uno." : p.errorTablero ? "Sin datos del orquestador." : "Cargando…"}
          </p>
        ) : (
          <ol className="filas">{enCurso.map(fila)}</ol>
        )}
      </section>

      {cerrados.length > 0 ? (
        <section className="bloque">
          <h2>
            Cerrados <Cuenta n={cerrados.length} />
          </h2>
          <ol className="filas">{cerrados.map(fila)}</ol>
        </section>
      ) : null}

      <section className="bloque">
        <h2>
          Patrullas <Cuenta n={moviles.length} />
          <span className="derecha">
            {[patrullas.con_mision ? `${patrullas.con_mision} en misión` : "", patrullas.en_ronda ? `${patrullas.en_ronda} en ronda` : "", enEscena ? `${enEscena} en escena` : ""]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </h2>
        <ul className="filas">
          {porCentral.map((c) => (
            <li key={c.central}>
              <div className="fila">
                <span className="muestra-central" style={{ "--fuerza": c.color } as CSSProperties} />
                <span className="tipo">{c.nombre}</span>
                <span className="cuando">
                  {c.total}
                  {c.con_mision ? ` · ${c.con_mision} en misión` : ""}
                </span>
              </div>
            </li>
          ))}
        </ul>
        <EnEscena moviles={moviles} alLiberar={p.alLiberar} />
      </section>

      {p.alertas.length > 0 || p.errorCiudad ? (
        <section className="bloque">
          <h2>
            Alertas por comuna <Cuenta n={p.alertas.length} />
          </h2>
          {p.errorCiudad ? <p className="vacio">Vigías comunales no disponibles ahora.</p> : null}
          <ol className="filas">
            {p.alertas.slice(0, 5).map((a) => (
              <li key={a.id}>
                <div className="fila doble alerta">
                  <span className="tipo">{a.comuna}</span>
                  <span className="detalle">{a.texto}</span>
                  <span className="cuando">{hace(a.emitida_en, ahora)}</span>
                  {a.opinion ? <span className="explicacion">{a.opinion}</span> : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {p.reportes.length > 0 || p.errorSosafe ? (
        <section className="bloque">
          <h2>
            Reportes SoSafe <Cuenta n={p.reportes.length} />
            <span className="derecha">sin verificar · 48 h</span>
          </h2>
          {p.errorSosafe ? <p className="vacio">SoSafe no disponible ahora.</p> : null}
          <ol className="filas">
            {reportes.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="fila"
                  onClick={() =>
                    p.alEnfocar({ id: `${r.id}-${Date.now()}`, lng: r.lng, lat: r.lat, titulo: r.tipo, detalle: `${r.texto || "Sin texto"} · SoSafe, sin verificar` })
                  }
                  title={r.texto}
                >
                  <span className="tipo">
                    <Icono nombre="app" className={`icono gravedad-${r.gravedad}`} />
                    {r.tipo}
                  </span>
                  <span className="detalle">{r.texto}</span>
                  <span className="cuando">{hace(r.reportado_en, ahora)}</span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <p className="fuente">Fuentes: Argos · SoSafe, reportes de vecinos sin verificar · vigías comunales. Mapa © Mapbox © OpenStreetMap.</p>
    </>
  );
}

/** Cifra del título; un cero no se muestra. */
function Cuenta({ n }: { n: number }) {
  return n > 0 ? <span className="cuenta">{n}</span> : null;
}

/**
 * La unidad que atrapó el auto queda en la escena hasta que su central la libera (#42). Aquí el
 * operador la devuelve a su ronda con un clic; nada la mueve solo.
 */
function EnEscena(p: { moviles: readonly MovilPublico[]; alLiberar?: () => void }) {
  const [enviando, setEnviando] = useState<string | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const enEscena = p.moviles.filter((m) => m.en_escena);
  if (enEscena.length === 0) return null;
  const liberar = async (m: MovilPublico) => {
    setEnviando(m.id);
    setFallo(null);
    try {
      await liberarUnidad(m.central, m.id);
      p.alLiberar?.();
    } catch (e) {
      setFallo(e instanceof Error ? e.message : "No se pudo liberar la unidad.");
    } finally {
      setEnviando(null);
    }
  };
  return (
    <>
      <ul className="filas en-escena">
        {enEscena.map((m) => (
          <li key={m.id}>
            <div className="fila">
              <span className="sigla" title={nombreUnidad(m.id)} style={{ "--fuerza": colorCentral(m.central) } as CSSProperties}>
                {siglaUnidad(m.id)}
              </span>
              <span className="detalle escena">en la escena</span>
              <button type="button" className="accion" disabled={enviando !== null} onClick={() => void liberar(m)}>
                {enviando === m.id ? "Liberando…" : "Volver a ronda"}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {fallo ? (
        <p className="aviso" role="alert">
          {fallo}
        </p>
      ) : null}
    </>
  );
}
