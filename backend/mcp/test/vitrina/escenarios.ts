// Escenarios de la vitrina: cada uno es una pregunta del usuario, la tool que el agente llama
// y el panel que la muestra. `grabar.ts` guarda la respuesta real de cada tool en fixtures/,
// para que la vitrina funcione sin servidor.

export interface Escenario {
  id: string;
  nombre: string;
  /** Lo que escribe el usuario en el chat. */
  pedido: string;
  tool: string;
  argumentos: Record<string, unknown>;
  /** Panel en ui/ (sin extensión). */
  panel: "incidentes" | "caso" | "mapa" | "patrullas";
  /** Título de la tool, como lo muestra ChatGPT ("Hide <título>"). */
  titulo: string;
  /** Respuesta de texto típica del agente después del panel (ilustrativa). */
  respuesta: string;
  /** Si el resultado depende de la hora: al reproducirlo se corren sus fechas a "ahora". */
  vivo?: boolean;
}

export const ESCENARIOS: Escenario[] = [
  {
    id: "lugar",
    nombre: "Un lugar",
    pedido: "¿Qué delitos hay en Dublé Almeyda con Pedro de Valdivia?",
    tool: "mostrar_incidentes",
    argumentos: { lugar: "Dublé Almeyda con Pedro de Valdivia" },
    panel: "incidentes",
    titulo: "Incidentes en vivo",
    respuesta:
      "En la zona (500 m alrededor) no entraron llamadas en la última hora. Lo de Carabineros es de toda Ñuñoa: 322 casos en las semanas 46 a 48/2026, un 40 % menos que el año anterior (Carabineros).",
    vivo: true,
  },
  {
    id: "ciudad",
    nombre: "La ciudad",
    pedido: "¿Cómo está la ciudad ahora?",
    tool: "ver_ciudad",
    argumentos: {},
    panel: "incidentes",
    titulo: "Cómo está la ciudad ahora",
    respuesta:
      "Son las denuncias que entraron por teléfono a la central. Toca una línea de la tarjeta para preguntar por ese incidente o esa comuna.",
    vivo: true,
  },
  {
    id: "caso",
    nombre: "El caso",
    pedido: "¿Cómo va el caso de Las Condes?",
    tool: "estado_caso",
    argumentos: { hora: "21:07" },
    panel: "caso",
    titulo: "Estado del caso (simulado)",
    respuesta:
      "El escenario es **simulado**. Si quieres, propongo la respuesta: ruta probable, cruce de comuna y quién hace qué. Nada se envía sin tu confirmación.",
  },
  {
    id: "mapa",
    nombre: "Semáforo",
    pedido: "¿Cómo están las comunas? Muéstramelo",
    tool: "mostrar_mapa",
    argumentos: {},
    panel: "mapa",
    titulo: "Mapa semáforo de comunas",
    respuesta:
      "Rojo: subió más de 10 % frente a las mismas semanas del año anterior; verde: bajó más de 10 %. Fuente: Carabineros.",
  },
];

// Patrullas: el mundo vivo vive en argos-agents; su grabación (fixtures/patrullas.json) es una
// muestra simulada con la forma de la tool, para ver el panel sin el orquestador.
ESCENARIOS.push({
  id: "patrullas",
  nombre: "Patrullas",
  pedido: "¿Dónde están las patrullas?",
  tool: "patrullas",
  argumentos: {},
  panel: "patrullas",
  titulo: "Patrullas en ronda (simulado)",
  respuesta: "Las posiciones son **simuladas** (mundo vivo de la demo). Toca una unidad para preguntar qué está haciendo.",
});

export const URL_PRODUCCION = "https://argos-mcp.andres-seba-ai.workers.dev/mcp";
export const URL_LOCAL = "http://localhost:8788/mcp";

let id = 0;
/** JSON-RPC por Streamable HTTP, como lo haría Claude o ChatGPT. */
export async function rpc(url: string, method: string, params?: unknown): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  const texto = await res.text();
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status} ${texto.slice(0, 200)}`);
  const json = res.headers.get("content-type")?.includes("event-stream")
    ? JSON.parse(texto.split("\n").find((l) => l.startsWith("data:"))!.slice(5))
    : JSON.parse(texto);
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}
