# 12. El orquestador

El orquestador convierte muchas señales sueltas en un solo incidente y entrega una propuesta que una persona confirma. Es la pieza que une las dos fases del [motor](11-motor.md): lo que pasa durante un incidente alimenta la prevención, y la prevención deja las unidades bien ubicadas para el próximo incidente.

Este documento describe el orquestador a nivel de producto y fija el contrato de datos con los paneles del MCP. La implementación está en [arquitectura del orquestador](../architecture/orquestador.md).

## Principios

- **Un incidente, un expediente.** Cuando un hecho cruza de una comuna a otra, el expediente es el mismo: el mismo ID y la misma evidencia, compartidos en vivo con todas las centrales involucradas.
- **El sistema coordina solo; una persona supervisa** (D32). Despachar y cortar una ruta se ejecutan tras una ventana de veto corta en la que el operador puede frenar o cambiar la acción. Cerrar el incidente sigue siendo de una persona (ver [Niveles de autonomía](#niveles-de-autonomía)).
- **Cada dato tiene su procedencia.** Cada afirmación del incidente muestra la señal y la fuente que la respaldan.
- **Todo queda registrado.** Cada acción, de un agente o de una persona, queda en una bitácora que se puede auditar.

## Los roles

| Rol | Qué es | Qué hace | Cuánto vive |
|---|---|---|---|
| **Ingesta** | Una tubería de datos, no un agente | Trae cada fuente una vez para todo Santiago, descarta el ruido con Jev, reconoce la comuna y guarda cada ítem como una señal | Siempre |
| **Vigía** | Un monitor por comuna, sin LLM | Mira las señales de su comuna y avisa cuando se cumple una regla local (por ejemplo, 3 robos en el mismo sector en una hora). No consulta fuentes | Siempre |
| **Orquestador** | El jefe de turno de todo Santiago | Recibe las señales, decide si son un hecho nuevo o uno abierto, prioriza y asigna un investigador | Siempre |
| **Investigador** | Los agentes especialistas de un incidente, que usan LLM | Investiga a fondo, hace búsquedas dirigidas en otras comunas, clasifica y arma la propuesta | Hasta que el incidente se cierra |
| **Copiloto de voz** | Un agente que escucha la llamada junto al operador, en la central que la atiende | Transcribe, extrae los datos y sugiere preguntas al operador ("¿hacia dónde huyeron?") | Lo que dura la llamada |
| **Operador** | La persona de la central | Confirma o cambia cada propuesta | — |

**Solo el investigador y el copiloto usan LLM.** El investigador de un incidente es el conjunto de especialistas que lanza su playbook. La ingesta, los vigías y el orquestador siguen reglas fijas. Así el replay da siempre el mismo resultado y cada decisión se puede explicar.

**El copiloto no atiende la llamada.** La atiende el operador, y el copiloto lo ayuda. Una IA que contesta emergencias sola abre una discusión que no queremos tener.

**La voz es una puerta, no el núcleo.** Conectar el copiloto a los canales de voz de cada municipio es parte de la solución, pero no se implementa como producto: entra solo en la demo, con una llamada real en vivo (D24).

## Dos puertas de entrada

Las dos puertas producen lo mismo: una **señal**.

| Puerta | Ejemplo | Confianza inicial |
|---|---|---|
| **Alguien avisa** | Llamada a la central de una comuna, con el copiloto | Alta: testigo directo, lugar y hora concretos, se le puede preguntar más |
| **El sistema mira** | Post en X que nombra una calle de la comuna | Baja: puede ser viejo, una broma o de otra comuna; el lugar es vago |

### Confianza

La confianza dice qué tan seguros estamos de que una señal es verdad antes de verificarla. No es fija: sube cuando otra fuente **independiente** confirma la señal. Una copia del mismo relato sigue siendo una sola fuente.

| Señal | Qué hace el orquestador |
|---|---|
| Llamada | Abre un incidente al momento |
| Post que calza con un incidente abierto | Lo une al incidente y actualiza los datos |
| Post suelto, sin respaldo | Lo guarda y espera. No avisa a nadie |
| Dos o más fuentes independientes sobre el mismo hecho | Abre un incidente |

## El camino de una señal

| Paso | Quién | Qué pasa |
|---|---|---|
| 1. Escuchar | Ingesta o copiloto | Entra una señal por cualquier puerta |
| 2. Unir | Orquestador | Decide si la señal es un hecho nuevo o parte de un incidente abierto |
| 3. Investigar | Investigador | Busca la patente, posts cercanos y alertas en la zona y en las comunas hacia donde va el hecho |
| 4. Clasificar | Investigador | Tipo, gravedad, arma, vehículo, dirección de huida |
| 5. Proponer | Investigador | Qué unidad va, quién corta la ruta, qué central sumar al incidente |
| 6. Decidir | Operador | Confirma o cambia la propuesta |

### Regla de unión

Unir señales es el paso más importante y el más frágil. Una unión mala duplica un incidente o mezcla dos hechos distintos. Por eso lo hace el orquestador, que ve todos los incidentes abiertos, y no cada investigador.

Una señal se une a un incidente abierto si cumple **todas** estas condiciones:

- Llega a 20 min o menos de la última señal del incidente (D18).
- Queda a 3σ (1,2 km) o menos de alguna ruta probable a esa hora, y el tipo y el vehículo son compatibles (D18).
- El tipo de hecho es compatible.
- Si la señal describe un vehículo, la descripción coincide.

Si la regla no decide, Jev desempata con la pregunta "la señal describe el mismo hecho que el incidente" y entrega una probabilidad. La razón de cada unión es visible en el incidente.

### Búsqueda dirigida

Cuando el investigador quiere saber si alguien vio un auto gris en una comuna, le pide a la ingesta una búsqueda dirigida: "auto gris" con los hitos de esa comuna unidos con OR, desde la hora del incidente. No se agrega la comuna al texto, porque los posts nombran la calle o el lugar y casi nunca la comuna. Los resultados vuelven como señales nuevas. Ver [la ingesta](../architecture/orquestador.md#2-la-ingesta-trae-las-fuentes).

## Clasificación con Jev

[Jev](https://docs.typesafe.ai/introduction) es un modelo de TypeSafe AI que no genera texto. Recibe un estado (por ejemplo, el texto de una señal) y preguntas con tipo, y devuelve respuestas estructuradas con **probabilidades calibradas**:

| Tipo de pregunta | Devuelve | Uso en el orquestador |
|---|---|---|
| Choice | Una opción de una lista, con su probabilidad | Tipo de delito |
| Score | Un nivel en una escala ordenada | Gravedad |
| Noul | La probabilidad de que una afirmación sea verdad | ¿Es un hecho delictual? ¿Hay un arma? ¿Es el mismo hecho que el incidente? |

**Por qué encaja:**

- **La confianza pasa a ser un número real.** La probabilidad calibrada de Jev es la confianza de la señal. Los niveles de autonomía usan umbrales sobre esa probabilidad: con una probabilidad alta, el sistema avisa; con una baja, espera otra fuente o le pregunta al operador.
- **Hace posible vigilar todo Santiago.** Cuesta USD 0,042 por millón de tokens de entrada, y la salida es gratis. La ingesta puede clasificar cada post nuevo de todas las comunas sin el costo de un LLM.
- **No inventa campos.** Las respuestas solo pueden ser las opciones definidas.

**Lo que Jev no hace:**

- No extrae texto libre (dirección, color del auto, hacia dónde huyen). Eso lo hace el LLM del copiloto y del investigador. La regla es: **Jev decide, el LLM escribe**.
- No recibe audio. Primero se transcribe la llamada.
- Está en acceso anticipado. Hay que confirmar que el equipo tiene una clave de API.
- Según un benchmark público, rinde menos con etiquetas finas o ruidosas. Hay que probarlo con posts reales en español de Chile.

## Niveles de autonomía

| Acción | Quién la hace |
|---|---|
| Investigar, verificar, crear y actualizar un incidente, descartar ruido evidente | El sistema, solo |
| Sumar a la central vecina al incidente ("un incidente puede entrar a tu comuna") | El sistema, sin pedir permiso, con la marca **no confirmado** |
| Avisar a Carabineros si hay un arma | El sistema, sin pedir permiso, con la marca **no confirmado** |
| Enviar una unidad, cortar una ruta | El sistema, tras una ventana de veto corta (D32). El operador puede frenarla o cambiarla |
| Cerrar el incidente | Solo una persona, en su propia central |

Un aviso automático solo ocurre si el incidente viene de una llamada o tiene al menos dos fuentes independientes, y si Jev da 0,8 o más. Entre 0,5 y 0,8 la señal queda sin aviso automático; bajo 0,5 pasa a revisión humana (D16). Avisar es informar, no ordenar.

### Mundo vivo: qué hace solo y qué espera al operador

> **D32 (pendiente de implementar, [#71](https://github.com/AndresSebad/hack-infra-future-26/issues/71)):** despachar y re-objetivo pasan a ser del sistema con ventana de veto. La tabla de abajo es el estado actual del código.

Los móviles del mundo vivo (#37) siguen la misma regla. Esta tabla también está como dato en `AUTONOMIA_MUNDO` (`backend/agents/src/autonomia.ts`), y una prueba revisa cada fila contra el código.

| Acción | Quién decide |
|---|---|
| Patrullar su sector (ronda) | El sistema, solo |
| Volver a la ronda tras atender, o tras el final si no queda en la escena (con aviso en la bitácora) | El sistema, solo |
| La interceptora (o la que capturó) se queda en la escena | El sistema, solo |
| Liberar a la interceptora para que vuelva a su ronda | El operador de su central |
| Despachar un móvil a un punto o a cortar una ruta | El operador de su central |
| Re-objetivo: mandar la unidad a un punto nuevo porque cambió la ruta más probable | El operador de su central |

**Re-objetivo (#43).** El sistema no ve la ruta que sorteó el criminal (D30). Cuando una señal nueva cambia la ruta más probable del plan, el sistema le propone a cada unidad con misión el punto de intercepción nuevo que calculó el motor. La propuesta va a la bandeja de la central dueña. Hasta que el operador la confirma, la unidad sigue al punto anterior. Si la cambia, nada se mueve.

## Incidente compartido

El incidente es uno solo y **todas las centrales involucradas lo ven en vivo**, con la misma información.

- **Quién se suma:** el sistema suma una central cuando una ruta con 30 % de probabilidad o más entra en su comuna en 3 min o menos (D19), o cuando llega una señal desde su comuna. Carabineros se suma si hay un arma, porque no tiene límites comunales.
- **Qué ve cada central:** todo el expediente (vehículo, arma, ruta probable, evidencia) y lo que hace cada central.
- **Quién decide:** cada operador decide solo sobre sus propias unidades. El sistema le propone a cada central lo que puede hacer en su territorio.
- **Que nadie quede esperando al otro:** si la ruta entra en un tramo donde ninguna central tiene una unidad asignada, el sistema lo marca como **tramo sin cobertura** y se lo propone a la central de esa comuna.

Cuando el auto cruza a la comuna vecina, la central de esa comuna ya tiene todo: no hay que llamar a nadie ni pasar el caso.

## Plan táctico

Con el GPS de cada unidad, el investigador arma un plan táctico completo y lo actualiza con cada señal nueva.

| Pieza | Qué es | Cómo se calcula |
|---|---|---|
| **Rutas probables de huida** | Las 2 o 3 rutas más probables, cada una con su probabilidad, y el área que el auto puede alcanzar según el tiempo que pasó | Último punto conocido, dirección, tiempo transcurrido y red de calles. Jev decide qué ruta respalda cada señal nueva |
| **Puntos de intercepción** | Lugares de cada ruta donde una unidad llega antes que el auto | Para cada punto: tiempo del auto contra tiempo de cada unidad. El margen es la diferencia |
| **Asignación** | Qué unidad va, a qué punto, por qué ruta y con qué rol | Unidad con mejor margen, según su fuerza y su estado |
| **Cobertura mínima** | Las unidades que se quedan para no dejar la comuna vacía | Respeta el plan de patrullaje del turno |

Los tiempos y las rutas se calculan con reglas y datos, no con un LLM. Jev solo decide qué dice cada señal.

### Roles según la fuerza

- **Seguridad municipal:** sigue a distancia, observa y reporta. Si hay un arma, **no interviene**.
- **Carabineros:** intercepta y cierra rutas. No tiene límite comunal.

### Lo que recibe cada uno

El mismo incidente se muestra distinto según quién lo mira. Cada central ve todo el expediente, pero recibe propuestas solo sobre lo suyo.

| Audiencia | Qué recibe | Puede confirmar |
|---|---|---|
| **Vista general** (mando metropolitano) | Todo: rutas, unidades de todas las fuerzas, puntos cubiertos y sin cubrir | Nada. Ve y coordina, pero no da órdenes a otras fuerzas |
| **Central de la comuna de origen** | Sus unidades: quién sigue, quién se queda cubriendo | Sus propias unidades |
| **Central de la comuna vecina** | Cuánto falta para que el hecho entre a su comuna y dónde ubicar a sus unidades | Sus propias unidades |
| **Carabineros** | Puntos de intercepción en todas las rutas | Sus propias unidades |

El LLM escribe cada mensaje a partir del plan. Todas las audiencias ven el mismo "por qué": qué señales, qué tiempos y qué reglas respaldan la propuesta.

## Playbooks y agentes especialistas

Funciona como Automate en Palantir. Jev clasifica el tipo de caso (Choice) y su prioridad (Score). Cada tipo tiene un **playbook** que define:

- qué agentes especialistas se lanzan, que trabajan en paralelo sobre el mismo incidente;
- qué fuentes consultan;
- qué se hace solo y qué decide una persona;
- qué fuerzas y centrales se suman;
- qué recibe cada audiencia.

| Playbook | Prioridad | Agentes | Lo que hace solo | Lo que decide una persona |
|---|---|---|---|---|
| Robo de auto / portonazo | Alta | Patente, Huida, Intercepción, Serie | Alerta de patente; cada lectura cierra la zona de búsqueda | Despacho. Si hay un arma, solo Carabineros intercepta |
| Robo de teléfono | Media | Ubicación, Zona de búsqueda | Usa la ubicación que comparte la víctima y avisa a la comuna donde está el teléfono | Enviar una unidad |
| Disparos | Crítica | Triangulación, Riesgo, Redes | Une los reportes en un punto, avisa a Carabineros y al SAMU y aleja a las unidades municipales | Carabineros decide cuándo entrar |
| Secuestro | Máxima | Huida, Patente, Ubicación, Redes | Alerta a todas las centrales, con Carabineros y PDI desde el inicio | Todo despliegue. La información es reservada |
| Banda (serie) | Serie | Serie, Patrón | Une 3 o más incidentes de distintas comunas por modus operandi y vehículo | El patrullaje (prevención) |
| Robo sin urgencia (reloj) | Baja | Reventa, Serie | Busca coincidencias de reventa **para revisión humana**, nunca como alerta automática | Si se informa a la víctima o a Fiscalía |
| Niño perdido en un mall | Alta | Sectores, Reunificación | Asigna sectores de búsqueda y registra su avance | Verificar al adulto antes de la entrega |

Hay más casos candidatos (encerrona, bus en llamas, estadio, persona mayor extraviada, corte por robo de cables) en la investigación de [11-palantir.md](../research/11-palantir.md).

### Controles

Son reglas en código, no agentes. Solo el auditor de afirmaciones usa el LLM.

- **Eco de fuente:** tres posts que copian el mismo relato cuentan como una sola fuente.
- **Supervisor de permisos:** valida cada acción de un agente. Si un agente intenta mover una unidad o cerrar un caso, lo bloquea y deja la decisión pendiente para una persona.
- **Auditor de afirmaciones:** marca cada frase de un resumen que no tiene respaldo en el expediente.
- **Casos cerrados a pruebas:** cada corrección del operador se vuelve una prueba del playbook (como AIP Evals).

Cada agente deja su hilo (consultas, resultados y propuestas) visible en la ficha del caso, como Agent Manager.

## Visión: Argos

El orquestador alimenta dos vistas. Las dos son **paneles MCP App que abre el mismo MCP dentro del chat** (ChatGPT o Claude), no una web aparte (D25). El orquestador entrega los datos y el panel los dibuja.

### Sala de situación

Todo Santiago en un mapa, en vivo:

- Todos los incidentes activos, con su tipo, gravedad y estado.
- Todas las unidades de todas las fuerzas, con su GPS.
- Los vigías de cada comuna: cuántas señales tiene cada una y las alertas locales.
- **Series de casos:** incidentes de distintas comunas que parecen del mismo grupo, por modus operandi y vehículo. Ninguna comuna sola las ve.
- Un feed con lo último que pasó.

### Vista del caso

Al abrir un incidente, un mapa en 3D del caso:

- **Zona de búsqueda viva:** un área que crece según el tiempo desde el último avistamiento y la red de calles. Con cada avistamiento nuevo, la zona se cierra sobre ese punto y vuelve a crecer.
- Las rutas probables de huida, cada una con su probabilidad.
- Cada patrulla con su ruta ideal, su rol y su tiempo de llegada.
- Los puntos de intercepción y su margen.
- La línea de tiempo de señales y decisiones.

### Rebobinar un caso

Cada incidente guarda su bitácora de eventos. En la vista del caso, una barra de tiempo lleva el caso a cualquier minuto: qué señales habían llegado, dónde estaba cada unidad y qué había decidido cada central. El mismo mecanismo hace funcionar el replay de la demo. No se rebobina la ciudad entera.

## Todo Santiago

El producto cubre todas las comunas del Gran Santiago. Hay una sola ingesta para toda la ciudad y un vigía por comuna.

**Primera etapa:** partimos con Las Condes, Vitacura, Lo Barnechea y Providencia. El diseño no cambia al sumar comunas: se agrega su perfil de zona, su vigía y su central.

- **Monitoreo:** la ingesta busca una vez cada 5 min lo que es igual para toda la ciudad (feeds y búsqueda por delito en X), y cada 60 min las cuentas de X de cada comuna. De treg se usa solo X. Cuesta unos USD 30 al mes para todo Santiago. Ver [costos](../architecture/orquestador.md#costos).
- **Demo:** todos los vigías aparecen en el mapa. El replay usa señales guardadas, de modo que la demo funciona sin conexión.

## Ontología

Los objetos que comparten todas las fuerzas:

| Objeto | Qué es |
|---|---|
| Señal | Un dato que entra por una puerta |
| Incidente | Un hecho en curso, con sus señales unidas |
| Hecho | Un incidente cerrado o un dato histórico. Alimenta la prevención |
| Unidad | Un móvil o una patrulla de una fuerza |
| Fuerza | Seguridad municipal de una comuna, Carabineros |
| Comuna y Sector | El territorio |
| Propuesta | Lo que sugiere el investigador |
| Decisión | Lo que hizo el operador con una propuesta |
| Central | La central de monitoreo de una fuerza. Un incidente puede tener varias |
| PlanTurno | El plan de patrullaje de un turno. Lo genera prevención |
| Serie | Incidentes de distintas comunas que parecen del mismo grupo |
| Zona de búsqueda | El área donde puede estar el vehículo, según el tiempo desde el último avistamiento |

## La interfaz: el MCP

Todo se usa desde el chat. El MCP expone tools para conversar y paneles para ver en vivo (D25).

| Quién | Pide en el chat | Qué pasa |
|---|---|---|
| Mando o cualquier central | "¿Qué está pasando ahora?" | Se abre el panel **sala de situación** |
| Operador | "Abre el robo de Apoquindo" | Se abre el panel **vista del caso**, filtrado para su central |
| Operador | "Confirma la unidad 3" o el botón del panel | Una tool registra la decisión, con confirmación explícita |
| Director | "Arma el plan del turno" | `plan_despliegue` y el panel del mapa (ya existen) |

**Lo en vivo ocurre dentro del panel.** El chat no recibe avisos de afuera: el modelo solo actúa cuando alguien escribe. El panel abierto, en cambio, le pide al orquestador los eventos nuevos cada pocos segundos (a través de una tool del MCP) y se redibuja solo. Los nombres de las tools nuevas quedan para la implementación.

## Contrato con los paneles

El orquestador entrega un **flujo de eventos ordenado** y el estado actual de cada objeto. El panel reconstruye la vista con los eventos. Así el replay y el modo en vivo usan el mismo contrato.

### Evento

| Campo | Tipo | Qué es |
|---|---|---|
| `id` | string | ID único del evento |
| `seq` | int | Orden dentro del escenario |
| `t` | datetime | Hora del hecho (en replay, la hora del replay) |
| `tipo` | string | Ver la lista de abajo |
| `incidente_id` | string \| null | Incidente al que pertenece |
| `actor` | objeto | `{tipo: "agente" \| "humano", rol, central, autonomia}` |
| `payload` | objeto | El objeto que cambió |

**Tipos de evento:** `senal.recibida`, `incidente.abierto`, `incidente.actualizado`, `senal.unida`, `investigacion.consulta`, `propuesta.creada`, `decision.tomada`, `aviso.enviado`, `aviso.armado`, `limite.cruzado`, `central.sumada`, `tramo.sin_cobertura`, `prediccion.actualizada`, `zona.actualizada`, `plan_tactico.propuesto`, `mensaje.emitido`, `serie.detectada`, `conflicto.recurso`, `especialista.lanzado`, `hallazgo.agregado`, `aprobacion.vencida`, `vigia.alerta`, `vigia.estado`, `unidad.actualizada`, `incidente.cerrado`.

### Objetos

- **Señal:** `id`, `puerta` (llamada o monitoreo), `fuente`, `url`, `extracto`, `comuna`, `lat`, `lon`, `ocurrio_en`, `recibida_en`, `confianza`, `simulada`.
- **Incidente:** `id`, `version`, `estado`, `tipo`, `gravedad`, `arma`, `vehiculo`, `huida`, `comuna_actual`, `ruta_probable`, `senales`, `procedencia` (por campo: qué señal respalda cada dato), `centrales` (cada central sumada, con el motivo y sus unidades asignadas).
- **Propuesta:** `id`, `incidente_id`, `central`, `unidad`, `rol` (seguir, observar, interceptar, cubrir), `destino`, `ruta` (polilínea), `eta`, `margen`, `motivo`, `evidencia`, `autonomia`, `estado`.
- **Predicción:** `incidente_id`, `rutas` (polilínea, probabilidad, señales que la respaldan), `area_alcanzable`, `calculada_en`.
- **Punto de intercepción:** `id`, `incidente_id`, `ruta`, `lat`, `lon`, `eta_auto`, `unidad`, `eta_unidad`, `margen`.
- **Mensaje:** `incidente_id`, `audiencia` (general, una central o Carabineros), `texto`, `propuestas`.
- **Zona de búsqueda:** `incidente_id`, `ultimo_avistamiento` (`lat`, `lon`, `hora`, `senal_id`), `velocidad_estimada`, `isocronas` (lista de `minutos` y `poligono`). El panel anima el crecimiento entre isócronas.
- **Serie:** `id`, `incidentes`, `comunas`, `criterio` (modus operandi, descripción del vehículo), `probabilidad`.
- **Estado de la ciudad** (snapshot para la sala de situación): `incidentes_activos`, `unidades`, `vigias` (comuna, señales en la última hora, alertas activas), `series`.
- **Decisión:** `propuesta_id`, `operador`, `resultado` (confirmada o cambiada), `cambio`, `hora`.
- **Unidad:** `id`, `fuerza`, `comuna`, `lat`, `lon`, `estado`, `simulada`.

Lo inventado lleva `simulada: true` como marca interna (para que el replay lo limpie); el MCP no la muestra ni dice "simulado" (ver AGENTS.md).

## Lo que falta definir

- Los tiempos de viaje por calle salen de Mapbox con fixtures grabadas (D20).
- Cuántas páginas trae la búsqueda por delito cada 5 min. **[POR DEFINIR]** D15.
