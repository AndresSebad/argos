// Tablero de la ciudad (GET /api/tablero). Dueño: mundo. Puro.
//
// Una llamada por refresco: los móviles vivos (igual que /api/mundo/estado), los incidentes
// abiertos del índice del orquestador y, por incidente, la ruta más probable del motor, las
// propuestas pendientes de las bandejas y los IDs de las llamadas que lo abrieron.
//
// La verdad del criminal (ruta sorteada, posición real, semilla) no entra aquí: MundoAgent solo
// pasa el par crimen.id → incidente_id y el final público.

import { CAMARAS } from "./camaras";
import type { IncidenteTablero, Polilinea, Propuesta, ResumenIncidente, RutaDibujo, RutaEnResumen, Tablero, Unidad } from "../contrato";
import { estadoPublico, type FinalPublico } from "../criminal/vistas";
import { redondearLinea } from "../incidente/caso";

export const FUENTE_TABLERO = "Orquestador de Argos y mundo vivo de la demo (simulado)";

export const LIMITES_TABLERO =
  "Móviles: posiciones simuladas a la hora actual. Incidentes: solo los abiertos, con el último punto " +
  "de sus señales (no la posición real del auto). ruta_principal es la ruta más probable del motor " +
  "táctico (predicción, no la ruta real), con 80 puntos o menos. pendientes: propuestas que esperan " +
  "la decisión del operador de la central dueña; nada se despacha solo.";

/** Puntos máximos de la ruta principal. */
export const MAX_PUNTOS_RUTA = 80;

/** El par que MundoAgent guarda por crimen: la llamada y su incidente. */
export interface RegistroLlamada {
  incidente_id: string;
  crimen_id: string;
}

/**
 * Un punto de cada `ceil(n / (max - 1))` y siempre el último: queda con `max` puntos o menos.
 * Redondea a 5 decimales.
 */
export function simplificarLinea(linea: Polilinea, max = MAX_PUNTOS_RUTA): Polilinea {
  if (linea.length <= max) return redondearLinea(linea);
  const paso = Math.ceil(linea.length / (max - 1));
  const salida = linea.filter((_, i) => i % paso === 0);
  const ultimo = linea[linea.length - 1];
  if (salida[salida.length - 1] !== ultimo) salida.push(ultimo);
  return redondearLinea(salida);
}

/** La ruta con mayor probabilidad (la primera si empatan), simplificada. */
export function rutaPrincipal(rutas: readonly RutaEnResumen[] | undefined): RutaDibujo | null {
  const conPuntos = (rutas ?? []).filter((r) => r.polilinea.length > 0);
  if (!conPuntos.length) return null;
  const mejor = conPuntos.reduce((a, b) => (b.probabilidad > a.probabilidad ? b : a));
  return { id: mejor.id, probabilidad: mejor.probabilidad, duracion_s: mejor.duracion_s, polilinea: simplificarLinea(mejor.polilinea) };
}

export function armarTablero(
  unidades: readonly Unidad[],
  indice: readonly ResumenIncidente[],
  registros: readonly RegistroLlamada[],
  finales: Readonly<Record<string, FinalPublico>>,
  bandejas: readonly Propuesta[],
  ahora: string,
): Tablero {
  const { moviles } = estadoPublico(unidades, indice, ahora, finales);

  const incidentes: IncidenteTablero[] = indice
    .filter((i) => i.estado === "abierto")
    .map((i) => {
      // Una propuesta está en una sola bandeja; el Map evita duplicados si se leyó dos veces.
      const pendientes = [
        ...new Map(bandejas.filter((p) => p.incidente_id === i.id && p.estado === "pendiente").map((p) => [p.id, p])).values(),
      ].map((p) => ({ id: p.id, central: p.central, unidad: p.unidad, rol: p.rol, vence_en: p.vence_en }));
      return {
        id: i.id,
        tipo: i.tipo,
        prioridad: i.prioridad,
        gravedad: i.gravedad,
        arma: i.arma,
        comuna_actual: i.comuna_actual,
        lat: i.lat,
        lon: i.lon,
        abierto_en: i.abierto_en ?? null,
        ultima_senal_en: i.ultima_senal_en,
        centrales: [...i.centrales],
        llamadas: [...new Set(registros.filter((r) => r.incidente_id === i.id).map((r) => r.crimen_id))].sort(),
        ruta_principal: rutaPrincipal(i.rutas_probables),
        rutas: (i.rutas_probables ?? []).filter((r) => r.polilinea.length > 0).length,
        pendientes,
        resultado: finales[i.id]?.resultado ?? null,
        en_escena: [...(finales[i.id]?.en_escena ?? [])],
        simulada: i.simulada,
      };
    });

  const camaras = CAMARAS.map((c) => ({ id: c.id, nombre: c.nombre, comuna: c.comuna, lat: c.coord[1], lon: c.coord[0] }));
  return { generado_en: ahora, fuente: FUENTE_TABLERO, limites: LIMITES_TABLERO, simulado: true, moviles, incidentes, camaras };
}
