// Normalización de textos y nombres de lugares. Dueño: ingesta.
// La usan el script de perfiles (para armar los alias) y el reconocedor (para leer textos).
// Así un alias y un texto se comparan siempre de la misma forma.

/** Formas cortas que se reemplazan por una sola forma. */
const SINONIMOS: Record<string, string> = {
  avenida: "av",
  avda: "av",
  avd: "av",
  pdte: "presidente",
  pte: "presidente",
  gral: "general",
  sta: "santa",
  sto: "santo",
  stgo: "santiago",
  dr: "doctor",
  mons: "monsenor",
  pje: "pasaje",
  psje: "pasaje",
  esq: "esquina",
  nro: "numero",
  num: "numero",
};

/** Prefijos de tipo de vía que se quitan para la clave. */
const PREFIJOS_VIA = new Set(["av", "calle", "pasaje", "camino", "autopista"]);

/** Sufijos que separan secciones de una misma vía ("Padre Hurtado Norte"). */
const SUFIJOS_VIA = new Set(["norte", "sur", "oriente", "poniente", "central", "lateral", "bis"]);

/** Vías donde el sufijo es parte del nombre: "Costanera Norte" no es "Costanera Sur". */
const SUFIJO_SIGNIFICATIVO = new Set(["costanera", "circunvalacion"]);

/** Títulos que la gente suele omitir: "Presidente Kennedy" → "Kennedy". */
const TITULOS = new Set([
  "presidente",
  "general",
  "doctor",
  "almirante",
  "capitan",
  "coronel",
  "monsenor",
  "presbitero",
  "mariscal",
  "teniente",
  "comandante",
]);

/** Alias que no sirven para reconocer: son palabras comunes. */
const ALIAS_VACIOS = new Set([
  "centro",
  "plaza",
  "parque",
  "metro",
  "mall",
  "villa",
  "barrio",
  "sector",
  "norte",
  "sur",
  "oriente",
  "poniente",
  "central",
  "estacion",
  "esquina",
  "numero",
]);

/** Largo mínimo de un alias (sin espacios), para no reconocer palabras sueltas. */
const LARGO_MINIMO_ALIAS = 4;

/**
 * Texto normalizado: minúsculas, sin tildes, sin puntuación y con las formas cortas
 * reemplazadas ("Av. Pdte. Kennedy" → "av presidente kennedy").
 */
export function normalizar(texto: string): string {
  return tokens(texto).join(" ");
}

/** Palabras normalizadas de un texto. */
export function tokens(texto: string): string[] {
  const limpio = texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    // "n°", "nº" y "#" antes de un número: se leen como "numero".
    .replace(/\b(n\s*[°º]|#)\s*(?=\d)/g, " numero ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!limpio) return [];
  return limpio.split(" ").map((t) => SINONIMOS[t] ?? t);
}

/**
 * Clave de una vía: sin prefijo de tipo ni sufijo de sección.
 * "Avenida Padre Hurtado Norte" → "padre hurtado". "Costanera Norte" → "costanera norte".
 */
export function claveVia(nombre: string): string {
  let t = tokens(nombre);
  while (t.length > 1 && PREFIJOS_VIA.has(t[0])) t = t.slice(1);
  while (t.length > 1 && SUFIJOS_VIA.has(t[t.length - 1]) && !SUFIJO_SIGNIFICATIVO.has(t[0])) {
    t = t.slice(0, -1);
  }
  return t.join(" ");
}

/** Clave de un lugar con nombre (mall, metro, parque...): el nombre normalizado. */
export function claveLugar(nombre: string): string {
  return normalizar(nombre);
}

/** ¿El alias sirve para reconocer? Descarta palabras comunes y alias muy cortos. */
export function aliasValido(alias: string): boolean {
  if (!alias) return false;
  if (ALIAS_VACIOS.has(alias)) return false;
  return alias.replace(/ /g, "").length >= LARGO_MINIMO_ALIAS && !/^\d+$/.test(alias);
}

/**
 * Alias de una vía. `nombresComuna` son los nombres de comuna normalizados: una vía que se
 * llama como una comuna ("Av. Vitacura") solo se reconoce con "av" delante.
 */
export function aliasVia(nombre: string, nombresComuna: ReadonlySet<string>): string[] {
  const clave = claveVia(nombre);
  const salida = new Set<string>();
  const sumar = (a: string, permitirComuna = false) => {
    if (!aliasValido(a)) return;
    if (!permitirComuna && nombresComuna.has(a)) return;
    salida.add(a);
  };
  sumar(clave);
  sumar(`av ${clave}`, true);
  const t = clave.split(" ");
  if (t.length > 1 && TITULOS.has(t[0])) {
    const sinTitulo = t.slice(1).join(" ");
    sumar(sinTitulo);
    sumar(`av ${sinTitulo}`, true);
  }
  return [...salida];
}

/** Prefijos que la gente agrega u omite al nombrar un lugar. */
const PREFIJOS_LUGAR: Record<string, string[]> = {
  mall: ["mall", "centro comercial", "open", "outlet", "strip center"],
  metro: ["metro", "estacion", "estacion metro"],
  parque: ["parque"],
  plaza: ["plaza"],
  barrio: ["barrio", "villa", "sector", "poblacion"],
};

/** Alias de un lugar con nombre: el nombre, sin el prefijo y con el prefijo típico. */
export function aliasLugar(nombre: string, tipo: string): string[] {
  const base = normalizar(nombre);
  const prefijos = PREFIJOS_LUGAR[tipo] ?? [];
  const salida = new Set<string>();
  const sumar = (a: string) => {
    if (aliasValido(a)) salida.add(a);
  };
  sumar(base);
  let sinPrefijo = base;
  for (const p of prefijos) {
    if (base.startsWith(`${p} `)) {
      sinPrefijo = base.slice(p.length + 1);
      break;
    }
  }
  // "Parque Arauco" (mall) y "Parque Bicentenario" (parque) se nombran completos: no se
  // quita "parque" a los parques, porque "bicentenario" solo es ambiguo.
  if (tipo !== "parque" && tipo !== "plaza") sumar(sinPrefijo);
  if (tipo === "metro") {
    sumar(`metro ${sinPrefijo}`);
    sumar(`estacion ${sinPrefijo}`);
  }
  if (tipo === "mall") sumar(`mall ${sinPrefijo}`);
  return [...salida];
}
