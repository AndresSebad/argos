// Solo para `next dev`: en Cloudflare worker.ts atiende /api/argos/sosafe (D1 `sosafe`) antes de
// llegar a Next, así que esta ruta no se usa en producción.
//
// En local no hay D1: devuelve una lista vacía. Con ARGOS_SOSAFE_FIXTURE=1 devuelve las filas de
// prueba de fixtures/argos/sosafe-filas.json (texto de prueba, no son reportes reales), pasadas por
// el mismo filtro y limpieza que en producción y con las horas corridas a hoy.

import filas from "../../../../../fixtures/argos/sosafe-filas.json";
import { type FilaSosafe, filaAReporte } from "@/argos/sosafe";
import type { ReporteSosafe } from "@/argos/tipos";

export function GET() {
  if (process.env.ARGOS_SOSAFE_FIXTURE !== "1") return Response.json([]);
  const lista = (filas as FilaSosafe[]).map(filaAReporte).filter((r): r is ReporteSosafe => r !== null);
  const ultima = Math.max(...lista.map((r) => Date.parse(r.reportado_en)));
  const corrimiento = Date.now() - 10 * 60_000 - ultima;
  return Response.json(
    lista.map((r) => ({ ...r, reportado_en: new Date(Date.parse(r.reportado_en) + corrimiento).toISOString() })),
  );
}
