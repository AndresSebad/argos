// Puerta del MCP al motor táctico compartido (backend/shared/tactico): el mismo que usa
// argos-agents. Funciones puras; aquí solo se crea el cliente de rutas.

import { crearClienteRutas, type ClienteRutas } from "../../shared/tactico";

export * from "../../shared/tactico";

let cache: ClienteRutas | null = null;

/** Cliente de rutas del MCP: la ruta grabada o, si no hay, una inventada. Sin red. */
export function clienteRutasMcp(): ClienteRutas {
  return (cache ??= crearClienteRutas({ proveedor: "estimado" }));
}
