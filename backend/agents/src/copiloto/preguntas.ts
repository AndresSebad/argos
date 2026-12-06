// La pregunta que falta. Dueño: central.
//
// El copiloto no habla con quien llama: le sugiere al operador LA pregunta que más falta
// ("¿Hacia dónde huyeron?"). Una sola, la más útil según el tipo de hecho.
// Puro: se prueba en Node.

import type { DatosExtraidos, OrigenRespuesta, SugerenciaCopiloto, TipoIncidente } from "../contrato";

export type CampoPregunta = "lugar" | "tipo" | "huida" | "arma" | "vehiculo" | "vehiculo.color" | "vehiculo.patente" | "ocupantes";

export const PREGUNTAS: Record<CampoPregunta, string> = {
  lugar: "¿Dónde pasó? ¿En qué calle y cerca de qué esquina?",
  tipo: "¿Qué pasó exactamente?",
  huida: "¿Hacia dónde huyeron?",
  arma: "¿Vio algún arma?",
  vehiculo: "¿En qué vehículo andaban?",
  "vehiculo.color": "¿De qué color es el vehículo?",
  "vehiculo.patente": "¿Alcanzó a ver la patente?",
  ocupantes: "¿Cuántas personas eran?",
};

/**
 * Datos que importan para cada tipo, en orden de prioridad (después de lugar y tipo).
 * Un niño perdido no tiene vehículo ni arma: no se pregunta por eso.
 */
const CAMPOS_POR_TIPO: Record<TipoIncidente, readonly CampoPregunta[]> = {
  robo_vehiculo: ["huida", "arma", "vehiculo", "vehiculo.color", "vehiculo.patente", "ocupantes"],
  secuestro: ["vehiculo", "huida", "arma", "vehiculo.color", "vehiculo.patente", "ocupantes"],
  disparos: ["huida", "arma", "vehiculo", "ocupantes"],
  robo_telefono: ["huida", "arma", "ocupantes"],
  robo_sin_urgencia: ["arma", "ocupantes"],
  nino_perdido: [],
  otro: ["arma"],
};

function falta(d: DatosExtraidos, campo: CampoPregunta): boolean {
  switch (campo) {
    case "lugar":
      return d.lugar === null;
    case "tipo":
      return d.tipo === null;
    case "huida":
      return d.huida === null || d.huida.direccion === "desconocido";
    case "arma":
      return d.arma === null;
    case "vehiculo":
      return d.vehiculo === null;
    case "vehiculo.color":
      return d.vehiculo !== null && d.vehiculo.color === null;
    case "vehiculo.patente":
      return d.vehiculo !== null && d.vehiculo.patente === null;
    case "ocupantes":
      return d.ocupantes === null;
  }
}

/** El primer dato que falta, en orden de prioridad. Null si no falta nada. */
export function campoQueFalta(d: DatosExtraidos): CampoPregunta | null {
  if (falta(d, "lugar")) return "lugar";
  if (falta(d, "tipo")) return "tipo";
  const campos = CAMPOS_POR_TIPO[d.tipo as TipoIncidente] ?? [];
  return campos.find((c) => falta(d, c)) ?? null;
}

/** La pregunta que el operador debería hacer ahora. Null si no falta nada. */
export function preguntaQueFalta(d: DatosExtraidos): string | null {
  const campo = campoQueFalta(d);
  return campo ? PREGUNTAS[campo] : null;
}

/** Con lugar y tipo ya se puede emitir la Señal. */
export function listaParaSenal(d: DatosExtraidos): boolean {
  return d.lugar !== null && d.tipo !== null;
}

export function armarSugerencia(datos: DatosExtraidos, origen: OrigenRespuesta): SugerenciaCopiloto {
  return { datos, pregunta: preguntaQueFalta(datos), lista_para_senal: listaParaSenal(datos), origen };
}
