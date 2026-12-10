-- La búsqueda propia de los agentes se eliminó: las noticias las trae argos-ingest (tabla `hechos`).
-- Sus dos tablas ya no las usa nadie. Los índices se van con ellas.
DROP TABLE IF EXISTS senales;
DROP TABLE IF EXISTS urls_vistas;
