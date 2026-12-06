-- Señales y URLs ya vistas de la ingesta. Dueño: ingesta (src/ingesta/d1.ts usa este esquema).
-- Docs: docs/architecture/orquestador.md, flujo 2.

-- Cada Señal que entra por la puerta "monitoreo" (y, si otro módulo la guarda, "llamada").
-- Columnas para filtrar; `senal` guarda el objeto completo del contrato (src/contrato.ts).
CREATE TABLE IF NOT EXISTS senales (
  id TEXT PRIMARY KEY,
  puerta TEXT NOT NULL CHECK (puerta IN ('llamada', 'monitoreo')),
  fuente TEXT NOT NULL,
  url TEXT,
  comuna TEXT,
  -- JSON: comunas posibles cuando `comuna` es null
  comunas_posibles TEXT NOT NULL DEFAULT '[]',
  lat REAL,
  lon REAL,
  -- Fecha del hecho, no la de publicación
  ocurrio_en TEXT,
  recibida_en TEXT NOT NULL,
  confianza REAL NOT NULL,
  fuente_raiz TEXT NOT NULL,
  tipo TEXT,
  es_delito REAL,
  gravedad INTEGER,
  -- Ronda que la trajo: ciudad, local o dirigida (null si no vino de la ingesta)
  ronda TEXT,
  simulada INTEGER NOT NULL DEFAULT 0,
  -- JSON: la Señal completa
  senal TEXT NOT NULL,
  creada_en TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS senales_comuna_recibida ON senales (comuna, recibida_en);
CREATE INDEX IF NOT EXISTS senales_recibida ON senales (recibida_en);

-- Lo que la ingesta ya vio: se descarta antes de pasar a Jev.
-- clave: URL canónica (un post de X queda como https://x.com/i/status/<id>), o
-- "<fuente>:<id externo>", o "<fuente>:h:<hash del texto>".
CREATE TABLE IF NOT EXISTS urls_vistas (
  clave TEXT PRIMARY KEY,
  fuente TEXT NOT NULL,
  ronda TEXT NOT NULL,
  -- Señal que salió del ítem; null si Jev lo descartó
  senal_id TEXT,
  vista_en TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS urls_vistas_vista_en ON urls_vistas (vista_en);
