#!/usr/bin/env bash
# Rehace el stream y el pipeline de `incidents` con infra/incidents.schema.json, sin tocar el
# sink (la tabla Iceberg). Úsalo cuando cambie el esquema: un stream no se puede modificar.
# Borra el stream anterior, así que lo que tuviera en tránsito se pierde.
# Uso: infra/reset-stream.sh [preview|production]
set -euo pipefail
cd "$(dirname "$0")/.."

ENV="${1:-preview}"
NAME="incidents"
[ "$ENV" = "preview" ] && NAME="incidents_preview"
W="bunx wrangler@4.171.0"

echo "Se borrarán el pipeline $NAME y el stream ${NAME}_stream ($ENV). El sink ${NAME}_sink queda."
read -r -p "¿Seguir? (s/N) " ok
[ "$ok" = "s" ] || exit 1

$W basin pipelines delete "$NAME" --force || true
$W basin pipelines streams delete "${NAME}_stream" --force || true
$W basin pipelines streams create "${NAME}_stream" \
  --schema-file infra/incidents.schema.json --http-enabled false
$W basin pipelines create "$NAME" --sql "INSERT INTO ${NAME}_sink SELECT * FROM ${NAME}_stream;"

echo
echo "Copia el id del stream nuevo en wrangler.jsonc ($ENV):"
$W basin pipelines streams list 2>/dev/null | grep "${NAME}_stream " || true
