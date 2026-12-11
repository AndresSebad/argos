"use client";
// La ciudad sin caso abierto, sobre el mapa a todo el ancho (mismo lenguaje que el caso):
// arriba a la izquierda el estado de la ciudad, la fuerza por central y la alerta de reportes graves;
// arriba a la derecha qué mirar, en carriles por fuente; abajo la franja del turno y la leyenda.
// Solo territorio y vehículos: nada de personas (Ley 21.719). Cada dato dice su fuente.

import type { CSSProperties } from "react";
import useSWR from "swr";

import { type AlertaComuna, colorCentral, type IncidenteVista, NIVELES, nombreCentral, nombreComuna } from "@/argos/adaptadores";
import { alertaReportes, franjaTurno, fuerzaPorCentral, haceCorto } from "@/argos/ciudad";
import { useAhora } from "@/argos/estado";
import type { Nivel, ReporteSosafe, Tablero } from "@/argos/tipos";

import type { Foco } from "./mapa";
import { DIAS_PRENSA, leerFuentesCiudad } from "./panel-fuentes";

interface Props {
  tablero: Tablero | null;
  incidentes: IncidenteVista[];
  reportes: ReporteSosafe[];
  verSosafe: boolean;
  alertas: AlertaComuna[];
  alAbrirCaso: (id: string) => void;
  alEnfocar: (foco: Foco) => void;
}

const porGravedad = (a: { gravedad: Nivel; reportado_en: string }, b: typeof a) =>
  NIVELES.indexOf(a.gravedad) - NIVELES.indexOf(b.gravedad) || Date.parse(b.reportado_en) - Date.parse(a.reportado_en);

const NIVEL_CORTO: Record<Nivel, string> = { critica: "Crítica", alta: "Alta", media: "Media", baja: "Baja" };

export function CiudadTactica(p: Props) {
  const ahora = useAhora();
  const fuentes = useSWR("mcp:mostrar_incidentes", leerFuentesCiudad, { refreshInterval: 60_000, revalidateOnFocus: false });
  const moviles = p.tablero?.moviles ?? [];
  const ronda = moviles.filter((m) => m.estado === "disponible").length;
  const enCurso = p.incidentes.filter((i) => i.estado !== "cerrado");
  const cerrados = p.incidentes.filter((i) => i.estado === "cerrado");
  const atrapados = cerrados.filter((i) => i.resultado === "atrapado").length;
  const enVeto = enCurso.reduce((n, i) => n + i.pendientes, 0);
  const reportes = p.verSosafe ? [...p.reportes].sort(porGravedad) : [];
  const alerta = alertaReportes(reportes, moviles, ahora);
  const llamadasDelTablero = new Set(p.tablero?.incidentes.flatMap((i) => i.llamadas));
  const llamadas = (fuentes.data?.llamadas ?? []).filter((l) => !llamadasDelTablero.has(l.id)).sort(porGravedad);
  const prensa = [...(fuentes.data?.prensa ?? [])].sort(porGravedad);
  const franja = franjaTurno(p.incidentes, ronda, ahora);

  const enfocar = (d: { id: string; lng: number; lat: number; tipo: string }, detalle: string) =>
    p.alEnfocar({ id: d.id, lng: d.lng, lat: d.lat, titulo: d.tipo, detalle });

  return (
    <div className="sobre-mapa ciudad-tactica">
      <div className="panel-tactico">
        <section className={`pt-tarjeta pt-ciudad${enCurso.length ? " con-casos" : ""}`} aria-label="La ciudad ahora">
          <p className="pt-eyebrow">Ciudad · ahora</p>
          <p className="pt-ciudad-titulo">
            {enCurso.length ? `${enCurso.length} ${enCurso.length === 1 ? "caso" : "casos"} en curso` : p.tablero ? "Sin casos en curso" : "Cargando…"}
          </p>
          {enCurso.length ? (
            <ol className="pt-casos">
              {enCurso.map((i) => (
                <li key={i.id}>
                  <button type="button" onClick={() => p.alAbrirCaso(i.id)}>
                    <span>{i.tipo}{i.arma ? " con arma" : ""} · {i.comuna}</span>
                    <b>Abrir caso</b>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="pt-ciudad-sub">Una llamada a la central abre uno. Argos lo coordina entre las {fuerzaPorCentral(moviles).length || 5} centrales.</p>
          )}
          <p className="pt-obj-estado">{ronda} en ronda · {moviles.length - ronda} ocupadas{enVeto ? ` · ${enVeto} en veto` : ""}</p>
          <dl className="pt-obj-datos">
            <div><dt>Cerrados</dt><dd>{cerrados.length}</dd></div>
            <div><dt>Atrapados</dt><dd className={cerrados.length ? "conf-alta" : undefined}>{cerrados.length ? `${atrapados} de ${cerrados.length}` : "—"}</dd></div>
            <div><dt>Cámaras</dt><dd>{p.tablero?.camaras?.length ?? 0}</dd></div>
          </dl>
        </section>

        <section className="pt-tarjeta pt-fuerza" aria-label="Fuerza por central">
          <p className="pt-eyebrow">Fuerza por central</p>
          <table>
            <thead><tr><th scope="col">Central</th><th scope="col">Total</th><th scope="col">Ronda</th><th scope="col">Ocupadas</th></tr></thead>
            <tbody>
              {fuerzaPorCentral(moviles).map((f) => (
                <tr key={f.central}>
                  <th scope="row" style={{ "--fuerza": colorCentral(f.central) } as CSSProperties}>
                    <span className="pt-sigla">{nombreCentral(f.central).replace(/^Seguridad /, "Seg. ")}</span>
                    <small>{f.central === "carabineros" ? "sin límite comunal" : nombreComuna(f.central.replace("municipal-", ""))}</small>
                  </th>
                  <td>{f.total}</td>
                  <td>{f.ronda}</td>
                  <td className={f.ocupadas ? "pt-sin-corte" : "pt-cero"}>{f.ocupadas}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {alerta ? (
          <section className="pt-tarjeta pt-alerta" role="status">
            <p className="pt-alerta-titulo">▲ {alerta.n} {alerta.n === 1 ? "reporte grave" : "reportes graves"} en 2 horas</p>
            <p>
              {new Intl.ListFormat("es-CL").format(alerta.tipos.map((t, i) => (i ? t.toLowerCase() : t)))}.
              {alerta.cobertura_m != null ? ` Hay patrulla en ronda a menos de ${alerta.cobertura_m} m de ${alerta.n === 1 ? "él" : "cada uno"}.` : " Sin patrullas en ronda."}
            </p>
          </section>
        ) : null}
      </div>

      <aside className="carriles-ciudad" aria-label="Qué mirar ahora">
        <p className="pt-eyebrow">Qué mirar ahora · por fuente</p>
        {p.verSosafe ? (
          <Carril titulo="Reportes ciudadanos" resumen={`${reportes.length} · SoSafe · 48 h`} color="var(--gold)" vacio="Sin reportes en 48 h.">
            {reportes.slice(0, 4).map((r) => (
              <Fila key={r.id} nivel={r.gravedad} titulo={r.tipo} dato={`${haceCorto(r.reportado_en, ahora)} · SoSafe`}
                alClic={() => enfocar(r, `SoSafe · ${haceCorto(r.reportado_en, ahora)}`)} />
            ))}
          </Carril>
        ) : null}
        <Carril titulo="Casos y llamadas" resumen={`${p.incidentes.length + llamadas.length} · 24 h`} color="var(--red)" vacio="Sin llamadas a la central en 24 h.">
          {[
            ...p.incidentes.map((i) => (
              <Fila key={i.id} nivel={i.estado === "cerrado" ? null : i.nivel} etiqueta={horaCorta(i.desde)}
                titulo={`${i.tipo} · ${i.comuna}`}
                dato={i.estado === "cerrado" ? (i.resultado === "atrapado" ? "cerrado · atrapado" : i.resultado === "escapado" ? "cerrado · escapó" : "cerrado") : i.pendientes ? `${i.pendientes} en veto` : "en curso"}
                alClic={() => p.alAbrirCaso(i.id)} />
            )),
            ...llamadas.map((l) => (
              <Fila key={l.id} nivel={l.gravedad} etiqueta={horaCorta(l.reportado_en)} titulo={`${l.tipo} · ${l.comuna}`} dato="llamada a la central"
                alClic={() => enfocar(l, `${l.comuna} · Llamada a la central`)} />
            )),
          ].slice(0, 4)}
        </Carril>
        <Carril titulo="Prensa y redes" resumen={`${prensa.length} · ${DIAS_PRENSA} días`} color="var(--tx2)"
          vacio={fuentes.error ? "Prensa no disponible ahora." : fuentes.isLoading ? "Cargando prensa…" : "Sin publicaciones con ubicación."}>
          {prensa.slice(0, 3).map((n) => (
            <Fila key={n.id} nivel={n.gravedad} titulo={`${n.tipo} · ${n.comuna}`} dato={`${haceCorto(n.reportado_en, ahora)} · prensa, sin verificar`}
              alClic={() => enfocar(n, `${n.comuna} · Prensa y redes, sin verificar`)} />
          ))}
        </Carril>
        <Carril titulo="Alertas por comuna" resumen="vigías" color="var(--tx3)" vacio="Sin alertas activas.">
          {p.alertas.slice(0, 3).map((a) => (
            <Fila key={a.id} nivel={null} titulo={a.comuna} dato={`${haceCorto(a.emitida_en, ahora)} · ${a.texto}`} />
          ))}
        </Carril>
      </aside>

      <ol className="secuencia" aria-label="El turno">
        {franja.map((s) => (
          <li key={s.clave} className={`paso ${s.tipo}`}>
            <span className="paso-cuando">{s.cuando}</span>
            <span className="paso-detalle">{s.detalle}</span>
          </li>
        ))}
      </ol>

      <section className="leyenda-tactica" aria-label="Cómo leer el mapa">
        <p className="pt-eyebrow">Cómo leer el mapa</p>
        <ul>
          <li>
            <span className="lt-muestra puntos" aria-hidden="true">
              {["carabineros", "municipal-13114", "municipal-13123", "municipal-13132", "municipal-13115"].map((c) => (
                <i key={c} style={{ background: colorCentral(c) }} />
              ))}
            </span>
            Patrulla en ronda, del color de su central
          </li>
          <li><span className="lt-muestra anillo" aria-hidden="true" />Patrulla ocupada</li>
          <li><span className="lt-muestra camara" aria-hidden="true" />Cámara municipal</li>
          <li><span className="lt-muestra reporte" aria-hidden="true" />Reporte ciudadano grave (SoSafe)</li>
          <li><span className="lt-muestra limite" aria-hidden="true" />Límite de las comunas de la sala</li>
        </ul>
      </section>
    </div>
  );
}

const HORA = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const horaCorta = (iso: string) => HORA.format(Date.parse(iso));

function Carril({ titulo, resumen, color, vacio, children }: { titulo: string; resumen: string; color: string; vacio: string; children: React.ReactNode[] }) {
  return (
    <section className="carril-ciudad" style={{ "--fuerza": color } as CSSProperties}>
      <header><span>{titulo}</span><small>{resumen}</small></header>
      {children.length ? <ol>{children}</ol> : <p className="cc-vacio">{vacio}</p>}
    </section>
  );
}

function Fila({ nivel, etiqueta, titulo, dato, alClic }: { nivel: Nivel | null; etiqueta?: string; titulo: string; dato: string; alClic?: () => void }) {
  const contenido = (
    <>
      <span className={`cc-marca${nivel ? ` ${nivel}` : ""}`}>{etiqueta ?? (nivel ? NIVEL_CORTO[nivel] : "·")}</span>
      <span className="cc-que">
        <span className="cc-titulo">{titulo}</span>
        <span className="cc-dato">{dato}</span>
      </span>
    </>
  );
  return <li>{alClic ? <button type="button" className="cc-fila" onClick={alClic}>{contenido}</button> : <div className="cc-fila">{contenido}</div>}</li>;
}
