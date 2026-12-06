// D33: el dashboard no dice «simulado». hack-agents sí lo escribe en algunos textos (fuentes,
// límites, bitácora, avisos); aquí se quita la palabra de lo que se muestra, sin tocar los datos
// ni las claves (`simulada`, `entrega`). Misma regla que limpiarSalida del MCP
// (backend/mcp/src/salida.ts). Los avisos igual no se envían a nadie real.

const PALABRA = /simulad[oa]s?/i;

/** Saca la palabra de un texto sin dejarlo cojo. */
export function limpiarTexto(t: string): string {
  if (!PALABRA.test(t)) return t;
  let s = t
    // "(transcripción simulada)", "(simulada, sin autor)" → sin el paréntesis o sin la palabra.
    .replace(/\s*\(([^()]*)\)/g, (todo, dentro: string) => {
      if (!PALABRA.test(dentro)) return todo;
      const resto = dentro
        .replace(/,?\s*(?:hora\s+|escenario\s+|transcripción\s+)?simulad[oa]s?\s*,?/gi, (m) =>
          m.trim().startsWith(",") && m.trim().endsWith(",") ? ", " : " ",
        )
        .replace(/^\s*,\s*|\s*,\s*$/g, "")
        .trim();
      return resto && !/^(transcripción|hora|escenario)$/i.test(resto) ? ` (${resto})` : "";
    })
    // "Simulado. Se ejecuta…", "Simulado: el móvil…" al inicio.
    .replace(/^\s*simulad[oa]s?\s*[.:]\s*(.)/i, (_m, c: string) => c.toUpperCase());
  if (PALABRA.test(s)) {
    // Las frases que lo dicen se van enteras.
    const frases = s.split(/(?<=[.!?])\s+/);
    const quedan = frases.filter((f) => !PALABRA.test(f));
    s = quedan.length ? quedan.join(" ") : s;
  }
  if (PALABRA.test(s)) {
    // Una frase sola (un estado, un nombre): solo la palabra.
    s = s
      .replace(/\s*(?:hora\s+)?simulad[oa]s?\b\s*,?/gi, " ")
      .replace(/^\s*,\s*/, "")
      .replace(/\s+([,.;:])/g, "$1")
      .replace(/\s{2,}/g, " ")
      .trim();
  }
  return s;
}

/** Copia de lo que llega de hack-agents con los textos limpios. Las claves y lo que no es texto quedan igual. */
export function limpiarTextos<T>(v: T): T {
  if (typeof v === "string") return limpiarTexto(v) as T;
  if (Array.isArray(v)) return v.map((x) => limpiarTextos(x)) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = limpiarTextos(x);
    return out as T;
  }
  return v;
}
