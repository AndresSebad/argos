-- Crímenes registrados por la puerta de voz (argos-voz, src/crimen.ts). Los lee argos-mcp. Sin datos de quien llama:
-- el número solo se compara con VOZ_NUMEROS y no se guarda.
CREATE TABLE IF NOT EXISTS crimenes_llamada (
  id TEXT PRIMARY KEY,
  recibido_en TEXT NOT NULL,
  actualizado_en TEXT NOT NULL,
  datos TEXT NOT NULL
);
