# 8. Decisiones abiertas

Cada decisión tiene un dueño y una fecha límite. Cuando se cierre, se mueve a la tabla de abajo y se actualiza el archivo afectado.

## Abiertas

| ID | Decisión | Opciones | Afecta a | Dueño | Fecha límite |
|---|---|---|---|---|---|
| D4 | ¿De dónde salen las denuncias formales? | Datos abiertos (CEAD, Fiscalía) · Simuladas · Prensa como sustituto | [06](06-fuentes-de-datos.md) | | |
| D8 | ¿Qué caso se usa en cada fase de la demo? | Frontera Las Condes–Vitacura · Otro caso público | [05](05-flujo-demo.md) | | |
| D10 | ¿Qué papel tiene el caso de los guardias? | Se descarta · Prueba a escala campus del mismo producto · Solo para entrevistas | [09](09-caso-guardias-universidad.md) | | |
| D11 | ¿Cómo se mide la gravedad de un delito? | Pena legal (tipo Cambridge Crime Harm Index) · Escala propia por tipo de delito · Validada con Seguridad Ciudadana. **Hoy conviven dos escalas provisionales:** 10/6/3/1 sobre las 21 categorías Ley STOP (MCP, [11](11-motor.md)) y 1 a 5 en el ingest (`backend/ingest`). Al cerrar D11 hay que dejar una sola | [03](03-propuesta-de-valor.md), [11](11-motor.md) | | |
| D15 | ¿Cada cuánto se refresca la prevención y cuántas páginas trae en promedio la búsqueda por delito cada 5 min? | Prevención: al inicio del turno · Cada N horas · En vivo. Búsqueda: se supone 1,3 páginas; medir con datos reales | [11](11-motor.md), [12](12-orquestador.md) | | |
| D16 | ¿Qué umbrales de probabilidad de Jev activan cada nivel de autonomía? | Por definir con pruebas sobre posts reales | [12](12-orquestador.md) | | |
| D18 | ¿Qué ventana de tiempo y qué distancia usa la regla de unión? | Por definir con el caso de la demo | [12](12-orquestador.md) | | |
| D19 | ¿Cuándo se suma una central vecina al incidente? | Distancia al límite · Tiempo estimado al límite · Señal desde su comuna | [12](12-orquestador.md) | | |
| D20 | ¿De dónde salen los tiempos de viaje por calle del plan táctico? | Precalculados para el caso de la demo · Motor de rutas (OSRM u otro) | [12](12-orquestador.md) | | |
| D22 | ¿Con qué velocidad corre el replay y qué formato tiene el escenario? | Tiempo real · Acelerado (×2, ×5) · Formato JSON de señales, audio y GPS con su hora | [arquitectura](../architecture/orquestador.md) | | |

## Decisiones tomadas

| ID | Decisión | Elegida | Por qué | Fecha |
|---|---|---|---|---|
| — | Contrato de datos común para todas las fuentes | `SourceInput` / `SourceOutput` | Permite sumar fuentes sin tocar el resto | — |
| — | Redes sociales vía treg.to | Solo X en modo vivo (ver D24) | Un solo proveedor con tope de costo por llamada | — |
| D1 | ¿Quién es el usuario principal? | Director de seguridad municipal (antes) y central de monitoreo (durante) | Son quienes deciden el reparto y la respuesta; validado con Lavín | 2026-12-05 |
| D2 | ¿Foco en la entidad o en el territorio? | Territorio y coordinación entre fuerzas | El problema validado es el reparto de recursos y la falta de coordinación, no la búsqueda de personas | 2026-12-05 |
| D3 | ¿Qué vista consolidada se construye? | Mapa común con hechos, gravedad y unidades de todas las fuerzas | Es lo que necesitan las dos fases | 2026-12-05 |
| D7 | ¿Qué pide el hackathon? | Rúbrica del jurado: **Impacto 35 %** (¿cuánto mejora la vida de las personas?), **Creatividad 25 %** (¿novedosa o copia?), **Funcionalidad 25 %** (¿el flujo principal funciona de principio a fin?), **Complejidad técnica 15 %** (¿capa superficial o sistema real?) | Define el pitch ([pitch](../pitch.md)) y obliga a que la demo sea el producto funcionando, no una maqueta | 2026-12-06 |
| D9 | ¿Cuántas fases muestra la demo? | Dos: antes y durante. El después queda fuera | El después es muy complejo y agrega poco valor frente a un problema ya validado | 2026-12-05 |
| D5 | ¿Cómo se presenta la salida del agente? | Propuesta en pantalla + incidente compartido en vivo con cada central involucrada | Todas las centrales ven lo mismo y cada una decide sobre sus unidades; la voz queda como copiloto del operador | 2026-12-05 |
| D6 | ¿Cuál es la métrica principal? | Daño esperado cubierto a 10 minutos o menos de una unidad | Es un número que se entiende y se muestra en un mapa; une prevención y durante | 2026-12-05 |
| D12 | ¿Qué optimiza el plan de despliegue? | Cobertura del daño esperado con umbral de 10 minutos | Cubrir todo puede ser imposible con la dotación; se muestran los sectores sin cobertura. El MCP la implementa como modelo configurable (`escala`), ver [11](11-motor.md) | 2026-12-05 |
| D13 | ¿Qué entrada recibe el agente en la demo? | Audio de llamada transcrito, con un copiloto que ayuda al operador | Una IA que atiende emergencias sola abre una discusión que no queremos | 2026-12-05 |
| D14 | ¿Qué comunas usamos? | Todo el Gran Santiago, con un vigía y una central por comuna | Un vigía por comuna; Ley STOP cubre todas las comunas | 2026-12-05 |
| — | ¿Con qué se clasifica cada hecho? | Jev (TypeSafe AI) para decidir; LLM para extraer texto libre | Probabilidades calibradas que sirven como confianza, y costo bajo para todo Santiago | 2026-12-05 |
| D21 | ¿Qué LLM usa la plataforma? | Inkling 2 Mini (Thinking Machines) | Tenemos créditos ilimitados. Jev decide y el plan táctico es código, así que el LLM solo extrae, redacta e investiga | 2026-12-06 |
| D23 | ¿Con qué comunas partimos? | Las Condes, Vitacura, Lo Barnechea y Providencia | Primera etapa. El diseño sirve para todo Santiago y se suman comunas sin cambiarlo | 2026-12-06 |
| D24 | ¿Qué redes de treg usa el modo en vivo? | Solo X | Baja el monitoreo de USD 177 a USD 30 al mes. TikTok, Instagram y Facebook quedan fuera | 2026-12-06 |
