"use client";
// Secuencia del caso bajo el mapa: los pasos que ya pasaron (llamada, despacho, a la vista, cruce…),
// lo que pasa ahora y lo próximo que va a pasar, en casillas de izquierda a derecha. Los intentos
// fallidos no salen aquí: van a la bitácora.

import { type Hito, hitosDelCaso } from "@/argos/hitos";
import { pasosSecuencia } from "@/argos/tactico";
import type { VistaCaso } from "@/argos/tipos";

// El razonamiento del caso trae solo sus últimas 20 líneas: el cruce de comuna se cae de la ventana al
// rato. Se recuerdan los cruces ya vistos por incidente para que no desaparezcan del eje.
const crucesVistos = new Map<string, Hito[]>();

function conCrucesRecordados(caso: VistaCaso): Hito[] {
  const hitos = hitosDelCaso(caso);
  const previos = crucesVistos.get(caso.incidente_id) ?? [];
  const nuevos = hitos.filter((h) => h.tipo === "cruce" && !previos.some((p) => p.texto === h.texto));
  const todos = [...previos, ...nuevos];
  if (nuevos.length) crucesVistos.set(caso.incidente_id, todos);
  const faltan = todos.filter((p) => !hitos.some((h) => h.tipo === "cruce" && h.texto === p.texto));
  return [...hitos, ...faltan].sort((a, b) => a.s - b.s);
}

export function Secuencia({ caso }: { caso: VistaCaso }) {
  const pasos = pasosSecuencia(caso, conCrucesRecordados(caso));
  if (!pasos.length) return null;
  return (
    <ol className="secuencia" aria-label="Secuencia del caso">
      {pasos.map((p) => (
        <li key={p.clave} className={`paso ${p.tipo}`} aria-current={p.tipo === "ahora" ? "step" : undefined}>
          <span className="paso-cuando">{p.cuando} · {p.titulo}</span>
          <span className="paso-detalle">{p.detalle}</span>
        </li>
      ))}
    </ol>
  );
}
