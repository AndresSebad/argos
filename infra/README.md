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

## Quién puede entrar

- **argos-web** y **argos-mcp** piden iniciar sesión con Google. La cuenta nueva queda pendiente
  (rol `operador`, deshabilitada) hasta que un admin la habilite y le asigne su central en
  `https://argossecurity.app/admin`.
- **argos-mcp** usa el OAuth de MCP: Claude y ChatGPT abren la página de Argos al conectar. Sus
  tokens viven en un KV que crea `wrangler deploy`. argos-web lo usa por dentro (`McpInterno`).
- **argos-voz** (webhooks de Twilio, valida la firma) y **argos-sosafe** (pide `SOSAFE_ADMIN_TOKEN`)
  tienen URL pública con su propia llave. Los demás Workers no tienen URL.

### Crear el cliente de Google (una vez por cuenta)

1. https://console.cloud.google.com → un proyecto → **APIs y servicios** → **Pantalla de
   consentimiento OAuth**: tipo *Externo*, nombre Argos, y publicarla.
2. **Credenciales** → **Crear credenciales** → **ID de cliente de OAuth** → *Aplicación web*.
3. En **URIs de redireccionamiento autorizados**:
   `https://argossecurity.app/auth/callback` y
   `https://mcp.argossecurity.app/auth/callback` (y las de `workers.dev` si se usan como respaldo).
4. Guardar el ID y el secreto en GitHub: `gh secret set GOOGLE_CLIENT_ID` y
   `gh secret set GOOGLE_CLIENT_SECRET`.

Sin esos secretos la web y el MCP quedan cerrados para todos.

Nada corre solo: no hay crons. Los datos se traen a mano con `make ingest-run`, `make sosafe-run` y
`make leystop-sync`.

## Secretos de GitHub

| Secreto | Va a |
|---|---|
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | CI. Permisos del token (edición): Workers Scripts, D1, Workers R2 Storage, Workers KV Storage, Queues |
| `MAPBOX_TOKEN` | argos-web (al compilar), argos-mcp y argos-voz. Solo mapas y búsqueda de lugares: las rutas no usan Mapbox |
| `INKLING_API_KEY` | argos-agents (`LLM_API_KEY`) |
| `MISTRAL_API_KEY` | argos-voz y argos-ingest (`LLM_API_KEY`) |
| `TREG_TOKEN` | argos-ingest. Opcional: sin él no se busca en redes |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_NUMERO`, `VOZ_NUMEROS` | argos-voz |
| `VOZ_SECRETO` | argos-voz: la clave de la tool del agente de ElevenLabs. El mismo valor va en ElevenLabs → Secrets (`openssl rand -hex 32`) |
| `SOSAFE_ADMIN_TOKEN` | argos-sosafe |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | argos-web y argos-mcp: login con Google |
| `SESION_CLAVE` | argos-web: firma la cookie de sesión. Un texto largo al azar (`openssl rand -base64 48`) |
| `ADMIN_CORREOS` | argos-web y argos-mcp: correos (separados por coma) que siempre son admin |
| `SOSAFE_TOKEN` | argos-sosafe. Es la sesión de SoSafe y vence: se renueva con `make sosafe-token` (llama al teléfono de la cuenta y pide 4 dígitos), que la deja en GitHub y en el Worker |

GitHub es el único lugar donde se guardan los secretos: ninguno va escrito en el repo. Para
desarrollar en local, cópialos al `.dev.vars` o `.env` de cada carpeta (git los ignora).

## Llevarlo a otra cuenta de Cloudflare

El repo no guarda ids de la cuenta: las D1 van solo por nombre y la cuenta sale de los secretos.

1. En la cuenta nueva, una sola vez desde el panel:
   - Plan Workers Paid (lo piden los Workflows y las colas).
   - El dominio: la web va en `argossecurity.app`, el MCP en `mcp.argossecurity.app` y la voz en
     `voz.argossecurity.app` (`routes` de cada `wrangler.jsonc`, más `VOZ_URL_PUBLICA` en el de voz).
     La zona tiene que estar en la cuenta.
   - Subdominio de `workers.dev`.
   - El cliente de Google con las URIs de vuelta de la cuenta nueva (ver arriba).
2. Cambiar `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_API_TOKEN` en GitHub y hacer push a `main`.
3. Datos: la cuenta nueva parte vacía. `make leystop-sync` (Carabineros), `make sosafe-token` y
   `make sosafe-run`, `make ingest-run`. La historia vieja solo se trae copiándola a mano.
4. Fuera de Cloudflare: la URL del MCP en el conector de Claude y ChatGPT, el webhook del número en
   Twilio (`https://voz.argossecurity.app/voz/entrante`) y las URLs permitidas del token de Mapbox.
