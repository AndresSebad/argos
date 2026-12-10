-- Dueño: argos-sosafe (backend/collectors/sosafe/worker).
--
-- `reports` y `report_types` ya existen en la base `sosafe` (las creó el recolector local) y las
-- leen `argos-mcp` y `argos-web` de solo lectura: el esquema se replica tal cual, sin tocar columnas.
-- `cells` también existe y se deja como está, pero el Worker usa sus propias `ingest_*`.
--
-- La base es compartida con otros Workers, así que el control de migraciones va en
-- `d1_migrations_sosafe` (ver wrangler.jsonc) para no chocar con sus tablas.

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  uuid TEXT,
  type_id INTEGER,
  type_name TEXT,
  description TEXT,
  lat REAL,
  lng REAL,
  lugar TEXT,
  created_at TEXT,
  share_url TEXT,
  likes INTEGER,
  comments INTEGER,
  media TEXT,
  filter_code TEXT,
  scraped_at TEXT
);

CREATE TABLE IF NOT EXISTS report_types (
  id INTEGER PRIMARY KEY,
  name TEXT,
  raw TEXT
);

CREATE TABLE IF NOT EXISTS cells (
  key TEXT PRIMARY KEY,
  lat REAL,
  lng REAL,
  radius INTEGER,
  n INTEGER,
  sat INTEGER,
  at TEXT
);

-- Grilla del quadtree: `id` es profundidad/x/y, `due` el próximo turno (epoch ms).
CREATE TABLE IF NOT EXISTS ingest_celdas (
  id TEXT PRIMARY KEY,
  x INTEGER NOT NULL,
  y INTEGER NOT NULL,
  depth INTEGER NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  r INTEGER NOT NULL,
  due INTEGER NOT NULL,
  ultima_ok INTEGER NOT NULL DEFAULT 0,
  sat INTEGER NOT NULL DEFAULT 0,
  en_suelo INTEGER NOT NULL DEFAULT 0,
  hits INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_celdas_due ON ingest_celdas (due);

-- Clave/valor del Worker: lease, consumo del día, degradado, catálogo.
CREATE TABLE IF NOT EXISTS ingest_estado (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ingest_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  celdas INTEGER,
  nuevas INTEGER,
  ms INTEGER,
  at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rep_geo ON reports (lat, lng);
CREATE INDEX IF NOT EXISTS idx_rep_type ON reports (type_id, created_at);
CREATE INDEX IF NOT EXISTS idx_rep_scrapeo ON reports (scraped_at);
