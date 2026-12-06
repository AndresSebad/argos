// Utilidades de las pruebas de punta a punta (e2e-mundo.ts y ensayo.ts): HTTP, registro de
// pasos y el crimen de ejemplo. Sin dependencias: corre con bun.

export interface Respuesta<T = any> {
  estado: number;
  datos: T;
  /** Cabeceras de la respuesta (para ver una redirección de Cloudflare Access, por ejemplo). */
  cabeceras: Headers;
}

/** Cliente HTTP mínimo contra una URL base. Devuelve el JSON si lo hay; si no, el texto. */
export function clienteHttp(base: string) {
  const raiz = base.replace(/\/+$/, "");
  return async function pedir<T = any>(
    metodo: "GET" | "POST",
    ruta: string,
    cuerpo?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Respuesta<T>> {
    const res = await fetch(`${raiz}${ruta}`, {
      method: metodo,
      redirect: "manual",
      headers: { ...(cuerpo === undefined ? {} : { "content-type": "application/json" }), ...headers },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const texto = await res.text();
    let datos: unknown = texto;
    try {
      datos = JSON.parse(texto);
    } catch {
      // Texto plano.
    }
    return { estado: res.status, datos: datos as T, cabeceras: res.headers };
  };
}

export interface Paso {
  paso: string;
  ok: boolean;
  evidencia: string[];
  /** Un aviso no hace fallar la prueba: se revisa a mano. */
  aviso?: boolean;
}

/** Registro de pasos con OK / FALLA / AVISO y su evidencia, en consola. */
export function registro() {
  const pasos: Paso[] = [];
  return {
    pasos,
    registrar(paso: string, ok: boolean, evidencia: string[] = [], opciones: { aviso?: boolean } = {}): boolean {
      pasos.push({ paso, ok, evidencia, aviso: opciones.aviso });
      const marca = ok ? "OK   " : opciones.aviso ? "AVISO" : "FALLA";
      console.log(`${marca} ${paso}`);
      for (const e of evidencia.filter(Boolean)) console.log(`      ${e}`);
      return ok;
    },
    get fallas(): number {
      return pasos.filter((p) => !p.ok && !p.aviso).length;
    },
    get avisos(): number {
      return pasos.filter((p) => !p.ok && p.aviso).length;
    },
  };
}

export const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/**
 * El crimen de ejemplo de la demo, como lo manda hack-mcp a POST /voz/crimen (D29): un
 * portonazo con arma en Kennedy con Manquehue, Las Condes, que huye por Kennedy al poniente.
 * Simulado, sin patente, RUT, teléfono ni nombres. Contrato: crimenLlamadaSchema
 * (src/voz/crimen.ts).
 */
export function crimenDeEnsayo(conversacion: string, ahora = new Date().toISOString()) {
  return {
    id: `LLA-${conversacion}`,
    conversation_id: conversacion,
    recibido_en: ahora,
    actualizado_en: ahora,
    version: 1,
    tipo: "portonazo",
    categoria: "Robo violento de vehículo motorizado",
    gravedad: 10,
    lugar: {
      texto: "Kennedy con Manquehue",
      nombre: "Av. Kennedy con Manquehue",
      comuna: "Las Condes",
      lat: -33.398,
      lon: -70.571,
      precision: "esquina" as const,
    },
    huida: "por Kennedy hacia el poniente",
    vehiculo: "sedán gris",
    personas: 2,
    arma: "si" as const,
    descripcion: "Le quitaron el auto con un arma y huyeron por Kennedy.",
    fuente: "Llamada a la central (agente de voz ElevenLabs)" as const,
    simulado: true as const,
  };
}

// ─── Privacidad ─────────────────────────────────────────────────────────────

const RUT = /(?<![\w.])\d{1,2}\.?\d{3}\.?\d{3}-[\dkK](?![\w.])/;
const TELEFONO = /(?<![\w.+-])(\+?56[\s-]?)?9[\s-]?\d{4}[\s-]?\d{4}(?![\w.])/;
const CORREO = /[\w.+-]+@[\w-]+\.[\w.-]+/;

/**
 * Busca en una respuesta lo que no debe ver otra central: la clave `patente`, RUT, teléfonos,
 * correos y los textos de `prohibidos` (por ejemplo, el operador que decidió). Devuelve lo que
 * encontró, vacío si está limpia.
 */
export function revisarPrivacidad(datos: unknown, prohibidos: string[] = []): string[] {
  const texto = JSON.stringify(datos) ?? "";
  const hallazgos: string[] = [];
  if (/"patente"\s*:\s*"[^"]+"/.test(texto)) hallazgos.push("clave patente con valor");
  const rut = texto.match(RUT);
  if (rut) hallazgos.push(`RUT: ${rut[0]}`);
  const fono = texto.match(TELEFONO);
  if (fono) hallazgos.push(`teléfono: ${fono[0]}`);
  const correo = texto.match(CORREO);
  if (correo) hallazgos.push(`correo: ${correo[0].replace(/^(.).*@/, "$1…@")}`);
  for (const p of prohibidos.filter((x) => x.trim().length >= 3)) {
    if (texto.includes(p)) hallazgos.push(`texto prohibido: "${p}"`);
  }
  return hallazgos;
}
