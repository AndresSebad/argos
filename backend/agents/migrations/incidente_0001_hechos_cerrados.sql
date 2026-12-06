-- Hechos cerrados: lo corroborado de cada incidente cerrado, para prevención.
-- Dueño: incidente (src/incidente/hechos.ts usa el mismo esquema).
-- No es la tabla `hechos` de ingest: esa guarda hechos de fuentes públicas.
CREATE TABLE IF NOT EXISTS hechos_cerrados (
  id TEXT PRIMARY KEY,
  incidente_id TEXT NOT NULL UNIQUE,
  tipo TEXT NOT NULL,
  gravedad INTEGER,
  comuna TEXT NOT NULL,
  lat REAL,
  lon REAL,
  ocurrio_en TEXT NOT NULL,
  cerrado_en TEXT NOT NULL,
  -- JSON: nombres de las fuentes ("llamada", "x", "fiscalia"...)
  fuentes TEXT NOT NULL,
  -- JSON: IDs de las señales del incidente
  senales TEXT NOT NULL,
  motivo TEXT NOT NULL,
  simulada INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS hechos_cerrados_comuna_tipo ON hechos_cerrados (comuna, tipo);
CREATE INDEX IF NOT EXISTS hechos_cerrados_ocurrio_en ON hechos_cerrados (ocurrio_en);
