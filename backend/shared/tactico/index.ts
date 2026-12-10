// Motor táctico compartido (argos-agents y argos-mcp). Funciones puras, sin nada de un Worker.
// Rutas probables, zona de búsqueda, intercepción, asignación por fuerza, cobertura mínima,
// tramos sin cobertura y cruce de comuna. Los tiempos por calle salen del cliente de rutas
// (D20: Mapbox con fixtures grabadas; por defecto, fixtures).

// Plan táctico: rutasProbables + actualizar + zonaBusquedaIsocronas + centralesPorRutas + intercepcion.
export {
  planTactico,
  hashCorto,
  duracionMs,
  type AjusteRutas,
  type OpcionesPlan,
  type OrigenDatos,
  type ResultadoPlanTactico,
} from "./plan";

// Tiempos de viaje y grafo.
export {
  RED,
  cargarGrafo,
  etasUnidades,
  grafoEmpaquetado,
  grafoSinRutas,
  medirRed,
  medirRedConFixtures,
  tramosDirigidos,
  type EtasUnidades,
} from "./tiempos";
export { construirGrafo, claveTramo, type ArchivoRed, type AristaDirigida, type Grafo, type MedicionRed, type NodoRed, type TramoMedido } from "./red";

// Cliente de rutas (D20).
export {
  FUENTE_RUTAS,
  LIMITES_MAPBOX,
  bloquesMatriz,
  clienteSobre,
  crearClienteRutas,
  leerFixture,
  leerIsocronas,
  leerMatriz,
  leerRuta,
  leerRutas,
  peticionRuta,
  peticionesIsocronas,
  transporteEstimado,
  transporteFixtures,
  transporteValhalla,
  claveDe,
  canonica,
  describir,
  type ClienteRutas,
  type CodigoErrorRutas,
  type ErrorRutas,
  type FixtureRuta,
  type IsocronaCalle,
  type MatrizCalle,
  type OpcionesCliente,
  type Peticion,
  type ProveedorRutas,
  type Respuesta,
  type RutaCalle,
  type Transporte,
} from "./rutas/cliente";
export { FUENTE_VALHALLA, aMapbox, decodificarPolilinea, pedirValhalla, peticionValhalla, type FetchLike } from "./rutas/valhalla";
export {
  GRABACIONES,
  MINUTOS_ISOCRONAS,
  grabarRedTroncal,
  lugaresLlamada,
  lugaresSenales,
  origenesRutas,
  posicionesUnidades,
  registrarGrabacion,
  type EscenarioGrabable,
  type Grabacion,
} from "./rutas/grabaciones";

// Motor de rutas de huida (#18 y #19, D26): candidatas a cada salida, puntaje y actualización.
export {
  PARAMETROS_RUTAS,
  actualizar,
  actualizarCon,
  aRutaProbable,
  fraccionSobre,
  normalizarProbabilidades,
  origenDe,
  posicionEnRuta,
  rutaJSON,
  rutasProbables,
  salidasEnRadio,
  type CambioRuta,
  type CambioRutas,
  type EstadoCambio,
  type HechoHistorial,
  type IncidenteRutas,
  type OpcionesRutas,
  type ParametrosRutas,
  type ResultadoActualizar,
  type ResultadoRutas,
  type RutaHuida,
  type RutaPredicha,
  type SalidaDeRuta,
  type SenalRutas,
  type SupuestosRutas,
  type TerminosRuta,
} from "./rutas/motor";

// Parámetros (D19, D26) y tipos.
export { PARAMETROS, conParametros, type CambiosParametros, type Parametros } from "./parametros";
export type * from "./tipos";

// Piezas sueltas (para tools y pruebas).
export { comunaDe, comunaDeCentral, idCentralMunicipal, nombreComuna, puntoDeCruce, tramosPorComuna, type TramoComuna } from "./comunas";
// D19: una sola regla para sumar centrales.
export { avanceEnRuta, centralesPorRutas, comunasEnRuta, detectarCruce, type ComunaEnRuta, type OpcionesCentrales, type RutaLimites } from "./limites";
export { formatoTiempo, nombreFuerza, type CoberturaUnidad } from "./asignacion";
export { avistamientos, type Avistamiento } from "./avistamientos";

// Zona de búsqueda con isócronas de Mapbox (#20).
export {
  ZONA_ISOCRONAS,
  ultimaSenalConfiable,
  zonaBusquedaIsocronas,
  type IsocronaMarcada,
  type OpcionesZona,
  type OrigenZona,
  type SenalZona,
  type ZonaIsocronas,
} from "./zona";

// Puntos de intercepción y margen por unidad (#21).
export {
  REGLAS_INTERCEPCION,
  comunaDeUnidadMotor,
  crucesPrincipales,
  cercanasADestinos,
  etasADestinos,
  intercepcion,
  puntosDeRuta,
  rolesPermitidos,
  tiempoEnRuta,
  type AccionIntercepcion,
  type CruceVia,
  type EtasPuntos,
  type FuenteEta,
  type MargenUnidad,
  type OpcionesIntercepcion,
  type PropuestaIntercepcion,
  type PuntoRuta as PuntoIntercepcionRuta,
  type ReglasIntercepcion,
  type ResultadoIntercepcion,
  type RutaIntercepcion,
  type SupuestosIntercepcion,
  type TipoPunto,
  type TramoSinCoberturaRuta,
} from "./intercepcion";
export { NODOS_TRONCAL, ARISTAS_TRONCAL, type AristaTroncal, type NodoTroncal, type TipoVia } from "./troncal";
export {
  diferenciaAngular,
  direccionDeRumbo,
  distanciaALinea,
  distanciaM,
  largoM,
  proyectar,
  puntoALo,
  recortar,
  redondearCoord,
  rumbo,
  rumboDeDireccion,
} from "./geo";
