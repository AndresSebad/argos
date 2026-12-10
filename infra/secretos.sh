#!/usr/bin/env bash
# Sube a cada Worker los secretos que estén en el entorno (en CI, desde GitHub Secrets).
# Un secreto vacío o ausente NO se toca: así no se borra uno que se cargó por otra vía.
# SOSAFE_TOKEN lo renueva `make sosafe-token`, que lo deja en GitHub y en el Worker.
set -euo pipefail
cd "$(dirname "$0")/.."

WRANGLER="${WRANGLER:-bunx wrangler@4.171.0}"

# worker:SECRETO_EN_WORKER=VARIABLE_DE_ENTORNO
# Ojo: LLM_API_KEY no es la misma en todos. argos-agents usa Inkling (LLM_BASE_URL en su
# wrangler.jsonc); argos-voz y argos-ingest usan Mistral (su valor por defecto).
MAPA=(
  "argos-agents:LLM_API_KEY=INKLING_API_KEY"
  "argos-mcp:MAPBOX_TOKEN=MAPBOX_TOKEN"
  "argos-mcp:GOOGLE_CLIENT_ID=GOOGLE_CLIENT_ID"
  "argos-mcp:GOOGLE_CLIENT_SECRET=GOOGLE_CLIENT_SECRET"
  "argos-mcp:ADMIN_CORREOS=ADMIN_CORREOS"
  "argos-web:GOOGLE_CLIENT_ID=GOOGLE_CLIENT_ID"
  "argos-web:GOOGLE_CLIENT_SECRET=GOOGLE_CLIENT_SECRET"
  "argos-web:SESION_CLAVE=SESION_CLAVE"
  "argos-web:ADMIN_CORREOS=ADMIN_CORREOS"
  "argos-voz:MAPBOX_TOKEN=MAPBOX_TOKEN"
  "argos-voz:LLM_API_KEY=MISTRAL_API_KEY"
  "argos-voz:TWILIO_ACCOUNT_SID=TWILIO_ACCOUNT_SID"
  "argos-voz:TWILIO_AUTH_TOKEN=TWILIO_AUTH_TOKEN"
  "argos-voz:TWILIO_NUMERO=TWILIO_NUMERO"
  "argos-voz:VOZ_NUMEROS=VOZ_NUMEROS"
  "argos-voz:VOZ_SECRETO=VOZ_SECRETO"
  "argos-ingest:LLM_API_KEY=MISTRAL_API_KEY"
  "argos-ingest:TREG_TOKEN=TREG_TOKEN"
  "argos-sosafe:SOSAFE_ADMIN_TOKEN=SOSAFE_ADMIN_TOKEN"
  "argos-sosafe:SOSAFE_TOKEN=SOSAFE_TOKEN"
)

# Sin arrays asociativos: el bash de macOS (3.2) no los tiene.
workers=$(printf '%s\n' "${MAPA[@]}" | cut -d: -f1 | sort -u)
for worker in $workers; do
  json='{}'
  for linea in "${MAPA[@]}"; do
    [[ "${linea%%:*}" == "$worker" ]] || continue
    resto="${linea#*:}"; nombre="${resto%%=*}"; var="${resto#*=}"
    valor="${!var:-}"
    if [[ -z "$valor" ]]; then echo "  (sin valor, no se toca) $worker $nombre"; continue; fi
    json=$(jq -c --arg k "$nombre" --arg v "$valor" '. + {($k): $v}' <<<"$json")
  done
  [[ "$json" == '{}' ]] && continue
  echo "== $worker: $(jq -r 'keys | join(", ")' <<<"$json")"
  printf '%s' "$json" | $WRANGLER secret bulk --name "$worker"
done
