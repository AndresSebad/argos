# Fichas de tareas: el caso en vivo

Detalle de cada tarjeta del [tablero](tablero.md). Cada ficha dice qué se busca, qué hay que
hacer, en qué archivos, cómo saber que está terminada y qué queda fuera.

## Reglas para todas las tareas

- **Primero la tool, después el panel.** Todo cálculo vive en `backend/mcp/src/` como función
  pura con tests. El panel solo dibuja lo que devuelve la tool.
- **Determinístico.** El mismo escenario y la misma hora dan siempre el mismo resultado. Nada de
  `Math.random()` sin semilla. El LLM extrae y explica, pero no calcula rutas ni probabilidades.
- **Modo replay sin conexión.** Todo lo que se pide a Mapbox se guarda como fixture en
  `backend/mcp/test/fixtures/` y la demo corre sin red.
- **Real o simulado, siempre dicho.** Cada salida marca qué es real (calles, límites, Ley STOP,
  hechos) y qué es simulado (patrullas, llamadas, avistamientos). Ver
  [05-flujo-demo.md](../product/05-flujo-demo.md).
- **Supuestos declarados.** Velocidades, pesos y umbrales salen en el `structuredContent` para
  que el modelo pueda citarlos y no los presente como certezas.
- **El agente propone, la persona decide.** Ninguna tarea despacha unidades ni avisa a otra
  fuerza sin confirmación explícita del operador.
- **Privacidad.** Sin patentes completas, RUT, teléfonos ni nombres. Foco territorial.
- **Comunas de D23:** Las Condes, Vitacura, Lo Barnechea y Providencia.

---

## T01. Cerrar las decisiones que bloquean el motor

**Prioridad:** P0 · **Tamaño:** S · **Depende de:** —

**Objetivo.** Destrabar el motor con cuatro decisiones del equipo. No es código.

**Qué decidir**

| Decisión | Pregunta | Recomendación para discutir |
|---|---|---|
| D8 | ¿Qué caso usa la demo? | Portonazo en Las Condes con huida a Vitacura (ya está en `escenario.ts` y cumple D23). El mock de la sala usa Ñuñoa → Providencia, que queda fuera de D23 |
| D20 | ¿De dónde salen los tiempos de viaje por calle? | Mapbox (Directions, Isochrone y Matrix) con resultados guardados como fixtures. El token ya existe (`MAPBOX_TOKEN`). OSRM queda como alternativa detrás de la misma interfaz |
| D22 | ¿Formato y velocidad del replay? | JSON con eventos que tienen hora (`HH:MM:SS`). Tiempo real en la demo y ×5 para ensayar |
| D26 | ¿Qué pesos y umbrales usa el modelo de rutas? | Valores iniciales de la ficha T05, configurables y ajustados con el escenario |

**Hecho cuando**
- [ ] Las cuatro filas están en "Decisiones tomadas" de [08](../product/08-decisiones-abiertas.md), con fecha y motivo.
- [ ] Las tarjetas bloqueadas pasan a **Por hacer**.

---

## T02. Escenario de demo en formato replay

**Prioridad:** P0 · **Tamaño:** M · **Depende de:** T01 (D8, D22)

**Objetivo.** Un solo escenario de la demo, como datos y no como código, del que lean el motor,
las tools y el panel.

**Qué hacer**
1. Pasar el escenario de `backend/mcp/src/escenario.ts` a `backend/mcp/src/escenarios/<id>.json`
   con este contenido:
   - `incidente`: tipo, hora, lugar de origen (esquina y coordenadas), dirección de huida
     reportada, vehículo sin patente, si hay arma y cuántas personas.
   - `senales`: lista con hora, tipo (`llamada`, `post`, `terreno`, `camara`), ubicación,
     confianza y fuente. Cada una marcada `simulado: true`.
   - `unidades`: id, fuerza, tipo, posición inicial, estado y ronda de patrullaje (ver T09).
   - `centrales`: las de D23 que participan, más Carabineros.
   - `verdad`: la ruta que realmente toma el vehículo. Solo sirve para tests y para mover el
     auto en el replay. El motor nunca la lee.
2. Agregar un validador con zod que falle al cargar si el JSON está mal.
3. Mantener `estadoReplay(hasta)` y `HORAS_REPLAY` con la misma salida, leyendo del JSON.

**Archivos:** `backend/mcp/src/escenario.ts`, `backend/mcp/src/escenarios/`, `backend/mcp/src/replay.ts`.

**Hecho cuando**
- [ ] `replay_incidente` devuelve lo mismo que antes del cambio (hay un test que lo compara).
- [ ] El JSON trae al menos 3 señales a lo largo del caso: la llamada, un post y un avistamiento en terreno.
- [ ] Todas las ubicaciones caen dentro de las comunas de D23.

**Fuera de alcance:** un editor de escenarios, más de un escenario.

---

## T03. Cliente de rutas con caché y fixtures

**Prioridad:** P0 · **Tamaño:** M · **Depende de:** T01 (D20)

**Objetivo.** Una sola interfaz para pedir rutas, isócronas y matrices de tiempo. Funciona en
vivo con Mapbox y sin red con fixtures.

**Qué hacer**
1. Crear `backend/mcp/src/rutas/cliente.ts` con esta interfaz:
   - `ruta(origen, destino)` → línea, metros y segundos.
   - `isocronas(origen, minutos[])` → un polígono por minuto.
   - `matriz(origenes[], destinos[])` → segundos de cada origen a cada destino.
2. Implementarla tres veces: `mapbox` (API real), `fixtures` (lee `test/fixtures/rutas/`) y
   `grabar` (llama a Mapbox y guarda la respuesta como fixture).
3. Elegir la implementación por variable de entorno (`RUTAS_PROVEEDOR=mapbox|fixtures`). Por
   defecto `fixtures`, para que la demo nunca dependa de la red.
4. Crear un script `bun run rutas:grabar` que recorra el escenario de T02 y grabe todo lo que el
   motor va a pedir.
5. Si Mapbox falla, devolver un error claro que el LLM pueda leer, sin caerse.

**Archivos:** `backend/mcp/src/rutas/`, `backend/mcp/test/fixtures/rutas/`, `backend/mcp/package.json`.

**Hecho cuando**
- [ ] Con `RUTAS_PROVEEDOR=fixtures` y sin red, el escenario entero se calcula.
- [ ] Hay tests de las tres implementaciones (la de Mapbox, con `fetch` simulado).
- [ ] La salida incluye la fuente: "© Mapbox, © OpenStreetMap".

**Fuera de alcance:** el tráfico en vivo y OSRM (basta con dejar la interfaz lista para sumarlo).

---

## T04. Salidas candidatas: accesos a autopista y cruces de límite comunal

**Prioridad:** P0 · **Tamaño:** M · **Depende de:** —

**Objetivo.** La lista de lugares hacia donde puede escapar un vehículo. De aquí salen las rutas
candidatas de T05.

**Qué hacer**
1. Armar `backend/mcp/src/rutas/salidas.json` con datos reales:
   - Accesos a autopista (Costanera Norte, Kennedy, Vespucio Norte y Sur) dentro de las comunas
     de D23 o a menos de 3 km. Fuente: nodos `motorway_junction` de OpenStreetMap.
   - Cruces de límite comunal sobre vías principales. Fuente: los límites DPA que ya usa el MCP
     (`ui/geo/`), cruzados con las vías primarias y secundarias de OSM.
2. Cada salida lleva id, nombre legible ("Acceso Costanera Norte por Tobalaba"), tipo
   (`autopista` o `limite`), coordenadas, comuna y fuente.
3. Dejar el script que la genera en `backend/mcp/scripts/`, para poder regenerarla.

**Hecho cuando**
- [ ] Hay entre 15 y 40 salidas, todas con fuente.
- [ ] Un test confirma que cada salida de tipo `limite` está a menos de 150 m de un límite comunal.
- [ ] El mapa del panel puede mostrarlas como capa (aunque no se active por defecto).

**Fuera de alcance:** salidas fuera del Gran Santiago.

---

## T05. Motor de rutas: candidatas y puntaje inicial

**Prioridad:** P0 · **Tamaño:** L · **Depende de:** T03, T04

**Objetivo.** Con el origen, la hora y la dirección reportada, calcular las rutas de huida más
probables y explicar por qué.

**Qué hacer**
1. Crear `backend/mcp/src/rutas/motor.ts` con
   `rutasProbables(incidente, opciones) → { rutas: RutaProbable[], supuestos }`.
2. **Candidatas:** pedir a T03 la ruta del origen a cada salida a menos de N km (N configurable,
   6 km para empezar). Quitar las casi iguales: si dos comparten más del 80 % del trazado, se
   queda la más corta.
3. **Puntaje inicial** de cada candidata, como suma de pesos (los pesos se fijan en D26):
   - `escape`: más alto mientras menos tarde en llegar a una autopista o a otra comuna.
     Ejemplo: `exp(-minutos / 4)`.
   - `direccion`: el coseno entre el rumbo de los primeros 500 m de la ruta y la dirección
     reportada ("hacia el norte"). Si la llamada no dio dirección, vale 0 para todas.
   - `historial`: cuántos hechos parecidos de los últimos 30 días (tabla `hechos`, con lat/lon)
     quedan a menos de 300 m de la ruta, normalizado.
4. Pasar los puntajes a probabilidades con softmax y devolver las 3 a 5 mejores.
5. Cada ruta trae: id (`R1`…), salida, línea, minutos hasta la salida, probabilidad, cuánto
   aporta cada término y una explicación en una línea ("Llega a Costanera en 3 min y coincide
   con «hacia el norte»").

**Archivos:** `backend/mcp/src/rutas/motor.ts`, `backend/mcp/test/rutas.test.ts`.

**Hecho cuando**
- [ ] Con el escenario de T02, la ruta de `verdad` queda entre las 3 primeras usando solo la llamada.
- [ ] Las probabilidades suman 1 y el resultado es idéntico en dos corridas.
- [ ] Hay un test que cambia la dirección reportada y comprueba que cambia el orden de las rutas.
- [ ] `supuestos` lista los pesos, el radio y la velocidad usados.

**Fuera de alcance:** machine learning y rutas a pie.

---

## T06. Motor de rutas: actualización con cada señal

**Prioridad:** P0 · **Tamaño:** M · **Depende de:** T05

**Objetivo.** Que cada avistamiento nuevo mueva las probabilidades: el 48 % que pasa a 79 % y
después a 93 % del mock, pero calculado.

**Qué hacer**
1. Agregar `actualizar(rutas, senal)` en `motor.ts`.
2. Para cada ruta, estimar dónde estaría el vehículo a la hora de la señal (minutos desde el
   origen × velocidad de la ruta según T03) y medir la distancia entre ese punto y la señal.
3. Multiplicar la probabilidad por `confianza × exp(-d² / 2σ²) + (1 − confianza)` y normalizar.
   σ es configurable (D26); 400 m para empezar.
4. **Eco de fuente:** si la señal es una copia de otra (mismo texto o repost), no se aplica.
   Usar la marca que ya trae la ingesta o un campo `eco_de`.
5. Guardar el historial: cada actualización dice qué señal movió qué ruta y cuánto.

**Hecho cuando**
- [ ] En el escenario, después del post la ruta de `verdad` pasa a ser la primera, y después del avistamiento en terreno supera el 85 %.
- [ ] Una señal a más de 3 σ de todas las rutas no cambia nada y queda marcada como "no compatible".
- [ ] Un repost no cambia las probabilidades (hay un test).
- [ ] Cada cambio trae su explicación ("El post de las 21:06 queda a 120 m de R1 y a 1,4 km de R2").

---

## T07. Zona de búsqueda con isócronas

**Prioridad:** P0 · **Tamaño:** S · **Depende de:** T03

**Objetivo.** Mostrar hasta dónde pudo llegar el vehículo desde la última señal confiable.

**Qué hacer**
1. Crear `zonaBusqueda(ultimaSenal, ahora)` que devuelva las isócronas de 1, 2, 3 y 4 minutos
   desde la última señal y marque la del tiempo transcurrido.
2. Usar la última señal con confianza ≥ 0,6, o el origen si no hay ninguna.
3. Pasados los 4 minutos, devolver la de 4 y la marca "más de 4 min: zona amplia".

**Hecho cuando**
- [ ] Hay un test con fixtures para 30 s, 2,5 min y 6 min después de la señal.
- [ ] La salida dice desde qué señal se calcula y a qué hora.

---

## T08. Puntos de intercepción y margen por unidad

**Prioridad:** P0 · **Tamaño:** M · **Depende de:** T05, T09

**Objetivo.** Decir qué unidad puede llegar antes que el vehículo, a dónde y con cuánto margen.
Reemplaza el cálculo actual de [durante.ts](../../backend/mcp/src/durante.ts), que usa línea
recta × 1,3.

**Qué hacer**
1. Tomar puntos cada ~300 m sobre las rutas con más de 15 % de probabilidad, sumando los cruces
   con vías principales.
2. Con `matriz()` de T03, calcular cuánto tarda cada unidad disponible (posición de T09 a la hora
   actual) en llegar a cada punto.
3. `margen = llegada del vehículo − llegada de la unidad`. Proponer solo los márgenes positivos.
4. Asignar a cada unidad un rol según el caso:
   - **Con arma posible:** municipales solo `observar` o `seguir a distancia`. Solo Carabineros
     puede `interceptar`.
   - **Sin arma:** se puede proponer `cortar` a cualquier fuerza.
5. Detectar los **tramos sin cobertura**: partes de la ruta principal donde ninguna unidad llega
   antes que el vehículo.
6. Si la ruta cruza a otra comuna, decir a qué central hay que sumar (la regla queda configurable
   hasta que se cierre D19).

**Hecho cuando**
- [ ] Cada propuesta trae unidad, fuerza, rol, punto, ETA de la unidad, ETA del vehículo y margen.
- [ ] Hay un test: con arma posible, ninguna unidad municipal recibe el rol `interceptar`.
- [ ] Los tests de `durante.test.ts` siguen pasando o se actualizan explicando por qué cambian.

---

## T09. Simulador de patrullas

**Prioridad:** P0 · **Tamaño:** M · **Depende de:** T02, T03

**Objetivo.** Patrullas de Carabineros y de Seguridad Ciudadana de cada comuna que se mueven por
calles reales. Es **simulado** (no tenemos el GPS de las fuerzas) y tiene que verse así.

**Qué hacer**
1. Crear `backend/mcp/src/patrullas.ts` con `posiciones(escenario, hora)`, que devuelva la
   posición, el rumbo y el estado de cada unidad a esa hora.
2. **Patrullaje:** cada unidad recorre en bucle una ronda (3 a 5 puntos de su sector), con
   trazado de T03 y velocidad constante.
3. **Asignada:** cuando el operador confirma una propuesta, la unidad deja la ronda y va al punto
   asignado por su ruta. Si no hay confirmación, sigue patrullando.
4. Mismo escenario y misma hora = misma posición. Sin aleatoriedad.
5. Toda la salida lleva `simulado: true` y la fuente "Posiciones simuladas para la demo".

**Hecho cuando**
- [ ] Hay al menos 2 unidades por central de D23 que participa y 2 de Carabineros.
- [ ] Un test comprueba que la posición a las 21:05:30 está sobre la ronda de la unidad (a menos de 30 m de la línea).
- [ ] El panel puede pedir posiciones cada segundo sin llamar a Mapbox (todo precalculado).

**Fuera de alcance:** GPS reales y despacho real.

---

## T10. Tools MCP del caso: `proponer_respuesta` v2 y `estado_caso`

**Prioridad:** P0 · **Tamaño:** M · **Depende de:** T06, T07, T08

**Objetivo.** Exponer el motor al LLM con tools claras, sin estado y de solo lectura.

**Qué hacer**
1. **`proponer_respuesta`** (ya existe): mantener la entrada actual y agregar `senales` opcional
   (lista con hora, lugar o coordenadas, tipo, confianza y fuente). Por dentro usa T05 a T08.
   Devuelve rutas con probabilidad y explicación, zona, propuestas por central, tramos sin
   cobertura y supuestos.
2. **`estado_caso`** (nueva, app tool): con un escenario y una hora, devuelve todo lo que el panel
   necesita (rutas, zona, patrullas, propuestas, bitácora) y abre el panel de T11. Reemplaza a
   `replay_incidente` o queda como su nueva versión. Hay que decidir cuál y dejar un alias.
3. Descripciones en español que digan cuándo usarla, qué no hace ("no despacha ni avisa a nadie")
   y qué es simulado.
4. `readOnlyHint: true` en las dos. `structuredContent` con fuente y período, supuestos y la
   marca de simulado.
5. Entradas tolerantes: "kennedy con manquehue", "hacia el norte", sin tildes. Si el lugar es
   ambiguo, devolver las opciones.

**Hecho cuando**
- [ ] `bun run smoke` cubre las dos tools con el escenario de T02.
- [ ] En `bun run host`, un prompt como «portonazo en Kennedy con Manquehue, huyeron al poniente en un sedán gris, uno con pistola» termina en una propuesta con rutas y unidades.
- [ ] Ninguna tool despacha ni avisa: eso solo lo hace `enviar_alerta` con confirmación.

---

## T11. Panel MCP del caso: zoom, rutas, zona, unidades e intercepciones

**Prioridad:** P0 · **Tamaño:** L · **Depende de:** T10

**Objetivo.** El efecto de la demo dentro de Claude y ChatGPT: el panel se abre, hace zoom al
caso y muestra cómo se coordinan todas las fuerzas.

**Qué hacer**
1. Partir de `backend/mcp/ui/incidentes.*` y tomar lo visual del mock de la sala
   (`frontend/web/src/components/sala/`): marcadores, grosor de ruta según probabilidad,
   isócronas y colores por central.
2. **Al abrir:** vista de la ciudad y, en 1,5 s, `flyTo` al incidente con inclinación 3D.
3. **Capas:**
   - Rutas probables (el grosor es la probabilidad, con etiqueta `R1 79 %`).
   - Zona de búsqueda.
   - Patrullas moviéndose, con el color de su fuerza y un rótulo "simulado".
   - Rutas de las unidades asignadas.
   - Puntos de intercepción con su margen.
   - Tramos sin cobertura.
   - Límite comunal.
4. **Línea de tiempo:** avanzar y retroceder por el replay. Cada señal nueva actualiza las rutas
   con una animación corta.
5. **Panel lateral:** propuestas por central con el botón Confirmar o Cambiar (la acción va en
   T12) y la explicación de cada probabilidad.
6. Mapa en Mapbox Standard monocromo (`ui/lib/estilo.ts`). El color queda solo para nuestros datos.
7. Leyenda fija: "Patrullas, llamadas y avistamientos simulados. Calles, límites y hechos reales."

**Hecho cuando**
- [ ] Funciona igual en Claude y en ChatGPT (probado con `bun run host`).
- [ ] Con el mismo escenario y la misma hora, el panel muestra lo mismo que devuelve `estado_caso`.
- [ ] Sin token de Mapbox, el panel muestra un aviso y no se rompe.
- [ ] Respeta `prefers-reduced-motion`.

**Fuera de alcance:** la sala de situación con todas las comunas (es otro panel).

---

## T12. Del panel a la alerta: confirmación del operador y `enviar_alerta`

**Prioridad:** P1 · **Tamaño:** S · **Depende de:** T11

**Objetivo.** Cerrar el ciclo: el sistema propone, el operador confirma y recién entonces se
arma el aviso a Carabineros o a la central vecina.

**Qué hacer**
1. El botón Confirmar del panel le pide al host que llame a `enviar_alerta` (MCP Apps:
   `callServerTool` o un mensaje al chat), con `confirmado_por_operador: true` y la propuesta
   elegida.
2. Cambiar una propuesta (otra unidad u otro punto) recalcula el margen antes de confirmar.
3. La confirmación queda en la bitácora del caso, con hora y central.
4. El aviso se arma pero no se envía a nadie real: se marca como "simulado, no enviado".

**Hecho cuando**
- [ ] Sin confirmación, `enviar_alerta` falla con un mensaje claro (ya es así: no hay que romperlo).
- [ ] El flujo funciona en `bun run host`.

---

## T13. Puntos calientes como contexto del caso

**Prioridad:** P1 · **Tamaño:** S · **Depende de:** T05

**Objetivo.** Conectar la fase Antes con la fase Durante: mostrar dónde ocurren hechos parecidos
y usarlo como una de las señales del puntaje.

**Qué hacer**
1. Una capa de calor en el panel con los hechos de los últimos 30 días cerca del caso (tabla
   `hechos`). Usar solo los de precisión mejor que `comuna`, porque un punto con precisión
   `comuna` es el centro de la comuna, no el lugar del hecho.
2. Mostrar el daño esperado del turno (`dano_esperado`) del sector como contexto.
3. Alimentar el término `historial` de T05 con estos datos.

**Hecho cuando**
- [ ] La capa cita su fuente y su período ("hechos recientes, 06/11 a 06/12/2026").
- [ ] Sin datos, el término `historial` vale 0 y nada se rompe.

---

## T14. Ensayo de la demo de punta a punta

**Prioridad:** P0 · **Tamaño:** M · **Depende de:** T11, T12

**Objetivo.** Que la demo salga siempre igual, sin red y en menos de 3 minutos.

**Qué hacer**
1. Actualizar el guion en [05-flujo-demo.md](../product/05-flujo-demo.md) con los prompts
   exactos y lo que debe verse en cada paso.
2. Ensayar en Claude y en ChatGPT con el conector desplegado, y también en modo replay sin red.
3. Grabar un video de respaldo.
4. Revisar que cada cifra que dice el modelo tenga fuente y que lo simulado se diga en voz alta.

**Hecho cuando**
- [ ] Tres ensayos seguidos sin fallas.
- [ ] El video de respaldo está en la carpeta del equipo.

---

## T15. Definir qué pasa con la sala web frente a D25

**Prioridad:** P2 · **Tamaño:** S · **Depende de:** el equipo

**Objetivo.** D25 dice que la interfaz es **solo el MCP**, pero `aef808b` dejó la sala común como
front principal de `frontend/web`. Hay que decidir qué hacer con ella.

**Opciones**
- La sala queda como referencia visual: se lleva al panel MCP en T11 y la web vuelve a ser secundaria.
- La sala se mantiene como pantalla de la central para la demo. Esto reabre D25.
- Se conecta la sala al mismo motor (`estado_caso`) para que muestre lo mismo que el panel.

**Hecho cuando**
- [ ] La decisión queda en [08](../product/08-decisiones-abiertas.md) y, si cambia algo, en `frontend/web/README.md`.
