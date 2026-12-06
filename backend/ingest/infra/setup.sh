#!/usr/bin/env bash
# Crea los recursos de Cloudflare de hack-ingest. Requiere Workers Paid y `wrangler login`.
# Uso: infra/setup.sh [production|preview]
set -euo pipefail
cd "$(dirname "$0")/.."

ENV="${1:-production}"
SUFFIX=""
[ "$ENV" = "preview" ] && SUFFIX="-preview"
BUCKET="hack-ingest${SUFFIX}"
WRANGLER="bunx wrangler@4.171.0"

echo "== Bucket R2: $BUCKET"
$WRANGLER r2 bucket create "$BUCKET" || echo "(no se creó: falló o ya existe)"

echo "== Retención por prefijo"
$WRANGLER r2 bucket lifecycle add "$BUCKET" raw raw/ --expire-days 90 --force || true
$WRANGLER r2 bucket lifecycle add "$BUCKET" runs runs/ --expire-days 30 --force || true
$WRANGLER r2 bucket lifecycle add "$BUCKET" unmatched unmatched/ --expire-days 30 --force || true

echo "== Catálogo de Basin sobre el bucket"
$WRANGLER basin catalog enable "$BUCKET" || echo "(revisa el comando en la doc de Basin Catalog)"

echo "== Stream, sink y pipeline (interactivo)"
echo "   Esquema:  infra/incidents.schema.json"
echo "   Sink:     Data Catalog (Iceberg), bucket $BUCKET, namespace ingest, tabla incidents"
echo "   SQL:      infra/incidents.pipeline.sql"
$WRANGLER basin pipelines setup --name "incidents${SUFFIX//-/_}"

echo
echo "Copia el id del stream en wrangler.jsonc (pipelines[].stream) y luego:"
echo "  $WRANGLER secret put INGEST_ADMIN_TOKEN --name hack-ingest${SUFFIX}"
echo "  $WRANGLER secret put BASIN_SQL_TOKEN --name hack-ingest${SUFFIX}"
echo "  $WRANGLER secret put BASIN_SQL_ACCOUNT_ID --name hack-ingest${SUFFIX}"
echo "Y sube la config inicial: make ingest-seed BUCKET=$BUCKET"
