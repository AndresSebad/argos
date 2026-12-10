// Lo que piensa y decide Argos en un caso, en orden de hora (VistaCaso.pensamiento). Dueño: incidente. Puro.
//
// Sale de la bitácora del incidente, ya filtrada por audiencia (eventoVisible y eventoPara): cada
// línea es un evento que el sistema ya anotó, con su hora real y su actor. No se inventa nada:
// los textos son los que escribieron los agentes (unión, especialistas, propuestas, avisos y
// mensajes) o se arman con los campos del evento (rutas, plan, decisiones).
//
// Recorte: solo los tipos que cuentan la historia, la última línea de cada especialista (sin el
// de patente ni sus preguntas), sin ids internos, coordenadas ni horas ISO en el texto, y las
// últimas `max` líneas, la más nueva primero. La cuenta del operador no sale nunca: la línea dice
// "operador" o "sistema" (D32).

import type { Audiencia, CentralId, EventoCualquiera, LineaPensamiento } from "../contrato";
import { nombreAudiencia, nombreComuna } from "../playbooks/mensajes";
import { textoSeguro } from "./caso";

/** Líneas que devuelve la vista del caso. */
export const MAX_PENSAMIENTO = 20;

/** Largo máximo del texto de una línea. */
const TEXTO_MAX = 170;

/** Tipos de evento que entran (el resto es ruido para quien mira: posiciones, consultas, zona). */
export const TIPOS_PENSAMIENTO = [
  "senal.recibida",
  "incidente.abierto",
  "senal.unida",
  "central.sumada",
  "aviso.enviado",
  "especialista.lanzado",
  "hallazgo.agregado",
  "prediccion.actualizada",
  "plan_tactico.propuesto",
  "propuesta.creada",
  "decision.tomada",
  "aviso.armado",
  "aprobacion.vencida",
  "limite.cruzado",
  "mensaje.emitido",
  "incidente.cerrado",
] as const satisfies readonly EventoCualquiera["tipo"][];

/** Especialistas que no entran: el de patente busca un dato personal. */
const ESPECIALISTAS_FUERA = new Set(["patente"]);

const ROL_TEXTO: Record<string, string> = {
  seguir: "seguir a distancia",
  observar: "observar",
  interceptar: "interceptar",
  cubrir: "cubrir",
};

const TIPO_TEXTO: Record<string, string> = {
  robo_vehiculo: "robo de vehículo",
  robo_telefono: "robo de teléfono",
  disparos: "disparos",
  secuestro: "secuestro",
  robo_sin_urgencia: "robo sin urgencia",
  nino_perdido: "niño perdido",
  otro: "otro hecho",
};

const pct = (p: number) => `${Math.round(p * 100)} %`;

/** Quita ids internos, coordenadas, horas ISO y códigos de comuna; deja la frase legible. */
export function textoLegible(texto: string, max = TEXTO_MAX): string {
  // Antes de buscar patentes: "UTC 2026" calzaba con el patrón de placa ("[placa omitida]-12-06").
  const sinFechas = texto
    .replace(/\s*\b(?:UTC|GMT|CLST|CLT)\b/g, "")
    .replace(/\s*\b\d{4}-\d{2}-\d{2}\b(?!T)/g, "");
  let t = textoSeguro(sinFechas)
    .replace(/\(\s*([^(),]+?)\s*,\s*\)/g, "($1)")
    .replace(/\s*\((?:consulta\s+)?(?:con|hal|sen|inc|ing|pro|evt|avi)_[\w-]+\)/gi, "")
    .replace(/\b(?:con|hal|sen|inc|ing|pro|evt|avi)_[a-z0-9_-]+\b:?\s*/gi, "")
    .replace(/\s*(?:\b(?:[Pp]unto|ubicación)\s*)?\(\s*-?\d{1,3}\.\d{3,},\s*-?\d{1,3}\.\d{3,}\s*\)/g, "")
    .replace(/\s*(?:\b(?:a|de|del|desde)\s+(?:las\s+)?)?\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, "")
    .replace(/\s*(?:\b(?:a|de|del)\s+(?:las\s+)?)?\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, "")
    .replace(/\b(13\d{3})\b/g, (m) => {
      const n = nombreComuna(m);
      return n === m ? m : n;
    })
    .replace(/\s*\b(?:Señal raíz|señal raíz|llamada)?\s*LLA-[\w-]+\.?/g, "")
    .replace(/\b(robo_vehiculo|robo_telefono|robo_sin_urgencia|nino_perdido)\b/g, (m) => TIPO_TEXTO[m] ?? m)
    .replace(/\s*\(\s*(?:señal|consulta|hallazgo|propuesta)?\s*\)/gi, "")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/([.;:,])(?:\s*[.;:,])+/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/[:;,]$/, ".");
  if (t.length > max) t = `${t.slice(0, max - 1).trimEnd()}…`;
  return t;
}

/** Frases de un texto. No corta en abreviaturas como "Av." ni antes de minúscula. */
function frases(texto: string): string[] {
  return texto.split(/(?<!\b(?:Av|Avda|Sta|Sto|Gral|Pdte|Dr|N)\.)(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿])/);
}

/** Primera frase de un texto (sin la que dice que es de demostración). */
function primeraFrase(texto: string): string {
  return frases(texto).filter((f) => !/simulad[oa]/i.test(f))[0] ?? texto;
}

/**
 * La primera frase del motivo de una propuesta, sin las que ya dice la línea (la ventana de veto)
 * ni la que dice que es de demostración.
 */
function motivoCorto(texto: string): string {
  return frases(texto)
    .filter((f) => !/simulad[oa]/i.test(f) && !/^Se ejecuta en \d+ s/i.test(f))
    .slice(0, 1)
    .join(" ")
    .replace(/\s*\(ETA:[^)]*\)/g, "");
}

/** Nombre de una central para el texto ("Carabineros", "Seguridad municipal de Las Condes"). */
const nombre = (c: Audiencia) => nombreAudiencia(c);
/** Nombre corto para listas ("Las Condes", "Carabineros"). */
const corto = (c: Audiencia) => nombreAudiencia(c).replace(/^Seguridad municipal de /, "");

/** Especialistas con su nombre escrito ("intercepcion" → "intercepción"). */
const ESPECIALISTA_TEXTO: Record<string, string> = { intercepcion: "intercepción", ubicacion: "ubicación", zona_busqueda: "zona de búsqueda" };
const rolEspecialista = (r: string) => ESPECIALISTA_TEXTO[r] ?? r;

/**
 * Arma las líneas a partir de los eventos del incidente (ya filtrados para la audiencia). `hasta`:
 * con rebobinado, solo los eventos hasta esa hora.
 */
export function pensamientoDelCaso(eventos: readonly EventoCualquiera[], hasta: string | null = null, max = MAX_PENSAMIENTO): LineaPensamiento[] {
  const tope = hasta ? Date.parse(hasta) : Number.POSITIVE_INFINITY;
  const tipos = new Set<string>(TIPOS_PENSAMIENTO);
  const lista = eventos
    .filter((e) => tipos.has(e.tipo) && Date.parse(e.t) <= tope)
    .sort((a, b) => Date.parse(a.t) - Date.parse(b.t) || a.seq - b.seq);

  const propuestas = new Map<string, { unidad: string | null; rol: string; central: CentralId; destino: string | null }>();
  const avisosDe = new Map<string, { texto: string; destinos: CentralId[] }>();
  for (const e of lista) {
    if (e.tipo === "propuesta.creada") {
      const p = e.payload;
      propuestas.set(p.id, { unidad: p.unidad, rol: p.rol, central: p.central, destino: p.destino.nombre });
    }
    if (e.tipo === "aviso.armado") {
      const a = e.payload;
      const previo = avisosDe.get(a.propuesta_id);
      if (previo) previo.destinos.push(a.destino);
      else avisosDe.set(a.propuesta_id, { texto: a.texto, destinos: [a.destino] });
    }
  }
  // La última línea de cada especialista: las anteriores quedan atrás.
  const ultimoHallazgo = new Map<string, string>();
  for (const e of lista) {
    if (e.tipo !== "hallazgo.agregado") continue;
    const h = e.payload;
    if (ESPECIALISTAS_FUERA.has(h.especialista) || h.tipo === "pregunta") continue;
    ultimoHallazgo.set(h.especialista, h.id);
  }

  const lineas: LineaPensamiento[] = [];
  const poner = (e: EventoCualquiera, l: Omit<LineaPensamiento, "id" | "hora">, max = TEXTO_MAX) => {
    const texto = textoLegible(l.texto, max);
    if (texto) lineas.push({ id: e.id, hora: e.t, ...l, texto });
  };
  let dominante: string | null = null;
  let lanzadosEn: string | null = null;
  // Unidad que ya salió a cortar (decisión ejecutada sobre una propuesta de interceptar).
  let corte: string | null = null;

  for (const e of lista) {
    switch (e.tipo) {
      case "senal.recibida": {
        const s = e.payload;
        poner(e, { actor: "senal", central: null, texto: s.extracto, fuente: s.puerta === "llamada" ? "Llamada a la central" : s.fuente });
        break;
      }
      case "incidente.abierto": {
        const i = e.payload;
        const partes = [TIPO_TEXTO[i.tipo ?? "otro"] ?? "hecho", i.prioridad ? `prioridad ${i.prioridad}` : null, i.arma ? "con arma" : null];
        poner(e, { actor: "argos", central: null, texto: `Abre el caso: ${partes.filter(Boolean).join(", ")}.`, fuente: "Regla de apertura del orquestador" });
        break;
      }
      case "senal.unida": {
        const r = e.payload.razon;
        const j = r.justificacion ? ` ${r.justificacion.texto}` : "";
        poner(e, { actor: "union", central: null, texto: `${r.texto}${j}`, fuente: r.decidio === "jev" ? "Unión de señales (Jev)" : "Unión de señales (regla)" });
        break;
      }
      case "central.sumada": {
        const c = e.payload;
        poner(e, { actor: "central", central: c.central, texto: `Se suma: ${c.motivo}${c.no_confirmado ? " (sin confirmar)" : ""}.`, fuente: "Orquestador de Argos" });
        break;
      }
      case "aviso.enviado": {
        const a = e.payload;
        poner(e, { actor: "argos", central: a.destino, texto: `Avisa a ${nombre(a.destino)}: ${a.texto}`, fuente: "Aviso automático (informar, no ordenar)" });
        break;
      }
      case "especialista.lanzado": {
        // Se lanzan juntos: una sola línea por tanda.
        if (lanzadosEn === e.t) break;
        lanzadosEn = e.t;
        const roles = lista
          .filter((x) => x.tipo === "especialista.lanzado" && x.t === e.t)
          .map((x) => (x.payload as { rol: string }).rol)
          .filter((r) => !ESPECIALISTAS_FUERA.has(r))
          .map(rolEspecialista);
        if (roles.length) poner(e, { actor: "argos", central: null, texto: `Pone a pensar a: ${roles.join(", ")}.`, fuente: "Playbook del incidente" });
        break;
      }
      case "hallazgo.agregado": {
        const h = e.payload;
        // Del mundo van todos: cada uno es un hecho (intento, captura, regreso), no una versión.
        if (h.especialista !== "mundo" && ultimoHallazgo.get(h.especialista) !== h.id) break;
        poner(e, { actor: "especialista", rol: h.especialista, central: null, texto: h.texto, fuente: h.especialista === "mundo" ? "Mundo vivo de Argos: patrullas y auto en la calle" : `Especialista de ${rolEspecialista(h.especialista)}` });
        break;
      }
      case "prediccion.actualizada": {
        const rutas = [...e.payload.rutas].sort((a, b) => b.probabilidad - a.probabilidad);
        if (!rutas.length) break;
        const top = rutas[0];
        const resumen = rutas.slice(0, 3).map((r) => `${r.id} ${pct(r.probabilidad)}`).join(", ");
        const texto =
          dominante === null
            ? `${rutas.length} rutas probables: ${resumen}.`
            : dominante !== top.id
              ? `Cambia la ruta más probable: ahora ${top.id} (${pct(top.probabilidad)}), antes ${dominante}. ${resumen}.`
              : `Recalcula las rutas: ${resumen}.`;
        dominante = top.id;
        poner(e, { actor: "rutas", central: null, texto, fuente: "Motor táctico (predicción de rutas)" });
        break;
      }
      case "plan_tactico.propuesto": {
        const p = e.payload;
        const conUnidad = p.puntos
          .filter((x) => x.unidad && x.margen !== null)
          .sort((a, b) => (b.margen ?? 0) - (a.margen ?? 0))
          .slice(0, 2)
          .map((x) => `${x.unidad} corta ${x.ruta} con ${x.margen} s de ventaja`);
        const sinUnidad = p.puntos.filter((x) => !x.unidad).length;
        const ninguna = corte ? `Ninguna otra unidad llega antes que el auto; ${corte} mantiene su corte` : "Ninguna unidad llega antes que el auto";
        const texto = `${conUnidad.length ? conUnidad.join("; ") : ninguna}.${sinUnidad ? ` ${sinUnidad} ${sinUnidad === 1 ? "salida" : "salidas"} sin unidad.` : ""}`;
        poner(e, { actor: "plan", central: null, texto, fuente: `Motor táctico (tiempos: ${p.fuente_tiempos})` });
        break;
      }
      case "propuesta.creada": {
        const p = e.payload;
        const motivo = motivoCorto(p.motivo);
        const plazo = p.vence_en ? Math.round((Date.parse(p.vence_en) - Date.parse(p.creada_en)) / 1000) : null;
        const como =
          p.autonomia === "veto" && plazo === 0
            ? "Argos la ejecuta de inmediato"
            : p.autonomia === "veto"
            ? `sale sola en ${plazo ?? "?"} s si ${nombre(p.central)} no la frena`
            : p.autonomia === "aprobacion"
              ? `espera que ${nombre(p.central)} la apruebe`
              : "se ejecuta sola, sin confirmar";
        poner(e, { actor: "supervisor", central: p.central, texto: `${motivo.replace(/[.;]\s*$/, "")} · ${como}.`, fuente: "Supervisor de permisos (D32)" }, 230);
        break;
      }
      case "decision.tomada": {
        const d = e.payload;
        const p = propuestas.get(d.propuesta_id);
        const aviso = avisosDe.get(d.propuesta_id);
        const sistema = d.decidido_por === "sistema";
        if (p?.rol === "interceptar" && !d.rechazada && d.resultado !== "frenada") corte = d.cambio_a?.unidad ?? p.unidad ?? corte;
        const accion = p ? `${p.unidad ?? "la propuesta"} a ${ROL_TEXTO[p.rol] ?? p.rol}${p.destino ? ` en ${p.destino}` : ""}` : "la propuesta";
        const verbo = d.rechazada ? "frena" : d.resultado === "cambiada" ? "cambia" : d.resultado === "frenada" ? "frena" : "confirma";
        const texto =
          sistema && aviso
            ? aviso.texto
            : sistema
              ? `Nadie frenó: despacha ${accion}.`
              : `El operador ${verbo} ${accion}${d.cambio_a ? `: va ${d.cambio_a.unidad}` : ""}${d.cambio ? ` · ${d.cambio.replace(/^(?:rechazada|frenada|cambio)(?: por el operador)?\s*:\s*/i, "")}` : ""}.`;
        const avisa = aviso ? ` Avisa a ${aviso.destinos.map(corto).join(" y ")}.` : "";
        poner(
          e,
          { actor: sistema ? "sistema" : "operador", central: d.central, texto: `${texto}${avisa}`, fuente: sistema ? "Argos al vencer la ventana de veto (D32)" : `Operador de ${nombre(d.central)}` },
          230,
        );
        break;
      }
      case "aprobacion.vencida": {
        const a = e.payload;
        poner(e, { actor: "sistema", central: a.central, texto: "Venció la propuesta sin decisión.", fuente: "Argos" });
        break;
      }
      case "limite.cruzado": {
        const l = e.payload;
        poner(e, { actor: "argos", central: null, texto: `El caso cruza de ${nombreComuna(l.desde)} a ${nombreComuna(l.hacia)}.`, fuente: "Orquestador de Argos" });
        break;
      }
      case "mensaje.emitido": {
        const m = e.payload;
        poner(e, { actor: "argos", central: m.audiencia === "general" ? null : m.audiencia, texto: primeraFrase(m.texto), fuente: "Mensaje del playbook" });
        break;
      }
      case "incidente.cerrado": {
        const c = e.payload;
        const sistema = e.actor.tipo !== "humano";
        poner(e, { actor: sistema ? "sistema" : "operador", central: e.actor.central, texto: `Cierra el caso: ${c.motivo}`, fuente: sistema ? "Argos" : "Operador" });
        break;
      }
      default:
        break;
    }
  }
  return lineas.reverse().slice(0, max);
}
