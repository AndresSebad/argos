// Giro de la ruta favorita (A3). Dueño: incidente. Puro.
//
// Compara la predicción previa con la nueva. Hay giro si la favorita (la más probable) es otra
// ruta: otro id o la misma id con otra geometría. Si ninguna ruta nueva coincide en id y
// geometría con una previa, el motor re-ancló (recalculó desde un avistamiento que no calzaba):
// entonces los ids no se comparan y no se da la probabilidad de antes.

import type { GiroRuta, Polilinea, Prediccion, RutaProbable, Senal } from "../contrato";

function favorita(p: Prediccion | null): RutaProbable | null {
  if (!p) return null;
  return [...p.rutas].filter((r) => r.polilinea.length > 1).sort((a, b) => b.probabilidad - a.probabilidad || (a.id < b.id ? -1 : 1))[0] ?? null;
}

function igualLinea(a: Polilinea, b: Polilinea): boolean {
  return a.length === b.length && a.every((c, i) => c[0] === b[i][0] && c[1] === b[i][1]);
}

const horaDe = (s: Senal) => s.ocurrio_en ?? s.recibida_en;

/**
 * La señal que movió la predicción: la más nueva con lugar que respalda la favorita nueva y no
 * respaldaba la anterior; si no hay, la más nueva con lugar que no sea la que abrió el caso.
 */
function causa(senales: readonly Senal[], nueva: RutaProbable, previa: RutaProbable): GiroRuta["senal"] {
  const conLugar = [...senales].filter((s) => s.lat !== null && s.lon !== null).sort((a, b) => Date.parse(horaDe(a)) - Date.parse(horaDe(b)));
  if (conLugar.length < 2) return null;
  const nuevas = new Set(nueva.senales.filter((id) => !previa.senales.includes(id)));
  const s = [...conLugar].reverse().find((x) => nuevas.has(x.id)) ?? conLugar[conLugar.length - 1];
  return { id: s.id, puerta: s.puerta, fuente: s.fuente, hora: horaDe(s), lat: s.lat, lon: s.lon };
}

/** El giro entre dos predicciones, o null si la favorita no cambió (o falta alguna). */
export function giroDe(previa: Prediccion | null, nueva: Prediccion, senales: readonly Senal[], t: string): GiroRuta | null {
  const antes = favorita(previa);
  const ahora = favorita(nueva);
  if (!antes || !ahora || !previa) return null;
  if (antes.id === ahora.id && igualLinea(antes.polilinea, ahora.polilinea)) return null;
  const misma = (r: RutaProbable) => previa.rutas.find((x) => x.id === r.id && igualLinea(x.polilinea, r.polilinea));
  const reanclada = !nueva.rutas.some((r) => misma(r));
  const previaDeAhora = reanclada ? undefined : misma(ahora);
  return {
    hora: t,
    de: { id: antes.id, probabilidad: antes.probabilidad, polilinea: antes.polilinea },
    a: { id: ahora.id, probabilidad: ahora.probabilidad, antes: previaDeAhora ? previaDeAhora.probabilidad : null },
    reanclada,
    senal: causa(senales, ahora, antes),
  };
}
