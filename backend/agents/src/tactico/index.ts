// Plan táctico: rutas probables, zona de búsqueda, intercepción, asignación, cobertura mínima,
// límites comunales y tramos sin cobertura. Determinista (código, no LLM). Ver plan.ts.

export { planTactico, hashCorto, duracionMs, type OpcionesPlan, type ResultadoPlanTactico } from "./plan";
export { cargarGrafo, grafoEmpaquetado, grafoSinMatriz, esMatrizValida } from "./tiempos";
export { comunaDe, nombreComuna, puntoDeCruce, tramosPorComuna } from "./comunas";
export { comunasEnRuta, detectarCruce, type ComunaEnRuta } from "./limites";
export { formatoTiempo, type CoberturaUnidad, type Asignacion } from "./asignacion";
export { avistamientos, type Avistamiento } from "./avistamientos";
export type { Grafo, MatrizTiempos, ArchivoRed } from "./red";
export { PARAMETROS as PARAMETROS_TACTICO } from "./parametros";
