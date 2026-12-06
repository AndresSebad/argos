// Limpieza de textos que salen de un agente (hallazgos y mensajes por audiencia).
// Dueño: playbook. Puro.
//
// El foco es territorial: nunca RUT, teléfonos, correos, cuentas ni nombres de privados.
// El LLM tiene la regla en su prompt; esto es la red de seguridad en código.

const REEMPLAZOS: readonly [RegExp, string][] = [
  // RUT: 12.345.678-9, 12345678-K
  [/\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g, "[RUT omitido]"],
  // Correo
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[correo omitido]"],
  // Teléfono chileno: +56 9 1234 5678, 912345678, 2 2345 6789
  [/(?<![\w.])(?:\+?56[\s.-]?)?\(?(?:9|2)\)?[\s.-]?\d{4}[\s.-]?\d{4}\b/g, "[teléfono omitido]"],
  // Fijo de Santiago con separadores: 22 345 6789, 2-345-6789 (los separadores son obligatorios:
  // una fecha 20261206 o un folio no se tocan).
  [/(?<![\w.])(?:\+?56[\s.-]?)?2\d?[\s.-]\d{3}[\s.-]\d{4}\b/g, "[teléfono omitido]"],
  // Celular dictado en grupos: 9 876 543 21
  [/(?<![\w.])(?:\+?56[\s.-]?)?9[\s.-]\d{3}[\s.-]\d{3}[\s.-]\d{2}\b/g, "[teléfono omitido]"],
  // Cuenta de red social: @usuario
  [/(^|[\s(])@\w{2,}/g, "$1[cuenta omitida]"],
  // Nombre con tratamiento: "don Juan Pérez", "Sra. María"
  [
    /\b(?:[Dd]on|[Dd]oña|[Ss]r\.?|[Ss]ra\.?|[Ss]rta\.?|[Ss]eñor|[Ss]eñora)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){0,2}/g,
    "[persona]",
  ],
  // Nombre presentado: "se llama Juan Pérez", "de nombre María"
  [/\b(se llama|de nombre|llamad[oa])\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){0,2}/g, "$1 [persona]"],
  // Nombre con contexto: "la víctima es Juana Pérez", "el denunciante: Pedro", "soy Ana Soto",
  // "me llamo Luis", "mi nombre es Rosa". Solo con esa frase delante: una calle o una marca
  // con mayúscula ("Kennedy con Manquehue", "Toyota Yaris") no se toca.
  [
    /\b((?:[Vv][íi]ctima|[Aa]fectad[oa]|[Dd]enunciante|[Tt]estigo)(?:\s+es|\s+se llama|:)?|[Ss]oy|[Mm]e llamo|[Mm]i nombre es)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){0,2}/g,
    "$1 [persona]",
  ],
];

/** Quita RUT, teléfonos, correos, cuentas y nombres de privados de un texto. */
export function limpiarTexto(texto: string): string {
  let salida = texto;
  for (const [patron, reemplazo] of REEMPLAZOS) salida = salida.replace(patron, reemplazo);
  return salida;
}

/** Limpia los textos de un objeto de datos (recursivo). Los números y booleanos no cambian. */
export function limpiarDatos<T>(valor: T): T {
  if (typeof valor === "string") return limpiarTexto(valor) as T;
  if (Array.isArray(valor)) return valor.map((v) => limpiarDatos(v)) as T;
  if (valor && typeof valor === "object") {
    const salida: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor)) {
      // Claves que nunca deben salir, aunque vengan vacías.
      if (/^(rut|telefono|tel[eé]fono|nombre_persona|email|correo|autor|usuario)$/i.test(k)) continue;
      salida[k] = limpiarDatos(v);
    }
    return salida as T;
  }
  return valor;
}

/** true si el texto todavía tiene algo que la limpieza quitaría. */
export function tieneDatosPersonales(texto: string): boolean {
  return limpiarTexto(texto) !== texto;
}
