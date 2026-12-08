# Infraestructura

Un solo entorno: producción, en Cloudflare. Cada push a `main` lo despliega
([.github/workflows/deploy.yml](../.github/workflows/deploy.yml)):

1. `make test lint`
2. `make infra` ([bootstrap.sh](bootstrap.sh)): crea las D1, los buckets R2 y su retención, las colas.
   Si ya existen, no los toca. La config de ingest sí se sube siempre: manda
   `backend/ingest/seed/search_config.json`.
3. `make migrate`: migraciones D1 de cada dueño (agents, ingest y voz en `argos`; sosafe en `sosafe`).
4. `make deploy`: los Workers en orden de dependencias.
5. `make secretos` ([secretos.sh](secretos.sh)): sube los secretos desde GitHub Secrets. Si un secreto
   viene vacío, no lo toca.

Los Workers con URL `workers.dev` (argos-web, argos-mcp, argos-voz, argos-sosafe) son públicos. Para dejar la web
solo a los miembros de la cuenta: panel → Workers → argos-web → Settings → Domains & Routes →
`workers.dev` → Cloudflare Access (a mano, una vez).

Nada corre solo: no hay crons. Los datos se traen a mano con `make ingest-run`, `make sosafe-run` y
`make leystop-sync`.

## Secretos de GitHub

| Secreto | Va a |
|---|---|
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | CI. Permisos del token (edición): Workers Scripts, D1, Workers R2 Storage, Queues |
| `MAPBOX_TOKEN` | argos-web (al compilar), argos-mcp y argos-voz. Solo mapas y búsqueda de lugares: las rutas no usan Mapbox |
| `INKLING_API_KEY` | argos-agents (`LLM_API_KEY`) |
| `MISTRAL_API_KEY` | argos-voz y argos-ingest (`LLM_API_KEY`) |
| `MODO_DIOS_CLAVE` | argos-agents |
| `TREG_TOKEN` | argos-ingest. Opcional: sin él no se busca en redes |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_NUMERO`, `VOZ_NUMEROS` | argos-voz |
| `SOSAFE_ADMIN_TOKEN` | argos-sosafe |
| `SOSAFE_TOKEN` | argos-sosafe. Es la sesión de SoSafe y vence: se renueva con `make sosafe-token` (llama al teléfono de la cuenta y pide 4 dígitos), que la deja en GitHub y en el Worker |

GitHub es el único lugar donde se guardan los secretos: ninguno va escrito en el repo. Para
desarrollar en local, cópialos al `.dev.vars` o `.env` de cada carpeta (git los ignora).

## Llevarlo a otra cuenta de Cloudflare

El repo no guarda ids de la cuenta: las D1 van solo por nombre y la cuenta sale de los secretos.

1. En la cuenta nueva, una sola vez desde el panel:
   - Plan Workers Paid (lo piden los Workflows y las colas).
   - Subdominio de `workers.dev`. Cambia las URLs: `argos-mcp.<subdominio>.workers.dev` y la de
     argos-voz, que además va en `VOZ_URL_PUBLICA` de `backend/voz/wrangler.jsonc`.
2. Cambiar `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_API_TOKEN` en GitHub y hacer push a `main`.
3. Datos: la cuenta nueva parte vacía. `make leystop-sync` (Carabineros), `make sosafe-token` y
   `make sosafe-run`, `make ingest-run`. La historia vieja solo se trae copiándola a mano.
4. Fuera de Cloudflare: la URL del MCP en el conector de Claude y ChatGPT, el webhook del número en
   Twilio (`https://argos-voz.<subdominio>.workers.dev/voz/entrante`) y las URLs permitidas del token de Mapbox.
