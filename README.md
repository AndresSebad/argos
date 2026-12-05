# hack-infra-future-26

Monorepo con un frontend Next.js y un backend FastAPI, desplegados como dos Workers
de Cloudflare bajo el mismo dominio.

## Stack

| Parte | Tecnología |
|---|---|
| `frontend/web` | Next.js 16, React 19, TypeScript, Tailwind CSS 4, Bun |
| `backend/orchestrator` | FastAPI, Pydantic, uv, Python 3.14 (Granian en local) |
| Deploy | Cloudflare Workers (OpenNext + Python Workers) |

## Arquitectura

```
Producción
  navegador → Worker hack-web (Next) ── /api/* ──→ Worker hack-api (FastAPI)
                                        service binding

Local
  navegador → next dev :3000 ── rewrite /api/* ──→ Granian :8080
```

El frontend siempre llama a rutas relativas (`/api/...`), sin CORS.

## Estructura

```
.
├── frontend/web/               # Next.js
│   ├── src/app/                # páginas
│   ├── worker.ts               # entrada en Cloudflare: reparte /api/* y Next
│   └── wrangler.jsonc
├── backend/orchestrator/       # API (FastAPI)
│   ├── src/app/                # código de la API
│   ├── src/worker.py           # entrada del Python Worker
│   ├── tests/
│   └── wrangler.jsonc
├── Makefile
└── hack-infra-future.code-workspace
```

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
