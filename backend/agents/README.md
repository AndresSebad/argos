# hack-agents

El orquestador de Argos: un Worker de Cloudflare con todos los agentes (Durable
Objects con el SDK `agents`), los workflows de ingesta y de playbook, la Queue `senales` y los
crons de las rondas.

Diseño: [arquitectura del orquestador](../../docs/architecture/orquestador.md) y
[el orquestador (producto)](../../docs/product/12-orquestador.md).

## Reglas

- **Jev decide, el LLM escribe.** Los especialistas y el copiloto usan el LLM (Inkling 2 Mini).
  La ingesta, los vigías y el orquestador deciden con reglas más Jev; los agentes de IA de la
  capa T27 solo agregan texto o propuestas con aprobación (ver "Capa de agentes de IA").
- **El sistema propone, una persona decide.** Toda acción pasa por `src/supervisor.ts`.
  Despachar una unidad o cortar una ruta espera la aprobación de la central dueña.
- **Incidente compartido.** Un incidente, un expediente, visto en vivo por todas las centrales
  sumadas. Nunca hay "traspaso".
- **Modo replay sin red.** Con `MODO=replay`, todo cliente externo (Jev, LLM, hack-api,
  ElevenLabs) responde desde la caché por hash (`src/clientes/cache.ts`) o con un respaldo
  determinista. No llames a `fetch` ni a `env.AI` directo: usa `src/clientes/**`.
- **De treg, solo X** (`x.search.posts`, `x.user.posts`). Fiscalía RSS y Transporte Informa no
  pasan por treg.
- **Todas las comunas.** No escribas las 4 comunas de la etapa 1 en la lógica: léelas de
  `COMUNAS_ETAPA` en `src/config.ts`. Solo las centrales de la etapa se suman a un incidente
  (`centralActiva`).
- **[POR DEFINIR].** Los valores abiertos y los provisionales están en `src/config.ts`
  (`CONFIG`), con el comentario `POR DEFINIR Dnn` donde aplica. Las decisiones cerradas también
  viven ahí, configurables: D16 (`CONFIG.autonomia`), D18 (`CONFIG.union`) y D22
  (`CONFIG.replay`).
- **Autonomía (D16).** Con la P de Jev del incidente (`Incidente.confianza`, que combina sus
  fuentes independientes): desde 0,8 el sistema avisa y suma centrales solo, "no confirmado"
  (además exige una llamada o 2 fuentes); entre 0,5 y 0,8 queda como señal y no avisa solo;
  bajo 0,5, revisión humana. Lo aplica `src/supervisor.ts` con `src/autonomia.ts`.
- **Regla de unión (D18).** Una señal se une si llega a 20 min o menos de la última, queda a
  3σ (1,2 km) o menos del punto donde estaría el auto en alguna ruta probable a esa hora (sin
  rutas, del último punto) y el tipo y el vehículo son compatibles (`src/orquestador/union.ts`).
- **Lógica pura y clases delgadas.** La lógica va en módulos puros (`src/<pieza>/**`) con
  pruebas en vitest. Las clases Agent y Workflow solo llaman a esa lógica.
- **Marca interna.** Lo inventado lleva `simulada: true` para que el replay lo pueda limpiar. El MCP
  no la muestra ni dice "simulado" (ver AGENTS.md).

## Cómo correr

```sh
bun install
bun run typecheck      # tsc --noEmit
bun run test           # vitest (lógica pura, en Node, sin red)
bun run db:local       # migraciones D1 en local (.wrangler/state)
bun run dev            # wrangler dev --local en :8790: replay sin red, sin login
bun run e2e            # con dev corriendo: prueba de punta a punta (ver abajo)
bun run e2e:mundo      # con dev corriendo: crimen por llamada y criminal (ver "Crimen por llamada")
bun run ensayo         # con dev corriendo: ensayo de la demo (ver "Ensayo de la demo")
bun run ensayo:prod    # MCP de producción, solo lectura
bun run dev:remoto     # wrangler dev con Workers AI remoto (Jev en vivo, pide login)
bun run deploy         # producción; deploy:preview para preview
```

Desde la raíz: `make agents-dev`, `make agents-test`, `make agents-e2e`, `make agents-deploy`.

Probar un cron en local (en replay no hace nada; con `MODO=vivo` crea una ronda):

```sh
curl "localhost:8790/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"
```

### Migraciones D1

La D1 `leystop` es la misma de hack-mcp y hack-ingest. hack-agents suma sus tablas con
`migrations/` y su propia tabla de control (`d1_migrations_agents`, en `wrangler.jsonc`), así no
choca con otros Workers.

| Migración | Tablas |
|---|---|
| `ingesta_0001_senales.sql` | `senales`, `urls_vistas` |
| `incidente_0001_hechos_cerrados.sql` | `hechos_cerrados` |

```sh
bun run db:local                                         # local
bunx wrangler d1 migrations apply leystop --remote       # producción
bunx wrangler d1 migrations apply leystop-preview --env preview --remote
```

En replay no hacen falta para la demo: `cerrar()` crea `hechos_cerrados` si no existe.

### Prueba de punta a punta

`bun run e2e` corre el escenario `las-condes-vitacura` contra `bun run dev` y deja un reporte en
`.wrangler/e2e/reporte.md`. Revisa, con evidencia de las rutas HTTP:

1. La llamada entra al copiloto y emite la Señal `puerta: llamada`, con el lugar ubicado.
2. El orquestador abre el incidente.
3. Se lanza el playbook de portonazo con especialistas y el Contradictor.
4. Hay plan táctico con rutas, zona e intercepciones.
5. Se suman Carabineros (por el arma, con aviso) y la central de Vitacura, "no confirmado".
6. Las propuestas de despacho quedan pendientes: no se ejecutan solas.
7. Otra central y la vista general no pueden decidir. La central dueña aprueba y el workflow
   avanza (paso `espera-0` = `decididas`, leído de la API local de wrangler).
8. Las señales de X se unen, el auto cruza a Vitacura y el plan se rehace.
9. La bitácora rebobina a una hora `t`.

La prueba avanza el escenario evento a evento (`POST /api/replay/avanzar`), y una vez con
`hasta`, como lo haría el chat. Variables: `AGENTS_URL`, `E2E_REPORTE`.

### Ensayo de la demo

`bun run ensayo` recorre la demo contra `bun run dev`: llamada simulada (`POST /voz/crimen`) →
incidente → propuesta de la patrulla más cercana → confirmación del operador → final del criminal
→ cierre, y al final el plan B (`scripts/e2e.ts`). Mide el tiempo (meta: menos de 3 min) y deja
un reporte en `.wrangler/ensayo/reporte.md`. Pregunta en la terminal antes de confirmar y de
cerrar; `--confirmar` da esa respuesta por adelantado (ensayo desatendido). Revisa también que
cada señal cite su fuente, que lo simulado venga marcado y que otra central no vea patentes,
RUT, teléfonos, correos ni el operador de la central dueña.

| Opción | Qué hace |
|---|---|
| `--web <url>` | Lee el tablero y el caso y confirma por la web Argos (`next dev` con `ARGOS_LOCAL=1`) |
| `--sin-plan-b` | No corre el replay al final |
| `--espera-final <s>` | Cuánto espera la captura o el escape (default 90 s) |
| `--mcp [url]` | Contra el MCP (default: producción) con sus tools. Solo lectura |
| `--mcp <url> --escribir` | Además `iniciar_replay`, `avanzar_replay`, `decidir_propuesta` y `cerrar_caso`, con aviso y confirmación. `iniciar_replay` reinicia la demo para todas las centrales |

La guía del ensayo con los prompts está en [05-flujo-demo.md](../../docs/product/05-flujo-demo.md#ensayo-27).

## Modo replay y modo vivo

| | `MODO=replay` (por defecto) | `MODO=vivo` |
|---|---|---|
| Entradas | `ReplayRunner` inyecta el escenario por las mismas entradas: Queue, copiloto, GPS y decisiones | Llamadas reales, rondas de ingesta por cron, GPS |
| Jev, LLM, hack-api, ElevenLabs | Caché por hash (`data/cache` empaquetada, luego R2). Sin caché: respaldo determinista | Llaman al servicio y guardan la respuesta en R2 (`cache/`) |
| Crons | No hacen nada | Ronda ciudad cada 5 min, local cada 60 |
| Rutas por calle (D20) y perfiles | Fixtures de Mapbox empaquetadas (`../shared/tactico/fixtures/rutas`), sin red (`mixto` se respeta: lo grabado sale de la fixture) | Según `RUTAS_PROVEEDOR`: `mixto` (wrangler.jsonc: fixture y, si falta, Mapbox con caché), `fixtures` o `mapbox` con `MAPBOX_TOKEN` |

**Rutas por calle (D20).** El motor táctico vive en `../shared/tactico` y lo usan igual
hack-agents y hack-mcp. Los tiempos y trazados salen de Mapbox (Directions y Matrix) por el
cliente de rutas, con cada respuesta grabada como fixture. En replay siempre se leen las
fixtures. Para grabar lo que pide el escenario (con red): `bun run rutas:grabar`.

Para dejar la demo como al principio, `bun run casos:borrar-demo` borra los casos cerrados de la demo de `hechos_cerrados` (local: D1 de hack-agents y de hack-mcp; `--remote` o `--preview` para las desplegadas). Los reales no se tocan.

**Sin reloj (D22).** El replay no tiene velocidad ni schedule: el caso avanza solo cuando
alguien llama a `avanzar(hasta?)` (la tool `avanzar_replay` del MCP o un botón del panel). Sin
hora, inyecta el siguiente evento (todas las acciones de ese segundo); con hora, todo lo
pendiente hasta ahí. No retrocede: para ver una hora pasada se rebobina el incidente (`?t=`).
Una decisión del guion que llega antes que su propuesta se reintenta unos segundos y, si no
llega, se salta con una nota. En un incidente del replay, el plazo de aprobación cuenta en la
hora del escenario: `IncidenteAgent` vence la propuesta cuando un evento llega después de su
`vence_en`.

**Escenario.** Un JSON por escenario (`data/escenarios/`), validado con zod
(`src/replay/esquema.ts`). Cada paso tiene `segundo` y, opcional, `hora` "HH:MM:SS" (debe
calzar). La llamada trae su transcripción por trozos, cada uno con hora opcional. `verdad`
(opcional) es la ruta que toma el auto de verdad (polilínea y un segundo por punto): solo para
tests y para mover el auto en el panel; el motor nunca la lee.

El escenario principal (`las-condes-vitacura`) es el mismo del MCP (#50): vive en
`backend/mcp/src/escenarios/las-condes-vitacura.json` y `src/replay/mcp.ts` lo traduce a este
contrato. La llamada sale de su campo `llamada` (central `sc-las-condes` → `municipal-13114`),
las unidades iniciales de `unidades` (ids en minúsculas) y los pasos `gps`/`senal`/`decision`
y `verdad` de su sección `replay`. Para cambiar la demo se edita ese JSON; no hay copia aquí.
Los demás escenarios (`providencia-encerrona`) siguen como JSON propio en `data/escenarios/`.

Al iniciar un replay, `ReplayRunner` borra lo de la corrida anterior (lo marcado `simulada`):
archiva sus incidentes (termina su playbook), y limpia el índice del orquestador, las bandejas,
unidades y llamadas de las centrales, y las señales de los vigías. Lo real no se toca.

Regenerar la caché del replay (si cambia un escenario, el prompt del copiloto o la Señal de la
llamada): `bun scripts/grabar-cache.ts`.

## Capa de agentes de IA (T27)

El algoritmo decide con reglas y Jev; el agente de IA propone sobre ese conjunto de candidatos,
con contexto cualitativo. La persona decide siempre.

**Dónde va.** `src/agentes/capa.ts` (`decidir` / `salida`). Los sub-issues la usan: vigía
(`src/vigia/agente.ts`, T29), unión (`src/orquestador/agente.ts`, T30), asignación y rutas
(`src/tactico/agente.ts`, T31 y T28).

**En qué flujo entra (T33).** Cada agente tiene su bandera en `CONFIG.agentes_ia`. Apagada, el
flujo queda igual que sin agente. En el camino caliente usa razonamiento `low` y un tope de
`timeout_ms` (8 s); después, la regla.

| Agente | Flujo | Cuándo | Qué agrega | Bandera |
|---|---|---|---|---|
| Vigía (T29) | `VigiaAgent.emitir` → `src/vigia/opinion.ts` | Alerta nueva con la P de Jev de sus señales entre 0,5 y 0,8 (D16) | `AlertaVigia.segunda_opinion` (`es_hecho`, texto). La alerta sale igual | `vigia: true` |
| Unión (T30) | `decidirSenal` (`deps.narrar`) → `src/orquestador/narrativa.ts` | La regla no decide y Jev une | `EvaluacionUnion.justificacion` y `RazonUnion.justificacion`. El veredicto y `RazonUnion.texto` no cambian | `union: true` |
| Asignación (T31) | Paso `plan-N` del playbook → `src/playbooks/agentes-ia.ts` | Cada plan con propuestas | Propuestas extra con aprobación por `IncidenteAgent.proponer` (mismo camino que el plan). Solo unidades y puntos de la asignación | `asignacion: false` |
| Rutas (T28) | `armarPlan` → `OpcionesPlan.ajustarRutas` del motor compartido | Cada plan | Ajusta la distribución (no elige una ruta) y lo anota en `notas`. Plan, zona, intercepción y D19 usan la distribución completa | `rutas: false` |

Asignación y rutas quedan apagadas para la demo: suman propuestas a la bandeja o cambian el
plan. Sin respuesta válida (replay sin caché, error o tope), cada flujo sigue con la regla o la
heurística. Las tools del MCP no leen los campos nuevos.

**Qué hace.** Envuelve `pedirJson` (zod) con presupuesto, caché por hash, fallback determinista
y `origen` (red/cache/fallback). Cada salida dice `origen`, `simulada` y la justificación
(la justificación va dentro del JSON del agente, validado por zod). La clave de caché
(`clave`) sirve para registrar fixtures.

**Qué no hace.** Nunca reemplaza la decisión determinista: el algoritmo sigue siendo la fuente
de verdad. Nunca inventa: si no hay salida válida, usa el fallback. Nunca recibe datos que el
motor no le debe dar (la ruta "verdad", por ejemplo).

**Cómo se usa.**

```ts
const d = await decidir(env, {
  esquema: z.object({ es_hecho: z.boolean(), justificacion: z.string() }),
  sistema: "...",
  usuario: "...",
  fallback: () => ({ es_hecho: <regla>, justificacion: "regla determinista" }),
});
return salida(d); // { es_hecho, justificacion, origen, simulada }
```

## Secretos

`wrangler secret put <NOMBRE>` (también con `--env preview`). En local van en `.dev.vars` (ver
`dev.vars.example`). En replay no hace falta ninguno.

| Secreto | Para qué |
|---|---|
| `LLM_API_KEY` | Endpoint OpenAI-compatible del LLM (`LLM_BASE_URL`, `LLM_MODEL` en vars) |
| `ELEVENLABS_API_KEY` | Token de Scribe realtime y transcripción de archivos |
| `HACK_API_TOKEN` | El `SEARCH_TOKEN` de hack-api para `POST /api/social/search` |

El `TREG_TOKEN` no va aquí: lo tiene hack-api.

## Rutas HTTP

hack-agents no tiene URL pública. hack-web reenvía `/agents/*` y hack-mcp llama a `/api/*` por
service binding. Un id de central válido es `general`, `carabineros`, `pdi` o
`municipal-<código de comuna>`.

| Ruta | Qué hace |
|---|---|
| `GET /health` | Estado y modo |
| `/agents/<clase-en-kebab>/<nombre>` | WebSocket de `useAgent` y métodos `@callable` |
| `GET /api/ciudad` | Estado de la ciudad (sala de situación) |
| `GET /api/ciudad/eventos?desde=N` | Eventos de ciudad (serie, conflicto, alerta de vigía) con `seq > N` |
| `GET /api/incidentes` | Índice de incidentes abiertos |
| `GET /api/incidentes/:id?central=X&t=ISO` | Expediente para esa audiencia. Con `t`, rebobinado a esa hora |
| `GET /api/incidentes/:id/eventos?desde=N&central=X` | Eventos con `seq > N` visibles para esa central |
| `GET /api/incidentes/:id/caso?central=X&t=ISO` | `VistaCaso`: recorte para dibujar el caso (~15 KB): señales, rutas, `giro_ruta` (último cambio de la ruta favorita, con la señal que lo causó; sin probabilidad de antes si el motor re-ancló), zona, puntos, propuestas (las vencidas aparte, con la cuenta regresiva de la ventana de veto), decisiones (con `decidido_por`), avisos armados y unidades, más `puntos_calientes` y `contexto_plan` (#26). Sin patente ni ruta real. La cuenta del operador de una decisión solo la ve su central |
| `GET /api/incidentes/:id/alternativas?central=X&propuesta=P` | `AlternativasPropuesta`: otras unidades disponibles de esa central y los puntos del plan, con la llegada de cada unidad (matriz del motor, D20) y el margen recalculado. Solo lectura |
| `GET /api/centrales/:id/bandeja` | Propuestas pendientes de la central |
| `GET /api/centrales/:id/unidades` | Unidades de la central con su GPS, más sus móviles en ronda a la hora actual |
| `POST /api/centrales/:id/moviles/:uid/despacho` | `{ lat, lon, operador, incidente_id? }`: orden del operador. El móvil sale de su ronda por calles, atiende y vuelve. 404 si no es un móvil de esa central |
| `POST /api/centrales/:id/moviles/:uid/liberar` | `{ operador }`: vuelve a su ronda desde donde está |
| `GET /api/centrales/:id/llamada` | Llamada en curso o la última (copiloto) |
| `POST /api/incidentes/:id/cerrar` | `{ central, operador, motivo, corroborado, confirmado_por_operador: true, t? }` → `Incidente`. Sin la confirmación, 400; central no sumada o vista general, 409. Lo corroborado queda en `hechos_cerrados` con el lugar a ~100 m (#31) |
| `POST /api/centrales/:id/propuestas/:pid/decision` | `{ resultado: "confirmada" \| "cambiada" \| "frenada" \| "rechazada", operador, cambio?, alternativa?, t? }` → `Decision`. Un solo camino de decisión (D32 + #25): en la ventana de veto, **frenar** y **rechazar** son el mismo rechazo explícito (`resultado: "frenada"`, `rechazada: true`, motivo en `cambio`; hack-mcp puede frenar sin motivo); si la propuesta espera aprobación, el rechazo se guarda como "cambiada" con `rechazada: true` (exige motivo). **Cambiar** con `alternativa: { unidad, punto }` (de `GET .../alternativas`) recalcula esa opción, la guarda en `cambio_a` y ejecuta esa versión; sin `alternativa` exige el texto en `cambio` (en la ventana se ejecuta la propuesta con la nota). Cuando la acción se ejecuta (el sistema al vencer la ventana, con `decidido_por: "sistema"`, o el operador al confirmar o cambiar) se arma un `aviso.armado` para cada otra central sumada (no si la propuesta ya era un aviso): queda en la bitácora como simulado y no se envía. Frenar o rechazar no arma aviso. 404 si no está en su bandeja, 409 si ya se decidió o no es su central |
| `GET /api/replay` | Estado del replay: último evento inyectado y el siguiente |
| `POST /api/replay/iniciar` | `{ escenario }`. Carga el escenario en su hora de inicio, sin inyectar nada. 400 si no existe |
| `POST /api/replay/avanzar` | `{ hasta? }` ("HH:MM:SS"). Inyecta el siguiente evento o todos hasta esa hora. Devuelve `inyectados`, `ultimo`, `siguiente` y `notas`. 400 si la hora no es válida, 409 sin replay iniciado |
| `POST /api/llamada/token` | `{ central }`: token de un solo uso de ElevenLabs Scribe |
| `POST /voz/crimen` | `CrimenLlamada` de hack-mcp (D29) → `ResultadoCrimen`. 400 con `detalle` si no es válido |
| `GET /api/mundo/estado` | Móviles e incidentes abiertos, sin la ruta del criminal |
| `GET /api/tablero` | `Tablero`: móviles e incidentes abiertos con la ruta más probable (≤80 puntos), las propuestas pendientes y las llamadas que los abrieron. Sin la verdad del criminal |
| `GET /api/mundo/dios` | La verdad del criminal. Pide `X-Modo-Dios: <MODO_DIOS_CLAVE>`: 401 con otra clave, 404 sin la var |

## Mapa de archivos

| Archivo | Qué es |
|---|---|
| `src/index.ts`, `src/rutas.ts`, `src/env.ts` | Entrada del Worker, router HTTP y bindings |
| `src/contrato.ts` | Ontología, contrato de eventos con el front y esquemas zod |
| `src/config.ts` | Umbrales y parámetros (`CONFIG`, `POR DEFINIR Dnn`) |
| `src/eventos.ts`, `src/ids.ts`, `src/stubs.ts` | Eventos con `seq`, IDs y nombres, stubs de agentes |
| `src/clientes/**` | Caché por hash, Jev, LLM, hack-api y ElevenLabs |
| `src/workflows/ingesta.ts`, `src/cron.ts`, `src/ingesta/**` | Rondas de ingesta |
| `src/perfiles/**`, `data/perfiles/**`, `scripts/perfiles.ts` | Perfiles de zona (OSM) y reconocimiento de comuna |
| `src/agentes/capa.ts` | Capa de agentes de IA (T27): `decidir` + `salida`. Cableo en `src/vigia/opinion.ts`, `src/orquestador/narrativa.ts` y `src/playbooks/agentes-ia.ts` (T33) |
| `src/agentes/orquestador.ts`, `src/orquestador/**`, `src/cola.ts` | Orquestador y consumer de la Queue |
| `src/agentes/vigia.ts`, `src/vigia/**` | Vigías de comuna |
| `src/agentes/incidente.ts`, `src/incidente/**`, `src/supervisor.ts` | Expediente con bitácora y supervisor |
| `src/workflows/playbook.ts`, `src/playbooks/**` | Playbook por tipo de incidente |
| `src/agentes/especialista.ts`, `src/especialistas/**` | Especialistas (LLM con salida JSON y reglas de respaldo) |
| `src/tactico/index.ts` → `../shared/tactico/**` | Adaptador al motor táctico compartido con hack-mcp (rutas, zona, intercepción, D19, D20, D26) |
| `src/agentes/central.ts`, `src/copiloto/**` | Central y copiloto de voz |
| `src/historial/**` | Hechos recientes de D1 (`hechos`): término historial del plan táctico y puntos calientes del caso (#26) |
| `src/mundo/**`, `data/planes/**`, `scripts/grabar-plan.ts` | Mundo vivo: flota en ronda por el sector del plan del turno y misiones (#37, #30) |
| `src/agentes/replay.ts`, `src/replay/**`, `data/escenarios/**`, `data/cache/**`, `scripts/grabar-cache.ts` | Replay y caché empaquetada |
| `migrations/**` | Tablas propias en D1 |
| `src/voz/**`, `src/agentes/mundo.ts`, `src/criminal/**` | Crimen por llamada (D29) y criminal de la demo (D30) |
| `scripts/e2e.ts`, `scripts/e2e-mundo.ts`, `scripts/e2e-veto.ts`, `scripts/comun.ts` | Pruebas de punta a punta (replay, mundo vivo y ventana de veto) y sus utilidades |
| `scripts/ensayo.ts` | Ensayo de la demo (#27), local o contra el MCP |

## Convenciones del contrato

- Fechas ISO 8601. En replay, la hora del replay.
- Coordenadas `[lon, lat]` (orden GeoJSON). Tiempos en segundos, distancias en metros.
- Probabilidades y confianza de 0 a 1.
- Cada incidente guarda su bitácora de `Evento`s con `seq`. El expediente es la suma de la
  bitácora: así funcionan el rebobinado y el replay.
- Aprobaciones: cada propuesta espera su propio evento de Workflow,
  `eventoAprobacion(propuesta.id)`, que manda `IncidenteAgent.decidir()`. Un plan nuevo
  reemplaza al anterior: sus propuestas pendientes vencen (`aprobacion.vencida`).
- El operador de una decisión o de un cierre (en la web, el correo de Cloudflare Access) solo lo
  ve su central, en el expediente, la vista del caso y los eventos. Las demás centrales y la vista
  general ven «operador de la central dueña» (`src/incidente/vistas.ts`). Por eso ninguna
  conexión WebSocket recibe el state del SDK: cada una, también la general, recibe su vista
  (`{ tipo: "vista" }`).

## Mundo vivo (#37)

Cada central tiene móviles siempre en ronda por su sector (D27): dos por central
municipal de la etapa y dos de Carabineros (`src/mundo/flota.ts`). Ningún proceso los mueve:
la posición es una función de la hora (ronda cerrada sobre la red troncal, 25 km/h, todas
parten en `EPOCA_MUNDO` con un desfase estable por unidad). Misma hora, misma posición.

En el storage del CentralAgent quedan solo los eventos: la misión confirmada (ida por calles,
10 min atendiendo, vuelta al inicio de la ronda) y la liberación anticipada. Una alarma
(`this.schedule`) en cada cambio de fase avisa la unidad al orquestador y a sus incidentes.
Un móvil sale de la ronda solo con la confirmación del operador: al confirmar una propuesta
`unidad.despachar` o `ruta.cortar` sobre él, o con la ruta de despacho, que exige `operador`.

**Sectores del plan del turno (#30).** El sector de cada móvil sale del plan de despliegue
(`src/mundo/plan.ts`, `posicionesIniciales`). El plan es la salida de `plan_despliegue` de
hack-mcp, grabada con período fijo en `data/planes/las-condes-vitacura.json`
(`bun scripts/grabar-plan.ts`): la demo no cambia con la próxima semana de Ley STOP. Aquí no se
recalcula el plan: solo se lee. Regla: Carabineros reparte sus móviles entre comunas (nivel
comuna); en cada comuna, los móviles municipales y los de Carabineros toman las unidades
vecinales con personas, de mayor a menor daño. La ronda pasa por los tres nodos de la red de la
comuna más cercanos al centro de la unidad vecinal. Cada sector cita la fuente y el período
(`Carabineros de Chile (Ley STOP), semanas 47 a 48/2026`). Sin plan para su comuna (Lo
Barnechea, Providencia), el móvil queda con su sector fijo de `FLOTA`.
**El caso cita el plan (#30, #26).** `VistaCaso.contexto_plan` lleva el período y la fuente del
plan que dio los sectores, tal como los cita el plan (`semanas 47 a 48/2026`, `Carabineros de
Chile (Ley STOP), semanas 47 a 48/2026`), y la unidad vecinal del plan más cercana al origen con
su daño esperado (casos × gravedad en el período; casos por unidad vecinal estimados). El sector
es aproximado: el plan trae el centro de cada unidad vecinal, no su límite.

Los móviles corren también en modo replay: sus IDs (`lc-r1`, `cb-r2`…) no chocan con los de
los escenarios, pero su posición sigue la hora real, no la del replay. En un incidente del
replay, una posición más de 1 h adelante de su bitácora se anota a la hora del escenario: así el
plan no salta a la hora real.

## Historial de hechos (#26)

`src/historial/` lee la tabla `hechos` de la D1 `leystop` (la llena ingest: prensa, fuentes web
y redes, sin verificar). No crea ni cambia la tabla. Solo toma hechos con punto propio
(precisión mejor que `comuna`), sin accidentes ni incendios, a 6,3 km o menos del origen y en los
30 días antes de la hora del origen (`CONFIG.historial`). Sin tabla o sin columnas de ubicación
(la D1 local), la lista queda vacía y nada falla.

- **Plan táctico.** El playbook pasa los hechos parecidos al tipo del incidente
  (`CONFIG.historial.tipos_por_incidente`, provisional) al término historial del motor (D26,
  peso 0,5). Sin hechos, el término vale 0 y el motor lo avisa. El log del Worker dice cuántos
  hechos usó cada ciclo.
- **Vista del caso.** `puntos_calientes`: hasta 40 puntos agrupados por coordenada (3
  decimales), con `fuente`, `periodo.texto` ("hechos recientes, 06/11 a 06/12/2026") y
  `limites`. Solo tipo, fecha y punto: nunca título, texto ni enlace.

## Crimen por llamada y criminal (#38, #39)

Sin crimen no pasa nada (D22). Un crimen entra solo por la llamada (D29): el agente de voz de
hack-mcp lo registra y lo reenvía por service binding a `POST /voz/crimen` (contrato en
`../mcp/src/voz-contrato.ts`). `MundoAgent` (uno solo, `santiago`):

1. Convierte el crimen en una Señal `puerta: llamada` y la manda por el camino normal (Queue y
   orquestador): incidente, playbook y plan con el motor compartido. Una versión mayor corrige el
   mismo incidente (misma `fuente_raiz`); una vieja o repetida se ignora.
2. Propone a la central dueña la patrulla más cercana por ETA (`src/mundo/cercana.ts`). Espera
   la confirmación como toda propuesta; al confirmar, el móvil sale a su misión (fase `ida`).
   Un plan nuevo del playbook no la vence ni la duplica.
3. Sortea la huida del criminal sobre las rutas probables del motor (D30, semilla por crimen).
   La ruta sorteada vive solo en el storage de `MundoAgent`.
4. Con una alarma cada `CONFIG.criminal.revision_s` (solo si hay un criminal activo): un móvil a
   ≤ 150 m emite una Señal `terreno` (avistamiento) y el final (atrapado o escapado) queda en la
   bitácora del incidente.
5. Final (#42): el auto desaparece (no se simula ni se expone más, ni en el modo dios). Al
   capturar, la interceptora (rol `interceptar` o la que capturó) queda en la escena con atención
   sin fin: solo sale con `liberarMovil` (el operador). Las demás unidades con misión en el
   incidente vuelven solas a su ronda, con el aviso «`<unidad>` volvió a su ronda» en la
   bitácora. Al escapar, todas vuelven solas con aviso. `/api/mundo/estado` marca el móvil en
   escena (`en_escena`) y el resultado del incidente (`resultado`). Nada mueve una unidad a un
   punto nuevo sin el operador (`src/mundo/final.ts`).
6. Re-objetivo (#43): en cada revisión, `MundoAgent` mira el plan del expediente (no la ruta
   sorteada, D30). Si la ruta más probable termina en otro lado (más de 300 m), propone a cada
   unidad con misión el punto de intercepción nuevo que le dio el motor (`PlanTactico.puntos`),
   a la central dueña (`src/mundo/reobjetivo.ts`). La unidad sigue al punto viejo hasta que el
   operador confirma; al confirmar sale al punto nuevo (`src/mundo/despacho.ts`). Un plan nuevo
   del playbook no vence esta propuesta; un re-objetivo más nuevo para la misma unidad sí.
   La tabla de qué hace solo el mundo vivo y qué espera al operador está en `src/autonomia.ts`
   (`AUTONOMIA_MUNDO`) y en el doc 12.

| Variable | Para qué |
|---|---|
| `RUTAS_PROVEEDOR` | `mixto` (wrangler.jsonc): fixture si existe, si no Mapbox con caché. `fixtures` sin red |
| `MAPBOX_TOKEN` | Token público (`pk.`) para `mixto` o `mapbox` |
| `MODO_DIOS_CLAVE` | Secreto para `GET /api/mundo/dios`. `wrangler secret put MODO_DIOS_CLAVE` en cada env; sin él, la ruta da 404 |

Probar en local con los dos workers:

```sh
bun run dev -- --var MODO_DIOS_CLAVE:e2e-dios    # hack-agents en :8790
bun run e2e:mundo                                # móviles, crimen, propuesta, confirmar, corrección, dios
cd ../mcp && bunx wrangler dev --port 8788 --var VOZ_SECRETO:x --var VOZ_NUMEROS:56900000000
```

Con los dos en `wrangler dev`, el binding `AGENTS` de hack-mcp llega a hack-agents: un
`POST /voz/crimen` al MCP (con el `token_llamada` de `/voz/inicio`) aparece en `/api/mundo/dios`.
Los radios, la velocidad del auto y la ETA sin matriz son valores de simulación
(`CONFIG.criminal`, `src/mundo/cercana.ts`).

## Límites conocidos

- **Workflows y Queues en local.** Corren en miniflare con `wrangler dev --local`. La Queue
  entrega en lotes de hasta 2 s (`max_batch_timeout`): una señal del replay llega al
  orquestador unos segundos reales después de `avanzar`. En un incidente del replay, el plazo de
  aprobación cuenta en la hora del escenario; la revisión de hallazgos (cada 5 s, hasta 90 s)
  sigue en tiempo real, pero en replay los especialistas responden al momento.
- **Escenario `las-condes-vitacura`.** Los avistamientos de las 21:09:00 y 21:09:20 quedan a
  1,1 km por calle: la `verdad` los cumple, pero ese tramo va a una velocidad irreal. Se
  ajusta al rehacer el escenario (#15).
- **Workers AI en local.** `bun run dev` no tiene `env.AI` (Jev): en replay no hace falta. Para
  Jev en vivo, `bun run dev:remoto` con login de Cloudflare.
- **Caché del replay.** Cubre la extracción del copiloto (LLM) y la clasificación de apertura
  (Jev). El desempate "mismo hecho", los especialistas, los mensajes y hack-api usan su respaldo
  determinista: el replay sale igual, pero sin texto del LLM.
- **hack-api.** No expone Fiscalía ni Transporte por HTTP todavía (`POST
  /api/sources/{fuente}/search`): la ronda ciudad trae solo X. No tiene cursor: la página 2 de
  X usa `until` y hoy trae los mismos posts (para en 1 llamada extra).
- **Perfiles de zona.** Hay perfiles de las 4 comunas de la etapa. Faltan los tramos por
  numeración (la pasada de direcciones de OSM no corrió): "Kennedy 5413" no decide la comuna
  por el número. Los cruces a desnivel (Kennedy con Manquehue) no están en OSM como cruce: el
  copiloto los ubica con los puntos clave de la red troncal.
- **Red troncal.** Cubre las 4 comunas de la etapa y sus salidas. Una ruta que sale de la red
  deja tramos sin cobertura en comunas sin central en la etapa (se anotan, no se suman).
- **Escenario `providencia-encerrona`.** El plan sale sin propuestas: la única unidad municipal
  queda como cobertura mínima y los puntos de intercepción caen fuera de Providencia.
- **Series.** Se detectan con 2 incidentes de 2 comunas (provisional) y solo emiten
  `serie.detectada`: no abren un incidente con el playbook "banda".
- **Memoria del copiloto.** El presupuesto del LLM por llamada vive en la instancia: si el DO se
  duerme a mitad de una llamada, se reinicia. Los IDs de las Señales son deterministas.
