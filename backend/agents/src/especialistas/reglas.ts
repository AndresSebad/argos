// Hallazgos por reglas: lo que entrega un especialista sin LLM (replay sin caché, LLM caído o
// plazo vencido). Deterministas y honestos: si no hay dato, el hallazgo es una "pregunta".
// Dueño: playbook. Puro.

import { CONFIG } from "../config";
import type { DireccionHuida, Expediente, Hallazgo, Senal } from "../contrato";
import { ROLES, type RolEspecialista } from "./roles";

/** «1 señal», «3 señales». */
function senales(n: number): string {
  return n === 1 ? "1 señal" : `${n} señales`;
}

/** Un hallazgo antes de tener ID, especialista y hora. */
export type BorradorHallazgo = Pick<Hallazgo, "tipo" | "texto" | "datos" | "evidencia" | "confianza">;

function pregunta(texto: string): BorradorHallazgo {
  return { tipo: "pregunta", texto, datos: {}, evidencia: [], confianza: 0 };
}

function moda<T>(valores: T[]): { valor: T; n: number } | null {
  const conteo = new Map<string, { valor: T; n: number }>();
  for (const v of valores) {
    const k = JSON.stringify(v);
    const actual = conteo.get(k) ?? { valor: v, n: 0 };
    actual.n += 1;
    conteo.set(k, actual);
  }
  return [...conteo.values()].sort((a, b) => b.n - a.n)[0] ?? null;
}

function conCoordenadas(senales: Senal[]): (Senal & { lat: number; lon: number })[] {
  return senales.filter((s): s is Senal & { lat: number; lon: number } => s.lat !== null && s.lon !== null);
}

function hora(s: Senal): string {
  return s.ocurrio_en ?? s.recibida_en;
}

function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

// ─── Por rol ─────────────────────────────────────────────────────────────────

function patente(e: Expediente): BorradorHallazgo[] {
  const lecturas = e.senales
    .map((s) => ({ s, p: s.datos?.vehiculo?.patente?.toUpperCase().replace(/[^A-Z0-9]/g, "") ?? null }))
    .filter((x): x is { s: Senal; p: string } => !!x.p);
  if (!lecturas.length) return [pregunta("Ninguna señal trae la patente. Falta preguntarla o leerla.")];
  const distintas = [...new Set(lecturas.map((l) => l.p))];
  if (distintas.length > 1) {
    return [
      {
        tipo: "contradiccion",
        texto: `Hay ${distintas.length} patentes distintas en las señales: ${distintas.join(", ")}.`,
        datos: { patentes: distintas },
        evidencia: lecturas.map((l) => l.s.id),
        confianza: 0.6,
      },
    ];
  }
  const vehiculo = lecturas[lecturas.length - 1].s.datos?.vehiculo ?? null;
  return [
    {
      tipo: "dato",
      texto: `Patente ${distintas[0]} en ${senales(lecturas.length)}.`,
      datos: { vehiculo: { ...vehiculo, patente: distintas[0] } },
      evidencia: lecturas.map((l) => l.s.id),
      confianza: Math.min(0.95, 0.5 + 0.15 * lecturas.length),
    },
  ];
}

function huida(e: Expediente): BorradorHallazgo[] {
  const conHuida = e.senales.filter((s) => s.datos?.huida && s.datos.huida.direccion !== "desconocido");
  if (!conHuida.length) return [pregunta("Ninguna señal dice hacia dónde huyeron.")];
  const m = moda(conHuida.map((s) => s.datos!.huida!.direccion as DireccionHuida))!;
  const ultima = [...conHuida].sort((a, b) => Date.parse(hora(a)) - Date.parse(hora(b)))[conHuida.length - 1];
  const respaldo = conHuida.filter((s) => s.datos!.huida!.direccion === m.valor);
  return [
    {
      tipo: "dato",
      texto: `Huida hacia el ${m.valor} (${m.n} de ${conHuida.length} señales). Último punto: ${ultima.datos!.huida!.punto ?? "sin punto"}.`,
      datos: { direccion: m.valor, huida: ultima.datos!.huida },
      evidencia: respaldo.map((s) => s.id),
      confianza: Math.min(0.9, m.n / conHuida.length),
    },
  ];
}

function intercepcion(e: Expediente): BorradorHallazgo[] {
  const buenos = e.puntos.filter((p) => p.margen !== null && p.margen > 0).sort((a, b) => b.margen! - a.margen!);
  if (!buenos.length) return [pregunta("Ningún punto de intercepción tiene una unidad que llegue antes que el auto.")];
  const p = buenos[0];
  return [
    {
      tipo: "dato",
      texto: `Mejor punto de intercepción: la unidad ${p.unidad ?? "?"} llega ${p.margen} s antes que el auto.`,
      datos: { punto: p.id, unidad: p.unidad, margen: p.margen },
      evidencia: e.senales.slice(-3).map((s) => s.id),
      confianza: 0.6,
    },
  ];
}

function ubicacion(e: Expediente): BorradorHallazgo[] {
  const conPunto = conCoordenadas(e.senales).sort((a, b) => Date.parse(hora(a)) - Date.parse(hora(b)));
  const ultima = conPunto[conPunto.length - 1];
  if (!ultima) return [pregunta("Ninguna señal trae coordenadas.")];
  return [
    {
      tipo: "dato",
      texto: `Última ubicación conocida a las ${hora(ultima)} (señal ${ultima.id}).`,
      datos: { lat: ultima.lat, lon: ultima.lon, hora: hora(ultima) },
      evidencia: [ultima.id],
      confianza: ultima.confianza,
    },
  ];
}

function zonaBusqueda(e: Expediente): BorradorHallazgo[] {
  if (e.zona) {
    return [
      {
        tipo: "dato",
        texto: `Zona de búsqueda desde el último avistamiento (${e.zona.ultimo_avistamiento.hora}), ${e.zona.isocronas.length} isócronas.`,
        datos: { ultimo_avistamiento: e.zona.ultimo_avistamiento, velocidad: e.zona.velocidad_estimada },
        evidencia: [e.zona.ultimo_avistamiento.senal_id],
        confianza: 0.6,
      },
    ];
  }
  return ubicacion(e);
}

function triangulacion(e: Expediente): BorradorHallazgo[] {
  const puntos = conCoordenadas(e.senales);
  if (puntos.length < 2) return [pregunta("Hacen falta 2 o más reportes con coordenadas para triangular.")];
  const lat = puntos.reduce((s, p) => s + p.lat, 0) / puntos.length;
  const lon = puntos.reduce((s, p) => s + p.lon, 0) / puntos.length;
  return [
    {
      tipo: "dato",
      texto: `Punto probable de los disparos con ${puntos.length} reportes.`,
      datos: { lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)), reportes: puntos.length },
      evidencia: puntos.map((p) => p.id),
      confianza: Math.min(0.85, 0.4 + 0.15 * puntos.length),
    },
  ];
}

function riesgo(e: Expediente): BorradorHallazgo[] {
  const conArma = e.senales.filter(
    (s) => s.datos?.arma === true || (s.clasificacion?.arma_p ?? 0) >= CONFIG.autonomia.aviso_arma,
  );
  if (conArma.length) {
    return [
      {
        tipo: "dato",
        texto: `Hay un arma según ${senales(conArma.length)}. La seguridad municipal no interviene: solo observa a distancia.`,
        datos: { arma: true },
        evidencia: conArma.map((s) => s.id),
        confianza: Math.min(0.95, Math.max(...conArma.map((s) => s.clasificacion?.arma_p ?? 0.7))),
      },
    ];
  }
  return [pregunta("Ninguna señal confirma un arma. Falta confirmarlo.")];
}

function redes(e: Expediente): BorradorHallazgo[] {
  const monitoreo = e.senales.filter((s) => s.puerta === "monitoreo");
  if (!monitoreo.length) return [pregunta("Todavía no hay relatos públicos unidos al incidente.")];
  const raices = new Set(monitoreo.map((s) => s.fuente_raiz));
  const ecos = monitoreo.length - raices.size;
  return [
    {
      tipo: "senal",
      texto: `${monitoreo.length} relato(s) público(s), ${raices.size} independiente(s)${ecos ? `, ${ecos} eco(s)` : ""}.`,
      datos: { relatos: monitoreo.length, independientes: raices.size, ecos },
      evidencia: monitoreo.map((s) => s.id),
      confianza: Math.min(0.9, 0.3 + 0.2 * raices.size),
    },
  ];
}

function contradictor(e: Expediente): BorradorHallazgo[] {
  const salida: BorradorHallazgo[] = [];
  const comparar = (campo: string, leer: (s: Senal) => string | null | undefined) => {
    const valores = e.senales
      .map((s) => ({ s, v: leer(s) }))
      .filter((x): x is { s: Senal; v: string } => !!x.v && x.v !== "desconocido");
    const distintos = [...new Set(valores.map((x) => normalizar(x.v)))];
    if (distintos.length > 1) {
      salida.push({
        tipo: "contradiccion",
        texto: `Las señales no coinciden en ${campo}: ${distintos.join(" / ")}.`,
        datos: { campo, valores: distintos },
        evidencia: valores.map((x) => x.s.id),
        confianza: 0.6,
      });
    }
  };
  comparar("el color del vehículo", (s) => s.datos?.vehiculo?.color);
  comparar("la patente", (s) => s.datos?.vehiculo?.patente?.replace(/[^A-Za-z0-9]/g, ""));
  comparar("la dirección de huida", (s) => s.datos?.huida?.direccion);
  comparar("el tipo de hecho", (s) => s.datos?.tipo ?? s.clasificacion?.tipo);

  const porRaiz = new Map<string, string[]>();
  for (const s of e.senales) porRaiz.set(s.fuente_raiz, [...(porRaiz.get(s.fuente_raiz) ?? []), s.id]);
  for (const [raiz, ids] of porRaiz) {
    if (ids.length > 1) {
      salida.push({
        tipo: "descarte",
        texto: `${ids.length} señales copian el mismo relato (raíz ${raiz}): cuentan como una sola fuente.`,
        datos: { fuente_raiz: raiz, copias: ids.length },
        evidencia: ids,
        confianza: 0.8,
      });
    }
  }
  if (!salida.length) {
    salida.push({
      tipo: "dato",
      texto: e.senales.length === 1 ? "No encontré contradicciones en la señal." : `No encontré contradicciones en ${senales(e.senales.length)}.`,
      datos: { senales: e.senales.length },
      evidencia: e.senales.map((s) => s.id),
      confianza: 0.4,
    });
  }
  return salida;
}

/** Hallazgos por reglas de un rol, a partir del expediente. */
export function hallazgosPorReglas(rol: RolEspecialista, e: Expediente, preguntaPedido?: string): BorradorHallazgo[] {
  switch (rol) {
    case "patente":
      return patente(e);
    case "huida":
      return huida(e);
    case "intercepcion":
      return intercepcion(e);
    case "ubicacion":
      return ubicacion(e);
    case "zona_busqueda":
    case "sectores":
      return zonaBusqueda(e);
    case "triangulacion":
      return triangulacion(e);
    case "riesgo":
      return riesgo(e);
    case "redes":
      return redes(e);
    case "contradictor":
      return contradictor(e);
    case "reventa":
      return [pregunta("Revisión humana: buscar coincidencias de reventa. No es una alerta automática.")];
    case "reunificacion":
      return [pregunta("Antes de la entrega, una persona verifica al adulto.")];
    case "serie":
    case "patron":
      return [pregunta(`${ROLES[rol].nombre}: hacen falta otros incidentes para comparar.`)];
    default:
      return [pregunta(preguntaPedido ?? "Sin datos para responder.")];
  }
}
