"use client";

// Argos en la web: la segunda pantalla de la central. Dos vistas sobre los mismos datos que usan
// las tarjetas del chat, leídos de argos-agents por /api/argos/*:
// - Ciudad: incidentes vivos, ruta probable, patrullas, alertas de vigías y reportes de SoSafe.
// - Caso: rutas probables, zona, puntos de intercepción, unidades y propuestas por central, con
//   el contexto del lugar: calor de hechos recientes y el plan del turno (#26, #30).
// El sistema propone; solo el clic del operador en Confirmar o Rechazar registra una decisión.
// Una llamada nueva se anuncia (C1): aviso bajo la barra, la cámara vuela al punto y la fila se
// ilumina. El caso se abre como la central del operador, para frenar o cambiar sin pasos extra.

import "mapbox-gl/dist/mapbox-gl.css";
import "./tema.css";
import "./argos.css";

import { type CSSProperties, useCallback, useEffect, useMemo, useState } from "react";

import { alertasDeVigias, hora, incidenteVista, nombreComuna, ordenarIncidentes, textoTipo } from "@/argos/adaptadores";
import { useCaso, useCiudad, useSosafe, useTablero, useYo } from "@/argos/api";
import { irA, leerVista, useHash } from "@/argos/estado";
import { lugarDeLlamada, novedades, pistasDeLlamada } from "@/argos/llamada";
import { etiquetaCaso } from "@/argos/texto";
import type { CentralId, IncidenteTablero, Tablero, VistaCaso } from "@/argos/tipos";

import { Cruz, Icono, Logo } from "./icono";
import { type Foco, MapaArgos } from "./mapa";
import { CiudadTactica } from "./ciudad-tactica";
import { EnElCaso, PanelCaso } from "./panel-caso";
import { PanelCiudad } from "./panel-ciudad";

export function Argos() {
  const vista = leerVista(useHash());
  const enCaso = vista.tipo === "caso";
  const tablero = useTablero();
  const ciudad = useCiudad();
  const sosafe = useSosafe();
  const yo = useYo();
  const caso = useCaso(enCaso ? vista.id : null, enCaso ? vista.como : "general");
  const [foco, setFoco] = useState<Foco | null>(null);
  // En el caso, el mapa va a todo el ancho con los carriles encima; el detalle (bitácora, decisiones) se abre aparte.
  const [detalle, setDetalle] = useState(false);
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
  const camaras = useMemo(() => tablero.data?.camaras ?? [], [tablero.data]);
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
  const enCursoBarra = incidentes.filter((i) => i.estado !== "cerrado").length;
  // El aviso de llamada sobra si ya se mira ese mismo caso.
  const aviso = entrante && !(enCaso && entrante.id === vista.id) ? entrante : null;

  return (
    <div className="argos">
      <header className="barra">
        <button type="button" className="marca" onClick={() => irA({ tipo: "ciudad" })} title="Volver a la ciudad">
          <Logo />
          <span className="marca-texto">
            <b>Argos</b>
            <small>Sala común</small>
          </span>
        </button>
        <nav className="migas" aria-label="Vista">
          {enCaso ? (
            <button type="button" className="miga" onClick={() => irA({ tipo: "ciudad" })}>
              Ciudad
            </button>
          ) : (
            <span className="miga actual">Ciudad</span>
          )}
          {enCaso ? <span className="miga actual">{casoActual ? etiquetaCaso(casoActual.incidente) : "Caso"}</span> : null}
        </nav>
        <div className="lecturas" aria-label="Estado de la sala">
          <span className={`lectura enlace${tablero.error ? " caido" : ""}`} title={tablero.error ? "Sin conexión con el tablero: muestro la última lectura." : "Conectado: el tablero se actualiza solo."}>
            <span className={`en-vivo${tablero.error ? " apagado" : ""}`} aria-hidden="true" />
            {tablero.error ? "Sin enlace" : "En vivo"}
          </span>
          <span className={`lectura${enCursoBarra > 0 ? " activa" : ""}`}>
            <small>Casos</small>
            <b>{enCursoBarra}</b>
          </span>
          <span className="lectura" title="Centrales con unidades en el mapa: Carabineros y la seguridad de cada comuna">
            <small>Centrales</small>
            <b>{new Set(moviles.map((u) => u.central)).size}</b>
          </span>
          <span className="lectura">
            <small>Unidades</small>
            <b>{moviles.length}</b>
          </span>
          <span className="lectura reloj" title="Hora de Santiago de la última lectura del tablero">
            <small>Santiago</small>
            <b>{hora(tablero.data?.generado_en)}</b>
          </span>
        </div>
        {/* La cuenta solo se ve en la pantalla de su propio operador: no va al panel ni a la bitácora. */}
        {yo.data?.operador ? (
          <span className="operando" title="Tu cuenta de Argos: firma cada decisión de tu central.">
            <span className="iniciales" aria-hidden="true">{iniciales(yo.data.operador)}</span>
            <span className="nombre">{yo.data.operador}</span>
          </span>
        ) : null}
        {yo.data?.rol === "admin" ? (
          <a className="salir" href="/admin">
            Usuarios
          </a>
        ) : null}
        {/* Cierra la sesión de Argos (worker.ts borra la cookie y vuelve a /login). */}
        <a className="salir" href="/salir">
          Salir
        </a>
      </header>
      <main className={`cuerpo${!detalle ? " solo-mapa" : ""}`}>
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
            camaras={camaras}
            sosafe={reportes}
            verSosafe
            alertas={comunasConAlerta}
            caso={casoActual}
            verCalor
            foco={foco}
            alAbrirCaso={abrirCaso}
          />
          {enCaso && casoActual && !detalle ? (
            <div className="carriles-flotantes">
              <EnElCaso caso={casoActual} />
            </div>
          ) : null}
          {!enCaso && !detalle ? (
            <CiudadTactica
              tablero={tablero.data ?? null}
              incidentes={incidentes}
              reportes={reportes}
              verSosafe
              alertas={alertas}
              alAbrirCaso={abrirCaso}
              alEnfocar={setFoco}
            />
          ) : null}
          <button type="button" className="ver-detalle" aria-pressed={detalle} onClick={() => setDetalle((v) => !v)}>
            {detalle ? "Ocultar detalle" : enCaso ? "Bitácora y decisiones" : "Listas y patrullas"}
          </button>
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
              verSosafe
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

/** «operador-local» → «OL»; «ana.perez@…» → «AP». Para el cuadro de la cuenta en la barra. */
function iniciales(texto: string): string {
  const partes = texto.split("@")[0].split(/[\s._-]+/).filter(Boolean);
  return (partes.length > 1 ? partes[0][0] + partes[1][0] : (partes[0] ?? "?").slice(0, 2)).toUpperCase();
}
/** Zoom del vuelo a una llamada nueva en la ciudad: unos 10 km de ancho a 1280 px. */
const ZOOM_LLAMADA = 13;

/**
 * Aviso de llamada entrante, con la forma del pie del MCP: bloque rojo con el teléfono, qué y
 * dónde, la hora y «Abrir caso». Flota abajo a la izquierda del mapa (no tapa la leyenda ni los
 * controles). Sin patente ni datos de quien llama.
 */
function AvisoLlamada(p: { inc: IncidenteTablero; caso: VistaCaso | null; alAbrir: () => void; alCerrar: () => void }) {
  const lugar = lugarDeLlamada(p.caso);
  const pistas = pistasDeLlamada(p.caso);
  const donde = [lugar, nombreComuna(p.inc.comuna_actual), ...pistas].filter(Boolean).join(" · ");
  return (
    <div className="llamada-entrante" role="alert" style={{ "--aviso-ms": `${AVISO_MS}ms` } as CSSProperties}>
      <Icono nombre="llamada" className="icono-bloque" />
      <div className="que">
        <span className="rotulo">Llamada entrante</span>
        <b>
          {textoTipo(p.inc.tipo)}
          {p.inc.arma ? <span className="arma"> · con arma</span> : null}
        </b>
        <span className="donde">{donde}</span>
      </div>
      <span className="cuando">{hora(p.inc.abierto_en ?? p.inc.ultima_senal_en)}</span>
      <button type="button" className="abrir" onClick={p.alAbrir}>
        Abrir caso
      </button>
      <button type="button" className="cerrar" onClick={p.alCerrar} aria-label="Cerrar aviso">
        <Cruz />
      </button>
      <span className="cuenta-atras" aria-hidden="true" />
    </div>
  );
}
