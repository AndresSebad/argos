#!/usr/bin/env bash
# Sube a cada Worker los secretos que estén en el entorno (en CI, desde GitHub Secrets).
# Un secreto vacío o ausente NO se toca: así no se borra uno que se cargó por otra vía.
# SOSAFE_TOKEN no está aquí a propósito: se renueva con una llamada (make sosafe-token).
set -euo pipefail
cd "$(dirname "$0")/.."

WRANGLER="${WRANGLER:-bunx wrangler@4.171.0}"

# worker:SECRETO_EN_WORKER=VARIABLE_DE_ENTORNO
# Ojo: LLM_API_KEY no es la misma en todos. argos-agents usa Inkling (LLM_BASE_URL en su
# wrangler.jsonc); argos-mcp y argos-ingest usan Mistral (su valor por defecto).
MAPA=(
  "argos-agents:LLM_API_KEY=INKLING_API_KEY"
  "argos-agents:ELEVENLABS_API_KEY=ELEVENLABS_API_KEY"
  "argos-agents:HACK_API_TOKEN=SEARCH_TOKEN"
  "argos-agents:MODO_DIOS_CLAVE=MODO_DIOS_CLAVE"
  "argos-mcp:LLM_API_KEY=MISTRAL_API_KEY"
  "argos-mcp:TWILIO_ACCOUNT_SID=TWILIO_ACCOUNT_SID"
  "argos-mcp:TWILIO_AUTH_TOKEN=TWILIO_AUTH_TOKEN"
  "argos-mcp:TWILIO_NUMERO=TWILIO_NUMERO"
  "argos-mcp:VOZ_NUMEROS=VOZ_NUMEROS"
  "argos-api:SEARCH_TOKEN=SEARCH_TOKEN"
  "argos-api:TREG_TOKEN=TREG_TOKEN"
  "argos-api:UPLOAD_TOKEN=UPLOAD_TOKEN"
  "argos-ingest:LLM_API_KEY=MISTRAL_API_KEY"
  "argos-ingest:TREG_TOKEN=TREG_TOKEN"
  "argos-sosafe:SOSAFE_ADMIN_TOKEN=SOSAFE_ADMIN_TOKEN"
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
