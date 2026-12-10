// Puerta del MCP al motor táctico compartido (backend/shared/tactico): el mismo que usa
// argos-agents. Funciones puras; aquí solo se crea el cliente de rutas.

import { crearClienteRutas, type ClienteRutas } from "../../shared/tactico";

export * from "../../shared/tactico";

let cache: ClienteRutas | null = null;
let valhallaUrl: string | null = null;

/** Valhalla en local (RUTAS_VALHALLA_URL del .dev.vars). Sin URL, sin red. */
export function configurarRutasMcp(url: string | null | undefined): void {
  const u = url?.trim() || null;
  if (u === valhallaUrl) return;
  valhallaUrl = u;
  cache = null;
}

/**
 * Cliente de rutas del MCP: la ruta grabada; si no hay, Valhalla (en local, si está configurado)
 * o una inventada. En producción, sin red.
 */
export function clienteRutasMcp(): ClienteRutas {
  return (cache ??= crearClienteRutas({ proveedor: "estimado", valhalla_url: valhallaUrl }));
}
