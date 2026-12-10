# Definición de producto

Esta carpeta reúne las definiciones de producto de **Argos** (repo hack-infra-future-26). Cada archivo cubre un tema; se leen en orden.

**Foco actual (desde el 2026-12-05):** que todas las fuerzas de seguridad de una ciudad trabajen como una sola, antes y durante el delito. El después queda fuera. El origen de este foco está en [10-entrevista-lavin.md](10-entrevista-lavin.md).

| # | Archivo | Qué responde |
|---|---|---|
| 1 | [01-problema.md](01-problema.md) | Qué problema resolvemos y por qué importa |
| 2 | [02-usuarios.md](02-usuarios.md) | Para quién es el producto |
| 3 | [03-propuesta-de-valor.md](03-propuesta-de-valor.md) | Qué entrega y en qué se diferencia |
| 4 | [04-alcance-mvp.md](04-alcance-mvp.md) | Qué entra y qué queda fuera del MVP |
| 5 | [05-flujo-demo.md](05-flujo-demo.md) | El recorrido que mostramos en la demo |
| 6 | [06-fuentes-de-datos.md](06-fuentes-de-datos.md) | De dónde salen los datos y en qué orden se integran |
| 7 | [07-legal-y-privacidad.md](07-legal-y-privacidad.md) | Límites legales y éticos (Ley 21.719) |
| 8 | [08-decisiones-abiertas.md](08-decisiones-abiertas.md) | Lo que falta decidir, con dueño y fecha |
| 9 | [09-caso-guardias-universidad.md](09-caso-guardias-universidad.md) | Caso simple con los guardias del campus y teléfonos como cámaras |
| 10 | [10-entrevista-lavin.md](10-entrevista-lavin.md) | Lo que nos contó Joaquín Lavín y lo que concluimos |
| 11 | [11-motor.md](11-motor.md) | Cómo se organiza el motor: núcleo común, prevención y durante |
| 12 | [12-orquestador.md](12-orquestador.md) | Roles, camino de una señal, autonomía y interfaz en el MCP y contrato de eventos con sus paneles |
| 13 | [13-persecucion-y-captura.md](13-persecucion-y-captura.md) | Cómo se decide en el mundo vivo si detienen al auto que huye, y de dónde salen las probabilidades |

## Cómo mantener estos documentos

- Todo lo marcado **[POR DEFINIR]** sigue abierto y tiene una entrada en [08-decisiones-abiertas.md](08-decisiones-abiertas.md).
- Cuando el equipo cierre una decisión, actualiza el archivo correspondiente y muévela a "Decisiones tomadas".
- Si un cambio de producto afecta el contrato de datos ([base.py](../../backend/orchestrator/src/app/sources/base.py)), acuérdalo con el equipo antes de tocar el código.
