#!/usr/bin/env bash
# Crea los recursos de Cloudflare que `wrangler deploy` no crea solo. Idempotente: si ya existe,
# sigue. Lo corre CI antes de cada deploy (y se puede correr a mano con `make infra`).
#
# Lo que SÍ crea wrangler deploy y por eso no está aquí: Workers, Durable Objects y Workflows.
# Las D1 van en los wrangler.jsonc solo por nombre (sin id): wrangler las busca en la cuenta. Se
# crean aquí y no en el deploy porque las migraciones (make migrate) corren antes del deploy.
# Así el repo no queda atado a una cuenta: otra cuenta = otros secretos en GitHub y push.
set -euo pipefail
cd "$(dirname "$0")/.."

WRANGLER="${WRANGLER:-bunx wrangler@4.171.0}"

paso() { printf '\n== %s\n' "$*"; }
# Ejecuta y tolera "ya existe"; cualquier otro error corta.
crear() {
  local salida
  if salida=$("$@" 2>&1); then echo "  ok: $*"; return 0; fi
  if grep -qiE "already exists|already taken|already own|already in use|must be unique|10004|10061|11009" <<<"$salida"; then
    echo "  ya existe: $*"; return 0
  fi
  echo "$salida" >&2; return 1
}

paso "D1"
for db in argos sosafe; do
  if $WRANGLER d1 info "$db" >/dev/null 2>&1; then
    echo "  ya existe: $db"
  else
    $WRANGLER d1 create "$db" >/dev/null && echo "  creada: $db"
  fi
done

paso "R2"
for b in argos-agents argos-ingest argos-sosafe; do
  crear $WRANGLER r2 bucket create "$b"
done

paso "Retención R2"
crear $WRANGLER r2 bucket lifecycle add argos-sosafe crudos crudos/ --expire-days 7 --force
crear $WRANGLER r2 bucket lifecycle add argos-ingest raw raw/ --expire-days 90 --force
crear $WRANGLER r2 bucket lifecycle add argos-ingest runs runs/ --expire-days 30 --force
crear $WRANGLER r2 bucket lifecycle add argos-ingest unmatched unmatched/ --expire-days 30 --force

paso "Queues"
for q in argos-senales argos-senales-dlq; do
  crear $WRANGLER queues create "$q"
done

paso "Config inicial de ingest (solo si falta)"
if ! $WRANGLER r2 object get argos-ingest/config/search_config.json --remote --pipe >/dev/null 2>&1; then
  $WRANGLER r2 object put argos-ingest/config/search_config.json \
    --file backend/ingest/seed/search_config.json --content-type application/json --remote
else
  echo "  ya existe: no se pisa (se edita en el bucket)"
fi

echo
echo "Infra lista."
