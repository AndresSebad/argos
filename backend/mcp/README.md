# hack-mcp (Argos)

Servidor MCP de **Argos**, con los datos semanales de Carabineros por comuna, para usarlos desde Claude,
ChatGPT o cualquier cliente MCP. Incluye un mapa semáforo (MCP App, Mapbox) que el host
muestra dentro del chat.

- **Worker de Cloudflare** (TypeScript), sin estado: `createMcpHandler` de `agents`, sin
  Durable Objects. Transporte Streamable HTTP en `/mcp`.
- **Datos en D1** (`leystop`), cargados desde el recolector (`leystop export-d1`).
- **Mapa** en `ui/`, compilado a un solo HTML y servido como `ui://argos/mapa-<huella>.html`
  (`text/html;profile=mcp-app`). Usa el puente estándar de MCP Apps, no `window.openai`, así
  que el mismo mapa sirve en Claude y en ChatGPT. Ver [Mapa semáforo](#mapa-semáforo).
- **URL para Claude y ChatGPT:** `https://hack-mcp.andres-seba-ai.workers.dev/mcp` (cuenta de
  Cloudflare del equipo). `hack-web` también reenvía `/mcp` (service binding `MCP`), pero
  está detrás de Cloudflare Access y esos clientes no pasan el login; por eso `hack-mcp`
  tiene su propia URL pública en `workers.dev`. `hack-mcp-preview` no tiene URL pública.

## Tools

Todas devuelven `structuredContent` con la fuente. Todas son de solo lectura (`readOnlyHint: true`) salvo `enviar_alerta`, `decidir_propuesta`, `iniciar_replay`, `avanzar_replay`, `llamar_denunciante`, `mover_patrulla`, `reiniciar_mundo` y `cerrar_caso`.
Cada panel es un recurso `ui://argos/<panel>-<huella>.html`; `bun run build:ui` compila uno por uno.
La huella cambia con el HTML: así Claude y ChatGPT, que guardan el panel por URI, piden la versión
nueva después de cada deploy sin reconectar el conector.

**Paneles como tarjetas.** Cada panel responde una pregunta, para que varios se lean bien uno
debajo de otro en el chat: título que repite la pregunta, mapa y hasta ~3 líneas debajo. Sobre
el mapa solo va una leyenda chica. Solo oscuro, con la paleta de la sala común
(`ui/lib/tema.css`, copiada de `frontend/web/src/components/sala/sala.css`). Un clic en una
línea no abre nada: le pregunta al agente (`app.sendMessage`), que responde con otra tarjeta.
Lo común está en `ui/lib/tarjeta.ts`.

| Tarjeta | Pregunta | Tool |
|---|---|---|
| `ui/incidentes.*` | ¿Cómo está la ciudad ahora? / ¿Qué pasa cerca de X? | `ver_ciudad` / `mostrar_incidentes` con `lugar` |
| `ui/caso.*` | ¿Cómo va el caso? | `estado_caso` (alias `replay_incidente`) |
| `ui/mapa.*` | ¿Dónde subieron los casos? | `mostrar_mapa` |

| Tool | Para qué |
|---|---|
| `catalogo_datos` | Semanas cargadas, regiones con datos y las 21 categorías de delito |
| `buscar_comunas` | Buscar comunas por nombre (sin importar tildes) o región |
| `serie_semanal` | Casos por semana de 1 a 5 comunas, total o de un delito, vs. el año anterior |
| `ranking_comunas` | Comunas de una semana ordenadas por casos o por variación |
| `delitos_comuna` | Desglose de una comuna por delito en una semana |
| `mostrar_mapa` | Mapa semáforo de las comunas de la RM (MCP App). Primera opción para visualizar |
| `ver_ciudad` | Durante (simulado): la ciudad ahora. Incidentes abiertos por gravedad (4 niveles), los 3 más graves y las comunas con 3 o más abiertos (MCP App) |
| `mostrar_incidentes` | Mapa 3D con incidentes en vivo (MCP App, **solo llamadas reales a la central**, sin simulados). Con `lugar` (esquina, dirección, barrio o hito) se centra ahí y trae `cifras_reales` de Carabineros de su comuna. Es la tool para cualquier pregunta por un lugar |
| `dano_esperado` | Daño esperado de una comuna: casos × gravedad (10/6/3/1) × recencia (media vida 2 semanas) |
| `plan_despliegue` | Reparto de las personas del turno entre zonas (sectores que entrega la persona, o comunas) que maximiza el daño cubierto, vs. el reparto por cantidad de casos. Los casos cerrados y corroborados (`hechos_cerrados`) entran como término aparte, con peso configurable (`peso_casos_cerrados`, default 1), y `casos_cerrados.cambios` dice qué zona subió o bajó y por qué. Las cifras de Carabineros no cambian |
| `plan_recursos` | Lo mismo en unidades completas (camioneta, moto, bicicleta, trimoto, patrulla) |
| `estado_caso` | Durante (simulado): el caso Las Condes → Vitacura a una hora (`hora`), calculado con el motor táctico compartido: rutas probables con trazado y probabilidad, zona (isócronas), patrullas, propuestas pendientes por central, intercepciones, tramos sin cobertura y bitácora. Abre la tarjeta del caso. Sin estado; no despacha ni avisa. `replay_incidente` es su alias (nombre anterior, con `hasta`) |
| `proponer_respuesta` | Durante: con el incidente que extrae el modelo (y `senales` opcionales: avistamientos con hora, lugar o coordenadas, tipo, confianza y fuente), rutas probables, zona, cruce de comuna y quién sigue, quién corta la ruta y qué central se suma al incidente. Lugar ambiguo → devuelve `opciones`. Solo propone |
| `llamadas_recientes` | Durante: los crímenes que entraron por teléfono (Twilio o agente de voz), ubicados y con gravedad. Cada uno trae `propuesta_args` para `proponer_respuesta`: así la llamada se vuelve un accionable |
| `llamar_denunciante` | Durante: Twilio llama a un número de la lista blanca (`VOZ_NUMEROS`) y al contestar sigue el flujo de la puerta de voz. Solo cuando la persona pide «llámame» |
| `enviar_alerta` | Durante: la misma alerta a cada central. Exige `confirmado_por_operador: true`; el envío es simulado |
| `estado_ciudad` | Argos: sala de situación. Incidentes activos, alertas de los vigías, series y unidades por central. Filtra por comunas |
| `ver_incidente` | Expediente de un incidente compartido para una central: datos con procedencia, señales, centrales sumadas, propuestas, decisiones y bitácora. Con `hasta` rebobina |
| `bandeja_central` | Propuestas pendientes de una central (Carabineros, PDI o la seguridad municipal de una comuna) |
| `decidir_propuesta` | Aprobar o cambiar UNA propuesta. Exige `confirmado_por_operador: true` y la central dueña; la vista general no decide |
| `cerrar_caso` | Cierra un incidente (#31). Exige `confirmado_por_operador: true` y una central sumada; si está `corroborado`, queda en `hechos_cerrados` (lugar a ~100 m) y entra al próximo `plan_despliegue`. Los simulados se borran con `bun run casos:borrar-simulados` en `backend/agents` |
| `iniciar_replay` | Carga el replay de demo Las Condes → Vitacura en hack-agents y deja el caso en su hora de inicio. Todo lo que genera es simulado |
| `avanzar_replay` | Avanza el caso de demo al siguiente evento o, con `hasta` ("HH:MM:SS"), hasta esa hora. Sin reloj ni velocidad (D22). No retrocede y no despacha nada |
| `patrullas` | Mundo vivo (simulado): posición, estado y central de cada patrulla en ronda (municipalidades de D23 y Carabineros), moviéndose (MCP App) |
| `mover_patrulla` | Mundo vivo: manda una patrulla a un punto o la devuelve a su ronda. Exige `confirmado_por_operador: true` y la central dueña; no mete crímenes |
| `reiniciar_mundo` | Mundo vivo: devuelve todas las patrullas con misión a su ronda. Exige `confirmado_por_operador: true`; solo para nosotros |

Los nombres de tools son solo ASCII (`dano_esperado`, sin ñ): Claude y ChatGPT exigen
`^[a-zA-Z0-9_-]{1,64}$`. La escala de gravedad está validada (D11). El modelo de cobertura sigue
provisional (D6, D12) y cada respuesta lo declara; ver [11-motor.md](../../docs/product/11-motor.md).

Las comunas y los delitos se pueden pasar por nombre o por parte del nombre
("las condes", "sorpresa"). Si el nombre es ambiguo, la tool responde con las opciones.

### Fase durante

La extracción la hace el modelo del host (Claude o ChatGPT): lee la llamada transcrita y llena
los campos de `proponer_respuesta`. El escenario (lugares, corredor de huida, unidades,
centrales, rondas y eventos) vive en `src/escenarios/las-condes-vitacura.json`, validado con zod
al cargar (`src/escenarios/esquema.ts`) y leído por `src/escenario.ts`. Es **simulado**: las
esquinas están geocodificadas y un test verifica que cada punto cae en su comuna según
`ui/geo/comunas.json`.
La lógica está en `src/durante.ts` y el estado del replay en `src/replay.ts`, con el mismo
contrato de `Incidente` que `src/simulado.ts`; la tarjeta es `ui/caso.ts`. En el host de prueba:
`?panel=caso&hora=21:07`; `?panel=propuesta` hace el flujo del prompt del portonazo (proponer_respuesta con lo que extrae el modelo y luego estado_caso). El servidor no guarda estado: `enviar_alerta` arma y devuelve la alerta, pero
no la entrega a otras centrales. Para que otra central la reciba hace falta persistencia
(Durable Object o D1) y OAuth antes de exponerlo.

### Orquestador de Argos (hack-agents)

Las seis tools de arriba (`estado_ciudad` a `avanzar_replay`) hablan con `hack-agents` (backend/agents) por el service binding
`AGENTS` (`hack-agents` en producción, `hack-agents-preview` en preview). El cliente está en
`src/agentes_cliente.ts` y la lógica pura (resolver centrales, privacidad, forma de la salida)
en `src/sala.ts`.

- **Rutas que usa:** `GET /api/ciudad`, `GET /api/incidentes`, `GET /api/incidentes/:id?central=X&t=ISO`,
  `GET /api/incidentes/:id/eventos?desde=N&central=X`, `GET /api/centrales/:id/bandeja`,
  `POST /api/centrales/:id/propuestas/:pid/decision`, `POST /api/replay/iniciar` y
  `POST /api/replay/avanzar` (`{ hasta? }`).
- **Replay sin reloj (D22):** `iniciar_replay` carga el escenario; cada `avanzar_replay` inyecta
  el siguiente evento o todos hasta `hasta`. El ritmo lo da la conversación. Cada respuesta trae
  `inyectados` (hora y frase de cada evento), `ultimo`, `siguiente` y `notas`.
- **Sin hack-agents** (dev local sin el Worker, o una ruta que aún no existe), las tools
  responden un error claro y las demás siguen funcionando. Para probar en local, levanta
  primero `make agents-dev` (:8790) y luego `make mcp-dev`. `wrangler dev` conecta el binding
  `AGENTS` con el Worker local (`env.AGENTS (hack-agents) … local [connected]`).
- **Desplegar:** hack-agents va antes que hack-mcp y en la misma cuenta de Cloudflare: el
  deploy falla si el binding apunta a un Worker que no existe.
- **Centrales por texto:** "carabineros", "pdi", "general", "Las Condes", "sc-vitacura" o
  "municipal-13114".
- **Simulado:** cada salida trae `simulado` con cuántos elementos son simulados.

### Modo dios (ensayo, solo para el equipo)

Abre `https://<hack-mcp>/dios?clave=<MODO_DIOS_CLAVE>` (o `/dios` y escribe la clave) en una pantalla
que no sea la del operador. Muestra la ruta real sorteada, el auto, las patrullas y el estado
(activo, atrapado o escapado), y se refresca cada 2,5 s. No es tool ni recurso `ui://`: nunca llega
al chat. `GET /dios/estado` reenvía el header `X-Modo-Dios` a `GET /api/mundo/dios` de hack-agents
(401 sin clave; 404 si hack-agents no tiene `MODO_DIOS_CLAVE`).

## Local

```bash
make mcp-db-local   # build-db + export-d1 + carga en la D1 local (Miniflare)
make mcp-dev        # servidor en http://localhost:8788/mcp
```

Con el servidor corriendo:

```bash
cd backend/mcp
bun run smoke       # prueba de humo: initialize, tools, recurso UI y cada tool
bun test test/sala.test.ts test/agentes_cliente.test.ts   # lógica de las tools de hack-agents
bun run host        # host de prueba en http://localhost:5174 que muestra el mapa
                    # (?delito=sorpresa para el semáforo, ?panel=ciudad, ?panel=caso&hasta=21:07,
                    #  ?panel=patrullas[&central=las condes] para las patrullas del mundo vivo,
                    #  ?lugar=Dublé Almeyda con Pedro de Valdivia para la tarjeta de un lugar)
```

El host de prueba hace lo mismo que Claude o ChatGPT: llama `mostrar_mapa`, lee el recurso
`ui://`, monta el iframe con sandbox y conecta el puente (`AppBridge`). Los mensajes que la
tarjeta le manda al agente (clics) aparecen en el registro.

### Vitrina: cómo se ven los paneles en Claude y ChatGPT

```bash
cd backend/mcp
bun run vitrina          # http://localhost:5175/test/vitrina/ — no necesita servidor
bun run vitrina:grabar   # vuelve a grabar las respuestas de producción en test/vitrina/fixtures/
```

Muestra cada tarjeta dentro de una maqueta de Claude y de ChatGPT, en escritorio (columna de
~768 px) y móvil (390 px), con tema claro u oscuro y en pantalla completa (botón ⤢). El panel
es el real: Vite sirve `ui/*.html` desde el código fuente, así que un cambio en `ui/` se ve al
guardar, sin compilar ni desplegar. Los datos salen de `test/vitrina/fixtures/` (respuestas
reales grabadas, con las horas corridas a "ahora") o, si se elige, del servidor local o de
producción. Cada ventana se puede achicar arrastrando su esquina; arriba se ve el ancho del
panel. Los clics del panel (`sendMessage`) aparecen en el chat y en el registro. El chat
alrededor es aproximado: sirve para ver anchos y alto visible, no para medir píxeles. Los
escenarios están en `test/vitrina/escenarios.ts`.

También se puede probar con el inspector oficial:
`bunx @modelcontextprotocol/inspector` → Streamable HTTP → `http://localhost:8788/mcp`.

## Desplegar

Las bases `leystop` y `leystop-preview` ya existen en la cuenta del equipo (la de
`hack-web`) y sus ids están en `wrangler.jsonc`. Para desplegar:

```bash
export CLOUDFLARE_ACCOUNT_ID=659eb51bdead676dfe2b57714dcec01b   # cuenta del equipo
make mcp-db-remote            # o ENV=preview make mcp-db-remote
cd backend/mcp && bun run deploy                # solo el MCP
bun run smoke https://hack-mcp.andres-seba-ai.workers.dev/mcp
```

`make deploy` despliega MCP, API y web, en ese orden.

`hack-web` necesita que `hack-mcp` exista antes de desplegarse, por eso va primero.

## Mapa semáforo

`mostrar_mapa` suma los casos de las últimas `semanas` (default 4; si hay menos cargadas, usa
las que haya) y los compara con las mismas semanas del año anterior:

- **Rojo:** subió más que `umbral_pct` (default 10 %). **Verde:** bajó más que el umbral.
  **Amarillo:** entre medio. **Gris:** sin datos o menos de 10 casos el año anterior.
- Es un criterio provisorio: no pondera por gravedad ni ve la cifra negra. La salida
  trae `criterio`, `periodo` y `fuente` para que el agente los cite.

Piezas:

- **Límites comunales** en `ui/geo/comunas.json` (hoy solo la RM), de la División
  Político-Administrativa de la BCN vía
  [caracena/chile-geojson](https://github.com/caracena/chile-geojson). Se regeneran con
  `bun scripts/geo.ts [regiones]` (por ejemplo `13,5`). El id de cada comuna es el código CUT,
  igual que en D1.
- **Unidades vecinales** (Las Condes y Vitacura) en `src/unidades-vecinales.json` (atributos) y
  `ui/geo/unidades-vecinales.json` (polígonos), de los geodatos abiertos del INE: límite oficial,
  población y hogares (Censo 2017) y establecimientos de comercio y comida (Directorio Nacional
  de Empresas 2017). Se regeneran con `bun scripts/unidades-vecinales.ts [CUT,CUT]`.
  `plan_despliegue` y `plan_recursos` las usan como sectores con `unidades_vecinales`: reparten los
  casos de Carabineros de la comuna según hogares o comercio (`src/sectores.ts`). Los casos por UV son
  **estimados**; los totales por delito son exactamente los de Carabineros.
- **Token de Mapbox** en `vars.MAPBOX_TOKEN` de `wrangler.jsonc` (repetido en cada env: las
  vars no se heredan). Es un token público (`pk.*`); conviene restringirlo por URL en Mapbox.
  El servidor lo inyecta en el HTML al servir el recurso, así no pasa por el modelo. Sin token,
  o si Mapbox lo rechaza, el mapa se dibuja igual sobre un fondo liso.
- **CSP:** el recurso declara `api.mapbox.com`, `events.mapbox.com` y `*.tiles.mapbox.com` en
  `_meta.ui.csp`, para que el host deje cargar el mapa base.
- **Mapa base siempre monocromo y de noche:** todos los paneles usan Mapbox Standard con
  `theme: "monochrome"` y `lightPreset: "night"` (`ui/lib/estilo.ts`); el color es solo de nuestros datos. Las capas propias van en un slot de
  Standard y llevan `*-emissive-strength: 1` para que de noche no se oscurezcan.
- **Mapbox GL desde su CDN:** los paneles cargan `mapbox-gl.js` desde `api.mapbox.com` (versión en
  `ui/*.html`); el paquete npm queda solo para los tipos. Así cada panel pesa ~500 KB y no 2 MB.
- **`mapbox-gl` fijo en 3.25.0:** desde ~3.28 el mapa se queda en el primer cuadro dentro de un
  iframe `srcdoc` (como lo monta el host). Probar antes de subir la versión.
- **Sin workers en algunos hosts:** Mapbox dibuja en un Web Worker `blob:`, y la CSP de algunos
  hosts (Claude) no lo permite: el panel carga pero el mapa queda en blanco. `ui/lib/mapbox.ts`
  lo detecta y corre el código del worker en la página. Probar con
  `http://localhost:5174/?csp=estricta&worker=no` (CSP como la arma el host, sin `worker-src blob:`).

## Incidentes en vivo

`ver_ciudad` y `mostrar_incidentes` prueban el modo "durante": un mapa **Mapbox Standard** con
un marcador por incidente reportado en los últimos `minutos` (default 60), coloreado por
gravedad (crítica, alta, media, baja). Los nuevos laten y los cerrados se atenúan. En la ciudad,
las comunas con 3 o más abiertos se marcan en rojo y debajo van los 3 más graves; con un lugar,
el mapa se inclina para ver los edificios y debajo va lo más grave cerca y las cifras de Carabineros de la comuna.

- **`mostrar_incidentes` no tiene datos simulados:** solo los crímenes que entraron por llamada
  (Twilio o el agente de voz) y quedaron ubicados. Si no entró ninguna, el mapa queda vacío y la
  salida lo dice (`simulado: false`, `foco.cercanos: 0`).
- **`ver_ciudad` sí mezcla incidentes inventados** (`src/simulado.ts`) con las llamadas: tipo,
  gravedad, zona aproximada, quién reportó y estado según la edad. La salida trae
  `simulado: true` y la fuente lo dice. Sin nombres ni datos de personas.
- Son deterministas en el tiempo (una ventana de 40 s tiene o no un incidente fijo), así que el
  servidor sigue sin estado: el panel vuelve a llamar la misma tool cada 10 s y compara
  por `id` para animar los nuevos.
- Para pasar a datos reales basta con reemplazar el generador manteniendo el formato de
  `Incidente`. Antes de exponer datos de otra fuerza hay que agregar OAuth (ver AGENTS.md).
- Con `lugar` ("Dublé Almeyda con Pedro de Valdivia", "Barrio Bellavista") el mapa se centra en
  ese punto, dibuja un radio (500 m, o el del barrio) y resume lo reportado ahí. Las
  actualizaciones piden por coordenadas (`lugar: "lng,lat"`) para no geocodificar cada 10 s.
- Con `lugar` el resultado trae además `cifras_reales`: los casos de Carabineros de la comuna donde
  cae el lugar (últimas 4 semanas vs. el año anterior, con su color de semáforo). Si el lugar
  cruza un límite comunal (Bellavista: Recoleta y Providencia) trae también
  `cifras_reales_por_comuna`, una por comuna. Así una pregunta como "¿qué delitos hay en Dublé Almeyda con Pedro de
  Valdivia?" se responde con una sola tool: el mapa y las cifras reales de Ñuñoa. Antes había una
  tool aparte (`ubicar_lugar`) y el modelo la prefería para contestar en texto sin mostrar el mapa.

## Ubicar lugares (`src/lugares.ts`)

Lo usa `mostrar_incidentes` con `lugar`. En este orden:

- **Barrios e hitos conocidos** (`src/barrios.ts`): ~35 lugares de Santiago con punto, radio y,
  si cruzan un límite, sus comunas ("Barrio Bellavista", "Plaza Italia", "Lastarria", "Meiggs",
  "La Vega"). Mapbox casi no tiene barrios en Chile y no conoce los nombres populares: "Plaza
  Italia" es Plaza Baquedano y "Yungay" lo ubica en Quinta Normal. Solo calza la frase completa:
  "Bellavista 0550" sigue al geocodificador. Un nombre que también es avenida o comuna ("Brasil",
  "Italia", "Estación Central") solo calza con "barrio" delante.
- **Lugares sueltos** (dirección, calle, localidad): Geocoding API v6, acotada a la RM. "Barrio X"
  o "sector X" busca X solo como barrio o localidad, nunca como calle (antes "Barrio Bellavista"
  devolvía pasajes de Renca y Maipú).
- **Hitos y puntos de interés** (plazas, parques, malls, estaciones, museos): Search Box API.
  Se usa cuando el texto empieza como un sitio ("Plaza…", "Parque…", "Mall…") y el geocodificador
  solo da calles, o cuando el geocodificador no encuentra nada. Se descartan hoteles,
  departamentos, tiendas y oficinas que se llaman como el barrio.
- **Esquinas** ("X con Y", "X y Y", "X esquina Y", "X & Y"): Mapbox no resuelve intersecciones
  en Chile (probado: devuelve cada calle por separado). Se geocodifica cada calle, se bajan los
  vector tiles de Mapbox Streets (z14, bloque de 3×3) alrededor y se cruzan las líneas de las dos
  calles. Cruces a menos de 150 m se juntan (avenidas con dos calzadas).
- El geocodificador es tolerante de más ("Calle Inventada Falsa" → "Pasaje de Falla"): se
  descarta un resultado si no comparte al menos 2/3 de las palabras pedidas.
- Si no hay cruce (no se tocan, o una calle cambia de nombre antes: Macul al norte de Rodrigo de
  Araya se llama José Pedro Alessandri), se devuelve la primera calle y se dice. Si un nombre
  existe en varias comunas, se devuelven las opciones para que el agente pregunte.
- La comuna sale de los límites de `ui/geo/comunas.json` (punto en polígono).
- Los resultados no se guardan (uso temporal, como piden los términos de Mapbox) y solo se
  muestran sobre mapas de Mapbox.
- **`@mapbox/vector-tile` 2.0.5 + `pbf` 3.3.0 fijos:** con vector-tile 3 + pbf 5 algunos tiles
  fallan al decodificar ("Unimplemented type: 3").

## Conectarlo en Claude y ChatGPT

No hace falta publicarlo en ningún directorio para usarlo:

- **Claude** (web y escritorio): Configuración → Conectores → Agregar conector personalizado
  → `https://hack-mcp.andres-seba-ai.workers.dev/mcp`. En planes Team/Enterprise lo agrega un Owner para la
  organización. El plan Free permite un conector personalizado.
- **ChatGPT**: Plugins → + → *Add custom MCP server* →
  `https://hack-mcp.andres-seba-ai.workers.dev/mcp`. Las
  políticas de la cuenta o del workspace deciden quién puede hacerlo.

No pide autenticación: los datos son públicos y agregados por comuna. Si se agregan datos de
municipios o de otra fuerza, hay que agregar OAuth antes de compartir la URL.

### Ícono

El ícono oficial de Argos (escudo negro sobre blanco) vive en `icono/argos.svg`. El Worker lo
sirve en `/favicon.ico`, `/icon.svg`, `/icon-192.png`, `/icon-512.png` y `/apple-touch-icon.png`, y
el servidor lo declara en `serverInfo.icons` (spec MCP 2025-11-25). Para cambiarlo: editar el SVG,
`bun run icono` (macOS, rasteriza con `sips`) y desplegar. Los hosts guardan el ícono en caché: si
no cambia, quitar y volver a agregar el conector.

## Datos y límites

- Cada valor es la cantidad de **casos policiales registrados** en una semana (lunes a
  domingo), con la misma semana del año anterior. No incluye lo que no se denuncia.
- El nivel más fino es **comuna × semana**: no hay sector, calle ni hora.
- Solo se exportan conteos semanales. Las ventanas de 28 días y año a la fecha se solapan y
  un agente que las sume cuenta lo mismo varias veces; `umbral` no se exporta porque no está
  documentado.
- Qué semanas y comunas hay depende de lo que haya bajado el recolector; `catalogo_datos` lo
  dice.
