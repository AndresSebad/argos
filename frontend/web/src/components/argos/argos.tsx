"use client";

// Argos en la web: la segunda pantalla de la central. Dos vistas sobre los mismos datos que usan
// las tarjetas del chat, leídos de hack-agents por /api/argos/*:
// - Ciudad: incidentes vivos, ruta probable, patrullas, alertas de vigías y reportes de SoSafe.
// - Caso: rutas probables, zona, puntos de intercepción, unidades y propuestas por central, con
//   el contexto del lugar: calor de hechos recientes y el plan del turno (#26, #30).
// El sistema propone; solo el clic del operador en Confirmar o Rechazar registra una decisión.
// Una llamada nueva se anuncia (C1): aviso bajo la barra, la cámara vuela al punto y la fila se
// ilumina. El caso se abre como la central del operador, para frenar o cambiar sin pasos extra.

import "mapbox-gl/dist/mapbox-gl.css";
import "./argos.css";

import { type CSSProperties, useCallback, useEffect, useMemo, useState } from "react";

import {
  alertasDeVigias,
  hora,
  type IncidenteVista,
  incidenteVista,
  leyendaCalor,
  leyendaCaso,
  NIVEL_TEXTO,
  NIVELES,
  nombreComuna,
  ordenarIncidentes,
  type PiezaLeyenda,
  porNivel,
  textoTipo,
} from "@/argos/adaptadores";
import { useCaso, useCiudad, useSosafe, useTablero, useYo } from "@/argos/api";
import { irA, leerVista, useHash } from "@/argos/estado";
import { lugarDeLlamada, novedades, pistasDeLlamada } from "@/argos/llamada";
import type { CapaPuntosCalientes, CentralId, IncidenteTablero, Tablero, VistaCaso } from "@/argos/tipos";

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
  // Llamada entrante: lo visto en la última lectura del tablero, el aviso y las filas recién llegadas.
  const [lectura, setLectura] = useState<{ datos: Tablero | null; vistos: Set<string> | null }>({ datos: null, vistos: null });
  const [entrante, setEntrante] = useState<IncidenteTablero | null>(null);
  const [recientes, setRecientes] = useState<ReadonlySet<string>>(() => new Set());
  if (tablero.data && tablero.data !== lectura.datos) {
    // Se compara con la lectura anterior al renderizar (sin efecto que copie estado).
    const r = novedades(lectura.vistos, tablero.data.incidentes);
    setLectura({ datos: tablero.data, vistos: r.vistos });
    const i = r.nuevos[0];
    if (i) {
      setEntrante(i);
      setRecientes(new Set([...recientes, ...r.nuevos.map((n) => n.id)]));
      if (!enCaso && i.lat !== null && i.lon !== null) {
        setFoco({
          id: `${i.id}-llamada`,
          lng: i.lon,
          lat: i.lat,
          titulo: `${textoTipo(i.tipo)}${i.arma ? " · con arma" : ""}`,
          detalle: `${nombreComuna(i.comuna_actual)} · llamada a la central · ${hora(i.abierto_en ?? i.ultima_senal_en)}`,
          // De barrio, no de cuadra: que se vean las patrullas que pueden llegar.
          zoom: ZOOM_LLAMADA,
        });
      }
    }
  }
  // El aviso dura 8 s; las filas se apagan con él.
  useEffect(() => {
    if (!entrante) return;
    const t = setTimeout(() => {
      setEntrante(null);
      setRecientes(new Set());
    }, AVISO_MS);
    return () => clearTimeout(t);
  }, [entrante]);
  // Lo que dijo quien llamó (lugar, huida, auto), de la vista general del caso.
  const casoEntrante = useCaso(entrante?.id ?? null, "general").data ?? null;

  const moviles = useMemo(() => tablero.data?.moviles ?? [], [tablero.data]);
  const incidentes = useMemo(
    () => ordenarIncidentes((tablero.data?.incidentes ?? []).map((i) => incidenteVista(i, moviles))),
    [tablero.data, moviles],
  );
  const alertas = useMemo(() => alertasDeVigias(ciudad.data), [ciudad.data]);
  const comunasConAlerta = useMemo(() => [...new Set(alertas.map((a) => a.codigo))], [alertas]);
  const reportes = useMemo(() => sosafe.data ?? [], [sosafe.data]);

  // El caso abre como la central del operador; sin central asignada, como la vista general.
  const miCentral: CentralId = yo.data?.modo === "asignada" && yo.data.central ? yo.data.central : "general";
  const abrirCaso = useCallback((id: string) => irA({ tipo: "caso", id, como: miCentral }), [miCentral]);
  // Al cambiar de incidente, el caso anterior no se muestra mientras llega el nuevo.
  const casoActual = enCaso && caso.data?.incidente_id === vista.id ? caso.data : null;
  // Capa de hechos recientes: sin hechos no hay nada que prender ni que explicar.
  const calor = casoActual?.puntos_calientes && casoActual.puntos_calientes.total > 0 ? casoActual.puntos_calientes : null;
  // El aviso de llamada sobra si ya se mira ese mismo caso.
  const aviso = entrante && !(enCaso && entrante.id === vista.id) ? entrante : null;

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
          {enCaso ? <span className="actual">Caso{casoActual ? ` · ${textoTipo(casoActual.incidente.tipo)}` : ""}</span> : null}
        </nav>
        <span className="operando" title="Identidad de Cloudflare Access: queda como operador en cada decisión.">
          {yo.data ? `Operando como ${yo.data.operador}` : yo.error ? "Sin identidad de Access" : ""}
        </span>
        <span className="sello">
          <span className={`en-vivo${tablero.error ? " apagado" : ""}`} aria-hidden="true" />
          <span className="hora">{hora(tablero.data?.generado_en)}</span>
        </span>
      </header>
      <main className="cuerpo">
        <section className="lienzo" aria-label="Mapa">
          {aviso ? (
            <AvisoLlamada
              key={aviso.id}
              inc={aviso}
              caso={casoEntrante?.incidente_id === aviso.id ? casoEntrante : null}
              alAbrir={() => {
                abrirCaso(aviso.id);
                setEntrante(null);
              }}
              alCerrar={() => setEntrante(null)}
            />
          ) : null}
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
            caso={casoActual}
            vivos={incidentes.filter((i) => i.estado !== "cerrado")}
            sosafe={verSosafe ? reportes.length : 0}
            calor={verCalor ? calor : null}
          />
          {!enCaso ? (
            reportes.length > 0 ? (
              <button type="button" className="interruptor-capa" aria-pressed={verSosafe} onClick={() => setVerSosafe((v) => !v)}>
                <span className="anillo" aria-hidden="true" /> Reportes SoSafe
              </button>
            ) : null
          ) : calor ? (
            <button
              type="button"
              className="interruptor-capa"
              aria-pressed={verCalor}
              title={calor.limites}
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
              errorSosafe={sosafe.error}
              verSosafe={verSosafe}
              recientes={recientes}
              alAbrirCaso={abrirCaso}
              alEnfocar={setFoco}
              alLiberar={() => void tablero.mutate()}
            />
          )}
        </aside>
      </main>
    </div>
  );
}

const AVISO_MS = 8_000;
/** Zoom del vuelo a una llamada nueva en la ciudad: unos 10 km de ancho a 1280 px. */
const ZOOM_LLAMADA = 13;

/** Aviso de llamada entrante: qué, dónde, cuándo y hacia dónde huye. Sin patente ni datos de quien llama. */
function AvisoLlamada(p: { inc: IncidenteTablero; caso: VistaCaso | null; alAbrir: () => void; alCerrar: () => void }) {
  const lugar = lugarDeLlamada(p.caso);
  const pistas = pistasDeLlamada(p.caso);
  const donde = [lugar, nombreComuna(p.inc.comuna_actual), ...pistas].filter(Boolean).join(" · ");
  return (
    <div className="llamada-entrante" role="alert" style={{ "--aviso-ms": `${AVISO_MS}ms` } as CSSProperties}>
      <span className="rotulo">
        <span className="en-vivo" aria-hidden="true" /> Llamada entrante
      </span>
      <div className="que">
        <b>
          {textoTipo(p.inc.tipo)}
          {p.inc.arma ? <span className="arma"> · con arma</span> : null}
        </b>
        <span className="donde">{donde}</span>
      </div>
      <span className="cuando">
        {hora(p.inc.abierto_en ?? p.inc.ultima_senal_en)}
        <span className="fuente-aviso">Llamada a la central</span>
      </span>
      <button type="button" className="boton confirmar" onClick={p.alAbrir}>
        Abrir caso →
      </button>
      <button type="button" className="cerrar" onClick={p.alCerrar} aria-label="Cerrar aviso">
        ×
      </button>
      <span className="cuenta-atras" aria-hidden="true" />
    </div>
  );
}

/**
 * Leyenda del mapa: solo lo que se dibuja ahora. En la ciudad, la gravedad de los incidentes vivos
 * y las capas prendidas; en el caso, las piezas del caso (leyendaCaso). Una fila, sin cifras que
 * repitan el panel.
 */
function Leyenda(p: { enCaso: boolean; caso: VistaCaso | null; vivos: IncidenteVista[]; sosafe: number; calor: CapaPuntosCalientes | null }) {
  if (p.enCaso) {
    if (!p.caso) return null;
    const c = p.caso as VistaCaso & { final?: { resultado?: string } | null };
    const atrapado = (c.final?.resultado ?? c.resultado) === "atrapado";
    const piezas = leyendaCaso(c, atrapado);
    if (piezas.length === 0 && !p.calor) return null;
    return (
      <ul className="leyenda">
        {piezas.map((x) => (
          <li key={x.pieza}>
            <span className={`${MARCA_PIEZA[x.pieza]}${atrapado && x.pieza === "visto" ? " verde" : ""}`} /> {x.texto}
          </li>
        ))}
        {p.calor ? (
          <li className="calor" title={`${p.calor.fuente}. ${p.calor.limites}`}>
            <span className="mancha-calor" /> {leyendaCalor(p.calor)}
          </li>
        ) : null}
      </ul>
    );
  }
  const cuenta = porNivel(p.vivos);
  return (
    <ul className="leyenda">
      {NIVELES.filter((n) => cuenta[n] > 0).map((n) => (
        <li key={n}>
          <span className={`punto ${n}`} /> {NIVEL_TEXTO[n]}
        </li>
      ))}
      <li title="Cada patrulla con el color de su central (ver el panel)">
        <span className="cuadro patrulla-ley" /> Patrulla
      </li>
      {p.vivos.length > 0 ? (
        <li>
          <span className="trazo prevista" /> Ruta probable
        </li>
      ) : null}
      {p.sosafe > 0 ? (
        <li>
          <span className="anillo" /> SoSafe
        </li>
      ) : null}
    </ul>
  );
}

const MARCA_PIEZA: Record<PiezaLeyenda, string> = {
  favorita: "trazo prevista favorita",
  otras: "trazo prevista tenue",
  visto: "trazo",
  zona: "cuadro zona",
  interceptar: "rombo",
  tramo: "trazo tramo",
  salida: "rombo hueco",
  captura: "rombo captura",
};
