#!/usr/bin/env bash
# Protege un Worker con Cloudflare Access: solo entran los miembros de la cuenta de Cloudflare.
# Es lo mismo que activar "Cloudflare Access" en el workers.dev del Worker desde el panel.
# Idempotente. Va después del deploy del Worker (Access necesita su id).
#   Uso: infra/acceso.sh argos-web
# El token necesita "Access: Apps and Policies Write" además de los permisos de Workers.
set -euo pipefail

WORKER="${1:?uso: infra/acceso.sh <worker>}"
: "${CLOUDFLARE_API_TOKEN:?falta CLOUDFLARE_API_TOKEN}"
: "${CLOUDFLARE_ACCOUNT_ID:?falta CLOUDFLARE_ACCOUNT_ID}"
API="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID"
POLITICA="Cloudflare account members"

cf() { # cf METODO RUTA [JSON]
  local r
  r=$(curl -sS -X "$1" "$API$2" -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
        -H "Content-Type: application/json" ${3:+--data "$3"})
  if [[ "$(jq -r '.success' <<<"$r")" != "true" ]]; then
    echo "::error::$1 $2: $(jq -c '.errors' <<<"$r")" >&2; return 1
  fi
  jq -c '.result' <<<"$r"
}

tag=$(cf GET "/workers/scripts" | jq -r --arg w "$WORKER" '.[] | select(.id == $w) | .tag')
[[ -n "$tag" ]] || { echo "::error::no existe el Worker $WORKER (¿se desplegó?)"; exit 1; }

if cf GET "/access/apps" | jq -e --arg t "$tag" 'any(.[]; any(.destinations[]?; .type == "worker" and .worker_id == $t))' >/dev/null; then
  echo "  ya protegido: $WORKER"; exit 0
fi

# El login de Access usa la identidad de Cloudflare (la cuenta lo trae al activar Zero Trust).
idp=$(cf GET "/access/identity_providers" | jq -r 'first(.[] | select(.type == "cloudflare") | .id) // empty')
[[ -n "$idp" ]] || { echo "::error::la cuenta no tiene el proveedor de identidad de Cloudflare: activar Zero Trust una vez en el panel"; exit 1; }

politica=$(cf GET "/access/policies" | jq -r --arg n "$POLITICA" 'first(.[] | select(.name == $n) | .id) // empty')
if [[ -z "$politica" ]]; then
  politica=$(cf POST "/access/policies" "$(jq -nc --arg n "$POLITICA" --arg a "$CLOUDFLARE_ACCOUNT_ID" \
    '{name: $n, decision: "allow", include: [{cloudflare_account_member: {account_id: $a}}]}')" | jq -r '.id')
  echo "  política creada: $POLITICA"
fi

cf POST "/access/apps" "$(jq -nc --arg w "$WORKER" --arg t "$tag" --arg i "$idp" --arg p "$politica" '{
  name: "\($w) - Cloudflare Workers", type: "self_hosted",
  destinations: [{type: "worker", worker_id: $t}],
  allowed_idps: [$i], app_launcher_visible: true, session_duration: "24h",
  http_only_cookie_attribute: true, policies: [{id: $p, precedence: 1}]
}')" >/dev/null
echo "  protegido: $WORKER (solo miembros de la cuenta)"
