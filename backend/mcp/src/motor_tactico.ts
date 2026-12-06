// Puerta del MCP al motor táctico compartido (backend/shared/tactico): el mismo que usa
// hack-agents. Funciones puras; aquí solo se elige el cliente de rutas según el entorno
// (D20: RUTAS_PROVEEDOR=mapbox|fixtures, por defecto fixtures, sin red).

import { crearClienteRutas, type ClienteRutas } from "../../shared/tactico";

export * from "../../shared/tactico";

let cache: { clave: string; cliente: ClienteRutas } | null = null;

/** Cliente de rutas del MCP. Sin RUTAS_PROVEEDOR, fixtures: la demo nunca depende de la red. */
export function clienteRutasMcp(env: { RUTAS_PROVEEDOR?: string; MAPBOX_TOKEN?: string }): ClienteRutas {
  const clave = `${env.RUTAS_PROVEEDOR ?? ""}|${env.MAPBOX_TOKEN ?? ""}`;
  if (cache?.clave !== clave) cache = { clave, cliente: crearClienteRutas({ proveedor: env.RUTAS_PROVEEDOR, token: env.MAPBOX_TOKEN }) };
  return cache.cliente;
}
