import { NIVELES } from "../../argos/adaptadores.ts";
import type { Nivel } from "../../argos/tipos.ts";

export const DIAS_PRENSA = 7;
export const COMUNAS_CIUDAD = ["Las Condes", "Vitacura", "Lo Barnechea", "Providencia"];

interface HechoUbicado {
  id: string;
  tipo: string;
  comuna: string;
  gravedad: Nivel;
  lat: number;
  lng: number;
  reportado_en: string;
}

interface FuentesCiudad {
  llamadas: HechoUbicado[];
  prensa: HechoUbicado[];
  fuentePrensa: string;
  generadoEn: string;
}

interface RespuestaMcp {
  id?: number;
  error?: unknown;
  result?: {
    isError?: boolean;
    structuredContent?: {
      incidentes?: unknown[];
      hechos_en_mapa?: unknown[];
      hechos?: { fuente?: { nombre?: string } };
      generado_en?: string;
    };
  };
}

/** Lee solo los campos de la fila. El MCP también devuelve titulares y otros datos del informe. */
function ubicados(filas: unknown[], omitirCerrados: boolean): HechoUbicado[] {
  return filas.flatMap((fila): HechoUbicado[] => {
    if (!fila || typeof fila !== "object") return [];
    const { id, tipo, comuna: nombre, gravedad, lat, lng, reportado_en, precision, estado } = fila as Partial<HechoUbicado> & {
      precision?: string;
      estado?: string;
    };
    const comuna = typeof nombre === "string"
      ? COMUNAS_CIUDAD.find((c) => c.toLowerCase() === nombre.trim().toLowerCase())
      : undefined;
    if (
      typeof id !== "string" || typeof tipo !== "string" || !comuna ||
      gravedad === undefined || !NIVELES.includes(gravedad) ||
      typeof lat !== "number" || Math.abs(lat) > 90 || !Number.isFinite(lat) ||
      typeof lng !== "number" || Math.abs(lng) > 180 || !Number.isFinite(lng) ||
      typeof reportado_en !== "string" || !Number.isFinite(Date.parse(reportado_en)) ||
      precision === "comuna" || (omitirCerrados && estado === "cerrado")
    ) return [];
    return [{ id, tipo, comuna, gravedad, lat, lng, reportado_en }];
  });
}

export async function leerFuentesCiudad(): Promise<FuentesCiudad> {
  // hack-web ya enruta /mcp por el mismo origen. La herramienta es de solo lectura y no usa sesión MCP.
  const res = await fetch("/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "mostrar_incidentes", arguments: { dias_hechos: DIAS_PRENSA } } }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error("Llamadas y prensa no disponibles ahora.");
  const rpc: RespuestaMcp | undefined = res.headers.get("content-type")?.includes("text/event-stream")
    ? (await res.text()).split(/\r?\n\r?\n/).flatMap((evento) => {
        const datos = evento.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
        return datos ? [JSON.parse(datos) as RespuestaMcp] : [];
      }).find((mensaje) => mensaje.id === 1)
    : await res.json();
  const datos = rpc?.result?.structuredContent;
  if (rpc?.error || rpc?.result?.isError || !Array.isArray(datos?.hechos_en_mapa) || !Array.isArray(datos.incidentes)) {
    throw new Error("Llamadas y prensa no disponibles ahora.");
  }
  return {
    llamadas: ubicados(datos.incidentes, true),
    prensa: ubicados(datos.hechos_en_mapa, false),
    fuentePrensa: datos.hechos?.fuente?.nombre ?? "Prensa y redes",
    generadoEn: datos.generado_en ?? "",
  };
}
