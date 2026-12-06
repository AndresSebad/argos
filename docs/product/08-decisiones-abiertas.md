# 8. Decisiones abiertas

Cada decisión tiene un dueño y una fecha límite. Cuando se cierre, se mueve a la tabla de abajo y se actualiza el archivo afectado.

## Abiertas

| ID | Decisión | Opciones | Afecta a | Dueño | Fecha límite |
|---|---|---|---|---|---|
| D4 | ¿De dónde salen las denuncias formales? | Datos abiertos (CEAD, Fiscalía) · Simuladas · Prensa como sustituto | [06](06-fuentes-de-datos.md) | | |
| D10 | ¿Qué papel tiene el caso de los guardias? | Se descarta · Prueba a escala campus del mismo producto · Solo para entrevistas | [09](09-caso-guardias-universidad.md) | | |
| D15 | ¿Cada cuánto se refresca la prevención y cuántas páginas trae en promedio la búsqueda por delito cada 5 min? | Prevención: al inicio del turno · Cada N horas · En vivo. Búsqueda: se supone 1,3 páginas; medir con datos reales | [11](11-motor.md), [12](12-orquestador.md) | | |
| D16 | ¿Qué umbrales de probabilidad de Jev activan cada nivel de autonomía? | Por definir con pruebas sobre posts reales | [12](12-orquestador.md) | | |
| D18 | ¿Qué ventana de tiempo y qué distancia usa la regla de unión? | Por definir con el caso de la demo | [12](12-orquestador.md) | | |
| D19 | ¿Cuándo se suma una central vecina al incidente? | Distancia al límite · Tiempo estimado al límite · Señal desde su comuna | [12](12-orquestador.md) | | |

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
| D5 | ¿Cómo se presenta la salida del agente? | Propuesta en pantalla + incidente compartido en vivo con cada central involucrada | Sin traspaso ni aceptación: todas las centrales ven lo mismo y cada una decide sobre sus unidades; la voz queda como copiloto del operador | 2026-12-05 |
| D6 | ¿Cuál es la métrica principal? | Daño esperado cubierto a 10 minutos o menos de una unidad | Es un número que se entiende y se muestra en un mapa; une prevención y durante | 2026-12-05 |
| D12 | ¿Qué optimiza el plan de despliegue? | Cobertura del daño esperado con umbral de 10 minutos | Cubrir todo puede ser imposible con la dotación; se muestran los sectores sin cobertura. El MCP la implementa como modelo configurable (`escala`), ver [11](11-motor.md) | 2026-12-05 |
| D13 | ¿Qué entrada recibe el agente en la demo? | Audio de llamada transcrito, con un copiloto que ayuda al operador | Una IA que atiende emergencias sola abre una discusión que no queremos | 2026-12-05 |
| D14 | ¿Qué comunas usamos? | Todo el Gran Santiago, con un vigía y una central por comuna | Un vigía por comuna; Ley STOP cubre todas las comunas | 2026-12-05 |
| — | ¿Con qué se clasifica cada hecho? | Jev (TypeSafe AI) para decidir; LLM para extraer texto libre | Probabilidades calibradas que sirven como confianza, y costo bajo para todo Santiago | 2026-12-05 |
| D21 | ¿Qué LLM usa la plataforma? | Inkling 2 Mini (Thinking Machines) | Tenemos créditos ilimitados. Jev decide y el plan táctico es código, así que el LLM solo extrae, redacta e investiga | 2026-12-06 |
| D23 | ¿Con qué comunas partimos? | Las Condes, Vitacura, Lo Barnechea y Providencia | Primera etapa. El diseño sirve para todo Santiago y se suman comunas sin cambiarlo | 2026-12-06 |
| D11 | ¿Cómo se mide la gravedad de un delito? | Escala propia de 4 niveles sobre las 21 categorías Ley STOP: crítico 10, alto 6, medio 3, bajo 1 ([11](11-motor.md)) | Validada. Ley STOP no trae gravedad y la escala es simple de explicar. **Pendiente:** el ingest (`backend/ingest`) aún usa 1 a 5 y hay que alinearlo | 2026-12-06 |
| D24 | ¿La voz (llamada que entra y radio a las unidades) es parte del producto? | Es parte de la solución, pero no del núcleo: integrarla depende de los canales de voz de cada municipio. Entra solo en la demo, si suma, con una llamada real en vivo y no grabada | Lo que el jurado evalúa es el motor y la coordinación; la voz es una puerta más que produce señales | 2026-12-06 |
| D25 | ¿Cuál es la interfaz del producto? | Solo el MCP. Las vistas (sala de situación, vista del caso) son paneles MCP App que el MCP abre dentro del mismo chat (ChatGPT o Claude), no una web aparte. **La sala web (`frontend/web`) se mantiene** como pantalla de referencia; los paneles usan su paleta y solo existen en oscuro | Es la regla agent-first de [AGENTS.md](../../AGENTS.md); `hack-web` deja de ser la interfaz del orquestador | 2026-12-06 |
| D8 | ¿Qué caso se usa en cada fase de la demo? | Durante: portonazo en Av. Kennedy con Manquehue (Las Condes) con huida al poniente que cruza a Vitacura. Antes: las comunas de D23 | Ya está en el MCP (`replay_incidente`), cumple D23 y muestra el cruce de límite comunal ([#14](https://github.com/AndresSebad/hack-infra-future-26/issues/14)) | 2026-12-06 |
| D20 | ¿De dónde salen los tiempos de viaje por calle del plan táctico? | Mapbox (Directions, Isochrone y Matrix) detrás de una interfaz propia, con cada respuesta grabada como fixture. Por defecto se leen las fixtures; OSRM queda como proveedor posible | El token ya existe, trae isócronas y la demo corre sin red ([#16](https://github.com/AndresSebad/hack-infra-future-26/issues/16)) | 2026-12-06 |
| D22 | ¿Con qué velocidad corre el replay y qué formato tiene el escenario? | Sin reloj ni velocidades: el caso avanza evento a evento desde el chat (el modelo llama a la tool con la hora del evento) o con el botón del panel. Un JSON por escenario, validado con zod, con eventos con hora `HH:MM:SS`; esa hora define el estado (patrullas, rutas, zona) y el panel anima la transición entre eventos | La demo se presenta conversando con ChatGPT o Claude: el ritmo lo da la conversación, no un reloj ([#15](https://github.com/AndresSebad/hack-infra-future-26/issues/15)) | 2026-12-06 |
| D26 | ¿Qué pesos y umbrales usa el modelo de rutas probables? | Valores iniciales configurables: escape 1,0 · dirección 1,5 · historial 0,5 · σ 400 m · radio de candidatas 6 km. Viven en un archivo de configuración, salen en cada respuesta y se ajustan con el escenario | Sin datos de huidas para calibrar; lo importante es que sean explícitos y citables ([#18](https://github.com/AndresSebad/hack-infra-future-26/issues/18), [#19](https://github.com/AndresSebad/hack-infra-future-26/issues/19)) | 2026-12-06 |
