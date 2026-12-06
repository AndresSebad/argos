// Hechos cerrados en D1: solo lo corroborado de un incidente cerrado pasa a prevención.
// Dueño: incidente. Tabla propia (hechos_cerrados), distinta de la tabla `hechos` de ingest.
// El esquema es el mismo de migrations/incidente_0001_hechos_cerrados.sql. Se crea también
// en tiempo de ejecución (IF NOT EXISTS) para que el replay funcione sin aplicar migraciones.

import type { HechoCerrado } from "./reglas";

export const SQL_CREAR_HECHOS_CERRADOS = `CREATE TABLE IF NOT EXISTS hechos_cerrados (
  id TEXT PRIMARY KEY,
  incidente_id TEXT NOT NULL UNIQUE,
  tipo TEXT NOT NULL,
  gravedad INTEGER,
  comuna TEXT NOT NULL,
  lat REAL,
  lon REAL,
  ocurrio_en TEXT NOT NULL,
  cerrado_en TEXT NOT NULL,
  fuentes TEXT NOT NULL,
  senales TEXT NOT NULL,
  motivo TEXT NOT NULL,
  simulada INTEGER NOT NULL DEFAULT 0
)`;

export const SQL_INSERTAR_HECHO_CERRADO = `INSERT OR IGNORE INTO hechos_cerrados
  (id, incidente_id, tipo, gravedad, comuna, lat, lon, ocurrio_en, cerrado_en, fuentes, senales, motivo, simulada)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Valores para SQL_INSERTAR_HECHO_CERRADO, en orden. */
export function valoresHechoCerrado(h: HechoCerrado): (string | number | null)[] {
  return [
    h.id,
    h.incidente_id as string,
    h.tipo,
    h.gravedad,
    h.comuna,
    h.lat,
    h.lon,
    h.ocurrio_en,
    h.cerrado_en,
    JSON.stringify(h.fuentes),
    JSON.stringify(h.senales),
    h.motivo,
    h.simulada ? 1 : 0,
  ];
}
