-- Dueño: argos-sosafe.
--
-- Los lectores (argos-mcp, argos-web) filtran por tipo y ventana de fecha: el índice útil es ese
-- par, no `type_id` solo. `idx_rep_scrapeo` no lo usa nadie porque `frescura` compara con
-- `datetime()`, así que se va.

CREATE INDEX IF NOT EXISTS idx_rep_tipo_fecha ON reports (type_name, created_at);
DROP INDEX IF EXISTS idx_rep_scrapeo;
