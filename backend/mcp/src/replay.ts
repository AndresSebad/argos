// Estado del replay "durante" en un instante: lo que el mapa de incidentes necesita para dibujar
// el caso (eventos como incidentes, unidades, ruta recorrida y prevista, cruce y comunas).
// Usa el mismo contrato de `Incidente` que los simulados, así el panel es uno solo.

import { rutaDesde, sumarMinutos, SUPUESTOS_NOTA } from "./durante";
import { capitalizar } from "./geo";
import { CENTRALES, CORREDORES, ESCENARIO, EVENTOS, LUGARES, UNIDADES } from "./escenario";
import type { Incidente } from "./simulado";

function aMinutos(hora: string): number {
  const [h, m] = hora.split(":").map(Number);
  return h * 60 + m;
}

function aIso(hora: string): string {
  const [h, m] = hora.split(":");
  return new Date(`${ESCENARIO.fecha}T${h.padStart(2, "0")}:${m}:00-03:00`).toISOString();
}

export const HORAS_REPLAY = EVENTOS.map((e) => e.hora);

export function estadoReplay(hasta?: string) {
  const limite = hasta ? aMinutos(hasta) : Infinity;
  const eventos = EVENTOS.filter((e) => aMinutos(e.hora) <= limite);
  const hora = eventos.length ? eventos[eventos.length - 1].hora : (hasta ?? EVENTOS[0].hora);
  const siguiente = EVENTOS.find((e) => aMinutos(e.hora) > limite)?.hora ?? null;
  const lugar = (id?: string) => LUGARES.find((l) => l.id === id);

  const incidentes: Incidente[] = eventos
    .map((e, i) => {
      const l = lugar(e.lugar)!;
      return {
        id: `replay-${ESCENARIO.id}-${e.hora.replace(":", "")}`,
        tipo: e.titulo,
        gravedad: e.gravedad,
        comuna: capitalizar(l.comuna),
        lng: l.lng,
        lat: l.lat,
        reportado_en: aIso(e.hora),
        reportado_por: e.fuente,
        estado: i === eventos.length - 1 ? ("nuevo" as const) : ("en_atencion" as const),
      };
    })
    .reverse(); // del más reciente al más antiguo, como los simulados

  // Ruta: el corredor completo desde el origen; lo recorrido llega hasta la última posición.
  const corredor = CORREDORES.find((c) => c.id === ESCENARIO.corredor)!;
  const origen = lugar(EVENTOS[0].lugar)!;
  const ruta = rutaDesde(corredor, origen);
  const ultimo = [...eventos].reverse().find((e) => e.lugar);
  const posicion = ultimo ? lugar(ultimo.lugar)! : undefined;
  const iPos = posicion ? Math.max(0, ruta.findIndex((p) => p.lugar === posicion.nombre)) : 0;
  const iCruce = ruta.findIndex((p) => p.comuna !== origen.comuna);
  const inicio = EVENTOS[0].hora;

  const porGravedad = { alta: 0, media: 0, baja: 0 };
  for (const i of incidentes) porGravedad[i.gravedad]++;

  return {
    simulado: true,
    modo: "replay" as const,
    generado_en: aIso(hora),
    ventana_minutos: aMinutos(hora) - aMinutos(inicio),
    total: incidentes.length,
    por_gravedad: porGravedad,
    incidentes,
    escenario: {
      id: ESCENARIO.id,
      nombre: ESCENARIO.nombre,
      hora,
      siguiente,
      horas: HORAS_REPLAY,
      eventos: eventos.map((e) => ({ hora: e.hora, tipo: e.tipo, fuente: e.fuente, texto: e.texto, lugar: lugar(e.lugar)?.nombre })),
      posicion: posicion
        ? { lugar: posicion.nombre, comuna: posicion.comuna, lng: posicion.lng, lat: posicion.lat, hora: ultimo!.hora }
        : null,
      ruta: {
        corredor: corredor.nombre,
        recorrida: ruta.slice(0, iPos + 1).map((p) => [p.lng, p.lat]),
        prevista: ruta.slice(iPos).map((p) => [p.lng, p.lat]),
        puntos: ruta.map((p) => ({ ...p, hora_estimada: sumarMinutos(inicio, p.minutos) })),
      },
      cruce:
        iCruce >= 0
          ? { lugar: ruta[iCruce].lugar, comuna: ruta[iCruce].comuna, hora_estimada: sumarMinutos(inicio, ruta[iCruce].minutos) }
          : null,
      comunas: ESCENARIO.comunas,
      unidades: UNIDADES.map((u) => ({
        ...u,
        fuerza_nombre: CENTRALES.find((c) => c.id === u.fuerza)?.fuerza ?? u.fuerza,
      })),
      centrales: CENTRALES,
      supuestos: SUPUESTOS_NOTA,
    },
    fuente: ESCENARIO.fuente,
  };
}

export type EstadoReplay = ReturnType<typeof estadoReplay>;
