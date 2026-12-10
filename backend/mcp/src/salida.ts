// Lo que sale de las tools no dice que algo es de la demo (pedido del equipo): se quitan los
// campos que lo marcan (`demo`, `demos`, `t_replay` y los nombres viejos de argos-agents) y la
// palabra de los textos, incluidos los que vienen del escenario y de argos-agents. El panel y el
// modelo leen lo mismo.

const CLAVES = new Set(["demo", "demos", "t_replay", "simulado", "simulada", "simulados", "simuladas", "t_simulada"]);
const PALABRA = /simulad[oa]s?/i;

/** Saca la palabra de un texto sin dejarlo cojo. */
export function limpiarTexto(t: string): string {
  if (!PALABRA.test(t)) return t;
  let s = t
    // "(transcripción simulada)", "(simulada, sin autor)" → sin el paréntesis o sin la palabra.
    .replace(/\s*\(([^()]*)\)/g, (todo, dentro: string) => {
      if (!PALABRA.test(dentro)) return todo;
      const resto = dentro
        .replace(/,?\s*(?:hora\s+|escenario\s+|transcripción\s+)?simulad[oa]s?\s*,?/gi, (m) => (m.trim().startsWith(",") && m.trim().endsWith(",") ? ", " : " "))
        .replace(/^\s*,\s*|\s*,\s*$/g, "")
        .trim();
      return resto && !/^(transcripción|hora|escenario)$/i.test(resto) ? ` (${resto})` : "";
    })
    // "Simulado. 21:04: …", "Simulada: …" al inicio.
    .replace(/^\s*simulad[oa]s?\s*[.:]\s*/i, "");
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

/** Copia del valor sin las marcas de la demo (campos y textos). */
export function limpiarSalida<T>(v: T): T {
  if (typeof v === "string") return limpiarTexto(v) as T;
  if (Array.isArray(v)) return v.map((x) => limpiarSalida(x)) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (CLAVES.has(k)) continue;
      // origen_datos: { unidades: "simulado" } → se omite ese origen.
      if (typeof x === "string" && /^(simulad[oa]s?|demo)$/i.test(x.trim())) continue;
      out[k] = limpiarSalida(x);
    }
    return out as T;
  }
  return v;
}
