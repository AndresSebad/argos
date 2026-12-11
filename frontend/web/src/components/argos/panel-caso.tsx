"use client";

import { type CSSProperties, useState } from "react";

import {
  type Accion,
  asignadasDelCaso,
  avisosDelCaso,
  centralesVerComo,
  centralQueCierra,
  colorCentral,
  cuerpoCambio,
  cuerpoDecision,
  duracion,
  esAvisoPlaybook,
  ESTADO_UNIDAD_TEXTO,
  hora,
  nivelDe,
  NIVEL_TEXTO,
  nombreCentral,
  nombreComuna,
  periodoCalor,
  porcentaje,
  propuestasPara,
  puedeDecidir,
  ROL_TEXTO,
  segundosVeto,
  textoEstadoPropuesta,
  textoMargen,
  textoSectorPlan,
  textoTipo,
  textoTipoHecho,
  textoVelocidad,
  vence,
  vencidasPara,
} from "@/argos/adaptadores";
import { cerrarCaso, decidir, type ErrorArgos, useAlternativas, useYo } from "@/argos/api";
import { irA, useAhora } from "@/argos/estado";
import { lugarDeLlamada } from "@/argos/llamada";
import { colorLinea, motivoCaso, rotuloActor, textoCaso } from "@/argos/pensamiento";
import {
  accionCierre,
  type Cierre,
  comunasCaso,
  cuantos,
  escapeCierre,
  type FinalCaso,
  fraccionVeto,
  mejoresAlternativas,
  MOTIVOS_FRENO,
  notaZona,
  resumenCierre,
  textoDiferenciaMargen,
  textoReloj,
} from "@/argos/texto";
import type { CapaPuntosCalientes, CentralId, ContextoPlanCaso, CuerpoDecision, LineaPensamiento, PropuestaCaso, VistaCaso } from "@/argos/tipos";
import { nombreUnidad, siglaUnidad } from "@/argos/unidades";
import { type CorteMapa, cortesDelCaso, loSiguen, type MisionCaso, misionesDelCaso } from "@/argos/tactico";

import { Icono } from "./icono";
import { seccionesPensamiento } from "./panel-bitacora";
import "./panel-caso.css";

/** Ventana de veto mínima que se supone para la barra si se abre el caso con la ventana ya corriendo (CONFIG.autonomia.veto_s). */
const VETO_MIN_S = 15;
/** Últimos segundos de la ventana en color crítico. */
const VETO_CRITICO_S = 5;
const FECHA = new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeZone: "America/Santiago" });

function fechaHora(iso: string) {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? `${FECHA.format(ms)} · ${hora(iso)}` : hora(iso);
}

interface Props {
  id: string;
  como: CentralId;
  caso: VistaCaso | null;
  error: ErrorArgos | undefined;
  cargando: boolean;
  alDecidir: () => void;
}

/** El rol como verbo, para la cabeza de la tarjeta y la fila: «CAR 2 intercepta». */
const ROL_VERBO: Readonly<Record<PropuestaCaso["rol"], string>> = {
  interceptar: "intercepta",
  seguir: "sigue",
  cubrir: "cubre",
  observar: "observa",
};

export function PanelCaso({ id, como, caso, error, cargando, alDecidir }: Props) {
  const ahora = useAhora();
  const yo = useYo().data ?? null;

  if (!caso) {
    return (
      <>
        <header className="cabeza-panel">
          <Icono nombre="rutas" className="bloque-icono" />
          <div className="titulos">
            <h1 className="pregunta">¿Cómo va el caso?</h1>
          </div>
        </header>
        <div className="bloque">
          {error ? (
            <p className="aviso" role="alert">
              {error.estado === 404 ? "Ese caso ya no está abierto." : `${error.message} Reintento cada 5 s.`}
            </p>
          ) : (
            <p className="vacio">{cargando ? "Cargando el caso…" : "Sin datos del caso."}</p>
          )}
        </div>
      </>
    );
  }

  const inc = caso.incidente;
  const cerrado = inc.estado === "cerrado";
  const nivel = nivelDe(inc.prioridad, inc.gravedad);
  const propuestas = propuestasPara(caso, como);
  const vencidas = vencidasPara(caso, como);
  const avisos = avisosDelCaso(caso);
  // Un aviso por acción: la misma propuesta avisa a varias centrales en una línea.
  const avisosPorAccion = [
    ...avisos
      .reduce((m, a) => m.set(a.propuesta_id, [...(m.get(a.propuesta_id) ?? []), a]), new Map<string, typeof avisos>())
      .values(),
  ];
  const pendientes = propuestas.filter((p) => p.estado === "pendiente");
  // Las unidades que salieron ya están en «En el caso» (con lo que hacen): aquí quedan los avisos,
  // las frenadas y las rechazadas, para no repetir filas.
  const enElCaso = new Set(asignadasDelCaso(caso).map((u) => u.id));
  const salioUnidad = (p: PropuestaCaso) => {
    if (esAvisoPlaybook(p) || (p.estado !== "confirmada" && p.estado !== "cambiada")) return false;
    const d = caso.decisiones.find((x) => x.propuesta_id === p.id);
    const u = d?.cambio_a?.unidad ?? p.unidad;
    return u != null && enElCaso.has(u);
  };
  const enMarcha = propuestas.filter((p) => p.estado !== "pendiente" && !salioUnidad(p));
  const gruposPendientes = [
    { titulo: "Sale sola si nadie la frena", lista: pendientes.filter((p) => p.autonomia === "veto") },
    { titulo: "Espera tu decisión", lista: pendientes.filter((p) => p.autonomia !== "veto") },
  ];
  const veh = inc.vehiculo;
  const vehiculo = veh ? [veh.descripcion ?? (veh.color && !veh.marca_modelo ? "auto" : null), veh.marca_modelo, veh.color].filter(Boolean).join(" ") : "";
  // `final` (D2) es opcional: sin él, la banda sale de la última acción ejecutada, sin hora.
  const cierre = resumenCierre(caso as VistaCaso & { final?: FinalCaso | null });
  const ficha = [
    lugarDeLlamada(caso),
    comunasCaso(inc),
    inc.arma ? "con arma" : "",
    vehiculo,
    inc.huida ? `huye al ${inc.huida.direccion}${inc.huida.punto ? ` por ${inc.huida.punto}` : ""}` : "",
  ].filter(Boolean);
  const decisionDe = (p: PropuestaCaso) => caso.decisiones.find((d) => d.propuesta_id === p.id) ?? null;

  const { hallazgos, bitacora } = seccionesPensamiento(caso);
  const rutas = caso.rutas.filter((r) => r.probabilidad >= 0.05).sort((a, b) => b.probabilidad - a.probabilidad);
  const nota = notaZona(caso);
  const senales = caso.senales.map((s) => ({
    ...s,
    texto: textoCaso(s.texto),
    union:
      s.union && !/actualizaci[oó]n de la misma fuente/i.test(s.union.texto)
        ? textoCaso(s.union.texto).replace(/^Unida(?: por la regla)?:\s*/i, "")
        : null,
  }));
  const primeraSenal = senales.find((s) => s.puerta === inc.origen && s.hora === inc.abierto_en)
    ?? senales.find((s) => s.puerta === inc.origen);
  const periodoHasta = cierre?.hora ?? caso.t ?? caso.generado_en;

  return (
    <>
      <header className="cabeza-panel cabeza-caso">
        <Icono nombre="rutas" className="bloque-icono" />
        <div className="titulos">
          <span className={`estado-caso ${cierre?.resultado ?? (cerrado ? "cerrado" : "en-curso")}`}>
            {cierre ? (
              cierre.resultado === "atrapado" ? (
                "Atrapado"
              ) : (
                "Escapó"
              )
            ) : cerrado ? "Cerrado" : (
              <>
                <span className="en-vivo" aria-hidden="true" /> En curso
              </>
            )}
          </span>
          <h1 className="pregunta">
            <span className={`punto ${cerrado || cierre ? "apagado" : nivel}`} title={cerrado || cierre ? "Cerrado" : `Gravedad ${NIVEL_TEXTO[nivel].toLowerCase()}`} />
            ¿Cómo va el {textoTipo(inc.tipo).toLowerCase()}?
          </h1>
          {ficha.length ? <p className="ficha">{ficha.join(" · ")}</p> : null}
        </div>
        {cierre || !cerrado ? <Reloj abierto={inc.abierto_en} ahora={ahora} cierre={cierre} /> : null}
      </header>
      {cierre ? <BandaCierre cierre={cierre} /> : null}
      {error ? (
        <p className="aviso" role="alert">
          {error.message} Muestro la última versión ({hora(caso.generado_en)}).
        </p>
      ) : null}

      <section className="bloque que-paso">
        <h2>
          <Icono nombre={inc.origen === "llamada" ? "llamada" : "escudo"} /> Qué pasó
          <time className="derecha" dateTime={inc.abierto_en}>{hora(inc.abierto_en)}</time>
        </h2>
        {primeraSenal?.texto ? <p className="relato" title={primeraSenal.texto}>{primeraSenal.texto}</p> : null}
        <p className="nota">
          {primeraSenal?.fuente === "llamada" || (inc.origen === "llamada" && !primeraSenal)
            ? "Llamada a la central"
            : primeraSenal?.fuente ?? "Monitoreo"}
          {inc.fuentes_independientes > 1 ? ` · ${inc.fuentes_independientes} fuentes independientes` : null}
        </p>
      </section>

      <ChipsCentrales caso={caso} como={como} id={id} yo={yo} ahora={ahora} />

      <EnElCaso caso={caso} />

      {gruposPendientes.filter(({ lista }) => lista.length > 0).map(({ titulo, lista }) => (
        <section key={titulo} className="bloque veto-ahora">
          <h2>
            {titulo} <Cuenta n={lista.length} />
          </h2>
          <ol className="tarjetas">
            {lista.map((p) => (
              <Propuesta key={p.id} p={p} decision={decisionDe(p)} incidente={caso.incidente_id} como={como} ahora={ahora} alDecidir={alDecidir} />
            ))}
          </ol>
        </section>
      ))}

      {enMarcha.length || vencidas.length ? (
        <section className="bloque">
          <h2>
            <Icono nombre="auto" /> En marcha <Cuenta n={enMarcha.length} />
          </h2>
          {enMarcha.length ? (
            <ol className="filas">
              {enMarcha.slice(0, EN_MARCHA_VISIBLES).map((p) => (
                <FilaEnMarcha key={p.id} p={p} decision={decisionDe(p)} unidades={caso.unidades} ahora={ahora} />
              ))}
            </ol>
          ) : null}
          {enMarcha.length > EN_MARCHA_VISIBLES ? (
            <details className="plegado">
              <summary>
                Ver más <span className="cuenta">{enMarcha.length - EN_MARCHA_VISIBLES}</span>
              </summary>
              <ol className="filas">
                {enMarcha.slice(EN_MARCHA_VISIBLES).map((p) => (
                  <FilaEnMarcha key={p.id} p={p} decision={decisionDe(p)} unidades={caso.unidades} ahora={ahora} />
                ))}
              </ol>
            </details>
          ) : null}
          {vencidas.length ? (
            <details className="plegado">
              <summary>
                Vencidas <span className="cuenta">{vencidas.length}</span>
              </summary>
              <ol className="filas">
                {vencidas.map((p) => (
                  <li key={p.id}>
                    <div className="fila cerrado">
                      {p.unidad ? <Sigla unidad={p.unidad} central={p.central} /> : null}
                      <span className="tipo">{ROL_VERBO[p.rol]}</span>
                      <span className="detalle">{p.destino.nombre ?? nombreCentral(p.central)}</span>
                      <span className="cuando">{p.vence_en ? `venció ${hora(p.vence_en)}` : "vencida"}</span>
                    </div>
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </section>
      ) : null}

      {hallazgos.length ? (
        <section className="bloque hallazgos">
          <h2><Icono nombre="robot" /> Hallazgos de especialistas <Cuenta n={hallazgos.length} /></h2>
          <ol className="pensamiento">{hallazgos.map(filaPensamiento)}</ol>
        </section>
      ) : null}

      {bitacora.length ? <Bitacora lineas={bitacora} enCurso={!cierre && !cerrado} /> : null}

      {!cerrado ? <CerrarCaso key={`${caso.incidente_id}-${como}`} caso={caso} como={como} alCerrar={alDecidir} /> : null}

      <section className="bloque">
        <h2>
          Centrales sumadas <Cuenta n={inc.centrales.length} />
        </h2>
        <ul className="filas">
          {inc.centrales.map((c) => (
            <li key={c.central}>
              <div className="fila doble">
                <span className="muestra-central" style={{ "--fuerza": colorCentral(c.central) } as CSSProperties} />
                <span className="tipo">{nombreCentral(c.central)}</span>
                {c.no_confirmado ? <span className="sin-confirmar">sin confirmar</span> : null}
                {c.motivo ? <span className="explicacion">{textoCaso(c.motivo)}</span> : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {rutas.length ? (
        <section className="bloque">
          <h2>
            Rutas probables <Cuenta n={rutas.length} />
          </h2>
          <ol className="filas">
            {rutas.map((r) => (
              <li key={r.id}>
                <div className="fila">
                  <span className="tipo">
                    {r.id} <span className="prob">{porcentaje(r.probabilidad)}</span>
                  </span>
                  <span className="detalle">{r.duracion_s != null ? `${duracion(r.duracion_s)} de viaje` : ""}</span>
                </div>
              </li>
            ))}
          </ol>
          {nota ? <p className="nota">{nota}</p> : null}
        </section>
      ) : null}

      {avisosPorAccion.length ? (
        <section className="bloque">
          <details className="plegado">
            <summary>
              Avisos a otras centrales <span className="cuenta">{avisosPorAccion.length}</span>
            </summary>
            <p className="nota">Preparado · no se envía</p>
            <ol className="filas">
              {avisosPorAccion.map(([a, ...otros]) => (
                <li key={a.id}>
                  <div className="fila doble">
                    <span className="tipo">
                      {nombreCorto(a.origen)} → {[a, ...otros].map((x) => nombreCorto(x.destino)).join(", ")}
                    </span>
                    <span className="cuando">{hora(a.armado_en)}</span>
                    <span className="explicacion">{motivoCaso(a.texto)}</span>
                  </div>
                </li>
              ))}
            </ol>
          </details>
        </section>
      ) : null}

      {senales.length ? (
        <section className="bloque">
          <details className="plegado">
            <summary>
              Señales <span className="cuenta">{senales.length}</span>
            </summary>
            <ol className="filas">
              {senales.map((s) => (
                <li key={s.id}>
                  <div className="fila doble">
                    <span className="tipo">{s.puerta === "llamada" ? "Llamada" : "Monitoreo"}</span>
                    <span className="cuando">{hora(s.hora)}</span>
                    <span className="explicacion">
                      {s.texto}
                      {s.union ? ` · Unida: ${s.union}` : ""}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          </details>
        </section>
      ) : null}

      {caso.contexto_plan || (caso.puntos_calientes && caso.puntos_calientes.total > 0) ? (
        <ContextoLugar plan={caso.contexto_plan ?? null} calor={caso.puntos_calientes && caso.puntos_calientes.total > 0 ? caso.puntos_calientes : null} />
      ) : null}

      <footer className="fuente fuente-caso">
        <span>{caso.fuente}</span>
        <span>Desde {fechaHora(inc.abierto_en)} hasta {fechaHora(periodoHasta)}</span>
        {caso.fuente_tiempos && propuestas.some((p) => p.eta_s != null) ? <span>{caso.fuente_tiempos}</span> : null}
      </footer>
    </>
  );
}

/** Cifra del título; un cero no se muestra. */
/**
 * Quién está en el caso: el auto sospechoso (lo último visto) y las unidades despachadas, con su
 * estado y velocidad. Arriba de las propuestas para que se lea primero.
 */
export function EnElCaso({ caso }: { caso: VistaCaso }) {
  const unidades = asignadasDelCaso(caso);
  const final = (caso as VistaCaso & { final?: { unidad: string | null } | null }).final ?? null;
  const captura = final?.unidad ?? null;
  const terminado = final != null || caso.resultado != null;
  const misiones = misionesPorUnidad(caso);
  const tacticas = misionesDelCaso(caso);
  const cortes = new Map(cortesDelCaso(caso).map((x) => [x.unidad, x] as const));
  const contacto = loSiguen(caso)[0]?.id ?? null;
  // Un carril por central, abierto: cada unidad con lo que hace ahora y, abajo, el dato que importa.
  const grupos = agruparPorCentral(unidades);
  if (!unidades.length) return null;
  return (
    <section className="bloque en-caso">
      <h2>
        <Icono nombre="auto" /> En el caso <Cuenta n={unidades.length} />
      </h2>
      {grupos.map((g) => (
        <section key={g.central} className="carril" style={{ "--fuerza": colorCentral(g.central) } as CSSProperties}>
          <header className="carril-cabeza">
            <span className="nombre-central">{nombreCentral(g.central)}</span>
            <span className="resumen-grupo">
              {g.unidades.length} · {resumenGrupo(g.unidades.map((u) => tareaEnCaso(u, misiones.get(u.id), captura, terminado)))}
            </span>
          </header>
          <ol className="filas">
            {g.unidades.map((u) => {
              const [que, dato] = queHaceTactico(u, tacticas.get(u.id), cortes.get(u.id), captura, terminado, contacto);
              return (
                <li key={u.id}>
                  <div className="fila carril-fila" title={nombreUnidad(u.id)}>
                    <Sigla unidad={u.id} central={u.central} />
                    <span className="carril-que">
                      <span className="carril-principal">{que}</span>
                      {dato ? <span className="carril-dato">{dato}</span> : null}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </section>
  );
}

/**
 * Qué hace la unidad, en dos líneas: «Corta R3 · en posición» / «llega 77 s antes que el auto»;
 * «Lo sigue · 41 km/h» / «lo tiene a la vista»; «Detrás · 41 km/h» / «apoyo de LCO 2». Nada de
 * «llega tarde» ni «no intervino»: eso queda en la bitácora.
 */
function queHaceTactico(
  u: UnidadCaso,
  mision: MisionCaso | undefined,
  corte: CorteMapa | undefined,
  captura: string | null,
  terminado: boolean,
  contacto: string | null,
): [string, string | null] {
  const kmh = textoVelocidad(u.velocidad_kmh);
  const conKmh = (t: string) => (kmh && kmh !== "quieta" ? `${t} · ${kmh}` : t);
  if (u.id === captura) return ["Lo atrapó", null];
  if (terminado) return [u.estado === "en_ruta" || u.estado === "asignada" ? "Vuelve a su ronda" : "En la escena", null];
  if (u.siguiendo) return mision?.apoyo ? [conKmh("Detrás"), contacto && contacto !== u.id ? `apoyo de ${siglaUnidad(contacto)}` : "de apoyo"] : [conKmh("Lo sigue"), "lo tiene a la vista"];
  if (corte) {
    const margen = corte.margen_s != null && corte.margen_s > 0 ? `llega ${Math.round(corte.margen_s)} s antes que el auto` : null;
    return [corte.en_posicion ? `Corta ${corte.ruta ?? "la ruta"} · en posición` : conKmh(`Va a cortar ${corte.ruta ?? "la ruta"}`), margen];
  }
  if (mision?.rol === "seguir" && (u.estado === "en_ruta" || u.estado === "asignada")) return [conKmh("Va a seguirlo"), lugarCorto(mision.nombre)];
  if (mision?.rol === "observar") return [u.estado === "ocupada" ? "Observa" : conKmh("Va a observar"), lugarCorto(mision.nombre)];
  if (u.estado === "ocupada") return ["Espera", lugarCorto(mision?.nombre) ?? "en su punto"];
  if (u.estado === "en_ruta" || u.estado === "asignada") return [conKmh("En camino"), lugarCorto(mision?.nombre)];
  return [ESTADO_UNIDAD_TEXTO[u.estado] ?? u.estado, null];
}

/** El destino sin la cola «a la altura de…», que no cabe en una línea del carril. */
function lugarCorto(nombre: string | null | undefined): string | null {
  if (!nombre) return null;
  return nombre.split(/,| a la altura de /)[0].trim() || nombre;
}

type UnidadCaso = VistaCaso["unidades"][number];

/** Las unidades por central: Carabineros primero, luego las municipales por nombre. */
export function agruparPorCentral<T extends { central: CentralId }>(unidades: readonly T[]): { central: CentralId; unidades: T[] }[] {
  const grupos = new Map<CentralId, T[]>();
  for (const u of unidades) grupos.set(u.central, [...(grupos.get(u.central) ?? []), u]);
  return [...grupos.entries()]
    .map(([central, us]) => ({ central, unidades: us }))
    .sort((a, b) => (a.central === "carabineros" ? -1 : b.central === "carabineros" ? 1 : nombreCentral(a.central).localeCompare(nombreCentral(b.central), "es")));
}

export type TareaEnCaso = "atrapo" | "sigue" | "corta" | "detras" | "espera" | "vuelve" | "escena" | "otra";

/** Lo que hace la unidad en el caso, en una categoría (para el resumen del grupo). */
export function tareaEnCaso(u: Pick<UnidadCaso, "id" | "estado" | "siguiendo">, mision: MisionUnidad | undefined, captura: string | null, terminado: boolean): TareaEnCaso {
  if (u.id === captura) return "atrapo";
  if (u.siguiendo) return "sigue";
  if (u.estado === "en_ruta" || u.estado === "asignada") {
    if (terminado) return "vuelve";
    return mision?.rol === "seguir" || mision?.rol === "observar" ? "detras" : "corta";
  }
  if (u.estado === "ocupada") return terminado ? "escena" : "espera";
  return "otra";
}

const TAREA_TEXTO: Readonly<Record<TareaEnCaso, [string, string]>> = {
  atrapo: ["lo atrapó", "lo atraparon"],
  sigue: ["lo sigue", "lo siguen"],
  corta: ["corta", "cortan"],
  detras: ["va detrás", "van detrás"],
  espera: ["espera", "esperan"],
  vuelve: ["vuelve", "vuelven"],
  escena: ["en la escena", "en la escena"],
  otra: ["otra", "otras"],
};

/** «2 cortan · 3 van detrás · 1 espera», en ese orden. */
export function resumenGrupo(tareas: readonly TareaEnCaso[]): string {
  const orden: TareaEnCaso[] = ["atrapo", "sigue", "corta", "detras", "espera", "escena", "vuelve", "otra"];
  return orden
    .map((t) => [t, tareas.filter((x) => x === t).length] as const)
    .filter(([, n]) => n > 0)
    .map(([t, n]) => `${n} ${TAREA_TEXTO[t][n === 1 ? 0 : 1]}`)
    .join(" · ");
}

type MisionUnidad = { rol: PropuestaCaso["rol"]; destino: string | null };

/** La última misión ejecutada de cada unidad (rol y destino), contando los cambios de unidad. */
function misionesPorUnidad(caso: VistaCaso): Map<string, MisionUnidad> {
  const m = new Map<string, MisionUnidad>();
  const decisiones = new Map(caso.decisiones.map((d) => [d.propuesta_id, d]));
  // En el orden en que se decidieron: la última misión de cada unidad manda.
  const hora = (id: string) => Date.parse(decisiones.get(id)?.hora ?? "") || 0;
  const orden = [...caso.propuestas].sort((a, b) => hora(a.id) - hora(b.id));
  for (const p of orden) {
    if (p.estado !== "confirmada" && p.estado !== "cambiada") continue;
    const cambio = decisiones.get(p.id)?.cambio_a ?? null;
    const unidad = cambio?.unidad ?? p.unidad;
    if (unidad) m.set(unidad, { rol: p.rol, destino: (cambio?.destino ?? p.destino).nombre ?? null });
  }
  return m;
}


function Cuenta({ n }: { n: number }) {
  return n > 0 ? <span className="cuenta">{n}</span> : null;
}

/** La sigla de una unidad con la franja de su central (la .etiqueta del MCP). */
function Sigla({ unidad, central, antes }: { unidad: string; central: CentralId; antes?: string | null }) {
  return (
    <span className="sigla" style={{ "--fuerza": colorCentral(central) } as CSSProperties} title={nombreUnidad(unidad)}>
      {siglaUnidad(unidad)}
      {antes && antes !== unidad ? <s className="antes">{siglaUnidad(antes)}</s> : null}
    </span>
  );
}

/**
 * Una propuesta ya resuelta en una fila: quién, qué, dónde y su estado. Lo que acaba de salir
 * destella una vez (la fila se monta al dejar de estar pendiente).
 */
function FilaEnMarcha({ p, decision, unidades, ahora }: {
  p: PropuestaCaso;
  decision: VistaCaso["decisiones"][number] | null;
  unidades: VistaCaso["unidades"];
  ahora: number;
}) {
  const textoEstado = textoEstadoPropuesta(p, decision);
  const estado = textoEstado === "Ejecutada sin veto" ? "Despachada por Argos" : textoEstado;
  const sale = p.estado === "confirmada" || p.estado === "cambiada";
  const [destello] = useState(() => sale && decision != null && ahora - Date.parse(decision.hora) < 6_000);
  const clase = esAvisoPlaybook(p) ? "avisado" : sale ? "sale" : p.estado === "frenada" || p.estado === "rechazada" ? "frenada" : "";
  if (esAvisoPlaybook(p)) {
    return (
      <li>
        <div className="fila" title={motivoCaso(p.motivo)}>
          <span className="tipo">Aviso a {nombreCentral(p.central)}</span>
          <span className="detalle">{motivoCaso(p.motivo)}</span>
          <span className={`cuando estado-fila ${clase}`}>{estado}</span>
        </div>
      </li>
    );
  }
  const cambioA = decision?.cambio_a ?? null;
  const unidad = cambioA?.unidad ?? p.unidad;
  const movil = sale ? unidades.find((u) => u.id === unidad) : null;
  const situacion = movil && (movil.estado === "en_ruta" || movil.estado === "ocupada") ? ESTADO_UNIDAD_TEXTO[movil.estado] : null;
  const destino = cambioA?.destino ?? p.destino;
  return (
    <li>
      <div className="fila" title={motivoCaso(p.motivo)}>
        {unidad ? <Sigla unidad={unidad} central={p.central} antes={cambioA ? p.unidad : null} /> : null}
        <span className="tipo rol">{unidad ? ROL_VERBO[p.rol] : `${ROL_TEXTO[p.rol]} · sin unidad`}</span>
        <span className="detalle">{[destino.nombre ?? nombreCentral(p.central), situacion].filter(Boolean).join(" · ")}</span>
        <span className={`cuando estado-fila ${clase}${destello ? " destello" : ""}`}>{estado}</span>
      </div>
    </li>
  );
}

/**
 * Una línea por evento, con la más nueva arriba. La clave del evento conserva las filas entre lecturas.
 */
function filaPensamiento(l: LineaPensamiento) {
  return (
    <li key={l.id} className={`linea-pensamiento actor-${l.actor}`} style={{ "--fuerza": colorLinea(l) } as CSSProperties} title={`Fuente: ${l.fuente}`}>
      <time className="cuando" dateTime={l.hora}>{hora(l.hora)}</time>
      <span className="actor">{rotuloActor(l)}</span>
      <span className="texto">{l.texto}</span>
    </li>
  );
}

/** Líneas de la bitácora a la vista en el caso: las últimas; el resto se pliega. */
const BITACORA_VISIBLES = 3;
/** Filas de «En marcha» a la vista; el resto se pliega. */
const EN_MARCHA_VISIBLES = 3;

function Bitacora({ lineas, enCurso }: { lineas: LineaPensamiento[]; enCurso: boolean }) {
  const resto = lineas.slice(BITACORA_VISIBLES);
  return (
    <section className="bloque bitacora" aria-live="polite">
      <h2>
        Bitácora <Cuenta n={lineas.length} />
        {enCurso ? <span className="derecha">
          <span className="en-vivo" aria-hidden="true" /> en vivo
        </span> : null}
      </h2>
      <ol className="pensamiento">{lineas.slice(0, BITACORA_VISIBLES).map(filaPensamiento)}</ol>
      {resto.length ? (
        <details className="plegado">
          <summary>
            Ver más <span className="cuenta">{resto.length}</span>
          </summary>
          <ol className="pensamiento">{resto.map(filaPensamiento)}</ol>
        </details>
      ) : null}
    </section>
  );
}

/**
 * Reloj del caso desde que se abrió (inc.abierto_en). Al cerrar se fija con la hora del final
 * (D2); sin ella se oculta, para no detenerlo en una hora inventada.
 */
function Reloj({ abierto, ahora, cierre }: { abierto: string; ahora: number; cierre: Cierre | null }) {
  const desde = Date.parse(abierto);
  if (!Number.isFinite(desde) || !ahora) return null;
  if (cierre) {
    if (cierre.duracion_s == null) return null;
    return (
      <span className={`reloj-caso fijo ${cierre.resultado}`} title="Desde la primera señal hasta el final">
        {textoReloj(cierre.duracion_s)}
      </span>
    );
  }
  return (
    <span className="reloj-caso" title="Tiempo desde la primera señal">
      {textoReloj((ahora - desde) / 1000)}
    </span>
  );
}

/** Cerrar el caso: lo decide una persona, con motivo. Sin «corroborado», no cuenta para el plan. */
function CerrarCaso({ caso, como, alCerrar }: { caso: VistaCaso; como: CentralId; alCerrar: () => void }) {
  const yo = useYo().data ?? null;
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [corroborado, setCorroborado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!yo?.operador) return null;
  const quien = centralQueCierra(caso, como, yo);

  async function cerrar(central: CentralId) {
    setEnviando(true);
    setError(null);
    try {
      await cerrarCaso(caso.incidente_id, { central, motivo, corroborado });
      setAbierto(false);
      alCerrar();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cerrar el caso.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section className="bloque cerrar-caso">
      {"porQue" in quien ? (
        <span className="nota">{quien.porQue}</span>
      ) : !abierto ? (
        <button type="button" className="accion" onClick={() => setAbierto(true)}>
          Cerrar caso
        </button>
      ) : (
        <form
          className="cierre-form"
          onSubmit={(e) => {
            e.preventDefault();
            void cerrar(quien.central);
          }}
        >
          <span className="freno-titulo">Cierra {nombreCentral(quien.central)}. ¿Por qué?</span>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={500} placeholder="Motivo del cierre" aria-label="Motivo del cierre" autoFocus />
          <label>
            <input type="checkbox" checked={corroborado} onChange={(e) => setCorroborado(e.target.checked)} />
            El hecho está corroborado (cuenta para el plan de patrullaje)
          </label>
          <div className="motivos">
            <button type="submit" className="accion frenar" disabled={enviando || !motivo.trim()}>
              {enviando ? "Cerrando…" : "Cerrar caso"}
            </button>
            <button type="button" className="accion" disabled={enviando} onClick={() => setAbierto(false)}>
              Cancelar
            </button>
          </div>
        </form>
      )}
      {error ? (
        <p className="aviso" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** B3: el final del caso en una línea, quién, dónde y en cuánto. */
function BandaCierre({ cierre }: { cierre: Cierre }) {
  const atrapado = cierre.resultado === "atrapado";
  const quien = cierre.unidad
    ? `${siglaUnidad(cierre.unidad)}${cierre.central ? ` (${nombreCentral(cierre.central)})` : ""}`
    : cierre.central
      ? nombreCentral(cierre.central)
      : null;
  const donde = cierre.punto ? ` en ${cierre.punto}` : "";
  const accion = accionCierre(cierre);
  const escape = atrapado ? null : escapeCierre(cierre);
  const detalle = [
    escape ? `${escape.charAt(0).toUpperCase()}${escape.slice(1)}` : null,
    quien ? (atrapado ? `${quien} ${accion}${donde}` : `Último corte: ${quien}${donde}`) : null,
    cierre.duracion_s != null ? `${textoReloj(cierre.duracion_s).slice(2)} desde la llamada` : null,
    `${cierre.centrales} ${cierre.centrales === 1 ? "central" : "centrales"}`,
  ].filter(Boolean);
  return (
    <section className={`banda-cierre ${cierre.resultado}`} role="status" aria-live="polite">
      <p className="banda-titulo">
        <span>{atrapado ? "Atrapado" : "Escapó"}</span>
        {cierre.hora ? <span className="banda-hora">{hora(cierre.hora)}</span> : null}
      </p>
      <p className="banda-detalle">{detalle.join(" · ")}</p>
    </section>
  );
}

/** B1 (5): las centrales del caso como chips: franja de color, pendientes y un punto que late si corre un veto. */
function ChipsCentrales({ caso, como, id, yo, ahora }: { caso: VistaCaso; como: CentralId; id: string; yo: Parameters<typeof centralesVerComo>[1]; ahora: number }) {
  const lista = centralesVerComo(caso, yo);
  return (
    <nav className="chips-centrales" aria-label="Ver como">
      {lista.map((c) => {
        const activa = c === como;
        if (c === "general") {
          return (
            <button
              key={c}
              type="button"
              className="chip-central general"
              aria-pressed={activa}
              title="Ve todas las centrales; para frenar o cambiar, elige una"
              onClick={() => irA({ tipo: "caso", id, como: c })}
            >
              General
            </button>
          );
        }
        const suyas = caso.propuestas.filter((p) => p.central === c && p.estado === "pendiente");
        const corriendo = suyas.some((p) => (segundosVeto(p, ahora) ?? 0) > 0);
        const m = /^municipal-(\d{5})$/.exec(c);
        return (
          <button
            key={c}
            type="button"
            className="chip-central"
            style={{ "--fuerza": colorCentral(c) } as CSSProperties}
            aria-pressed={activa}
            title={`${nombreCentral(c)}${corriendo ? ": ventana de veto corriendo" : ""}`}
            onClick={() => irA({ tipo: "caso", id, como: c })}
          >
            <span className="nombre">{m ? nombreComuna(m[1]) : nombreCentral(c)}</span>
            {suyas.length ? <span className="pendientes">{suyas.length}</span> : null}
            {corriendo ? <span className="late" aria-label="veto corriendo" /> : null}
          </button>
        );
      })}
    </nav>
  );
}

/** Contexto del lugar (#26, #30): plan del turno del sector y hechos recientes cerca, cada uno con su fuente y período. */
function ContextoLugar({ plan, calor }: { plan: ContextoPlanCaso | null; calor: CapaPuntosCalientes | null }) {
  const tipos = calor ? tiposFrecuentes(calor) : [];
  return (
    <section className="bloque">
      <details className="plegado">
        <summary>Contexto del lugar</summary>
        <ul className="filas">
          {plan ? (
            <li>
              <div className="fila doble">
                <span className="tipo">Plan del turno</span>
                <span className="detalle">{textoSectorPlan(plan)}</span>
                <span className="explicacion" title={plan.nota}>
                  {plan.fuente}
                </span>
              </div>
            </li>
          ) : null}
          {calor ? (
            <li>
              <div className="fila doble">
                <span className="tipo">
                  <Icono nombre="prensa" /> {cuantos(calor.total, "hecho reciente", "hechos recientes")}
                </span>
                <span className="detalle">
                  a {numeroKm(calor.radio_m)} · {calor.parecidos} parecidos{tipos.length ? ` · ${tipos.join(", ")}` : ""}
                </span>
                <span className="explicacion" title={calor.limites}>
                  {periodoCalor(calor)} · {calor.fuente}
                </span>
              </div>
            </li>
          ) : null}
        </ul>
      </details>
    </section>
  );
}

/** Los 3 tipos con más hechos en la capa. */
function tiposFrecuentes(calor: CapaPuntosCalientes): string[] {
  const cuenta = new Map<string, number>();
  for (const p of calor.puntos) for (const t of p.tipos) cuenta.set(t, (cuenta.get(t) ?? 0) + p.n);
  return [...cuenta.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([t]) => textoTipoHecho(t).toLowerCase());
}

/** «Carabineros», «Las Condes»: el nombre de la central sin «Seguridad». */
const nombreCorto = (c: CentralId) => nombreCentral(c).replace(/^Seguridad (?:municipal de )?/, "");

const numeroKm = (m: number) => `${(m / 1000).toLocaleString("es-CL", { maximumFractionDigits: 1 })} km`;

function Propuesta({
  p,
  decision,
  incidente,
  como,
  ahora,
  alDecidir,
}: {
  p: PropuestaCaso;
  decision: VistaCaso["decisiones"][number] | null;
  incidente: string;
  como: CentralId;
  ahora: number;
  alDecidir: () => void;
}) {
  const operador = useYo().data?.operador ?? "";
  const [modo, setModo] = useState<"botones" | "rechazo" | "cambio">("botones");
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);
  const decide = puedeDecidir(p, como);
  // Un aviso del playbook a otra central no mueve unidades: sin rol ni «sin unidad».
  const aviso = esAvisoPlaybook(p);
  // D32: despachos y cortes se ejecutan solos al terminar la ventana de veto. Dentro de la
  // ventana, el operador frena (con un motivo de un clic) o cambia (una de las alternativas que
  // calculó el motor: se ejecuta esa versión). Lo que espera aprobación (cerrar, o todo si
  // CONFIG.autonomia vuelve a "aprobacion") sigue con Confirmar y Rechazar.
  const veto = p.autonomia === "veto";
  const quedan = segundosVeto(p, ahora);
  const rechazo: Accion = veto ? "frenar" : "rechazar";

  // Largo de la ventana para la barra: el mayor resto visto, como mínimo VETO_MIN_S.
  const [maxVisto, setMaxVisto] = useState(0);
  if (quedan != null && quedan > maxVisto) setMaxVisto(quedan);
  // Al dejar de estar pendiente: destello una vez y sin errores colgados de la ventana.
  const [estadoVisto, setEstadoVisto] = useState(p.estado);
  const [destello, setDestello] = useState(false);
  if (estadoVisto !== p.estado) {
    setEstadoVisto(p.estado);
    if (estadoVisto === "pendiente") {
      // Destella solo lo que sale (ejecutada por Argos, confirmada o cambiada), no lo frenado.
      setDestello(p.estado === "confirmada" || p.estado === "cambiada");
      setModo("botones");
      if (mensaje && !mensaje.ok) setMensaje(null);
    }
  }

  // Las alternativas se piden apenas hay una ventana de veto que esta central puede usar: así
  // «Cambiar» las muestra sin esperar al motor.
  const alternativas = useAlternativas(incidente, p.central, p.id, decide && veto);

  async function enviar(accion: Accion | "cambiar", extra: { motivo?: string; cambio?: CuerpoDecision } = {}) {
    const cuerpo = accion === "cambiar" ? (extra.cambio ?? null) : cuerpoDecision(accion, extra.motivo ?? motivo);
    if (!cuerpo || typeof cuerpo === "string") {
      setMensaje({ ok: false, texto: cuerpo ?? "Elige una alternativa." });
      return;
    }
    setEnviando(true);
    setMensaje(null);
    try {
      const d = await decidir(p.central, p.id, cuerpo);
      const hecho = accion === "confirmar" ? "Confirmada" : accion === "cambiar" ? "Cambiada" : accion === "frenar" ? "Frenada" : "Rechazada";
      const efecto =
        accion === "cambiar" && cuerpo.alternativa
          ? ` Sale ${siglaUnidad(cuerpo.alternativa.unidad)} en su lugar.`
          : accion === "confirmar"
            ? " Se ejecuta."
            : ` No se ejecuta${extra.motivo ? `: ${extra.motivo.toLowerCase()}` : ""}.`;
      setMensaje({ ok: true, texto: `${hecho} a las ${hora(d.hora)}.${efecto}` });
      setModo("botones");
      alDecidir();
    } catch (e) {
      setMensaje({ ok: false, texto: e instanceof Error ? e.message : "No se pudo registrar la decisión." });
    } finally {
      setEnviando(false);
    }
  }

  const corriendo = quedan != null && quedan > 0;
  const critico = corriendo && quedan <= VETO_CRITICO_S;
  const fraccion = corriendo ? fraccionVeto(p.vence_en, ahora, Math.max(VETO_MIN_S, maxVisto)) : 0;
  const textoEstado = textoEstadoPropuesta(p, decision);
  const estado = textoEstado === "Ejecutada sin veto" ? "Despachada por Argos" : textoEstado;
  // Lo cambiado (otra unidad u otro punto) es lo que sale: se muestra eso, con la original al lado.
  const cambioA = decision?.cambio_a ?? null;
  const unidad = cambioA?.unidad ?? p.unidad;
  const destino = cambioA?.destino ?? p.destino;
  const sinOperador = !operador ? <span className="nota">Falta iniciar sesión: no puedes decidir.</span> : null;
  const lugar = destino.nombre ?? `${destino.lat.toFixed(4)}, ${destino.lon.toFixed(4)}`;

  const eta = cambioA ? cambioA.eta_unidad_s : p.eta_s;
  const margen = cambioA ? cambioA.margen_s : p.margen_s;
  const destinoTexto = [
    lugar,
    eta === 0 ? "en posición" : eta != null ? `llega en ${reloj(eta)}` : "",
    margen != null ? (margen >= 0 ? `margen ${reloj(margen)}` : `${reloj(-margen)} tarde`) : "",
    p.estado === "pendiente" && !veto && p.vence_en ? vence(p.vence_en, ahora) : "",
  ].filter(Boolean);

  return (
    <li
      className={`tarjeta-veto ${p.estado}${corriendo ? " en-veto" : ""}${critico ? " critico" : ""}`}
      style={{ "--fuerza": colorCentral(p.central) } as CSSProperties}
    >
      {corriendo ? (
        <span className="barra-veto" aria-hidden="true">
          <span style={{ transform: `scaleX(${fraccion})` }} />
        </span>
      ) : null}
      <div className="cabeza">
        {aviso ? (
          <>
            <span className="rol">Aviso</span>
            <span className="central">a {nombreCentral(p.central)}</span>
          </>
        ) : (
          <>
            {unidad ? <Sigla unidad={unidad} central={p.central} antes={cambioA ? p.unidad : null} /> : null}
            <span className="rol">{unidad ? ROL_VERBO[p.rol] : `${ROL_TEXTO[p.rol]} · sin unidad`}</span>
            <span className="central">{nombreCentral(p.central)}</span>
          </>
        )}
        {corriendo ? (
          <span className="cuenta-veto" role="timer" aria-label={`Sale en ${quedan} segundos`}>
            <small>sale en</small>
            {quedan}
            <small>s</small>
          </span>
        ) : (
          <span className={`estado-veto${destello ? " destello" : ""}`}>{quedan === 0 ? "Saliendo…" : estado}</span>
        )}
      </div>
      <p className="destino">{destinoTexto.join(" · ")}</p>
      {motivoCaso(p.motivo) ? <p className="motivo">{motivoCaso(p.motivo)}</p> : null}
      {decide && !(veto && quedan === 0) ? (
        <div className="acciones">
          {modo === "rechazo" ? (
            <div className="freno">
              <span className="freno-titulo">{veto ? "¿Por qué la frenas?" : "¿Por qué la rechazas?"}</span>
              <div className="motivos">
                {MOTIVOS_FRENO.map((m) => (
                  <button key={m} type="button" className="accion motivo-freno" disabled={enviando || !operador} onClick={() => void enviar(rechazo, { motivo: m })}>
                    {m}
                  </button>
                ))}
              </div>
              <form
                className="rechazo"
                onSubmit={(e) => {
                  e.preventDefault();
                  void enviar(rechazo);
                }}
              >
                <input
                  value={motivo}
                  maxLength={300}
                  placeholder="Otro motivo (opcional)"
                  aria-label={veto ? "Otro motivo del freno" : "Otro motivo del rechazo"}
                  onChange={(e) => setMotivo(e.target.value)}
                />
                <button type="submit" className="accion frenar" disabled={enviando || !operador || motivo.trim().length < 3}>
                  {veto ? "Frenar" : "Rechazar"}
                </button>
                <button type="button" className="accion" disabled={enviando} onClick={() => setModo("botones")}>
                  Cancelar
                </button>
              </form>
            </div>
          ) : modo === "cambio" ? (
            <Alternativas
              estado={alternativas}
              enviando={enviando}
              operador={operador}
              alElegir={(cuerpo) => void enviar("cambiar", { cambio: cuerpo })}
              alCancelar={() => setModo("botones")}
            />
          ) : veto ? (
            <>
              <button type="button" className="accion frenar" disabled={enviando || !operador} onClick={() => setModo("rechazo")}>
                <Icono nombre="frenar" className="icono" />
                Frenar
              </button>
              <button type="button" className="accion" disabled={enviando || !operador} onClick={() => setModo("cambio")}>
                <Icono nombre="cambiar" className="icono" />
                Cambiar
              </button>
              {sinOperador}
            </>
          ) : (
            <>
              <button type="button" className="accion confirmar" disabled={enviando || !operador} onClick={() => void enviar("confirmar")}>
                <Icono nombre="confirmar" className="icono" />
                {enviando ? "Enviando…" : "Confirmar"}
              </button>
              <button type="button" className="accion" disabled={enviando || !operador} onClick={() => setModo("rechazo")}>
                Rechazar
              </button>
              {sinOperador}
            </>
          )}
        </div>
      ) : null}
      {mensaje && (mensaje.ok || p.estado === "pendiente") ? (
        <p className={mensaje.ok ? "hecho" : "aviso"} role={mensaje.ok ? "status" : "alert"}>
          {mensaje.texto}
        </p>
      ) : null}
    </li>
  );
}

/**
 * Cambiar dentro de la ventana de veto (D32): las mejores alternativas que calculó el motor de
 * argos-agents, como filas. Un clic registra "cambiada" con esa unidad y ese punto: argos-agents
 * vuelve a calcular la opción y la ejecuta en vez de la propuesta. Aquí no se inventa ningún tiempo.
 */
function Alternativas({
  estado,
  enviando,
  operador,
  alElegir,
  alCancelar,
}: {
  estado: ReturnType<typeof useAlternativas>;
  enviando: boolean;
  operador: string;
  alElegir: (cuerpo: CuerpoDecision) => void;
  alCancelar: () => void;
}) {
  const { data: alt, error, isLoading } = estado;
  const filas = alt ? mejoresAlternativas(alt, 3) : [];
  return (
    <div className="cambio">
      {!alt ? (
        <p className={error ? "aviso" : "nota"} role={error ? "alert" : undefined}>
          {error ? error.message : isLoading ? "Calculando otras unidades y puntos con el motor…" : "Sin alternativas."}
        </p>
      ) : filas.length === 0 ? (
        <p className="nota">El motor no encontró otra unidad ni otro punto para esta acción.</p>
      ) : (
        <ol className="alternativas">
          {filas.map((f) => (
            <li key={`${f.unidad}-${f.punto}`}>
              <button
                type="button"
                className="alternativa"
                disabled={enviando || !operador}
                onClick={() => {
                  const cuerpo = cuerpoCambio(alt, f.unidad, f.punto);
                  if (typeof cuerpo !== "string") alElegir(cuerpo);
                }}
              >
                <Sigla unidad={f.unidad} central={alt.central} />
                <span className="donde">{f.nombrePunto}</span>
                <span className="eta">llega en {duracion(f.eta_unidad_s)}</span>
                <span className={`delta${f.delta_s == null ? "" : f.delta_s > 0 ? " mas" : f.delta_s < 0 ? " menos" : ""}`}>
                  {f.delta_s != null
                    ? textoDiferenciaMargen(f.delta_s)
                    : textoMargen(f.margen_s)}
                  {f.linea_recta ? " · línea recta" : ""}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {alt ? (
        <p className="fuente">
          {alt.fuente} · calculado a las {hora(alt.calculado_en)}.{alt.avisos.length ? ` ${alt.avisos.join(" ")}` : ""}
        </p>
      ) : null}
      <div className="acciones">
        <button type="button" className="accion" disabled={enviando} onClick={alCancelar}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

/** 281 → "4:41"; 7 → "0:07": tiempos de la tarjeta, como el reloj. */
function reloj(segundos: number): string {
  const s = Math.max(0, Math.round(segundos));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
