"use client";

import { type CSSProperties, useState } from "react";

import {
  type Accion,
  centralesVerComo,
  colorCentral,
  cuerpoDecision,
  duracion,
  ESTADO_PROPUESTA_TEXTO,
  hace,
  hora,
  nivelDe,
  NIVEL_TEXTO,
  nombreCentral,
  nombreComuna,
  porcentaje,
  propuestasPara,
  puedeDecidir,
  ROL_TEXTO,
  textoTipo,
  vence,
} from "@/argos/adaptadores";
import { decidir, type ErrorArgos } from "@/argos/api";
import { guardarOperador, irA, useAhora, useOperador } from "@/argos/estado";
import type { CentralId, PropuestaCaso, VistaCaso } from "@/argos/tipos";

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
            {centralesVerComo(caso).map((c) => (
              <option key={c} value={c}>
                {nombreCentral(c)}
              </option>
            ))}
          </select>
        </label>
        <Operador />
      </div>

      <section className="bloque">
        <h2>
          Propuestas {como === "general" ? "de todas las centrales" : `de ${nombreCentral(como)}`}
          <span className="cuenta">{pendientes} por decidir</span>
        </h2>
        {como === "general" ? (
          <p className="nota">La vista general ve todo pero no decide. Elige tu central en «Ver como» para confirmar o rechazar.</p>
        ) : null}
        {propuestas.length === 0 ? <p className="vacio">Esta central no tiene propuestas en el caso.</p> : null}
        <ol className="propuestas">
          {propuestas.map((p) => (
            <Propuesta key={p.id} p={p} como={como} ahora={ahora} alDecidir={alDecidir} />
          ))}
        </ol>
      </section>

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
                  {d.resultado === "confirmada" ? "Confirmó" : "Cambió"} {d.propuesta_id} · {d.operador}
                  {d.cambio ? ` · ${d.cambio}` : ""}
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

function Volver() {
  return (
    <button type="button" className="volver" onClick={() => irA({ tipo: "ciudad" })}>
      ← Ciudad
    </button>
  );
}

function Operador() {
  const operador = useOperador();
  const [editando, setEditando] = useState(false);
  const [borrador, setBorrador] = useState("");

  if (operador && !editando) {
    return (
      <div className="campo">
        <span>Operador</span>
        <span className="operador">
          {operador}
          <button
            type="button"
            className="enlace"
            onClick={() => {
              setBorrador(operador);
              setEditando(true);
            }}
          >
            cambiar
          </button>
        </span>
      </div>
    );
  }
  return (
    <form
      className="campo"
      onSubmit={(e) => {
        e.preventDefault();
        if (!borrador.trim()) return;
        guardarOperador(borrador);
        setEditando(false);
      }}
    >
      <label htmlFor="operador">Tu nombre de operador (para decidir)</label>
      <span className="operador">
        <input id="operador" value={borrador} maxLength={80} placeholder="Nombre o código" onChange={(e) => setBorrador(e.target.value)} />
        <button type="submit" className="boton">
          Guardar
        </button>
      </span>
    </form>
  );
}

function Propuesta({ p, como, ahora, alDecidir }: { p: PropuestaCaso; como: CentralId; ahora: number; alDecidir: () => void }) {
  const operador = useOperador();
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);
  const decide = puedeDecidir(p, como);

  async function enviar(accion: Accion) {
    const cuerpo = cuerpoDecision(accion, operador, motivo);
    if (typeof cuerpo === "string") {
      setMensaje({ ok: false, texto: cuerpo });
      return;
    }
    setEnviando(true);
    setMensaje(null);
    try {
      const d = await decidir(p.central, p.id, cuerpo);
      setMensaje({ ok: true, texto: `${accion === "confirmar" ? "Confirmada" : "Rechazada"} por ${d.operador ?? cuerpo.operador} a las ${hora(d.hora)}.` });
      setRechazando(false);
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
        <span className="rol">{ROL_TEXTO[p.rol]}</span>
        <span className="quien">
          {p.unidad ?? "sin unidad"} · {nombreCentral(p.central)}
        </span>
        <span className={`estado ${p.estado}`}>{ESTADO_PROPUESTA_TEXTO[p.estado] ?? p.estado}</span>
      </div>
      <p className="destino">
        {p.destino.nombre ?? `${p.destino.lat.toFixed(4)}, ${p.destino.lon.toFixed(4)}`}
        {p.eta_s != null ? ` · llega en ${duracion(p.eta_s)}` : ""}
        {p.margen_s != null ? ` · margen ${duracion(p.margen_s)}` : ""}
        {p.estado === "pendiente" && p.vence_en ? ` · ${vence(p.vence_en, ahora)}` : ""}
      </p>
      <p className="motivo">{p.motivo}</p>
      {decide ? (
        <div className="acciones">
          {rechazando ? (
            <form
              className="rechazo"
              onSubmit={(e) => {
                e.preventDefault();
                void enviar("rechazar");
              }}
            >
              <input
                autoFocus
                value={motivo}
                maxLength={300}
                placeholder="¿Por qué la rechazas?"
                aria-label="Motivo del rechazo"
                onChange={(e) => setMotivo(e.target.value)}
              />
              <button type="submit" className="boton peligro" disabled={enviando || !operador}>
                Rechazar
              </button>
              <button type="button" className="boton" disabled={enviando} onClick={() => setRechazando(false)}>
                Cancelar
              </button>
            </form>
          ) : (
            <>
              <button type="button" className="boton confirmar" disabled={enviando || !operador} onClick={() => void enviar("confirmar")}>
                {enviando ? "Enviando…" : "Confirmar"}
              </button>
              <button type="button" className="boton" disabled={enviando || !operador} onClick={() => setRechazando(true)}>
                Rechazar
              </button>
              {!operador ? <span className="nota">Escribe tu nombre de operador arriba para decidir.</span> : null}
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
