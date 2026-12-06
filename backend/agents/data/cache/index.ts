// Caché empaquetada para el replay: respuestas guardadas de Jev, LLM, hack-api y ElevenLabs.
// Clave: "<servicio>/<sha256 de la entrada canónica>" (ver src/clientes/cache.ts).
// Dueño: replay. Los JSON los genera `bun scripts/grabar-cache.ts` a partir de los guiones
// (data/cache/guiones.ts) y de los escenarios (data/escenarios). Para sumar un archivo:
// guárdalo en data/cache/<nombre>.json con la forma { "<clave>": <respuesta>, ... },
// impórtalo aquí y agrégalo a la mezcla. En Workers solo sirven los imports estáticos.

import lasCondesVitacura from "./las-condes-vitacura.json";
import providenciaEncerrona from "./providencia-encerrona.json";

export const CACHE_EMPAQUETADA: Readonly<Record<string, unknown>> = {
  ...(lasCondesVitacura as Record<string, unknown>),
  ...(providenciaEncerrona as Record<string, unknown>),
};
