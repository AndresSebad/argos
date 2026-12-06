"use client";

import { type CSSProperties, type ReactNode, useState } from "react";
import useSWR from "swr";

import {
  type AlertaComuna,
  ESTADO_UNIDAD_TEXTO,
  hace,
  hora,
  type IncidenteVista,
  NIVELES,
  resumenPatrullas,
} from "@/argos/adaptadores";
import { type ErrorArgos, liberarUnidad } from "@/argos/api";
import { useAhora } from "@/argos/estado";
import type { MovilPublico, ReporteSosafe, Tablero } from "@/argos/tipos";
import { nombreUnidad, siglaUnidad } from "@/argos/unidades";

import { Icono } from "./icono";
import type { Foco } from "./mapa";
import { COMUNAS_CIUDAD, DIAS_PRENSA, leerFuentesCiudad } from "./panel-fuentes";

import "./panel-ciudad.css";

interface Props {
  tablero: Tablero | null;
  errorTablero: ErrorArgos | undefined;
  incidentes: IncidenteVista[];
  alertas: AlertaComuna[];
  errorCiudad: ErrorArgos | undefined;
  reportes: ReporteSosafe[];
  errorSosafe?: ErrorArgos;
  verSosafe: boolean;
  recientes?: ReadonlySet<string>;
  alAbrirCaso: (id: string) => void;
  alEnfocar: (foco: Foco) => void;
  alLiberar?: () => void;
}

function porGravedad(a: Pick<ReporteSosafe, "gravedad" | "reportado_en">, b: typeof a) {
  return NIVELES.indexOf(a.gravedad) - NIVELES.indexOf(b.gravedad) || Date.parse(b.reportado_en) - Date.parse(a.reportado_en);
}

export function PanelCiudad(p: Props) {
  const ahora = useAhora();
  const fuentes = useSWR("mcp:mostrar_incidentes", leerFuentesCiudad, { refreshInterval: 60_000, revalidateOnFocus: false });
  const moviles = p.tablero?.moviles ?? [];
  const patrullas = resumenPatrullas(moviles.filter((m) => !m.en_escena));
  const enEscena = moviles.filter((m) => m.en_escena).length;
  const enCurso = p.incidentes.filter((i) => i.estado !== "cerrado");
  const cerrados = p.incidentes.filter((i) => i.estado === "cerrado");
  const enVeto = enCurso.reduce((n, i) => n + i.pendientes, 0);
  const llamadasDelTablero = new Set(p.tablero?.incidentes.flatMap((i) => i.llamadas));
  const llamadas = fuentes.data?.llamadas.filter((l) => !llamadasDelTablero.has(l.id)).sort(porGravedad) ?? [];
  const prensa = [...(fuentes.data?.prensa ?? [])].sort(porGravedad);
  const reportes = [...p.reportes].sort(porGravedad);

  const filaCaso = (i: IncidenteVista) => {
    const cerrado = i.estado === "cerrado";
    const puedeEnfocar = i.lng !== null && i.lat !== null;
    const tipo = i.tipo === "Incidente en curso" ? "Avistamiento" : i.tipo;
    const unidadEnEscena = p.tablero?.incidentes.find((inc) => inc.id === i.id)?.en_escena[0];
    const resultado = i.resultado === "atrapado" ? `atrapado${unidadEnEscena ? ` por ${siglaUnidad(unidadEnEscena)}` : ""}` : "escapó";
    const estado = i.pendientes > 0 ? `${i.pendientes} en veto` : i.estado === "en_atencion" ? "en atención" : "sin unidad aún";
    const detalle = [i.comuna, cerrado ? resultado : [i.arma ? "con arma" : "", estado].filter(Boolean).join(" · ")].join(" · ");
    const enfocar = () => {
      if (i.lng === null || i.lat === null) return p.alAbrirCaso(i.id);
      p.alEnfocar({ id: i.id, lng: i.lng, lat: i.lat, titulo: tipo, detalle, zoom: 14 });
    };

    return (
      <li key={i.id} className={p.recientes?.has(i.id) ? "entrante" : undefined}>
        <div className="fila-con-accion">
          <button type="button" className={`fila doble${cerrado ? " cerrado" : ""}`} onClick={enfocar} title={detalle}>
            <span className={`punto ${cerrado ? "apagado" : i.nivel}`} />
            <span className="tipo">
              {i.llamadas > 0 ? <Icono nombre="llamada" /> : null}
              <span>{tipo}</span>
            </span>
            <time className="cuando" dateTime={i.desde}>{hace(i.desde, ahora)}</time>
            <span className="explicacion">{detalle}</span>
          </button>
          {puedeEnfocar ? (
            <button type="button" className="accion abrir-caso" onClick={() => p.alAbrirCaso(i.id)} aria-label={`Abrir caso de ${tipo.toLowerCase()} en ${i.comuna}`}>
              Abrir caso
            </button>
          ) : null}
        </div>
      </li>
    );
  };

  return (
    <>
      <header className="cabeza-panel">
        <Icono nombre="escudo" className="bloque-icono" />
        <div className="titulos">
          <h1 className="pregunta">¿Qué pasa ahora en la ciudad?</h1>
          <p className="ficha">{new Intl.ListFormat("es-CL").format(COMUNAS_CIUDAD)}</p>
        </div>
      </header>

      {p.errorTablero ? (
        <p className="aviso" role="alert">
          {p.errorTablero.message} {p.tablero ? "Muestro el último tablero que llegó." : "Reintentando…"}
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
          <dd>{patrullas.con_mision}<small>/{moviles.length}</small></dd>
        </div>
        <div className="contador">
          <dt>Cerrados</dt>
          <dd>{cerrados.length}</dd>
        </div>
      </dl>

      <section className="bloque">
        <h2>En curso <Cuenta n={enCurso.length} /></h2>
        {enCurso.length ? <ol className="filas">{enCurso.map(filaCaso)}</ol> : (
          <p className="vacio">
            {p.tablero ? "Sin casos en curso. Una llamada a la central abre uno." : p.errorTablero ? "Sin datos del orquestador." : "Cargando…"}
          </p>
        )}
      </section>

      {cerrados.length > 0 ? (
        <section className="bloque">
          <h2>Cerrados <Cuenta n={cerrados.length} /></h2>
          <ol className="filas">{cerrados.map(filaCaso)}</ol>
        </section>
      ) : null}

      {llamadas.length > 0 ? (
        <section className="bloque">
          <h2>Llamadas a la central <Cuenta n={llamadas.length} /><span className="derecha">24 h</span></h2>
          <ListaFuente>
            {llamadas.map((l) => (
              <FilaUbicada key={l.id} dato={l} icono="llamada" detalle={l.comuna} fuente="Llamada a la central" ahora={ahora} alEnfocar={p.alEnfocar} />
            ))}
          </ListaFuente>
        </section>
      ) : null}

      {moviles.length > 0 ? (
        <section className="bloque">
          <h2>
            Patrullas <Cuenta n={moviles.length} />
            <span className="derecha">
              {[patrullas.con_mision && `${patrullas.con_mision} en misión`, patrullas.en_ronda && `${patrullas.en_ronda} en ronda`, enEscena && `${enEscena} en escena`]
                .filter(Boolean).join(" · ")}
            </span>
          </h2>
          <Patrullas moviles={moviles} alLiberar={p.alLiberar} alEnfocar={p.alEnfocar} />
        </section>
      ) : null}

      {p.verSosafe && (reportes.length > 0 || p.errorSosafe) ? (
        <section className="bloque">
          <h2>SoSafe <Cuenta n={reportes.length} /><span className="derecha">48 h</span></h2>
          {p.errorSosafe ? <p className="vacio">SoSafe no disponible ahora.</p> : null}
          <ListaFuente>
            {reportes.map((r) => (
              <FilaUbicada key={r.id} dato={r} icono="app" detalle={r.texto} fuente="SoSafe" ahora={ahora} alEnfocar={p.alEnfocar} />
            ))}
          </ListaFuente>
        </section>
      ) : null}

      <section className="bloque">
        <h2>Prensa y redes <Cuenta n={prensa.length} /><span className="derecha">{DIAS_PRENSA} días</span></h2>
        {fuentes.error ? <p className="vacio">Llamadas y prensa no disponibles ahora.</p> : null}
        {prensa.length ? (
          <ListaFuente>
            {prensa.map((n) => (
              <FilaUbicada key={n.id} dato={n} icono="prensa" detalle={n.comuna} fuente="Prensa y redes, sin verificar" ahora={ahora} alEnfocar={p.alEnfocar} />
            ))}
          </ListaFuente>
        ) : !fuentes.error ? <p className="vacio">{fuentes.isLoading ? "Cargando prensa…" : "Sin publicaciones con ubicación en este período."}</p> : null}
      </section>

      {p.alertas.length > 0 || p.errorCiudad ? (
        <section className="bloque">
          <h2>Alertas por comuna <Cuenta n={p.alertas.length} /></h2>
          {p.errorCiudad ? <p className="vacio">Vigías comunales no disponibles ahora.</p> : null}
          <ol className="filas">
            {p.alertas.slice(0, 5).map((a) => (
              <li key={a.id}>
                <div className="fila doble alerta">
                  <span className="tipo">{a.comuna}</span>
                  <time className="cuando" dateTime={a.emitida_en}>{hace(a.emitida_en, ahora)}</time>
                  <span className="explicacion">{a.texto}{a.opinion ? ` · ${a.opinion}` : ""}</span>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <footer className="fuente fuente-ciudad">
        <span>Argos{p.tablero ? ` · actualizado a las ${hora(p.tablero.generado_en)}` : ""}</span>
        {fuentes.data ? <span>{fuentes.data.fuentePrensa} · {DIAS_PRENSA} días hasta las {hora(fuentes.data.generadoEn)}</span> : null}
        <span>SoSafe · 48 h</span>
        <span>Mapa © Mapbox © OpenStreetMap</span>
      </footer>
    </>
  );
}

function Cuenta({ n }: { n: number }) {
  return n > 0 ? <span className="cuenta">{n}</span> : null;
}

function ListaFuente({ children }: { children: ReactNode[] }) {
  const visibles = 6;
  if (!children.length) return null;
  return (
    <>
      <ol className="filas">{children.slice(0, visibles)}</ol>
      {children.length > visibles ? (
        <details className="plegado">
          <summary>Ver más <Cuenta n={children.length - visibles} /></summary>
          <ol className="filas" start={visibles + 1}>{children.slice(visibles)}</ol>
        </details>
      ) : null}
    </>
  );
}

function FilaUbicada({ dato, icono, detalle, fuente, ahora, alEnfocar }: {
  dato: Pick<ReporteSosafe, "id" | "lat" | "lng" | "tipo" | "gravedad" | "reportado_en">;
  icono: "llamada" | "app" | "prensa";
  detalle: string;
  fuente: string;
  ahora: number;
  alEnfocar: Props["alEnfocar"];
}) {
  return (
    <li>
      <button
        type="button"
        className="fila doble"
        onClick={() => alEnfocar({
          id: dato.id, lng: dato.lng, lat: dato.lat, titulo: dato.tipo,
          detalle: [detalle, fuente].filter(Boolean).join(" · "),
        })}
      >
        <span className={`punto ${dato.gravedad}`} />
        <span className="tipo"><Icono nombre={icono} /><span>{dato.tipo}</span></span>
        <time className="cuando" dateTime={dato.reportado_en}>{hace(dato.reportado_en, ahora)}</time>
        {detalle ? <span className="explicacion">{detalle}</span> : null}
      </button>
    </li>
  );
}

function Patrullas({ moviles, alLiberar, alEnfocar }: {
  moviles: MovilPublico[];
  alLiberar?: Props["alLiberar"];
  alEnfocar: Props["alEnfocar"];
}) {
  const [enviando, setEnviando] = useState<string | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const { por_central } = resumenPatrullas(moviles);

  async function liberar(m: MovilPublico) {
    setEnviando(m.id);
    setFallo(null);
    try {
      await liberarUnidad(m.central, m.id);
      alLiberar?.();
    } catch (e) {
      setFallo(e instanceof Error ? e.message : "No se pudo liberar la unidad.");
    } finally {
      setEnviando(null);
    }
  }

  return (
    <>
      <div className="grilla-patrullas">
        {por_central.map((c) => (
          <div className="grupo-patrullas" key={c.central} style={{ "--fuerza": c.color } as CSSProperties}>
            <h3><span className="muestra-central" />{c.nombre}<Cuenta n={c.total} /></h3>
            <ul className="filas">
              {moviles.filter((m) => m.central === c.central).map((m) => {
                const estado = m.en_escena ? "En escena" : ESTADO_UNIDAD_TEXTO[m.estado];
                return (
                  <li className={m.en_escena ? "movil-en-escena" : undefined} key={m.id}>
                    <button
                      type="button"
                      className="fila"
                      onClick={() => alEnfocar({ id: m.id, lat: m.lat, lng: m.lon, titulo: siglaUnidad(m.id), detalle: `${c.nombre} · ${estado}` })}
                      title={nombreUnidad(m.id)}
                    >
                      <span className="sigla">{siglaUnidad(m.id)}</span>
                      <span className="cuando">{estado}</span>
                    </button>
                    {m.en_escena ? (
                      <button type="button" className="accion" disabled={enviando !== null} onClick={() => void liberar(m)}>
                        {enviando === m.id ? "Liberando…" : "Volver a ronda"}
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      {fallo ? <p className="aviso" role="alert">{fallo}</p> : null}
    </>
  );
}
