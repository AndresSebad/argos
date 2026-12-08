# ingest (hack-ingest)

Job en Cloudflare (Cron Trigger cada 15 min en producción; en preview se lanza a mano) que lee las fuentes, etiqueta cada ítem con comuna y
tipo de delito, le asigna gravedad (1 a 5) y guarda todo en R2. Los incidentes quedan en
Parquet (tabla Iceberg `ingest.incidents`) para que la pieza de priorización los consulte con
Basin SQL o DuckDB. No usa D1.

## Flujo

```
wrangler workflows trigger (manual)        POST /api/ingest/run (manual)
        \                                   /
         plan ─ lee config/search_config.json y state/, elige búsquedas que tocan
          │
          ├─ fetch:{fuente}         fuentes feed: una descarga por corrida
          ├─ query:{fuente}:{n}     fuentes con buscador: lotes de comuna × delito
          │      └─ dedupe contra state/seen/ y escribe raw/
          ├─ match:{n}              comuna (declarada, coordenadas o texto) × delito (palabras clave)
          │                         + MATCH_MODEL=llm: un LLM confirma hecho, comuna, tipo y fecha
          ├─ geo:{n}:{m}            punto y precisión de cada hecho (lugar -> Nominatim -> polígono)
          ├─ classify:{n}           SEVERITY_MODEL: none (defecto: gravedad null) | rules | jev | clef | clef-flash
          ├─ publish                filas -> D1 del MCP (tabla hechos) y stream INCIDENTS_STREAM -> Parquet en R2
          └─ checkpoint             cursores, búsquedas, seen y runs/{id}/summary.json
```

Cada paso es durable. Los pasos se pasan claves de R2 y no datos (máximo 1 MiB por paso).
Un lock en `state/lock.json` (30 min) evita dos corridas a la vez.

## Configuración de búsqueda

Comunas: las 52 de la Región Metropolitana.

`seed/search_config.json`, validada por `app/pipeline/config_schema.py`:

- `communes`: id, nombre, alias, `exclude` (homónimos que no son la comuna: "San Pedro de la
  Paz", "Santiago de Chile"), punto y radio, prioridad (1 = primero; hoy las 4 comunas de D23).
- `crime_types`: `keywords` (amplias, etiquetan), `search_terms` (3 palabras sueltas para
  buscadores), categoría y `base_severity`.
- `searches`: qué comunas × delitos se cruzan, contra qué fuentes y cada cuánto. `"*"` cubre
  todas las fuentes `feed`; las de pago por consulta (redes sociales) se nombran explícitamente.
- `sources`: `feed` o `query`, y presupuesto (`max_queries_per_run`, `combos_per_query`).

En producción manda el repo: cada deploy sube `seed/search_config.json` y pisa la del bucket.
`PUT /api/ingest/config` (sube `version` y guarda historial) sirve para probar en local.
`POST /api/ingest/config/preview` muestra en qué pasos se expande sin correr nada.

## R2

| Prefijo | Contenido |
|---|---|
| `config/search_config.json`, `config/history/` | Config activa y versiones |
| `state/cursors.json`, `state/searches.json`, `state/seen/{fuente}.json`, `state/lock.json` | Estado del job |
| `raw/{fuente}/{AAAA}/{MM}/{DD}/{item_id}.json` | Ítem completo (90 días) |
| `runs/{run_id}/` | Config usada, plan, archivos intermedios y `summary.json` (30 días) |
| `unmatched/` | Ítems sin comuna o delito, para afinar palabras clave (30 días) |
| `incidents/` (Iceberg) | Ya no se escribe: los hechos quedan solo en D1 |

`incidents` tiene una fila por ítem × comuna × tipo de delito y no lleva nombres, RUT ni
patentes (eso queda solo en `raw/`).

## Comuna y tipo con LLM (opcional)

Las reglas etiquetan por palabras y se equivocan con "Santiago" (la ciudad), juicios por hechos
de hace años o notas donde la comuna es solo donde detuvieron al autor. Con `MATCH_MODEL=llm` y
`LLM_API_KEY`, cada candidato (las reglas vieron comuna o delito) pasa por un LLM en lotes de 12
que devuelve `es_hecho`, `comuna`, `tipos` y `fecha`. Lo descartado queda en `unmatched/` con
la razón del modelo. Los hechos de más de 60 días no entran. Si una llamada falla, ese lote se
queda con las reglas.

El LLM solo extrae (D21); la gravedad sigue en `SEVERITY_MODEL`. La API es la de chat
compatible con OpenAI: Mistral por defecto (`mistral-small-latest`), Inkling cambiando
`LLM_BASE_URL` y `LLM_MODEL`. `LLM_API_KEY` va como secret (`wrangler secret put LLM_API_KEY`).
Sin la clave, `MATCH_MODEL=llm` se queda en reglas.

## Ubicación en el mapa

Cada fila de `hechos` lleva `lat`, `lon`, `lugar` y `precision` (`pipeline/geo.py`):

| precision | De dónde sale el punto |
|---|---|
| `fuente` | Coordenadas de la fuente, si caen dentro de la comuna |
| `esquina`, `calle`, `sector`, `hito` | El LLM extrae el lugar como texto ("La Legua", "Avenida Vitacura") y Nominatim lo ubica **dentro del polígono de la comuna** |
| `comuna` | Centro de la comuna (sin lugar, o no se encontró) |

El LLM nunca da coordenadas (las inventaría). Sin `MATCH_MODEL=llm` casi todo queda en
`comuna`: Google News no trae dirección. Nominatim no resuelve esquinas: se intenta la esquina
y, si falla, la primera calle (`calle`). Se quitan los números de casa y el punto se redondea a
3 decimales (~100 m). Respuestas en caché en `state/geocode.json`, 1 consulta/s (política de
Nominatim) y atribución a © OpenStreetMap en la fuente del MCP. Los polígonos se copian de
`backend/mcp/ui/geo/comunas.json` a `src/app/geo_data.py` con `make ingest-geo`.
`GEOCODER_URL` acepta cualquier servicio compatible (LocationIQ con `GEOCODER_KEY`, una
instancia propia); vacío, todo queda en el centro de la comuna.

## Gravedad y MCP

Con `SEVERITY_MODEL=none` (hoy) `severity`, `confidence` y `requires_patrol` van vacíos: se
llenarán cuando se integre Jev. Cada fila también se guarda en la D1 que lee `hack-mcp`
(tabla `hechos`, sin títulos ni enlaces) y la tool `hechos_recientes` la consulta. Si el stream
de Basin rechaza filas, la D1 igual queda escrita y el resumen lo dice en `sink_error`.

Para cambiar el esquema del stream: `make ingest-stream-reset ENV=preview|production` y
copiar el id nuevo en `wrangler.jsonc`.

## API

Sin URL pública; se alcanza por service binding. Escritura con `Authorization: Bearer $INGEST_ADMIN_TOKEN`.

| Endpoint | |
|---|---|
| `GET /api/health` | |
| `GET /api/ingest/config` / `PUT` | Config de búsqueda |
| `POST /api/ingest/config/preview` | Expansión y costo de una config |
| `GET /api/ingest/runs?limit=` | Últimas corridas |
| `POST /api/ingest/run` | Corre el job a mano (`{"sources": [...]}` opcional) |
| `GET /api/incidents/summary?since_hours=24&min_severity=1` | Gravedad por comuna vía Basin SQL |

## Fuentes

Viven en `src/app/sources/`, una por archivo, con el contrato de `base.py`. Para agregar una:
hereda de `DataSource` (o de `WebSource` si es un sitio web), regístrala en `registry.py` y agrega
su caso en `tests/sources/` con una respuesta guardada.

- Feed: todo lo de `sources/registry.py` salvo `autoseguro` y `csirt`: Fiscalía, CMF,
  Transporte Informa y prensa (RSS de La Tercera, ADN Radio, Cooperativa, La Cuarta, Publimetro
  y La Nación). Se miran los últimos 30 días (7 en prensa); lo ya visto no se repite.
- `google_news` (query, gratis): **la fuente que más aporta**. Una consulta por comuna × 4
  delitos (`when:30d "Vitacura" (homicidio OR balacera OR ...)`): 52 comunas = 104 consultas por
  corrida, hasta 100 notas cada una. Solo medios chilenos (`.cl` y una lista de `.com`). Google
  corta las consultas de más de ~12 términos y, si pierde el `when:`, devuelve notas de hace
  años: por eso la ventana va primero y `search_terms` tiene pocas palabras. Búsquedas del seed:
  `d23-prensa` (las 4 comunas de D23, cada 15 min) y `rm-prensa` (las 52, cada hora).
- Query: `x`, `tiktok`, `instagram` y `facebook` vía treg, solo si hay `TREG_TOKEN`. Una
  llamada por combinación comuna × delito, con las palabras clave unidas con OR. Cada llamada
  cuesta hasta USD 0,05 y **no se reintenta**. La búsqueda `rm-redes-violentos` del seed usa X en
  las 4 comunas de D23 y Ñuñoa × 2 delitos (disparos, robo de vehículo) = 10 consultas: hasta
  USD 0,50 por corrida, una vez por hora. `x_recientes` (cada 15 min) cubre las 52 comunas: busca
  por palabra de delito en todo X y la comuna sale del texto.

## Local

```bash
cp backend/ingest/.env.example backend/ingest/.env
make ingest-test
make ingest-dev          # http://localhost:8081/api/health; R2 simulado en .local-data/
```

En local el job corre en el mismo proceso al llamar `POST /api/ingest/run`, y las filas de
`incidents` quedan como JSONL en `.local-data/local-incidents/`.

## Cloudflare (requiere Workers Paid)

```bash
make ingest-infra ENV=preview      # bucket, retención, catálogo y pipeline
# copiar el id del stream en wrangler.jsonc (pipelines[].stream) y cargar secrets
make ingest-seed BUCKET=hack-ingest-preview
make ingest-deploy-preview
# Correr el job (manual: aplica todas las búsquedas sin mirar su frecuencia)
bunx wrangler workflows trigger ingest-workflow-preview '{"trigger": "manual"}'
bunx wrangler workflows instances list ingest-workflow-preview
```

### Por validar en el primer deploy

- El cron: Cron Trigger cada 15 min con `scheduled` en `src/worker.py`, que llama a `INGEST_WORKFLOW.create()`.
- El binding del stream (`INCIDENTS_STREAM.send`) desde Python y los tipos `int32` del esquema.
- El formato exacto de la respuesta de Jev (`answers.severity.score`) y de Basin SQL; ambos se leen de forma tolerante.
