"use client";

import { type CSSProperties, useState } from "react";

import {
  type Accion,
  avisosDelCaso,
  centralesVerComo,
  colorCentral,
  cuerpoCambio,
  cuerpoDecision,
  duracion,
  esAvisoPlaybook,
  hace,
  hora,
  marcaIA,
  nivelDe,
  NIVEL_TEXTO,
  nombreCentral,
  nombreComuna,
  periodoCalor,
  porcentaje,
  propuestasPara,
  puedeDecidir,
  quienDecidio,
  ROL_TEXTO,
  segundosVeto,
  sinPrefijoRechazo,
  textoEstadoPropuesta,
  textoMargen,
  textoSectorPlan,
  textoTipo,
  textoTipoHecho,
  vence,
  vencidasPara,
  verboDecision,
} from "@/argos/adaptadores";
import { decidir, type ErrorArgos, useAlternativas, useYo } from "@/argos/api";
import { irA, useAhora } from "@/argos/estado";
import {
  type Cierre,
  type FinalCaso,
  fraccionVeto,
  mejoresAlternativas,
  MOTIVOS_FRENO,
  resumenCierre,
  textoDiferenciaMargen,
  textoReloj,
} from "@/argos/texto";
import { colorLinea, FILAS_VISIBLES, lineasBitacora, motivoCaso, rotuloActor, textoCaso } from "@/argos/pensamiento";
import { siglaUnidad } from "@/argos/unidades";
import type { CapaPuntosCalientes, CentralId, ContextoPlanCaso, CuerpoDecision, LineaPensamiento, PropuestaCaso, VistaCaso } from "@/argos/tipos";

import "./panel-caso.css";

/** Ventana de veto mínima que se supone para la barra si se abre el caso con la ventana ya corriendo (CONFIG.autonomia.veto_s). */
const VETO_MIN_S = 15;
/** Últimos segundos de la ventana en color crítico. */
const VETO_CRITICO_S = 5;

interface Props {
  id: string;
  como: CentralId;
  caso: VistaCaso | null;
  error: ErrorArgos | undefined;
  cargando: boolean;
  alDecidir: () => void;
}

export function PanelCaso({ id, como, caso, error, cargando, alDecidir }: Props) {
  const ahora = useAhora();
  const yo = useYo().data ?? null;

  if (!caso) {
    return (
      <>
        <Volver />
        <h1 className="pregunta">¿Cómo va el caso?</h1>
        {error ? (
          <p className="aviso" role="alert">
            {error.estado === 404 ? "Ese incidente ya no está abierto o no existe." : error.message}{" "}
            {error.estado === 404 ? "" : "Reintento cada 5 s."}
          </p>
        ) : (
          <p className="vacio">{cargando ? "Cargando el caso…" : "Sin datos del caso."}</p>
        )}
      </>
    );
  }

  const inc = caso.incidente;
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
  const pendientes = propuestas.filter((p) => p.estado === "pendiente").length;
  const veh = inc.vehiculo;
  const vehiculo = veh ? [veh.descripcion, veh.marca_modelo, veh.color].filter(Boolean).join(" ") : "";
  // `final` (D2) es opcional: sin él, la banda sale de la última acción ejecutada, sin hora.
  const cierre = resumenCierre(caso as VistaCaso & { final?: FinalCaso | null });

  const bloquePropuestas = (
    <section className="bloque">
      <h2>
        Propuestas {como === "general" ? "de todas las centrales" : `de ${nombreCentral(como)}`}
        <span className="cuenta">{pendientes} por decidir</span>
      </h2>
      {como === "general" && !cierre && pendientes ? <p className="nota">La vista general solo mira: elige una central arriba para frenar o cambiar.</p> : null}
      {propuestas.length === 0 ? <p className="vacio">Esta central no tiene propuestas vigentes en el caso.</p> : null}
      <ol className="propuestas">
        {propuestas.map((p) => (
          <Propuesta
            key={p.id}
            p={p}
            decision={caso.decisiones.find((d) => d.propuesta_id === p.id) ?? null}
            compacta={p.estado !== "pendiente"}
            incidente={caso.incidente_id}
            como={como}
            ahora={ahora}
            alDecidir={alDecidir}
          />
        ))}
      </ol>
      {vencidas.length ? (
        <details className="vencidas">
          <summary>
            Vencidas sin decisión <span className="cuenta">{vencidas.length}</span>
          </summary>
          <ol className="propuestas">
            {vencidas.map((p) => (
              <li key={p.id} className="propuesta vencida" style={{ "--central": colorCentral(p.central) } as CSSProperties}>
                <div className="cabeza">
                  <span className="rol">{ROL_TEXTO[p.rol]}</span>
                  <span className="quien">
                    {p.unidad ? siglaUnidad(p.unidad) : "sin unidad"} · {nombreCentral(p.central)}
                  </span>
                  <span className="estado vencida">Vencida</span>
                </div>
                <p className="destino">
                  {p.destino.nombre ?? `${p.destino.lat.toFixed(4)}, ${p.destino.lon.toFixed(4)}`}
                  {p.vence_en ? ` · venció a las ${hora(p.vence_en)}` : ""}
                </p>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );

  const bloqueAvisos = avisos.length ? (
    <details className="bloque plegado avisos-caso">
      <summary>
        Avisos a otras centrales <span className="cuenta">{avisosPorAccion.length}</span>
        <span className="marca-aviso" title="Aviso preparado para las otras centrales del caso: no se envía a nadie real.">
          Preparado · no se envía
        </span>
      </summary>
      <ol className="senales avisos">
        {avisosPorAccion.map(([a, ...otros]) => (
          <li key={a.id}>
            <span className="cuando">{hora(a.armado_en)}</span>
            <span className="fuente-senal">
              {nombreCorto(a.origen)} → {[a, ...otros].map((x) => nombreCorto(x.destino)).join(", ")}
            </span>
            <span className="texto">{textoCaso(a.texto)}</span>
          </li>
        ))}
      </ol>
      <p className="nota">Se arman cuando la acción se ejecuta. Frenar no arma aviso. No se envían a nadie real.</p>
    </details>
  ) : null;
  // Ya salió una unidad a cortar: la línea «Ninguna unidad llega antes que el auto» confunde.
  const hayCorte = caso.propuestas.some((p) => p.rol === "interceptar" && (p.estado === "confirmada" || p.estado === "cambiada"));
  const bitacora = caso.pensamiento?.length ? <Bitacora lineas={lineasBitacora(caso.pensamiento, hayCorte)} /> : null;

  return (
    <>
      <Volver />
      <h1 className="pregunta">
        <span className={`punto ${cierre ? "apagado" : nivel}`} /> ¿Cómo va el caso? {textoTipo(inc.tipo)}
        <Reloj abierto={inc.abierto_en} ahora={ahora} cierre={cierre} />
      </h1>
      <p className="ficha">
        {inc.comuna_origen && inc.comuna_actual && inc.comuna_origen !== inc.comuna_actual
          ? `${nombreComuna(inc.comuna_origen)} → ${nombreComuna(inc.comuna_actual)}`
          : nombreComuna(inc.comuna_actual ?? inc.comuna_origen ?? null)}{" "}
        · {cierre ? "Cerrado" : NIVEL_TEXTO[nivel]}
        {inc.arma ? " · con arma" : ""}
        {vehiculo ? ` · ${vehiculo}` : ""}
        {inc.huida ? ` · huida al ${inc.huida.direccion}${inc.huida.punto ? ` por ${inc.huida.punto}` : ""}` : ""}
        {" · abierto "}
        {hace(inc.abierto_en, ahora)} por {inc.origen === "llamada" ? "llamada" : "monitoreo"}
      </p>
      {cierre ? <BandaCierre cierre={cierre} /> : null}
      {error ? (
        <p className="aviso" role="alert">
          {error.message} Muestro la última versión ({hora(caso.generado_en)}).
        </p>
      ) : null}

      <ChipsCentrales caso={caso} como={como} id={id} yo={yo} ahora={ahora} />
      {yo?.modo === "demo" ? (
        <p className="nota nota-cuenta">Modo demo: decides como cualquier central.</p>
      ) : yo?.modo === "sin_asignar" ? (
        <p className="nota nota-cuenta">Tu cuenta no tiene central asignada: solo la vista general, sin decidir.</p>
      ) : null}

      {cierre && pendientes === 0 ? (
        <>
          {bitacora}
          <details className="plegado">
            <summary>
              Propuestas{avisos.length ? " y avisos" : ""} del caso <span className="cuenta">{propuestas.length + avisosPorAccion.length}</span>
            </summary>
            {bloquePropuestas}
            {bloqueAvisos}
          </details>
        </>
      ) : (
        <>
          {bloquePropuestas}
          {bitacora}
          {bloqueAvisos}
        </>
      )}

      <section className="bloque">
        <h2>
          Rutas probables <span className="cuenta">{caso.rutas.length}</span>
        </h2>
        <ol className="lineas">
          {caso.rutas.map((r, i) => (
            <li key={r.id}>
              <div className="linea estatica">
                <span className={`trazo prevista${i === 0 ? "" : " tenue"}`} />
                <span className="principal">{r.id}</span>
                <span className="resto">
                  {porcentaje(r.probabilidad)} · {duracion(r.duracion_s)} de viaje
                </span>
              </div>
            </li>
          ))}
        </ol>
        <p className="nota">
          {caso.zona ? `Zona alcanzable a ${caso.zona.velocidad_kmh} km/h: ${caso.zona.isocronas.map((i) => i.minutos).join(", ")} min. ` : ""}
          {caso.puntos.filter((x) => x.unidad).length} puntos con unidad · {caso.puntos.filter((x) => !x.unidad).length} salidas sin unidad
          {caso.sin_cobertura.length ? ` · ${caso.sin_cobertura.length} tramos sin unidad` : ""}.
        </p>
      </section>

      {caso.contexto_plan || caso.puntos_calientes ? <ContextoLugar plan={caso.contexto_plan ?? null} calor={caso.puntos_calientes ?? null} /> : null}

      <section className="bloque">
        <h2>
          Señales <span className="cuenta">{caso.senales.length}</span>
        </h2>
        <ol className="senales">
          {caso.senales.map((s) => (
            <li key={s.id}>
              <span className="cuando">{hora(s.hora)}</span>
              <span className="fuente-senal">{s.puerta === "llamada" ? "Llamada" : "Monitoreo"}</span>
              <span className="texto">{textoCaso(s.texto)}</span>
              {s.union ? (
                <span className="nota union">
                  {textoCaso(s.union.texto).replace(/^(?!Unida)/, "Unida: ")}
                  {s.union.justificacion ? ` · ${s.union.justificacion.texto} (${marcaIA(s.union.justificacion)})` : ""}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      </section>

      <section className="bloque">
        <h2>
          Centrales sumadas <span className="cuenta">{inc.centrales.length}</span>
        </h2>
        <ul className="centrales">
          {inc.centrales.map((c) => (
            <li key={c.central}>
              <span className="cuadro" style={{ "--central": colorCentral(c.central) } as CSSProperties} />
              <span className="nombre">{nombreCentral(c.central)}</span>
              <span className="cifra">
                {c.motivo}
                {c.no_confirmado ? " · sin confirmar" : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {caso.decisiones.length ? (
        <section className="bloque">
          <h2>
            Decisiones <span className="cuenta">{caso.decisiones.length}</span>
          </h2>
          <ol className="senales">
            {caso.decisiones.map((d) => (
              <li key={`${d.propuesta_id}-${d.hora}`}>
                <span className="cuando">{hora(d.hora)}</span>
                <span className="fuente-senal">{nombreCentral(d.central)}</span>
                <span className="texto">
                  {verboDecision(d)}
                  {accionDe(caso.propuestas.find((p) => p.id === d.propuesta_id))} · {quienDecidio(d)}
                  {d.cambio && sinPrefijoRechazo(d.cambio) ? ` · ${sinPrefijoRechazo(d.cambio)}` : ""}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <p className="fuente">
        {caso.fuente} · {caso.fuente_tiempos}. {caso.limites} {caso.unidades_vivas ? "Unidades en su posición de ahora." : "Unidades en la posición del expediente."}{" "}
        Versión {caso.version}, {hora(caso.generado_en)}.
      </p>
    </>
  );
}

/**
 * «Lo que piensa Argos»: la bitácora del caso en una línea por evento, la más nueva arriba. Va
 * debajo de las propuestas para no empujar los botones de la ventana de veto. Cada fila entra con
 * un realce breve al montarse (la key es el id del evento: las que ya estaban no se repiten).
 */
function Bitacora({ lineas }: { lineas: LineaPensamiento[] }) {
  const fila = (l: LineaPensamiento) => (
    <li key={l.id} className={`linea-pensamiento actor-${l.actor}`} style={{ "--central": colorLinea(l) } as CSSProperties} title={`Fuente: ${l.fuente}`}>
      <span className="cuando">{hora(l.hora)}</span>
      <span className="actor">{rotuloActor(l)}</span>
      <span className="texto">{l.texto}</span>
    </li>
  );
  const resto = lineas.slice(FILAS_VISIBLES);
  return (
    <section className="bloque bitacora" aria-live="polite">
      <h2>
        Lo que piensa Argos <span className="cuenta">en vivo</span>
      </h2>
      <ol className="pensamiento">{lineas.slice(0, FILAS_VISIBLES).map(fila)}</ol>
      {resto.length ? (
        <details className="plegado">
          <summary>
            Ver todo <span className="cuenta">{resto.length} más</span>
          </summary>
          <ol className="pensamiento">{resto.map(fila)}</ol>
        </details>
      ) : null}
    </section>
  );
}

/**
 * Reloj del caso desde que se abrió (inc.abierto_en). Al cerrar se fija en verde con la hora del
 * final (D2); sin ella se oculta, para no detenerlo en una hora inventada.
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

/** B3: el final del caso en una línea, quién, dónde y en cuánto. */
function BandaCierre({ cierre }: { cierre: Cierre }) {
  const atrapado = cierre.resultado === "atrapado";
  const quien = cierre.central ? `${nombreCentral(cierre.central)}${cierre.unidad ? ` (${siglaUnidad(cierre.unidad)})` : ""}` : cierre.unidad ? siglaUnidad(cierre.unidad) : null;
  const donde = cierre.punto ? ` en ${cierre.punto}` : "";
  const accion = cierre.rol === "interceptar" ? "cortó la ruta" : cierre.rol === "seguir" ? "lo alcanzó" : "lo detuvo";
  const detalle = [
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

/** B1 (5): las centrales del caso como chips: color, pendientes y un punto que late si corre un veto. */
function ChipsCentrales({ caso, como, id, yo, ahora }: { caso: VistaCaso; como: CentralId; id: string; yo: Parameters<typeof centralesVerComo>[1]; ahora: number }) {
  const lista = centralesVerComo(caso, yo);
  return (
    <nav className="chips-centrales" aria-label="Ver como">
      {lista.map((c) => {
        const activa = c === como;
        if (c === "general") {
          return (
            <button key={c} type="button" className={`chip-central general${activa ? " activa" : ""}`} aria-pressed={activa} onClick={() => irA({ tipo: "caso", id, como: c })}>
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
            className={`chip-central${activa ? " activa" : ""}`}
            style={{ "--central": colorCentral(c) } as CSSProperties}
            aria-pressed={activa}
            title={`${nombreCentral(c)}${corriendo ? ": ventana de veto corriendo" : ""}`}
            onClick={() => irA({ tipo: "caso", id, como: c })}
          >
            <span className="cuadro" />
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
      <h2>Contexto del lugar</h2>
      <ul className="contexto-lugar">
        {plan ? (
          <li>
            <span className="que">Plan del turno: {textoSectorPlan(plan)}</span>
            <span className="cita" title={plan.nota}>
              {plan.fuente}
            </span>
          </li>
        ) : null}
        {calor ? (
          <li>
            <span className="que">
              {calor.total === 0
                ? "Sin hechos recientes con lugar preciso cerca del origen."
                : `${calor.total} ${calor.total === 1 ? "hecho reciente" : "hechos recientes"} a ${numeroKm(calor.radio_m)} del origen · ${calor.parecidos} parecidos al caso${tipos.length ? ` · ${tipos.join(", ")}` : ""}`}
            </span>
            <span className="cita" title={calor.limites}>
              {periodoCalor(calor)} · {calor.fuente}
            </span>
          </li>
        ) : null}
      </ul>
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

/** « CAR 2 a interceptar» para la lista de decisiones (sin el id de la propuesta). */
function accionDe(p: PropuestaCaso | undefined): string {
  if (!p) return "";
  if (esAvisoPlaybook(p)) return ` el aviso a ${nombreCentral(p.central)}`;
  return ` ${p.unidad ? siglaUnidad(p.unidad) : "la propuesta"} a ${ROL_TEXTO[p.rol].toLowerCase()}`;
}

/** «Carabineros», «Las Condes»: el nombre de la central sin «Seguridad». */
const nombreCorto = (c: CentralId) => nombreCentral(c).replace(/^Seguridad (?:municipal de )?/, "");

const numeroKm = (m: number) => `${(m / 1000).toLocaleString("es-CL", { maximumFractionDigits: 1 })} km`;

function Volver() {
  return (
    <button type="button" className="volver" onClick={() => irA({ tipo: "ciudad" })}>
      ← Ciudad
    </button>
  );
}

function Propuesta({
  p,
  decision,
  incidente,
  como,
  ahora,
  alDecidir,
  compacta = false,
}: {
  p: PropuestaCaso;
  decision: VistaCaso["decisiones"][number] | null;
  compacta?: boolean;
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
      setMensaje({ ok: true, texto: `${hecho} por ${d.operador ?? operador} a las ${hora(d.hora)}.${efecto}` });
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
  const sinOperador = !operador ?<span className="nota">Falta la identidad de Cloudflare Access: no puedes decidir.</span> : null;
  const lugar = destino.nombre ?? `${destino.lat.toFixed(4)}, ${destino.lon.toFixed(4)}`;

  // Lo ya decidido va en una línea: quién, a qué y dónde, con su estado (y el destello al salir).
  if (compacta && !(mensaje && mensaje.ok)) {
    return (
      <li className={`propuesta compacta ${p.estado}`} style={{ "--central": colorCentral(p.central) } as CSSProperties} title={motivoCaso(p.motivo)}>
        <div className="cabeza">
          {aviso ? (
            <span className="quien">
              <span className="rol">Aviso</span> a {nombreCentral(p.central)}
            </span>
          ) : (
            <span className="quien">
              <span className="rol">{ROL_TEXTO[p.rol]}</span> {unidad ? <b className="sigla">{siglaUnidad(unidad)}</b> : "sin unidad"} · {lugar}
            </span>
          )}
          <span className={`estado ${p.estado}${destello ? " destello" : ""}`}>{estado}</span>
        </div>
      </li>
    );
  }

  return (
    <li className={`propuesta ${p.estado}${corriendo ? " en-veto" : ""}${critico ? " critico" : ""}`} style={{ "--central": colorCentral(p.central) } as CSSProperties}>
      {corriendo ? (
        <span className="barra-veto" aria-hidden="true">
          <span style={{ transform: `scaleX(${fraccion})` }} />
        </span>
      ) : null}
      <div className="cabeza">
        {aviso ? (
          <>
            <span className="rol">Aviso del playbook</span>
            <span className="quien">a {nombreCentral(p.central)}</span>
          </>
        ) : (
          <>
            <span className="rol">{ROL_TEXTO[p.rol]}</span>
            <span className="quien">
              {unidad ? <b className="sigla">{siglaUnidad(unidad)}</b> : "sin unidad"}
              {cambioA && p.unidad && cambioA.unidad !== p.unidad ? <s className="antes">{siglaUnidad(p.unidad)}</s> : null} · {nombreCentral(p.central)}
            </span>
          </>
        )}
        {corriendo ? (
          <span className="cuenta-veto" role="timer" aria-label={`Se ejecuta en ${quedan} segundos`}>
            <small>sale en</small>
            {quedan}
            <small>s</small>
          </span>
        ) : (
          <span className={`estado ${p.estado}${destello ? " destello" : ""}`}>{quedan === 0 ? "Ejecutándose…" : estado}</span>
        )}
      </div>
      <p className="destino">
        {lugar}
        {cambioA ? ` · llega en ${duracion(cambioA.eta_unidad_s)} · ${textoMargen(cambioA.margen_s)}` : ""}
        {!cambioA && p.eta_s != null ? ` · llega en ${duracion(p.eta_s)}` : ""}
        {!cambioA && p.margen_s != null ? ` · margen ${duracion(p.margen_s)}` : ""}
        {p.estado === "pendiente" && !veto && p.vence_en ? ` · ${vence(p.vence_en, ahora)}` : ""}
      </p>
      {motivoCaso(p.motivo) ? <p className="motivo">{motivoCaso(p.motivo)}</p> : null}
      {decide && !(veto && quedan === 0) ? (
        <div className="acciones">
          {modo === "rechazo" ? (
            <div className="freno">
              <span className="freno-titulo">{veto ? "¿Por qué la frenas?" : "¿Por qué la rechazas?"}</span>
              <div className="motivos">
                {MOTIVOS_FRENO.map((m) => (
                  <button key={m} type="button" className="boton motivo-freno" disabled={enviando || !operador} onClick={() => void enviar(rechazo, { motivo: m })}>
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
                <button type="submit" className="boton peligro" disabled={enviando || !operador || motivo.trim().length < 3}>
                  {veto ? "Frenar" : "Rechazar"}
                </button>
                <button type="button" className="boton" disabled={enviando} onClick={() => setModo("botones")}>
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
              <button type="button" className="boton peligro" disabled={enviando || !operador} onClick={() => setModo("rechazo")}>
                Frenar
              </button>
              <button type="button" className="boton" disabled={enviando || !operador} onClick={() => setModo("cambio")}>
                Cambiar
              </button>
              {sinOperador}
            </>
          ) : (
            <>
              <button type="button" className="boton confirmar" disabled={enviando || !operador} onClick={() => void enviar("confirmar")}>
                {enviando ? "Enviando…" : "Confirmar"}
              </button>
              <button type="button" className="boton" disabled={enviando || !operador} onClick={() => setModo("rechazo")}>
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
 * hack-agents, como filas. Un clic registra "cambiada" con esa unidad y ese punto: hack-agents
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
                <b className="sigla">{siglaUnidad(f.unidad)}</b>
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
        <button type="button" className="boton" disabled={enviando} onClick={alCancelar}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
