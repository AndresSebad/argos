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
  return p ? `${p.pref.sigla} ${p.numero}` : id;
}

/** Nombre completo: "cb-r2" → "Carabineros 2", "lc-r1" → "Seguridad Las Condes 1". */
export function nombreUnidad(id: string): string {
  const p = partes(id);
  return p ? `${p.pref.nombre} ${p.numero}` : id;
}
