# ingest (hack-ingest)

Job en Cloudflare (por ahora se lanza a mano; el cron está comentado en `wrangler.jsonc`) que lee las fuentes, etiqueta cada ítem con comuna y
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
          ├─ classify:{n}           SEVERITY_MODEL: none (defecto: gravedad null) | rules | jev | clef | clef-flash
          ├─ publish                filas -> D1 del MCP (tabla hechos) y stream INCIDENTS_STREAM -> Parquet en R2
          └─ checkpoint             cursores, búsquedas, seen y runs/{id}/summary.json
```

Cada paso es durable. Los pasos se pasan claves de R2 y no datos (máximo 1 MiB por paso).
Un lock en `state/lock.json` (30 min) evita dos corridas a la vez.

## Configuración de búsqueda

Comunas: las 52 de la Región Metropolitana.

`seed/search_config.json`, validada por `app/pipeline/config_schema.py`:

- `communes`: id, nombre, alias, punto y radio, prioridad (1 = primero).
- `crime_types`: palabras clave, categoría y `base_severity`.
- `searches`: qué comunas × delitos se cruzan, contra qué fuentes y cada cuánto. `"*"` cubre
  todas las fuentes `feed`; las de pago por consulta (redes sociales) se nombran explícitamente.
- `sources`: `feed` o `query`, y presupuesto (`max_queries_per_run`, `combos_per_query`).

Se cambia sin deploy con `PUT /api/ingest/config` (sube `version` y guarda historial).
`POST /api/ingest/config/preview` muestra en qué pasos se expande sin correr nada.

## R2

| Prefijo | Contenido |
|---|---|
| `config/search_config.json`, `config/history/` | Config activa y versiones |
| `state/cursors.json`, `state/searches.json`, `state/seen/{fuente}.json`, `state/lock.json` | Estado del job |
| `raw/{fuente}/{AAAA}/{MM}/{DD}/{item_id}.json` | Ítem completo (90 días) |
| `runs/{run_id}/` | Config usada, plan, archivos intermedios y `summary.json` (30 días) |
| `unmatched/` | Ítems sin comuna o delito, para afinar palabras clave (30 días) |
| `incidents/` (Iceberg) | Parquet escrito por Basin Pipelines (`infra/incidents.schema.json`) |

`incidents` tiene una fila por ítem × comuna × tipo de delito y no lleva nombres, RUT ni
patentes (eso queda solo en `raw/`).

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

El servicio reusa `backend/orchestrator/src/app/{sources,clients,utils}` sin moverlos:
`make ingest-sync-sources` los copia a `src/app/` (ignorados por git). Todos los targets
`ingest-*` lo hacen solos.

- Feed: todo lo de `sources/registry.py` salvo `autoseguro` (solo genera un enlace manual):
  Fiscalía, CMF, CSIRT, Transporte Informa y prensa (RSS de La Tercera, ADN Radio y Cooperativa).
  Se miran los últimos 30 días (7 en prensa); lo ya visto no se repite.
- Query: `x`, `tiktok`, `instagram` y `facebook` vía treg, solo si hay `TREG_TOKEN`. Una
  llamada por combinación comuna × delito, con las palabras clave unidas con OR. Cada llamada
  cuesta hasta USD 0,05 y **no se reintenta**. La búsqueda `rm-redes-violentos` del seed usa X y
  TikTok en 8 comunas × 2 delitos = 16 consultas por red: hasta USD 1,60 por corrida.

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

- Cuando se active el cron: `schedules` en un Workflow de Python (la doc solo muestra JS). Plan B: Cron Trigger que llame a `INGEST_WORKFLOW.create()`.
- El binding del stream (`INCIDENTS_STREAM.send`) desde Python y los tipos `int32` del esquema.
- El formato exacto de la respuesta de Jev (`answers.severity.score`) y de Basin SQL; ambos se leen de forma tolerante.
