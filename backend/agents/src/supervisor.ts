// Supervisor de permisos: valida cada acción de un agente. Es código, no un agente.
// Dueño: incidente. Puro: se prueba en Node (test/supervisor*.test.ts).
//
// Tabla (docs/architecture/orquestador.md, flujo 5, y "Niveles de autonomía" en doc 12):
// | Acción                                         | Resultado                                  |
// | investigacion.*, incidente.actualizar          | ejecutar                                   |
// | aviso.enviar, central.sumar                    | ejecutar_no_confirmado si el incidente     |
// |                                                | viene de una llamada o tiene >= 2 fuentes  |
// |                                                | independientes; si no, aprobacion          |
// | unidad.despachar, ruta.cortar, incidente.cerrar| aprobacion de la central dueña             |
// | Cualquier acción fuera del incidente del agente| bloquear (quien llama la registra)         |
//
// Fuera del incidente del agente: la acción es sobre otro incidente, o la pide un agente que
// no tiene incidente. Una persona (actor "humano") no tiene incidente propio y no se bloquea
// por eso: igual pasa por la tabla.
//
// Quién aprueba:
// - unidad.despachar, ruta.cortar: la central dueña de la unidad (accion.central).
// - incidente.cerrar: la central de la persona que cierra; si no hay, la de origen.
// - aviso.enviar, central.sumar sin respaldo: la central de origen del incidente (la primera
//   municipal sumada); si no hay ninguna, el destino.
//
// Los umbrales de Jev por nivel (D16) no entran aquí: los aplica quien arma la acción.

import { CONFIG } from "./config";
import type { Accion, CentralId, ContextoSupervisor, VeredictoSupervisor } from "./contrato";

type IncidenteSupervisado = NonNullable<ContextoSupervisor["incidente"]>;

/** Central de origen: la primera municipal sumada; si no hay, la primera sumada. */
function centralDeOrigen(incidente: IncidenteSupervisado): CentralId | null {
  const municipal = incidente.centrales.find((c) => c.central.startsWith("municipal-"));
  return municipal?.central ?? incidente.centrales[0]?.central ?? null;
}

/** Decide qué pasa con una acción. Nunca lanza. */
export function evaluarAccion(accion: Accion, contexto: ContextoSupervisor): VeredictoSupervisor {
  const bloquear = (motivo: string): VeredictoSupervisor => ({ resultado: "bloquear", motivo, central_aprueba: null });

  const esAgente = accion.actor?.tipo !== "humano";
  if (esAgente && contexto.incidente_del_agente === null) {
    return bloquear(`La acción ${accion.tipo} la pide un agente sin incidente propio`);
  }
  if (contexto.incidente_del_agente !== null && accion.incidente_id !== contexto.incidente_del_agente) {
    return bloquear(`La acción ${accion.tipo} es sobre otro incidente (${accion.incidente_id})`);
  }
  const incidente = contexto.incidente;
  if (!incidente || incidente.id !== accion.incidente_id) {
    return bloquear(`El incidente ${accion.incidente_id} no existe`);
  }
  if (incidente.estado === "cerrado") {
    return bloquear(`El incidente ${incidente.id} está cerrado`);
  }

  if (typeof accion.tipo === "string" && (accion.tipo.startsWith("investigacion.") || accion.tipo === "incidente.actualizar")) {
    return { resultado: "ejecutar", motivo: "Investigar y actualizar el incidente lo hace el sistema solo", central_aprueba: null };
  }

  switch (accion.tipo) {
    case "aviso.enviar":
    case "central.sumar": {
      const respaldo =
        incidente.origen === "llamada" || incidente.fuentes_independientes >= CONFIG.autonomia.fuentes_para_aviso;
      if (respaldo) {
        return {
          resultado: "ejecutar_no_confirmado",
          motivo: "Avisar es informar: el incidente viene de una llamada o tiene fuentes independientes",
          central_aprueba: null,
        };
      }
      const destino = accion.tipo === "aviso.enviar" ? accion.destino : accion.central;
      return {
        resultado: "aprobacion",
        motivo: "Sin llamada ni fuentes independientes suficientes: decide una persona",
        central_aprueba: centralDeOrigen(incidente) ?? destino,
      };
    }
    case "unidad.despachar":
    case "ruta.cortar":
      return {
        resultado: "aprobacion",
        motivo: "Mover una unidad o cortar una ruta lo decide la central dueña",
        central_aprueba: accion.central,
      };
    case "incidente.cerrar":
      return {
        resultado: "aprobacion",
        motivo: "Cerrar el incidente lo decide una persona",
        central_aprueba: accion.actor?.central ?? centralDeOrigen(incidente),
      };
    default:
      return bloquear(`Acción desconocida: ${(accion as { tipo?: unknown }).tipo}`);
  }
}
