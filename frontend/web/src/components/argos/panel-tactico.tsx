"use client";
// Columna táctica sobre el mapa del caso (arriba a la izquierda): la ficha del objetivo, la carrera
// por ruta (quién llega primero a cada ruta) y, si la ruta más probable no tiene corte, la alerta.
// Solo datos del vehículo, nunca de las personas (Ley 21.719).

import type { CSSProperties } from "react";

import { colorCentral, duracion, hora, porcentaje, sospechosoDe, textoFuenteSenal } from "@/argos/adaptadores";
import { cardinal, confianzaPosicion, idObjetivo, rumboDelRecorrido } from "@/argos/hitos";
import { carreraPorRuta, type FilaCarrera, textoHueco } from "@/argos/tactico";
import type { VistaCaso } from "@/argos/tipos";
import { siglaUnidad } from "@/argos/unidades";

type ConFinal = VistaCaso & { final?: { resultado: "atrapado" | "escapado"; hora: string; unidad: string | null } | null };

/** «toyota rav4» → «Toyota RAV4». */
function vehiculoTexto(v: VistaCaso["incidente"]["vehiculo"]): string {
  if (!v) return "Vehículo sin describir";
  const modelo = (v.marca_modelo ?? "").split(/\s+/).filter(Boolean)
    .map((p) => (/\d/.test(p) ? p.toUpperCase() : p.charAt(0).toUpperCase() + p.slice(1))).join(" ");
  return [modelo || (v.descripcion ?? "Vehículo"), v.color].filter(Boolean).join(" ");
}

/** «2:40». */
function minSeg(s: number | null): string {
  if (s == null || !Number.isFinite(s)) return "—";
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

function FichaObjetivo({ caso }: { caso: VistaCaso }) {
  const final = (caso as ConFinal).final ?? null;
  const resultado = final?.resultado ?? caso.resultado ?? null;
  const sigue = caso.unidades.find((u) => u.siguiendo);
  const visto = sospechosoDe(caso);
  const ahora = Date.parse(caso.generado_en);
  const horaVisto = sigue ? sigue.actualizada_en : visto?.hora ?? null;
  const edad = horaVisto ? Math.max(0, Math.round((ahora - Date.parse(horaVisto)) / 1000)) : null;
  const kmh = sigue?.velocidad_kmh ?? visto?.kmh ?? null;
  const r = rumboDelRecorrido(caso.recorrido);
  const conf = confianzaPosicion(Boolean(sigue), edad);
  const estado = resultado === "atrapado"
    ? "Detenido"
    : resultado === "escapado"
      ? "Escapó"
      : sigue
        ? `A la vista de ${siglaUnidad(sigue.id)}`
        : edad != null
          ? `Visto ${edad < 5 ? "ahora" : `hace ${duracion(edad)}`}${visto?.fuente ? ` · ${textoFuenteSenal(visto.fuente)}` : ""}`
          : "En fuga";
  const clase = resultado === "atrapado" ? "detenido" : resultado === "escapado" ? "escapo" : sigue ? "a-la-vista" : "en-fuga";
  const datos: [string, string, string?][] = resultado
    ? [["Cierre", final ? hora(final.hora) : "—"], ["Desde la llamada", final ? duracion((Date.parse(final.hora) - Date.parse(caso.incidente.abierto_en)) / 1000) : "—"]]
    : [
        ["Velocidad", kmh != null ? `${Math.round(kmh)} km/h` : "—"],
        ["Rumbo", r != null ? `${cardinal(r)} ${String(Math.round(r)).padStart(3, "0")}°` : "—"],
        ["Confianza", conf === "alta" ? "Alta" : conf === "media" ? "Media" : "Baja", conf],
      ];
  return (
    <section className={`pt-tarjeta pt-objetivo ${clase}`} aria-label="Objetivo">
      <p className="pt-eyebrow">Objetivo</p>
      <p className="pt-obj-id"><span className="pt-rombo" aria-hidden="true" />{idObjetivo(caso.incidente_id)}</p>
      <p className="pt-obj-vehiculo">{vehiculoTexto(caso.incidente.vehiculo)}{caso.incidente.arma ? " · con arma" : ""}</p>
      <p className="pt-obj-estado">{estado}</p>
      <dl className="pt-obj-datos">
        {datos.map(([k, v, c]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className={c ? `conf-${c}` : undefined}>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Carrera({ filas }: { filas: FilaCarrera[] }) {
  return (
    <section className="pt-tarjeta pt-carrera" aria-label="Carrera por ruta">
      <p className="pt-eyebrow">Carrera por ruta · quién llega primero</p>
      <table>
        <thead>
          <tr><th scope="col">Ruta</th><th scope="col">Auto</th><th scope="col">Corte</th><th scope="col">Margen</th></tr>
        </thead>
        <tbody>
          {filas.map((f) => (
            <tr key={f.ruta}>
              <th scope="row">
                <span className="pt-ruta">{f.ruta} <span className="pt-prob">{porcentaje(f.probabilidad)}</span></span>
                <span className="pt-barra" style={{ "--p": f.probabilidad } as CSSProperties} aria-hidden="true" />
              </th>
              <td>{minSeg(f.auto_s)}</td>
              <td>
                {f.corte ? (
                  <span className="pt-sigla" style={{ "--fuerza": colorCentral(f.corte.central) } as CSSProperties}>{siglaUnidad(f.corte.unidad)}</span>
                ) : "—"}
              </td>
              <td className={f.corte ? "pt-margen" : "pt-sin-corte"}>
                {f.corte ? (f.margen_s != null ? `+${Math.round(f.margen_s)} s` : f.corte.en_posicion ? "en posición" : "en camino") : "sin corte"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function PanelTactico({ caso }: { caso: VistaCaso }) {
  const resuelto = caso.resultado != null || (caso as ConFinal).final != null || caso.incidente.estado === "cerrado";
  const filas = resuelto ? [] : carreraPorRuta(caso);
  const fav = filas.find((f) => f.favorita);
  const alerta = fav && !fav.corte ? textoHueco(caso, filas) : null;
  return (
    <div className="panel-tactico">
      <FichaObjetivo caso={caso} />
      {filas.length ? <Carrera filas={filas} /> : null}
      {alerta && fav ? (
        <section className="pt-tarjeta pt-alerta" role="status">
          <p className="pt-alerta-titulo">▲ {fav.ruta} sin corte</p>
          <p>{alerta}</p>
        </section>
      ) : null}
    </div>
  );
}
