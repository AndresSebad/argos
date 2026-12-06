# 8. Decisiones abiertas

Cada decisión tiene un dueño y una fecha límite. Cuando se cierre, se mueve a la tabla de abajo y se actualiza el archivo afectado.

## Abiertas

| ID | Decisión | Opciones | Afecta a | Dueño | Fecha límite |
|---|---|---|---|---|---|
| D4 | ¿De dónde salen las denuncias formales? | Datos abiertos (CEAD, Fiscalía) · Simuladas · Prensa como sustituto | [06](06-fuentes-de-datos.md) | | |
| D5 | ¿Cómo se presenta la salida del agente? | Solo propuesta en pantalla · Propuesta + mensaje a cada central · Voz | [03](03-propuesta-de-valor.md), [04](04-alcance-mvp.md) | | |
| D6 | ¿Cuál es la métrica principal? | Cobertura ponderada por gravedad · Tiempo de respuesta · Traspasos entre comunas · Cifra negra capturada | [01](01-problema.md) | | |
| D8 | ¿Qué caso se usa en cada fase de la demo? | Frontera Las Condes–Vitacura · Otro caso público | [05](05-flujo-demo.md) | | |
| D10 | ¿Qué papel tiene el caso de los guardias? | Se descarta · Prueba a escala campus del mismo producto · Solo para entrevistas | [09](09-caso-guardias-universidad.md) | | |
| D11 | ¿Cómo se mide la gravedad de un delito? | Pena legal (tipo Cambridge Crime Harm Index) · Escala propia por tipo de delito · Validada con Seguridad Ciudadana. **Hoy conviven dos escalas provisionales:** 10/6/3/1 sobre las 21 categorías Ley STOP (MCP, [11](11-motor.md)) y 1 a 5 en el ingest (`backend/ingest`). Al cerrar D11 hay que dejar una sola | [03](03-propuesta-de-valor.md), [11](11-motor.md) | | |
| D12 | ¿Qué optimiza el plan de despliegue? | Cobertura del daño esperado · Tiempo de respuesta máximo por sector · Ambos con pesos. El MCP implementa hoy la primera como modelo configurable (`escala`), ver [11](11-motor.md) | [03](03-propuesta-de-valor.md), [04](04-alcance-mvp.md) | | |
| D13 | ¿Qué entrada recibe el agente en la demo? | Audio de llamada transcrito · Texto de denuncia · Radio | [04](04-alcance-mvp.md), [05](05-flujo-demo.md) | | |
| D14 | ¿Qué comunas usamos? | Las Condes + Vitacura · Otro par con más datos abiertos | [05](05-flujo-demo.md) | | |
| D15 | ¿Cada cuánto se refresca la prevención? | Al inicio del turno · Cada N horas · En vivo | [11](11-motor.md) | | |

## Decisiones tomadas

| ID | Decisión | Elegida | Por qué | Fecha |
|---|---|---|---|---|
| — | Contrato de datos común para todas las fuentes | `SourceInput` / `SourceOutput` | Permite sumar fuentes sin tocar el resto | — |
| — | Redes sociales vía treg.to | TikTok, Instagram, Facebook, X | Un solo proveedor con tope de costo por llamada | — |
| D1 | ¿Quién es el usuario principal? | Director de seguridad municipal (antes) y central de monitoreo (durante) | Son quienes deciden el reparto y la respuesta; validado con Lavín | 2026-12-05 |
| D2 | ¿Foco en la entidad o en el territorio? | Territorio y coordinación entre fuerzas | El problema validado es el reparto de recursos y la falta de coordinación, no la búsqueda de personas | 2026-12-05 |
| D3 | ¿Qué vista consolidada se construye? | Mapa común con hechos, gravedad y unidades de todas las fuerzas | Es lo que necesitan las dos fases | 2026-12-05 |
| D7 | ¿Qué pide el hackathon? | Rúbrica del jurado: **Impacto 35 %** (¿cuánto mejora la vida de las personas?), **Creatividad 25 %** (¿novedosa o copia?), **Funcionalidad 25 %** (¿el flujo principal funciona de principio a fin?), **Complejidad técnica 15 %** (¿capa superficial o sistema real?) | Define el pitch ([pitch](../pitch.md)) y obliga a que la demo sea el producto funcionando, no una maqueta | 2026-12-06 |
| D9 | ¿Cuántas fases muestra la demo? | Dos: antes y durante. El después queda fuera | El después es muy complejo y agrega poco valor frente a un problema ya validado | 2026-12-05 |
