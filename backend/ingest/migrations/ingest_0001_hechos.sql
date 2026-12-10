-- Hechos de prensa y redes (los escribe argos-ingest, los lee argos-mcp). Un hecho por suceso.
-- Mismo esquema que SCHEMA en src/app/repositories/hechos.py (el Worker lo repite con
-- IF NOT EXISTS para local y tests). Un cambio de esquema va en una migración nueva.
CREATE TABLE IF NOT EXISTS hechos (
    item_id TEXT NOT NULL,
    comuna_id TEXT NOT NULL,
    comuna TEXT NOT NULL,
    comuna_busqueda TEXT NOT NULL,
    tipo TEXT NOT NULL,
    fuente TEXT NOT NULL,
    gravedad INTEGER,
    fecha TEXT NOT NULL,
    titulo TEXT,
    url TEXT,
    texto TEXT,
    lat REAL,
    lon REAL,
    lugar TEXT,
    precision TEXT,
    menciones INTEGER,
    fuentes TEXT,
    miembros TEXT,
    PRIMARY KEY (item_id, comuna_id, tipo)
);
