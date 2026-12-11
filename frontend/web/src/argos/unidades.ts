// Nombres legibles de las patrullas: "cb-r2" → "CAR 2" (mapa) y "Carabineros 2" (panel y title).
// Sin dependencias: lo prueba node --test. Un id que no sigue el patrón se muestra tal cual.

const PREFIJOS: Record<string, { sigla: string; nombre: string }> = {
  cb: { sigla: "CAR", nombre: "Carabineros" },
  pdi: { sigla: "PDI", nombre: "PDI" },
  lc: { sigla: "LCO", nombre: "Seguridad Las Condes" },
  vi: { sigla: "VIT", nombre: "Seguridad Vitacura" },
  lb: { sigla: "LBA", nombre: "Seguridad Lo Barnechea" },
  pr: { sigla: "PRO", nombre: "Seguridad Providencia" },
};

/** "recoleta" → "Recoleta", "estacion-central" → "Estacion Central". */
function comunaDeSlug(slug: string): string {
  return slug
    .split("-")
    .map((p) => (p === "de" || p === "del" ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(" ");
}

/**
 * Patrulla por cuadrante del resto de la ciudad: "cb-recoleta-c25-b" → cuadrante "25B" de Recoleta.
 * Null si el id no tiene la forma `cb-<comuna>-c<cuadrante>[-<sufijo>]`.
 */
function cuadrante(id: string): { comuna: string; cuadrante: string } | null {
  const m = /^cb-([a-z]+(?:-[a-z]+)*)-c([a-z0-9]+)(?:-([a-z0-9]+))?$/i.exec(id.trim());
  if (!m) return null;
  return { comuna: comunaDeSlug(m[1].toLowerCase()), cuadrante: `${m[2]}${m[3] ?? ""}`.toUpperCase() };
}

/** "cb-r2" → sigla y nombre de "cb" y el número 2. Null si el id no tiene la forma `<prefijo>-<letras><número>`. */
function partes(id: string): { pref: { sigla: string; nombre: string }; numero: string } | null {
  const m = /^([a-z]+)-([a-z]*?)(\d+)$/i.exec(id.trim());
  if (!m) return null;
  const pref = PREFIJOS[m[1].toLowerCase()];
  // "cb-r2" → "2"; "cb-cerr1" (patrulla de otra comuna) → "CERR 1", para que no se repitan.
  const zona = m[2] && !/^[rb]$/i.test(m[2]) ? `${m[2].toUpperCase()} ` : "";
  return pref ? { pref, numero: `${zona}${Number(m[3])}` } : null;
}

/** Sigla corta para la ficha del mapa: "cb-r2" → "CAR 2", "lc-r1" → "LCO 1". */
export function siglaUnidad(id: string): string {
  const p = partes(id);
  if (p) return `${p.pref.sigla} ${p.numero}`;
  const c = cuadrante(id);
  return c ? `CAR ${c.cuadrante}` : id;
}

/** Nombre completo: "cb-r2" → "Carabineros 2", "lc-r1" → "Seguridad Las Condes 1". */
export function nombreUnidad(id: string): string {
  const p = partes(id);
  if (p) return `${p.pref.nombre} ${p.numero}`;
  const c = cuadrante(id);
  return c ? `Carabineros ${c.comuna}, cuadrante ${c.cuadrante}` : id;
}
