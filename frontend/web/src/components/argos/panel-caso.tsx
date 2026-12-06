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
  opcionAlternativa,
  opcionOriginal,
  periodoCalor,
  porcentaje,
  propuestasPara,
  puedeDecidir,
  quienDecidio,
  ROL_TEXTO,
  segundosVeto,
  sinPrefijoRechazo,
  textoCambio,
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
import type { CapaPuntosCalientes, CentralId, ContextoPlanCaso, CuerpoDecision, PropuestaCaso, VistaCaso } from "@/argos/tipos";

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
        <h1 className="pregunta">¿Cómo va el caso {id}?</h1>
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
  const pendientes = propuestas.filter((p) => p.estado === "pendiente").length;
  const veh = inc.vehiculo;
  const vehiculo = veh ? [veh.descripcion, veh.marca_modelo, veh.color].filter(Boolean).join(" ") : "";

  return (
    <>
      <Volver />
      <h1 className="pregunta">
        <span className={`punto ${nivel}`} /> ¿Cómo va el caso? {textoTipo(inc.tipo)}
      </h1>
      <p className="ficha">
        {nombreComuna(inc.comuna_actual)} · {NIVEL_TEXTO[nivel]}
        {inc.arma ? " · con arma" : ""}
        {vehiculo ? ` · ${vehiculo}` : ""}
        {inc.huida ? ` · huida al ${inc.huida.direccion}${inc.huida.punto ? ` por ${inc.huida.punto}` : ""}` : ""}
        {" · abierto "}
        {hace(inc.abierto_en, ahora)} por {inc.origen === "llamada" ? "llamada" : "monitoreo"}
        <span className="id">{caso.incidente_id}</span>
      </p>
      {caso.resultado ? (
        <p className={`resultado ${caso.resultado}`}>{caso.resultado === "atrapado" ? "Atrapado: el caso se cerró." : "Escapó: el caso se cerró."}</p>
      ) : null}
      {error ? (
        <p className="aviso" role="alert">
          {error.message} Muestro la última versión ({hora(caso.generado_en)}).
        </p>
      ) : null}

      <div className="controles">
        <label className="campo">
          <span>Ver como</span>
          <select value={como} onChange={(e) => irA({ tipo: "caso", id, como: e.target.value })}>
            {centralesVerComo(caso, yo).map((c) => (
              <option key={c} value={c}>
                {nombreCentral(c)}
              </option>
            ))}
          </select>
        </label>
        {yo?.modo === "demo" ? (
          <span className="nota">Modo demo: tu cuenta no tiene central asignada y puede ver y decidir como cualquier central.</span>
        ) : yo?.modo === "sin_asignar" ? (
          <span className="nota">Tu cuenta no tiene central asignada: solo la vista general, sin decidir.</span>
        ) : null}
      </div>

      <section className="bloque">
        <h2>
          Propuestas {como === "general" ? "de todas las centrales" : `de ${nombreCentral(como)}`}
          <span className="cuenta">{pendientes} por decidir</span>
        </h2>
        {como === "general" ? (
          <p className="nota">
            La vista general ve todo pero no decide. Elige tu central en «Ver como» para frenar o cambiar un despacho en su ventana de veto, o para confirmar o
            rechazar lo que espera aprobación.
          </p>
        ) : null}
        {propuestas.length === 0 ? <p className="vacio">Esta central no tiene propuestas vigentes en el caso.</p> : null}
        <ol className="propuestas">
          {propuestas.map((p) => (
            <Propuesta
              key={p.id}
              p={p}
              decision={caso.decisiones.find((d) => d.propuesta_id === p.id) ?? null}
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
                      {p.unidad ?? "sin unidad"} · {nombreCentral(p.central)}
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

      {avisos.length ? (
        <section className="bloque">
          <h2>
            Avisos a otras centrales <span className="cuenta">{avisos.length}</span>
            <span className="marca-aviso" title="Aviso preparado para las otras centrales del caso: no se envía a nadie real.">Preparado · no se envía</span>
          </h2>
          <ol className="senales avisos">
            {avisos.map((a) => (
              <li key={a.id}>
                <span className="cuando">{hora(a.armado_en)}</span>
                <span className="fuente-senal">
                  {nombreCentral(a.origen)} → {nombreCentral(a.destino)}
                </span>
                <span className="texto">{a.texto}</span>
              </li>
            ))}
          </ol>
          <p className="nota">
            Se arman cuando la acción se ejecuta: el sistema al terminar la ventana de veto, o el operador al cambiarla o confirmarla. Frenar o rechazar no arma
            aviso. No se envían a ninguna central ni a nadie real.
          </p>
        </section>
      ) : null}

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

      {caso.contexto_plan || caso.puntos_calientes ? (
        <ContextoLugar plan={caso.contexto_plan ?? null} calor={caso.puntos_calientes ?? null} />
      ) : null}

      <section className="bloque">
        <h2>
          Señales <span className="cuenta">{caso.senales.length}</span>
        </h2>
        <ol className="senales">
          {caso.senales.map((s) => (
            <li key={s.id}>
              <span className="cuando">{hora(s.hora)}</span>
              <span className="fuente-senal">{s.puerta === "llamada" ? "Llamada" : "Monitoreo"}</span>
              <span className="texto">{s.texto}</span>
              {s.union ? (
                <span className="nota union">
                  Unida: {s.union.texto}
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
                  {verboDecision(d)} {d.propuesta_id} · {quienDecidio(d)}
                  {d.cambio && sinPrefijoRechazo(d.cambio) ? ` · ${sinPrefijoRechazo(d.cambio)}` : ""}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <p className="fuente">
        {caso.fuente} · {caso.fuente_tiempos}. {caso.limites} {caso.unidades_vivas ? "Unidades en su posición de ahora." : "Unidades en la posición del expediente."} Versión {caso.version}, {hora(caso.generado_en)}.
      </p>
    </>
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
            <span className="cita">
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
            <span className="cita">
              {periodoCalor(calor)} · {calor.fuente}
            </span>
          </li>
        ) : null}
      </ul>
      {plan ? <p className="nota">{plan.nota}</p> : null}
      {calor ? <p className="nota">{calor.limites}</p> : null}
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
  // ventana, el operador frena (rechazo explícito con motivo) o cambia (otra unidad u otro punto,
  // con el margen recalculado: se ejecuta esa versión). Lo que espera aprobación (cerrar, o todo
  // si CONFIG.autonomia vuelve a "aprobacion") sigue con Confirmar y Rechazar.
  const veto = p.autonomia === "veto";
  const quedan = segundosVeto(p, ahora);
  const rechazo: Accion = veto ? "frenar" : "rechazar";

  async function enviar(accion: Accion | "cambiar", cuerpoCambiado: CuerpoDecision | null = null) {
    const cuerpo = accion === "cambiar" ? cuerpoCambiado : cuerpoDecision(accion, motivo);
    if (!cuerpo || typeof cuerpo === "string") {
      setMensaje({ ok: false, texto: cuerpo ?? "Elige otra unidad u otro punto." });
      return;
    }
    setEnviando(true);
    setMensaje(null);
    try {
      const d = await decidir(p.central, p.id, cuerpo);
      const hecho = accion === "confirmar" ? "Confirmada" : accion === "cambiar" ? "Cambiada" : accion === "frenar" ? "Frenada" : "Rechazada";
      const ejecuta = accion === "confirmar" || accion === "cambiar";
      const efecto = !ejecuta
        ? " No se ejecuta y no se arma aviso."
        : accion === "cambiar"
          ? " Se ejecuta la versión cambiada; el aviso a las otras centrales del caso queda preparado (no se envía)."
          : " El aviso a las otras centrales del caso queda preparado (no se envía).";
      setMensaje({ ok: true, texto: `${hecho} por ${d.operador ?? operador} a las ${hora(d.hora)}.${efecto}` });
      setModo("botones");
      alDecidir();
    } catch (e) {
      setMensaje({ ok: false, texto: e instanceof Error ? e.message : "No se pudo registrar la decisión." });
    } finally {
      setEnviando(false);
    }
  }

  return (
    <li className={`propuesta ${p.estado}`} style={{ "--central": colorCentral(p.central) } as CSSProperties}>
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
              {p.unidad ?? "sin unidad"} · {nombreCentral(p.central)}
            </span>
          </>
        )}
        <span className={`estado ${p.estado}`}>{textoEstadoPropuesta(p, decision)}</span>
      </div>
      <p className="destino">
        {p.destino.nombre ?? `${p.destino.lat.toFixed(4)}, ${p.destino.lon.toFixed(4)}`}
        {p.eta_s != null ? ` · llega en ${duracion(p.eta_s)}` : ""}
        {p.margen_s != null ? ` · margen ${duracion(p.margen_s)}` : ""}
        {quedan != null ? (quedan > 0 ? ` · se ejecuta en ${quedan} s` : " · ejecutándose") : ""}
        {p.estado === "pendiente" && !veto && p.vence_en ? ` · ${vence(p.vence_en, ahora)}` : ""}
      </p>
      <p className="motivo">{p.motivo}</p>
      {decide ? (
        <div className="acciones">
          {modo === "rechazo" ? (
            <form
              className="rechazo"
              onSubmit={(e) => {
                e.preventDefault();
                void enviar(rechazo);
              }}
            >
              <input
                autoFocus
                value={motivo}
                maxLength={300}
                placeholder={veto ? "¿Por qué la frenas?" : "¿Por qué la rechazas?"}
                aria-label={veto ? "Motivo del freno" : "Motivo del rechazo"}
                onChange={(e) => setMotivo(e.target.value)}
              />
              <button type="submit" className="boton peligro" disabled={enviando || !operador}>
                {veto ? "Frenar" : "Rechazar"}
              </button>
              <button type="button" className="boton" disabled={enviando} onClick={() => setModo("botones")}>
                Cancelar
              </button>
              {quedan != null ? <span className="nota">Quedan {quedan} s de ventana.</span> : null}
            </form>
          ) : modo === "cambio" ? (
            <Cambio
              p={p}
              incidente={incidente}
              enviando={enviando}
              operador={operador}
              quedan={quedan}
              alConfirmar={(cuerpo) => void enviar("cambiar", cuerpo)}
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
              {!operador ? <span className="nota">Falta la identidad de Cloudflare Access: no puedes decidir.</span> : null}
            </>
          ) : (
            <>
              <button type="button" className="boton confirmar" disabled={enviando || !operador} onClick={() => void enviar("confirmar")}>
                {enviando ? "Enviando…" : "Confirmar"}
              </button>
              <button type="button" className="boton" disabled={enviando || !operador} onClick={() => setModo("rechazo")}>
                Rechazar
              </button>
              {!operador ? <span className="nota">Falta la identidad de Cloudflare Access: no puedes decidir.</span> : null}
            </>
          )}
        </div>
      ) : null}
      {mensaje ? (
        <p className={mensaje.ok ? "hecho" : "aviso"} role={mensaje.ok ? "status" : "alert"}>
          {mensaje.texto}
        </p>
      ) : null}
    </li>
  );
}

/**
 * Cambiar una propuesta dentro de la ventana de veto (D32): otra unidad u otro punto. El margen
 * lo recalcula el motor de hack-agents (aquí no se inventa ningún tiempo). Confirmar el cambio
 * registra "cambiada" con la unidad y el punto elegidos: hack-agents vuelve a calcular esa
 * opción y la ejecuta en vez de la propuesta.
 */
function Cambio({
  p,
  incidente,
  enviando,
  operador,
  quedan,
  alConfirmar,
  alCancelar,
}: {
  p: PropuestaCaso;
  incidente: string;
  enviando: boolean;
  operador: string;
  /** Segundos que le quedan a la ventana de veto (null si la propuesta espera aprobación). */
  quedan: number | null;
  alConfirmar: (cuerpo: CuerpoDecision) => void;
  alCancelar: () => void;
}) {
  const { data: alt, error, isLoading } = useAlternativas(incidente, p.central, p.id, true);
  const [unidad, setUnidad] = useState<string | null>(null);
  const [punto, setPunto] = useState<string | null>(null);

  if (!alt) {
    return (
      <div className="cambio">
        <p className={error ? "aviso" : "nota"} role={error ? "alert" : undefined}>
          {error ? error.message : isLoading ? "Calculando otras unidades y puntos con el motor…" : "Sin alternativas."}
        </p>
        <div className="acciones">
          <button type="button" className="boton" onClick={alCancelar}>
            Cancelar
          </button>
        </div>
      </div>
    );
  }

  const u = unidad ?? alt.original.unidad ?? alt.unidades[0]?.id ?? "";
  const pt = punto ?? alt.original.punto;
  const elegida = opcionAlternativa(alt, u, pt);
  const original = opcionOriginal(alt);
  const texto = textoCambio(alt, u, pt);
  const distinta = u !== alt.original.unidad || pt !== alt.original.punto;

  return (
    <form
      className="cambio"
      onSubmit={(e) => {
        e.preventDefault();
        const cuerpo = cuerpoCambio(alt, u, pt);
        if (typeof cuerpo !== "string") alConfirmar(cuerpo);
      }}
    >
      <div className="controles">
        <label className="campo">
          <span>Unidad</span>
          <select value={u} onChange={(e) => setUnidad(e.target.value)}>
            {alt.unidades.map((x) => (
              <option key={x.id} value={x.id}>
                {x.id}
                {x.actual ? " (propuesta)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="campo">
          <span>Punto</span>
          <select value={pt} onChange={(e) => setPunto(e.target.value)}>
            {alt.puntos.map((x) => (
              <option key={x.id} value={x.id}>
                {x.nombre}
                {x.ruta ? ` · ${x.ruta}` : ""}
                {x.actual ? " (propuesto)" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="recalculo" aria-live="polite">
        {elegida ? (
          <>
            <b>{u}</b> llega en {duracion(elegida.eta_unidad_s)}
            {elegida.eta_auto_s != null ? `; el auto, en ${duracion(Math.max(0, elegida.eta_auto_s))}` : ""} ·{" "}
            <b className={elegida.margen_s != null && elegida.margen_s < 0 ? "tarde" : undefined}>{textoMargen(elegida.margen_s)}</b>
            {original && distinta ? ` · la propuesta, recalculada: ${textoMargen(original.margen_s)}` : ""}
            {elegida.eta_fuente === "linea_recta" ? " · sin matriz: línea recta" : ""}
          </>
        ) : (
          "El motor no calculó esa combinación."
        )}
      </p>
      {alt.avisos.length ? <p className="nota">{alt.avisos.join(" ")}</p> : null}
      <p className="fuente">
        {alt.fuente}. {alt.limites} Calculado a las {hora(alt.calculado_en)}.
      </p>
      <div className="acciones">
        <button type="submit" className="boton confirmar" disabled={enviando || !operador || !texto}>
          {enviando ? "Enviando…" : "Confirmar cambio"}
        </button>
        <button type="button" className="boton" disabled={enviando} onClick={alCancelar}>
          Cancelar
        </button>
        {!distinta ? <span className="nota">Elige otra unidad u otro punto.</span> : null}
        {quedan != null ? (
          <span className="nota">{quedan > 0 ? `Quedan ${quedan} s: si no cambias antes, se ejecuta la propuesta.` : "La ventana terminó: el sistema ejecuta la propuesta."}</span>
        ) : null}
      </div>
    </form>
  );
}
