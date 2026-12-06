# Arquitectura del orquestador

Cómo funciona por dentro el [orquestador](../product/12-orquestador.md). Cada agente es un Durable Object con estado propio, construido con [Cloudflare Agents](https://developers.cloudflare.com/agents/). Los agentes se llaman entre sí por RPC. La única interfaz es el servidor MCP (`backend/mcp`): sus tools y sus paneles MCP App leen y escriben en los agentes por un service binding (D25).

## Piezas

| Pieza | Qué es | Cuántos | Estado que guarda |
|---|---|---|---|
| `hack-agents` | Worker nuevo en TypeScript con todos los agentes | 1 | — |
| `OrquestadorAgent` | El jefe de turno de Santiago | 1 (`santiago`) | Índice de incidentes abiertos, estado de la ciudad |
| `IngestaWorkflow` | La tubería de datos. Trae cada fuente una vez, filtra con Jev, reconoce la comuna y guarda cada ítem como una Señal | Una ejecución por ronda o por búsqueda dirigida | Pasos hechos de la ronda |
| `VigiaAgent` | El monitor de una comuna. Mira las señales de su comuna y aplica reglas locales. No consulta fuentes | 1 por comuna (nombre = código de la comuna) | Perfil de zona, señales recientes de su comuna, alertas emitidas |
| `IncidenteAgent` | El expediente de un incidente | 1 por incidente | Bitácora de eventos (SQLite), objetos del caso, conexiones por central |
| `EspecialistaAgent` | Un agente especialista (Patente, Huida, Ubicación, Contradictor…) | Los que lance cada playbook | Su hilo: consultas, resultados, propuestas |
| `CentralAgent` | La central de una fuerza. También tiene el copiloto de las llamadas que atiende | 1 por comuna + Carabineros + vista general | Unidades con GPS, bandeja de propuestas, decisiones, llamada en curso |
| `PlaybookWorkflow` | El playbook de un incidente, durable | 1 por incidente | Pasos hechos y aprobaciones pendientes |
| `hack-api` | La API actual en Python | 1 | Las fuentes (`app/sources/`) como herramientas |
| `ReplayRunner` | Inyecta un escenario guardado | 1 | Escenario, último evento y el siguiente |

**Servicios externos:**

- **Jev (TypeSafe):** clasifica, une y filtra.
- **Inkling 2 Mini (Thinking Machines):** el LLM de toda la plataforma. Extrae, redacta y hace el trabajo de los especialistas. Tenemos créditos ilimitados.
- **ElevenLabs:** transcribe la llamada.
- **Matriz de tiempos de viaje:** precalculada con OSM y guardada en R2.

**Almacenamiento:**

| Dónde | Qué guarda |
|---|---|
| SQLite de cada agente | Su estado y su bitácora |
| D1 | Todas las Señales (la ontología común), URLs ya vistas, hechos cerrados (para prevención) y los casos de Carabineros |
| R2 | Audio, escenarios de replay, perfiles de zona y la matriz de tiempos |
| Queue `senales` | Entrega cada Señal nueva al orquestador y al vigía de su comuna |

```
   fuentes públicas (X vía treg, oficiales)   ──► IngestaWorkflow ──► hack-api (Python)
                                                  (una vez · Jev · comuna)
   llamada ──► Copiloto ──┐                            │ Señales (D1)
            (ElevenLabs)  └────────► Queue "senales" ◄─┘
                                       │          │
                              OrquestadorAgent   VigiaAgent × 34
                              (unir · tipo ·     (reglas locales de su comuna)
                               jefe de turno) ◄── alertas
                                       │ crea o actualiza
                               IncidenteAgent ──► PlaybookWorkflow
                                 │      ▲              │ lanza en paralelo
                                 │      └── hallazgos ─ EspecialistaAgent × N ── LLM · Jev · búsqueda dirigida (IngestaWorkflow)
                                 │ propuestas
                               CentralAgent × 36 ◄── GPS de unidades
                                 │ service binding
                               backend/mcp: tools + paneles MCP App dentro del chat
                               (sala de situación · vista del caso · bandeja de cada central)
```

Los datos van en una sola dirección: **fuentes → ingesta → Señales → vigías y orquestador → incidentes → especialistas**. Es la forma de Palantir: una tubería de datos (Data Connection y pipelines), una ontología común, monitores (Automate) y agentes que actúan sobre los objetos (AIP).

## Flujos

### 1. Entra una llamada

El copiloto vive en la `CentralAgent` que atiende la llamada, porque el incidente todavía no existe.

1. El operador atiende. El audio va a ElevenLabs y vuelve como texto en vivo.
2. El copiloto (LLM) extrae tipo, lugar, vehículo, arma y dirección, y sugiere la pregunta que falta.
3. Cuando hay lugar y tipo, el copiloto emite una señal con `puerta: llamada` y la pone en la Queue.
4. La coordenada del lugar sale del perfil de zona o de la red troncal ("X con Y"), no del LLM.

### 2. La ingesta trae las fuentes

`IngestaWorkflow` es una tubería, no un agente. Cada fuente se consulta **una sola vez** para todo Santiago, y nadie más sale a buscar datos.

| Ronda | Fuentes | Cada cuánto |
|---|---|---|
| **Ciudad** | Fiscalía (RSS), Transporte Informa y la búsqueda por delito en X: "portonazo", "encerrona", "balazos", "asalto"… unidos con OR, sin lugar | Cada 5 min (Cron Trigger) |
| **Local** | Por cada comuna: cuentas de X del municipio y de su seguridad municipal | Cada 60 min (Cron Trigger) |
| **Búsqueda dirigida** | Lo que pida un especialista, en X. Por ejemplo, "auto gris" con los hitos de una comuna unidos con OR | Cuando un caso lo pide |

**De treg se usa solo X.** TikTok, Instagram y Facebook quedan fuera del modo en vivo.

CMF y CSIRT no son territoriales. Solo las usan los especialistas.

**Páginas a pedido.** Cada búsqueda pide 1 página. Pide la siguiente solo si la página viene llena de posts nuevos, hasta un máximo de 3.

**Pasos de cada ronda:**

1. Llama a `hack-api` con las fuentes de la ronda.
2. Descarta lo que ya vio (URLs guardadas en D1).
3. Jev filtra lo nuevo: "¿describe un hecho delictual reciente?".
4. Reconoce la comuna con los **perfiles de zona**. Si no puede decidir, la Señal queda con las comunas posibles.
5. Guarda cada Señal en D1 y la pone en la Queue con `puerta: monitoreo`.

**Perfil de zona.** Tiene los hitos, sectores y cuentas de cada comuna. Los hitos no se usan para buscar: se usan para **reconocer** la comuna en el texto, sin costo. Un post casi siempre nombra la calle, el mall o la estación, y casi nunca la comuna.

Los perfiles de las 34 comunas se generan con un script, no a mano:

1. **Límites:** el polígono de cada comuna (DPA).
2. **Hitos:** de OpenStreetMap, dentro de cada polígono: avenidas y calles principales, malls, estaciones de metro, parques, plazas y nombres de barrio. Cada hito guarda su coordenada.
3. **Cruces:** las intersecciones entre calles principales, porque los relatos dicen "X con Y".
4. **Cuentas:** las cuentas públicas del municipio y de su seguridad municipal. Es la única parte que se revisa a mano.
5. **Salida:** un JSON por comuna. Hoy van empaquetados en el Worker (las 4 comunas de la etapa 1), no en R2.

Una calle larga cruza varias comunas. En ese caso el hito tiene un tramo por comuna, y la comuna se asigna con el cruce o con el número de la dirección. Los tramos por número todavía no se generan.

### 3. Un vigía vigila su comuna

El `VigiaAgent` es un monitor, como un monitor de Automate en Palantir. Recibe de la Queue las Señales de su comuna y aplica reglas locales que el orquestador no ve, porque el orquestador mira hecho por hecho:

- **Concentración:** varias señales del mismo tipo en el mismo sector en poco tiempo. Por ejemplo, 3 robos en una hora.
- **Fuera de lo normal:** más señales de un tipo que lo habitual para esa comuna y esa hora.
- **Señal sin incidente:** una señal suelta que lleva tiempo sin respaldo, para que alguien la mire.

Cuando una regla se cumple, el vigía emite `vigia.alerta` al orquestador y a la central de su comuna. El vigía no usa LLM ni consulta fuentes.

### 4. El orquestador recibe una señal

1. **Eco de fuente:** si la señal copia un relato ya recibido, se marca como la misma fuente.
2. **Regla de unión** contra el índice de incidentes abiertos (tiempo, distancia, tipo, vehículo). Si la regla no decide, Jev desempata.
3. **Si se une:** la señal se agrega al `IncidenteAgent` existente y se emite `senal.unida`. El playbook vuelve a planificar.
4. **Si es nueva:** con una llamada o con 2 fuentes independientes, se abre un `IncidenteAgent`. Jev decide el tipo (Choice) y la prioridad (Score), y se lanza el `PlaybookWorkflow` del tipo.
5. **Jefe de turno:** el orquestador revisa si dos incidentes cuentan con la misma unidad y marca el conflicto.

### 5. El playbook trabaja

```
clasificar ─► lanzar especialistas en paralelo ─► esperar hallazgos ─► plan táctico ─► propuestas ─► (aprobación) ─► volver a planificar con cada señal
```

1. **Especialistas:** el workflow crea un `EspecialistaAgent` por cada rol del playbook. Cada uno tiene herramientas: búsqueda dirigida en `IngestaWorkflow`, Jev, LLM y matriz de tiempos. Escribe sus hallazgos en la bitácora del incidente.
2. **Especialistas nuevos:** si aparece una pregunta que el playbook no cubre, un especialista puede pedir que se cree otro con una pregunta y un plazo.
3. **Contradictor:** siempre se lanza un especialista que busca evidencia contra el plan.
4. **Plan táctico:** es determinista (código, no LLM). Calcula rutas probables, zona de búsqueda, puntos de intercepción y asignación con el GPS de cada `CentralAgent`.
5. **Propuestas:** una por central. El LLM redacta el mensaje de cada audiencia.
6. **Política de autonomía:** cada acción pasa por el **supervisor** (una función en código):

| Acción | Resultado |
|---|---|
| `investigacion.*`, `incidente.actualizar` | Se ejecuta sola |
| `aviso.enviar`, `central.sumar` | Se ejecuta sola, con la marca "no confirmado", si el incidente viene de una llamada o tiene al menos 2 fuentes independientes |
| `unidad.despachar`, `ruta.cortar`, `incidente.cerrar` | Espera la aprobación de la central dueña de la unidad (`step.waitForEvent`) |
| Cualquier acción fuera del incidente del agente | Se bloquea y queda registrada |

7. Si una aprobación vence su plazo, el workflow propone escalar a Carabineros. La propuesta va sin unidad: la central de Carabineros elige la unidad al confirmar.
8. **Replanificar no espera las aprobaciones.** Una señal nueva rehace el plan mientras las propuestas esperan. Las propuestas pendientes del plan anterior vencen. A una unidad ya confirmada no se le vuelve a preguntar.

### 6. Se suma una central

1. Cuando la ruta probable entra en una comuna, o llega una señal desde ella, el incidente suma esa `CentralAgent`. Solo se suman las centrales de la etapa (`COMUNAS_ETAPA`). Un tramo en otra comuna queda anotado, sin central.
2. La central ve el expediente completo. Recibe propuestas solo sobre sus unidades.

### 7. Una central decide

> **D32 (pendiente de implementar, [#71](https://github.com/AndresSebad/hack-infra-future-26/issues/71)):** despachar y cortar una ruta pasan a ejecutarse solos tras una ventana de veto corta. Este flujo queda para el veto (frenar o cambiar) y para cerrar el incidente.

1. El operador aprueba o cambia la propuesta desde el panel o pidiéndolo en el chat. Las dos formas llaman a la misma tool del MCP (`decidir_propuesta`), con confirmación explícita.
2. `CentralAgent` pasa la decisión a `IncidenteAgent.decidir()`. Este la anota y manda el evento `aprobacion_<id>` al workflow (`sendWorkflowEvent`).
3. La decisión queda en la bitácora con quién, cuándo y sobre qué versión del plan.

### 8. Cierre

1. Una persona cierra el incidente.
2. Solo lo corroborado pasa a D1 como hecho, para prevención.

### 9. La interfaz: el MCP

No hay web aparte. Cada vista es un panel MCP App (`ui://...`) que abre una tool del MCP dentro del chat. El panel pide los eventos nuevos desde el último `seq` cada pocos segundos, a través de una tool del MCP que consulta al agente.

| Panel | Consulta a | Qué recibe |
|---|---|---|
| Sala de situación | `useAgent(OrquestadorAgent, "santiago")` | Estado de la ciudad |
| Vista del caso | `useAgent(IncidenteAgent, id)` con la central como parámetro | El expediente filtrado para esa audiencia |
| Bandeja de una central | `useAgent(CentralAgent, id)` | Propuestas y unidades |
| Rebobinar | Bitácora del incidente hasta la hora `t` | Los eventos que había en ese momento |

`backend/mcp` llega a `hack-agents` con un service binding: lee y decide por sus rutas HTTP `/api/*`. Las decisiones entran por tools del MCP, con confirmación explícita del operador.

## Replay

`ReplayRunner` lee un escenario empaquetado o de R2 (señales, audio, GPS, con su hora) y lo inyecta **por las mismas entradas** (Queue, copiloto, GPS). No tiene reloj ni velocidad (D22): avanza evento a evento cuando alguien llama a `avanzar(hasta?)`, desde el chat o con un botón. Así la demo recorre el pipeline real al ritmo de la conversación.

En modo replay, las respuestas de Jev y del LLM se toman de una caché por hash de entrada, así que el resultado es siempre el mismo. Lo que no está en la caché usa un respaldo determinista.

Al iniciar, el replay borra lo simulado de la corrida anterior. Lo real no se toca.

## Costos

Precios del 6 de diciembre de 2026: catálogo de treg (proveedor más barato de X), Jev, ElevenLabs y Cloudflare. Todo para las 34 comunas.

### Monitoreo (treg)

De treg se usa solo X. Fiscalía y Transporte Informa no pasan por treg y no tienen costo.

**Qué mantiene bajo el costo:**

1. **Buscar una vez por delito, no una vez por comuna.** La ingesta busca los términos de delito en toda la ciudad y reconoce la comuna con los hitos, sin costo.
2. **Lo local se consulta cada 60 min.** Las cuentas del municipio cambian poco.
3. **Páginas a pedido.** Se pide 1 página y la siguiente solo si la primera viene llena de posts nuevos. Se supone un promedio de 1,3 páginas.

| Ronda | Llamadas | USD por ronda | Rondas por día | USD por día |
|---|---|---|---|---|
| Ronda de ciudad: búsqueda por delito en X, 1,3 páginas en promedio | 1,3 | 0,001 | 288 | 0,3 |
| Ronda local, por comuna: 2 cuentas de X | 2 | 0,0009 | 34 × 24 | 0,7 |
| **Total** | | | | **1,0** |

El monitoreo de todo Santiago queda en **USD 30 al mes, menos de USD 1 por comuna**. Son unas 2.000 llamadas al día. En el peor caso, con 3 páginas siempre y cada llamada al precio del tope, son USD 375 al mes.

**Reglas para no gastar de más:**

- Enviar `X-Treg-Route-Waterfall: 0`. Una búsqueda sin resultados cuenta como fallo, y sin ese encabezado treg prueba con el proveedor siguiente y cobra cada intento.
- Pasar a Jev solo los ítems nuevos (deduplicar por URL).
- **Tope de precio** con `X-Treg-Route-Max-Cost`: USD 0,005 por llamada a X, en vez del tope único de USD 0,05 de hoy. Así treg no puede usar un proveedor caro sin que se note.

**Por verificar con datos reales:** que el proveedor de X en treg acepte OR, y cuántas páginas hacen falta en promedio cada 5 min. Si el promedio es 3 páginas y no 1,3, la ronda de ciudad sube de USD 0,3 a 0,6 por día.

### Clasificación (Jev)

Unos 100.000 ítems al día como máximo, con 400 tokens cada uno: Jev cuesta **menos de USD 2 por día**. Deduplicar lo baja más.

### Investigación de un incidente (LLM y treg)

El LLM es Inkling 2 Mini, con créditos ilimitados, así que no suma costo: ni la extracción, ni los especialistas, ni los mensajes por audiencia.

Las búsquedas dirigidas en X de cada incidente son unas 10 llamadas, cerca de USD 0,01. Con 50 incidentes al día son **USD 15 al mes**.

### Llamadas (ElevenLabs)

Tenemos créditos gratis en ElevenLabs, así que la transcripción de las llamadas no suma costo.

### Cloudflare

Workers Paid (USD 5 al mes) incluye 1 millón de requests a Durable Objects, 500.000 pasos de Workflows y 1 millón de operaciones de Queue al mes. A esta escala, el total queda bajo **USD 20 al mes**.

### Total

| Partida | USD por mes |
|---|---|
| Monitoreo (treg, solo X) | 30 |
| Jev, como máximo | 60 |
| Incidentes (treg, solo X) | 15 |
| Llamadas (ElevenLabs) | 0, con créditos |
| Cloudflare | 20 |
| LLM (Inkling 2 Mini) | 0, con créditos |
| **Total** | **~125, unos USD 4 por comuna (USD 4,2 al día)** |

La partida más grande es Jev, y es un tope: con solo X entran menos ítems. La demo usa el replay con caché, así que cuesta casi cero.

## Extensiones que la misma forma soporta

Estas ideas vienen de los subagentes de exploración. No entran al MVP, pero la arquitectura las soporta sin cambiar las piezas.

| Extensión | Cómo encaja |
|---|---|
| **Tercera puerta: dispositivos y terreno** | Un poste SOS, un reloj SOS o una patrulla que reporta "acceso bloqueado" emiten una señal con `puerta: dispositivo` o `puerta: terreno`. Entra por la misma Queue. |
| **Dos horas por señal** | Cada señal ya guarda `ocurrio_en` y `recibida_en`. El replay ubica una lectura atrasada en su hora real. |
| **Bifurcar el caso** | El estado de un incidente es la suma de su bitácora. Una rama es un `IncidenteAgent` nuevo con los eventos hasta `t` y otra decisión. Todo lo que produce lleva `simulada: true`. Sirve para comparar "despachar ahora" con "despachar en 90 s". |
| **Conflicto entre incidentes** | El jefe de turno compara las unidades que piden los planes abiertos. Si dos planes cuentan con la misma unidad, emite `conflicto.recurso`. |
| **Ensayo nocturno** | `ReplayRunner` corre los playbooks contra los casos cerrados. Si un cambio de reglas empeora una métrica, guarda el minuto exacto para reproducirlo. |
| **Central que se reconecta** | El panel guarda el último `seq` que recibió. Al volver, pide a la bitácora los eventos desde ese número. |
| **Actuadores** (luz, semáforos, parlantes) | Son acciones nuevas en la tabla de autonomía, todas con aprobación humana. Para la demo, solo simuladas. |

## Por qué esta forma

- **Un Durable Object por incidente y por comuna** escala con la ciudad. Cada incidente tiene un solo dueño de su estado y su bitácora.
- **Workflows durables** permiten esperar una aprobación sin perder el estado, aunque se cierre el chat.
- **Las fuentes siguen en Python.** `hack-api` no cambia: los agentes la llaman como herramienta.
- **Una bitácora de eventos por incidente** da gratis el replay, el rebobinado y la auditoría.

## Lo que falta definir

- La demo es un mundo vivo continuo: patrullas en ronda, sin crímenes por defecto; un crimen entra solo por la llamada (D22, D27 a D29).
