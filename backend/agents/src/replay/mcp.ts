// Escenario del MCP → escenario del orquestador (#50). Dueño: replay.
//
// La demo tiene un solo escenario de Las Condes–Vitacura, como datos y no como código:
// backend/mcp/src/escenarios/las-condes-vitacura.json. Aquí solo se traduce al contrato
// `Escenario` (src/contrato.ts), sin repetir nada:
// - el paso `llamada` sale del campo `llamada` del MCP (central del MCP → central del orquestador);
// - las unidades iniciales salen de `unidades` del MCP (ids en minúsculas, lng → lon);
// - los pasos gps/senal/decision y `verdad` vienen de la sección `replay`. El MCP marca lo
//   inventado con `demo: true` (D33); el contrato del orquestador lo sigue llamando
//   `simulada: true`, y aquí se traduce.
// No valida: el resultado se valida con zod al cargarlo (src/replay/cargar.ts), como cualquier
// escenario. Es puro: se puede llamar al importar el módulo sin red ni R2.

import { idCentralMunicipal } from "../ids";
import type { CentralId, CodigoComuna, TipoFuerza } from "../contrato";
import { horaCorta } from "./linea";

interface CentralOrquestador {
  central: CentralId;
  fuerza: TipoFuerza;
  comuna: CodigoComuna | null;
}

/** Centrales del MCP (`FUERZAS` de backend/mcp/src/escenarios/esquema.ts) en el orquestador. */
export const CENTRALES_MCP: Readonly<Record<string, CentralOrquestador>> = {
  "sc-las-condes": { central: idCentralMunicipal("13114"), fuerza: "seguridad_municipal", comuna: "13114" },
  "sc-vitacura": { central: idCentralMunicipal("13132"), fuerza: "seguridad_municipal", comuna: "13132" },
  carabineros: { central: "carabineros", fuerza: "carabineros", comuna: null },
};

/** Central del orquestador desde la del MCP. Lanza si es desconocida. */
export function centralDesdeMcp(central: string): CentralOrquestador {
  const c = Object.hasOwn(CENTRALES_MCP, central) ? CENTRALES_MCP[central] : undefined;
  if (!c) throw new Error(`Central del MCP desconocida: ${central}`);
  return c;
}

/** Lo que se lee del JSON del MCP (lo valida su propio esquema; aquí basta la forma). */
interface JsonMcp {
  id: string;
  nombre: string;
  descripcion: string;
  inicio: string;
  unidades: { id: string; fuerza: string; lng: number; lat: number; estado: string }[];
  llamada?: { segundo: number; central: string; segmentos: { segundo: number; texto: string }[] };
  replay?: { pasos: unknown[]; verdad?: unknown };
}

/**
 * Arma el escenario del orquestador (sin validar) a partir del JSON del MCP. Lanza si el JSON
 * no trae la llamada ni la sección `replay`, o si nombra una central que no conoce.
 */
export function escenarioDesdeMcp(json: unknown): Record<string, unknown> {
  const j = json as JsonMcp;
  if (!j?.llamada) throw new Error("El escenario del MCP no trae la llamada");
  if (!j.replay) throw new Error("El escenario del MCP no trae la sección replay");

  const { segundo, central, segmentos } = j.llamada;
  const llamada = {
    tipo: "llamada",
    segundo,
    hora: horaCorta(j.inicio, segundo),
    central: centralDesdeMcp(central).central,
    audio: null,
    segmentos: segmentos.map((s) => ({ segundo: s.segundo, hora: horaCorta(j.inicio, segundo + s.segundo), texto: s.texto })),
  };

  const unidades = j.unidades.map((u) => {
    const c = centralDesdeMcp(u.fuerza);
    return {
      id: u.id.toLowerCase(),
      fuerza: c.fuerza,
      central: c.central,
      comuna: c.comuna,
      lat: u.lat,
      lon: u.lng,
      estado: u.estado,
      actualizada_en: j.inicio,
      simulada: true,
    };
  });

  // Orden estable por segundo: la llamada va primero si comparte segundo con otro paso.
  const pasos = [llamada, ...(j.replay.pasos as { segundo: number }[]).map(marcaDelContrato)]
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.segundo - b.p.segundo || a.i - b.i)
    .map(({ p }) => p);

  return {
    id: j.id,
    nombre: j.nombre,
    descripcion: j.descripcion,
    inicio: j.inicio,
    unidades,
    pasos,
    ...(j.replay.verdad !== undefined ? { verdad: j.replay.verdad } : {}),
  };
}

/** `demo: true` del MCP (D33) → `simulada: true` del contrato, en la unidad o la señal del paso. */
function marcaDelContrato<P extends { segundo: number }>(paso: P): P {
  const p = paso as P & { unidad?: Record<string, unknown>; senal?: Record<string, unknown> };
  const traducir = (x: Record<string, unknown>) => {
    const { demo, ...resto } = x;
    return demo === true ? { ...resto, simulada: true } : x;
  };
  return {
    ...p,
    ...(p.unidad ? { unidad: traducir(p.unidad) } : {}),
    ...(p.senal ? { senal: traducir(p.senal) } : {}),
  };
}
