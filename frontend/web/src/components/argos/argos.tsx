"use client";

// Argos en la web: la segunda pantalla de la central. Dos vistas sobre los mismos datos que usan
// las tarjetas del chat, leídos de hack-agents por /api/argos/*:
// - Ciudad: incidentes vivos, ruta probable, patrullas, alertas de vigías y reportes de SoSafe.
// - Caso: rutas probables, zona, puntos de intercepción, unidades y propuestas por central, con
//   el contexto del lugar: calor de hechos recientes y el plan del turno (#26, #30).
// El sistema propone; solo el clic del operador en Confirmar o Rechazar registra una decisión.

import "mapbox-gl/dist/mapbox-gl.css";
import "./argos.css";

import { useCallback, useMemo, useState } from "react";

import { alertasDeVigias, hora, incidenteVista, leyendaCalor, ordenarIncidentes } from "@/argos/adaptadores";
import { useCaso, useCiudad, useSosafe, useTablero, useYo } from "@/argos/api";
import { irA, leerVista, useHash } from "@/argos/estado";
import type { CapaPuntosCalientes } from "@/argos/tipos";

import { type Foco, MapaArgos } from "./mapa";
import { PanelCaso } from "./panel-caso";
import { PanelCiudad } from "./panel-ciudad";

export function Argos() {
  const vista = leerVista(useHash());
  const enCaso = vista.tipo === "caso";
  const tablero = useTablero();
  const ciudad = useCiudad();
  const sosafe = useSosafe();
  const yo = useYo();
  const caso = useCaso(enCaso ? vista.id : null, enCaso ? vista.como : "general");
  const [verSosafe, setVerSosafe] = useState(true);
  const [verCalor, setVerCalor] = useState(true);
  const [foco, setFoco] = useState<Foco | null>(null);

  const moviles = useMemo(() => tablero.data?.moviles ?? [], [tablero.data]);
  const incidentes = useMemo(
    () => ordenarIncidentes((tablero.data?.incidentes ?? []).map((i) => incidenteVista(i, moviles))),
    [tablero.data, moviles],
  );
  const alertas = useMemo(() => alertasDeVigias(ciudad.data), [ciudad.data]);
  const comunasConAlerta = useMemo(() => [...new Set(alertas.map((a) => a.codigo))], [alertas]);
  const reportes = useMemo(() => sosafe.data ?? [], [sosafe.data]);

  const abrirCaso = useCallback((id: string) => irA({ tipo: "caso", id, como: "general" }), []);
  // Al cambiar de incidente, el caso anterior no se muestra mientras llega el nuevo.
  const casoActual = enCaso && caso.data?.incidente_id === vista.id ? caso.data : null;

  return (
    <div className="argos">
      <header className="barra">
        <button type="button" className="marca" onClick={() => irA({ tipo: "ciudad" })} title="Volver a la ciudad">
          <svg viewBox="0 0 24 16" aria-hidden="true">
            <path d="M1 8c3-5 7-7 11-7s8 2 11 7c-3 5-7 7-11 7S4 13 1 8Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <circle cx="12" cy="8" r="3.2" fill="currentColor" />
          </svg>
          Argos
        </button>
        <nav className="migas" aria-label="Vista">
          <span className={enCaso ? "" : "actual"}>Ciudad</span>
          {enCaso ? <span className="actual">Caso {vista.id}</span> : null}
        </nav>
        <span className="operando" title="Identidad de Cloudflare Access: queda como operador en cada decisión.">
          {yo.data ? `Operando como ${yo.data.operador}` : yo.error ? "Sin identidad de Access" : ""}
        </span>
        <span className="sello">
          <span className={`en-vivo${tablero.error ? " apagado" : ""}`} aria-hidden="true" />
          <span className="hora">{hora(tablero.data?.generado_en)}</span>
        </span>
        <span className="simulado" title={tablero.data?.limites ?? "Mundo vivo de la demo: móviles, incidentes y propuestas simulados."}>
          Simulado
        </span>
      </header>
      <main className="cuerpo">
        <section className="lienzo" aria-label="Mapa">
          <MapaArgos
            vista={enCaso ? "caso" : "ciudad"}
            incidentes={incidentes}
            moviles={moviles}
            sosafe={reportes}
            verSosafe={verSosafe}
            alertas={comunasConAlerta}
            caso={casoActual}
            verCalor={verCalor}
            foco={foco}
            alAbrirCaso={abrirCaso}
          />
          <Leyenda
            enCaso={enCaso}
            patrullas={moviles.length}
            vivos={incidentes.length}
            verSosafe={verSosafe}
            sosafe={reportes.length}
            calor={verCalor ? (casoActual?.puntos_calientes ?? null) : null}
          />
          {!enCaso ? (
            <button type="button" className="interruptor-capa" aria-pressed={verSosafe} onClick={() => setVerSosafe((v) => !v)}>
              <span className="anillo" aria-hidden="true" /> Reportes SoSafe
            </button>
          ) : casoActual?.puntos_calientes ? (
            <button
              type="button"
              className="interruptor-capa"
              aria-pressed={verCalor}
              title={casoActual.puntos_calientes.limites}
              onClick={() => setVerCalor((v) => !v)}
            >
              <span className="mancha-calor" aria-hidden="true" /> Hechos recientes
            </button>
          ) : null}
        </section>
        <aside className="panel">
          {enCaso ? (
            <PanelCaso
              id={vista.id}
              como={vista.como}
              caso={casoActual}
              error={caso.error}
              cargando={caso.isLoading}
              alDecidir={() => {
                void caso.mutate();
                void tablero.mutate();
              }}
            />
          ) : (
            <PanelCiudad
              tablero={tablero.data ?? null}
              errorTablero={tablero.error}
              incidentes={incidentes}
              alertas={alertas}
              errorCiudad={ciudad.error}
              reportes={reportes}
              verSosafe={verSosafe}
              alAbrirCaso={abrirCaso}
              alEnfocar={setFoco}
            />
          )}
        </aside>
      </main>
    </div>
  );
}

function Leyenda(p: {
  enCaso: boolean;
  patrullas: number;
  vivos: number;
  verSosafe: boolean;
  sosafe: number;
  calor: CapaPuntosCalientes | null;
}) {
  if (p.enCaso) {
    return (
      <ul className="leyenda">
        <li><span className="trazo prevista" /> Ruta probable (grosor = probabilidad)</li>
        <li><span className="trazo" /> Lo visto</li>
        <li><span className="cuadro zona" /> Zona 2 · 5 · 10 min</li>
        <li><span className="rombo" /> Intercepción</li>
        <li><span className="trazo tramo" /> Sin unidad</li>
        {p.calor ? (
          <li className="calor" title={`${p.calor.fuente}. ${p.calor.limites}`}>
            <span className="mancha-calor" /> {leyendaCalor(p.calor)}
          </li>
        ) : null}
      </ul>
    );
  }
  return (
    <ul className="leyenda">
      <li><span className="punto critica" /> Crítica</li>
      <li><span className="punto alta" /> Alta</li>
      <li><span className="punto media" /> Media</li>
      <li><span className="punto baja" /> Baja</li>
      <li><span className="cuadro patrulla-ley" /> Patrullas <b>{p.patrullas}</b></li>
      {p.vivos > 0 ? <li><span className="trazo prevista" /> Ruta probable</li> : null}
      {p.verSosafe ? <li><span className="anillo" /> SoSafe <b>{p.sosafe}</b></li> : null}
    </ul>
  );
}
