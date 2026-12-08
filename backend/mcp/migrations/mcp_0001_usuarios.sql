-- Cuentas de Argos (login con Google). Dueño: argos-mcp; también la lee y escribe argos-web.
-- Una cuenta nueva entra con rol `operador` y deshabilitada: un admin la habilita.
CREATE TABLE IF NOT EXISTS usuarios (
    correo TEXT PRIMARY KEY,
    nombre TEXT,
    rol TEXT NOT NULL DEFAULT 'operador' CHECK (rol IN ('operador', 'admin')),
    habilitado INTEGER NOT NULL DEFAULT 0 CHECK (habilitado IN (0, 1)),
    -- Central que opera (municipal-13114, carabineros, ...). NULL: sin central asignada.
    central TEXT,
    creado_en TEXT NOT NULL,
    ultimo_ingreso TEXT
);
