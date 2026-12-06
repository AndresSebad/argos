# hack-infra-future-26

Código de **Argos**: un producto para que todas las fuerzas de seguridad de una ciudad trabajen como
una sola, antes y durante el delito. Ver [AGENTS.md](AGENTS.md) y [docs/product/](docs/product/README.md).

Monorepo con un frontend Next.js y un backend FastAPI, desplegados como dos Workers
de Cloudflare bajo el mismo dominio.

## Stack

| Parte | Tecnología |
|---|---|
| `frontend/web` | Next.js 16, React 19, TypeScript, Tailwind CSS 4, SWR, Bun |
| `backend/orchestrator` | FastAPI, Pydantic, uv, Python 3.14 (Granian en local) |
| Deploy | Cloudflare Workers (OpenNext + Python Workers) |

## Arquitectura

![Arquitectura general](docs/architecture/general.svg)

El frontend siempre llama a rutas relativas (`/api/...`), sin CORS.

### C4 nivel 1: contexto

![C4 nivel 1: contexto](docs/architecture/c4-context.svg)

### C4 nivel 2: contenedores

![C4 nivel 2: contenedores](docs/architecture/c4-containers.svg)

Las fuentes están en `docs/architecture/*.d2`. Para regenerarlos: `make diagrams`
(requiere [D2](https://d2lang.com/) y conexión para descargar los logos).

## Estructura

```
.
├── frontend/web/               # Next.js
│   ├── src/app/                # páginas
│   ├── src/api/                # llamadas al backend
│   ├── src/hooks/              # datos con SWR
│   ├── src/components/         # componentes
│   ├── worker.ts               # entrada en Cloudflare: reparte /api/* y Next
│   └── wrangler.jsonc
├── backend/collectors/leystop/ # recolector de datos de Carabineros, del portal Ley STOP (ver su README)
├── backend/mcp/                # servidor MCP + panel (MCP App) sobre D1 (ver su README)
├── backend/orchestrator/       # API (FastAPI)
│   ├── src/app/                # código de la API
│   ├── src/worker.py           # entrada del Python Worker
│   ├── tests/
│   └── wrangler.jsonc
├── backend/ingest/             # job de ingesta y gravedad (Workflow + R2/Parquet)
├── docs/architecture/          # diagramas D2
├── Makefile
└── hack-infra-future.code-workspace
```

## Capa de datos (fuentes)

Cada fuente (PDI, Carabineros, prensa, redes sociales, etc.) implementa el contrato de
[`app/sources/base.py`](backend/orchestrator/src/app/sources/base.py):

- Crea un archivo por fuente en `backend/orchestrator/src/app/sources/` (ej. `pdi.py`).
- Hereda de `DataSource` e implementa `async search(data: SourceInput) -> list[SourceOutput]`.
- Solo lectura de datos: sin lógica de API, worker ni MCP.
- Para sitios web, hereda de `WebSource` (`sources/common.py`) e implementa `_fetch()`.
- Registra el conector en `sources/registry.py` y agrega su caso en `tests/sources/`.
- Un criterio que no aparece en los datos devuelve `[]`; nunca se ignora.
- No cambies `base.py` sin acordarlo con el equipo.

### Redes sociales (TikTok, Instagram, Facebook)

`tiktok.py`, `instagram.py` y `facebook.py` buscan contenido público a través de
[treg.to](https://treg.to) (`clients/treg_client.py`). Requieren `TREG_TOKEN`
(en `.env` y con `bunx wrangler secret put TREG_TOKEN --name hack-api`).

| `SourceInput` | Qué hace |
|---|---|
| `query` (+ `commune`) | Búsqueda por palabra clave. La comuna se agrega al texto: las redes no buscan por lugar. En Instagram, cada `#hashtag` se busca aparte |
| `plate` (sin `query`) | Busca la patente como texto |
| `username` | Publicaciones de esa cuenta (en Facebook, página o perfil) |
| `since` / `until` | Facebook filtra en el proveedor; TikTok e Instagram, por fecha de publicación |

- Los comentarios de los primeros videos/posts salen como `SourceOutput` propios con
  `category="comentario"` y `metadata.parent_id`.
- `occurred_at` queda vacío: la hora de publicación no es la del hecho.
- Se extraen patentes, teléfonos, RUT y @usuarios del texto.
- Cada llamada tiene un tope de USD 0,05 (`X-Treg-Route-Max-Cost`).

## Servicio de ingesta

`backend/ingest` es un Worker aparte (`hack-ingest`) que, lanzado a mano por ahora, lee las fuentes,
las cruza con la config de comunas y tipos de delito, asigna gravedad y guarda los incidentes
como Parquet en R2. Detalle en [backend/ingest/README.md](backend/ingest/README.md).

## Requisitos

- [Bun](https://bun.sh/) ≥ 1.4
- [uv](https://docs.astral.sh/uv/) ≥ 0.13.4 (`uv self update`)
- Node.js ≥ 22 (lo usa Wrangler)
- Python 3.14 (lo gestiona uv)

## Setup

```bash
make install

# El backend exige todas las variables de entorno
cp backend/orchestrator/.env.example backend/orchestrator/.env
```

## Desarrollo

```bash
make dev
```

- Web: http://localhost:3000
- API: http://localhost:8080/api/health

Para apuntar el rewrite a otra API: `API_URL=http://host:puerto bun run dev`.

Local usa Granian y producción no, así que antes de desplegar conviene probar los
Workers con `make cf-preview` (http://localhost:3000).

## Comandos (`make help`)

| Comando | Descripción |
|---|---|
| `make install` | Instala dependencias |
| `make dev` | Next + Granian |
| `make test` | Tests del backend |
| `make lint` | ESLint y Ruff |
| `make fmt` | Ruff format |
| `make cf-preview` | Los dos Workers en local |
| `make cf-login` | `wrangler login` |
| `make deploy` | Deploy a producción |
| `make deploy-preview` | Deploy a preview |
| `make diagrams` | Regenera los diagramas |

### Llamar al backend desde el frontend

1. Define el tipo y la función en `src/api/<recurso>.ts` usando `apiFetch`.
2. Crea el hook en `src/hooks/use-<recurso>.ts`.
3. Úsalo en un componente con `"use client"`; las páginas siguen siendo Server Components.

No crees `src/app/api/`: en Cloudflare `/api/*` va al backend FastAPI.

## Variables de entorno

El backend no tiene defaults: `APP_ENV`, `APP_HOST`, `APP_PORT` y `HTTP_TIMEOUT`.

- Local: `backend/orchestrator/.env`.
- Cloudflare: `vars` en `backend/orchestrator/wrangler.jsonc`; las sensibles con
  `bunx wrangler secret put NOMBRE --name hack-api`.
- Cada variable nueva se agrega también a la lista de `src/worker.py`.

## Deploy en Cloudflare

| Entorno | Rama | URL |
|---|---|---|
| production | `main` | https://hack-web.andres-seba-ai.workers.dev |
| preview | `dev` | https://hack-web-preview.andres-seba-ai.workers.dev |

La API no tiene URL pública; se accede por `/api/*` en la URL de la web.
Los Workers se crean solos en el primer deploy.

Desde tu máquina:

```bash
make cf-login
make deploy-preview   # o make deploy
```

Desde GitHub Actions (secrets `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`):

```bash
gh workflow run deploy-cloudflare.yml --ref dev -f environment=preview
gh workflow run deploy-cloudflare.yml --ref main -f environment=production
```

## Tests y calidad

```bash
make test   # pytest
make lint   # eslint + ruff
```

## VS Code

Abrir el workspace con `web` y `orchestrator` como raíces:

```bash
code hack-infra-future.code-workspace
```
