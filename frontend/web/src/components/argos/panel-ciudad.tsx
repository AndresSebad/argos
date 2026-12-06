"use client";

import type { CSSProperties } from "react";

import { type AlertaComuna, hace, type IncidenteVista, NIVEL_TEXTO, NIVELES, porNivel, resumenPatrullas } from "@/argos/adaptadores";
import type { ErrorArgos } from "@/argos/api";
import { useAhora } from "@/argos/estado";
import { FUENTE_SOSAFE } from "@/argos/sosafe";
import type { ReporteSosafe, Tablero } from "@/argos/tipos";

import type { Foco } from "./mapa";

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
}

const RANGO = { critica: 0, alta: 1, media: 2, baja: 3 } as const;

export function PanelCiudad(p: Props) {
  const ahora = useAhora();
  const patrullas = resumenPatrullas(p.tablero?.moviles ?? []);
  // En curso arriba; los cerrados (atrapado o escapó) van aparte, para que «En curso» no los cuente.
  const enCurso = p.incidentes.filter((i) => i.estado !== "cerrado");
  const cerrados = p.incidentes.filter((i) => i.estado === "cerrado");
  const cuenta = porNivel(enCurso);
  const fila = (i: IncidenteVista) => (
    <li key={i.id} className={p.recientes?.has(i.id) ? "entrante" : undefined}>
      <button type="button" className={`linea${i.estado === "cerrado" ? " cerrado" : ""}`} onClick={() => p.alAbrirCaso(i.id)}>
        <span className={`punto ${i.nivel}`} />
        <span className="principal">{i.tipo}</span>
        <span className="resto">
          {i.comuna}
          {i.arma ? " · con arma" : ""}
          {" · "}
          {i.resultado === "atrapado"
            ? "atrapado"
            : i.resultado === "escapado"
              ? "escapó"
              : i.pendientes > 0
                ? `${i.pendientes} ${i.pendientes === 1 ? "propuesta" : "propuestas"} por decidir`
                : i.estado === "en_atencion"
                  ? "en atención"
                  : "sin propuestas pendientes"}
        </span>
        <span className="cuando">{hace(i.desde, ahora)}</span>
      </button>
    </li>
  );
  const reportes = [...p.reportes]
    .sort((a, b) => RANGO[a.gravedad] - RANGO[b.gravedad] || Date.parse(b.reportado_en) - Date.parse(a.reportado_en))
    .slice(0, 6);

  return (
    <>
      <h1 className="pregunta">¿Qué pasa ahora en la ciudad?</h1>

      {p.errorTablero ? (
        <p className="aviso" role="alert">
          {p.errorTablero.message} {p.tablero ? "Muestro el último tablero que llegó." : "Reintento cada 5 s."}
        </p>
      ) : null}

      <section className="bloque">
        <h2>
          En curso <span className="cuenta">{enCurso.length}</span>
          <span className="niveles">
            {NIVELES.filter((n) => cuenta[n] > 0).map((n) => (
              <span key={n} title={NIVEL_TEXTO[n]}>
                <span className={`punto ${n}`} /> {cuenta[n]}
              </span>
            ))}
          </span>
        </h2>
        {enCurso.length === 0 ? (
          <p className="vacio">
            {p.tablero ? "Sin incidentes abiertos. Los abre una llamada a la central." : p.errorTablero ? "Sin datos del orquestador." : "Cargando…"}
          </p>
        ) : (
          <ol className="lineas">{enCurso.map(fila)}</ol>
        )}
        {enCurso.some((i) => i.llamadas > 0) ? (
          <p className="nota">Abiertos por una llamada a la central. Clic para ver el caso y decidir.</p>
        ) : null}
      </section>

      {cerrados.length > 0 ? (
        <section className="bloque">
          <h2>
            Cerrados <span className="cuenta">{cerrados.length}</span>
          </h2>
          <ol className="lineas">{cerrados.map(fila)}</ol>
        </section>
      ) : null}

      <section className="bloque">
        <h2>
          Alertas por comuna <span className="cuenta">{p.alertas.length}</span>
        </h2>
        {p.errorCiudad ? <p className="vacio">Vigías sin respuesta: {p.errorCiudad.message}</p> : null}
        {!p.errorCiudad && p.alertas.length === 0 ? <p className="vacio">Sin alertas de los vigías comunales.</p> : null}
        <ol className="lineas">
          {p.alertas.slice(0, 5).map((a) => (
            <li key={a.id}>
              <div className="linea alerta estatica">
                <span className="principal">{a.comuna}</span>
                <span className="resto">{a.texto}</span>
                <span className="cuando">{hace(a.emitida_en, ahora)}</span>
              </div>
              {a.opinion ? <p className="nota">{a.opinion}</p> : null}
            </li>
          ))}
        </ol>
      </section>

      <section className="bloque">
        <h2>
          Patrullas <span className="cuenta">{patrullas.total}</span>
          <span className="niveles">
            {patrullas.con_mision} con misión · {patrullas.en_ronda} en ronda
          </span>
        </h2>
        <ul className="centrales">
          {patrullas.por_central.map((c) => (
            <li key={c.central}>
              <span className="cuadro" style={{ "--central": c.color } as CSSProperties} />
              <span className="nombre">{c.nombre}</span>
              <span className="cifra">
                {c.total}
                {c.con_mision ? ` · ${c.con_mision} con misión` : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="bloque">
        <h2>
          Reportes SoSafe <span className="cuenta">{p.reportes.length}</span>
          <span className="niveles">no verificados · 48 h</span>
        </h2>
        {!p.verSosafe ? <p className="vacio">Capa apagada en el mapa.</p> : null}
        {p.errorSosafe ? (
          <p className="vacio">
            {p.errorSosafe.message} {p.reportes.length ? "Muestro los últimos que llegaron." : ""}
          </p>
        ) : p.reportes.length === 0 ? (
          <p className="vacio">Sin reportes de seguridad en las últimas 48 h.</p>
        ) : null}
        <ol className="lineas">
          {reportes.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className="linea"
                onClick={() =>
                  p.alEnfocar({ id: `${r.id}-${Date.now()}`, lng: r.lng, lat: r.lat, titulo: r.tipo, detalle: `${r.texto || "Sin texto"} · SoSafe, no verificado` })
                }
                title={r.texto}
              >
                <span className={`anillo ${r.gravedad}`} />
                <span className="principal">{r.tipo}</span>
                <span className="resto">{r.texto}</span>
                <span className="cuando">{hace(r.reportado_en, ahora)}</span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      <p className="fuente">
        {p.tablero?.fuente ?? "Orquestador de Argos"} · {FUENTE_SOSAFE} · Vigías comunales. Mapa © Mapbox © OpenStreetMap.
      </p>
    </>
  );
}
