SHELL := /bin/bash

WEB := frontend/web
API := backend/orchestrator
LEYSTOP := backend/collectors/leystop
MCP := backend/mcp
AGENTS := backend/agents
INGEST := backend/ingest
SOSAFE := backend/collectors/sosafe/worker
# Cuenta de la hackathon (hay tres en el login de wrangler).
SOSAFE_CUENTA ?= 659eb51bdead676dfe2b57714dcec01b

.PHONY: help install dev test lint fmt cf-preview cf-login deploy deploy-preview diagrams \
	mcp-dev mcp-db-local mcp-db-remote \
	agents-dev agents-db-local agents-test agents-e2e agents-deploy agents-deploy-preview \
	ingest-sync-sources ingest-dev ingest-test ingest-cf-dev ingest-deploy ingest-deploy-preview \
	ingest-infra ingest-seed ingest-stream-reset leystop-sync leystop-infra leystop-deploy leystop-deploy-preview leystop-run \
	sosafe-dev sosafe-test sosafe-db-local sosafe-token sosafe-infra sosafe-migrate sosafe-deploy sosafe-deploy-preview sosafe-run sosafe-estado sosafe-parar sosafe-reanudar sosafe-reset-grilla

help: ## Mostrar comandos disponibles
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

install: ## Instalar dependencias de web, orchestrator, recolector, MCP, agentes e ingest
	cd $(WEB) && bun install
	cd $(API) && uv sync
	cd $(LEYSTOP) && uv sync
	cd $(MCP) && bun install
	cd $(AGENTS) && bun install
	cd $(INGEST) && uv sync
	cd $(SOSAFE) && bun install

dev: ## Local: Next (:3000) + Granian (:8080)
	@echo "Levantando web (:3000) y orchestrator (:8080)... Ctrl+C para detener."
	@trap 'kill 0' INT TERM EXIT; \
		(cd $(WEB) && bun run dev) & \
		(cd $(API) && uv run poe dev) & \
		wait

test: ingest-sync-sources ## Tests del orchestrator, recolector, agentes e ingest
	cd $(API) && uv run poe test
	cd $(LEYSTOP) && uv run poe test
	cd $(AGENTS) && bun run test
	cd $(INGEST) && uv run poe test
	cd $(SOSAFE) && bun run test

lint: ## Lint de web, orchestrator, recolector, MCP, agentes e ingest
	cd $(WEB) && bun run lint
	cd $(API) && uv run poe lint
	cd $(LEYSTOP) && uv run poe lint
	cd $(MCP) && bun run build:ui && bun run typecheck
	cd $(AGENTS) && bun run typecheck
	cd $(INGEST) && uv run poe lint
	cd $(SOSAFE) && bun run typecheck

fmt: ## Formatear orchestrator e ingest
	cd $(API) && uv run poe fmt
	cd $(INGEST) && uv run poe fmt

cf-preview: ## Probar los dos Workers en local (:3000)
	cd $(WEB) && bunx opennextjs-cloudflare build
	@trap 'kill 0' INT TERM EXIT; \
		(cd $(API) && uv run poe cf-dev) & \
		(cd $(WEB) && bunx wrangler dev --port 3000) & \
		wait

cf-login: ## Iniciar sesión en Cloudflare
	cd $(WEB) && bunx wrangler login

deploy: ## Desplegar a producción (agentes, MCP, API y luego web)
	cd $(AGENTS) && bun run deploy --env=""
	cd $(MCP) && bun run deploy --env=""
	cd $(API) && uv run poe deploy --env=""
	cd $(WEB) && bun run deploy --env=""

deploy-preview: ## Desplegar al entorno preview (agentes antes que MCP)
	cd $(AGENTS) && bun run deploy --env=preview
	cd $(MCP) && bun run deploy --env=preview
	cd $(API) && uv run poe deploy --env=preview
	cd $(WEB) && bun run deploy --env=preview

diagrams: ## Regenerar los diagramas de arquitectura (requiere d2)
	@for f in docs/architecture/[!_]*.d2; do d2 $$f $${f%.d2}.svg; done

mcp-dev: ## MCP en local (:8788) con la base D1 local
	cd $(MCP) && bun run dev

mcp-db-local: ## Carga los datos de Carabineros en la D1 local
	cd $(LEYSTOP) && uv run leystop build-db && uv run leystop export-d1
	cd $(MCP) && bunx wrangler d1 execute leystop --local --file ../collectors/leystop/data/leystop_d1.sql

mcp-db-remote: ## Carga los datos de Carabineros en la D1 de Cloudflare (ENV=preview para preview)
	cd $(LEYSTOP) && uv run leystop build-db && uv run leystop export-d1
	cd $(MCP) && bunx wrangler d1 execute $(if $(filter preview,$(ENV)),leystop-preview --env=preview,leystop) --remote --file ../collectors/leystop/data/leystop_d1.sql

# --- Agentes (backend/agents, Worker hack-agents) ---

agents-dev: ## hack-agents en local (:8790), modo replay sin red
	cd $(AGENTS) && bun run dev

agents-db-local: ## Migraciones D1 de hack-agents en local
	cd $(AGENTS) && bun run db:local

agents-test: ## Typecheck y tests de hack-agents
	cd $(AGENTS) && bun run typecheck && bun run test

agents-e2e: ## Prueba de punta a punta (con agents-dev corriendo)
	cd $(AGENTS) && bun run e2e

agents-deploy: ## Desplegar hack-agents a producción (antes que el MCP)
	cd $(AGENTS) && bun run deploy --env=""

agents-deploy-preview: ## Desplegar hack-agents a preview
	cd $(AGENTS) && bun run deploy --env=preview

# --- Reportes ciudadanos de SoSafe (backend/collectors/sosafe/worker) ---
# La D1 `sosafe` y sus tablas ya existen. El bucket y su retención se crean una vez con
# `make sosafe-infra`. El token se renueva a mano: ver README.

sosafe-dev: ## hack-sosafe en local (:8792), con `.dev.vars`
	cd $(SOSAFE) && bun run dev

sosafe-test: ## Typecheck y tests de hack-sosafe
	cd $(SOSAFE) && bun run typecheck && bun run test

sosafe-db-local: ## Migraciones de la D1 local de hack-sosafe
	cd $(SOSAFE) && bun run db:local

sosafe-token: ## Renovar SOSAFE_TOKEN (llamada + 4 dígitos; ENV=preview|production)
	cd $(SOSAFE) && bun scripts/login.ts --subir $(or $(ENV),preview)

sosafe-infra: ## Crear los buckets R2 y su retención de 7 días
	cd $(SOSAFE) && CLOUDFLARE_ACCOUNT_ID=$(SOSAFE_CUENTA) bunx wrangler@4.171.0 r2 bucket create hack-sosafe || true
	cd $(SOSAFE) && CLOUDFLARE_ACCOUNT_ID=$(SOSAFE_CUENTA) bunx wrangler@4.171.0 r2 bucket create hack-sosafe-preview || true
	cd $(SOSAFE) && CLOUDFLARE_ACCOUNT_ID=$(SOSAFE_CUENTA) bunx wrangler@4.171.0 r2 bucket lifecycle add hack-sosafe crudos crudos/ --expire-days 7 || true
	cd $(SOSAFE) && CLOUDFLARE_ACCOUNT_ID=$(SOSAFE_CUENTA) bunx wrangler@4.171.0 r2 bucket lifecycle add hack-sosafe-preview crudos crudos/ --expire-days 7 || true

sosafe-migrate: ## Aplicar migraciones D1 (ENV=preview|production)
	cd $(SOSAFE) && CLOUDFLARE_ACCOUNT_ID=$(SOSAFE_CUENTA) bunx wrangler@4.171.0 d1 migrations apply sosafe --remote \
		$(if $(filter production,$(ENV)),,--env preview)

sosafe-deploy: ## Desplegar hack-sosafe a producción
	cd $(SOSAFE) && CLOUDFLARE_ACCOUNT_ID=$(SOSAFE_CUENTA) bun run deploy

sosafe-deploy-preview: ## Desplegar hack-sosafe a preview
	cd $(SOSAFE) && CLOUDFLARE_ACCOUNT_ID=$(SOSAFE_CUENTA) bun run deploy:preview

# `SOSAFE_URL` es el del entorno: https://hack-sosafe-preview.<subdominio>.workers.dev
# (preview) o https://hack-sosafe.<subdominio>.workers.dev (producción).

sosafe-run: ## Adelantar una pasada (SOSAFE_URL=...)
	curl -sS -X POST -H "authorization: Bearer $$SOSAFE_ADMIN_TOKEN" "$${SOSAFE_URL:?falta SOSAFE_URL}/api/run" -d '{}'

sosafe-parar: ## Frenar la recolección sin borrar nada (SOSAFE_URL=...)
	curl -sS -X POST -H "authorization: Bearer $$SOSAFE_ADMIN_TOKEN" "$${SOSAFE_URL:?falta SOSAFE_URL}/api/parar" -d '{}'

sosafe-reanudar: ## Volver a recolectar (SOSAFE_URL=...)
	curl -sS -X POST -H "authorization: Bearer $$SOSAFE_ADMIN_TOKEN" "$${SOSAFE_URL:?falta SOSAFE_URL}/api/reanudar" -d '{}'

sosafe-estado: ## Estado del recolector y salud (SOSAFE_URL=...)
	@curl -sS -H "authorization: Bearer $$SOSAFE_ADMIN_TOKEN" "$${SOSAFE_URL:?falta SOSAFE_URL}/api/estado"
	@echo
	@curl -sS -o /dev/null -w "health: %{http_code}\n" -H "authorization: Bearer $$SOSAFE_ADMIN_TOKEN" "$${SOSAFE_URL:?falta SOSAFE_URL}/api/health"

sosafe-reset-grilla: ## Borrar la grilla para que se siembre con el BBOX actual (ENV=preview|production)
	cd $(SOSAFE) && CLOUDFLARE_ACCOUNT_ID=$(SOSAFE_CUENTA) bunx wrangler@4.171.0 d1 execute sosafe --remote \
		$(if $(filter production,$(ENV)),,--env preview) --command "DELETE FROM ingest_celdas"

# --- Servicio de ingesta (backend/ingest) ---

ingest-sync-sources: ## Copia las fuentes del orchestrator al servicio de ingesta
	cd $(INGEST) && uv run poe sync-sources

ingest-dev: ingest-sync-sources ## Ingest local con Granian (:8081), datos en .local-data/
	cd $(INGEST) && uv run poe dev

ingest-test: ingest-sync-sources ## Tests del servicio de ingesta
	cd $(INGEST) && uv run poe test
	cd $(SOSAFE) && bun run test

ingest-cf-dev: ingest-sync-sources ## Worker hack-ingest en local con Wrangler (:8788)
	cd $(INGEST) && uv run poe cf-dev

ingest-deploy: ingest-sync-sources ## Desplegar hack-ingest a producción
	cd $(INGEST) && uv run poe deploy --env=""

ingest-deploy-preview: ingest-sync-sources ## Desplegar hack-ingest a preview
	cd $(INGEST) && uv run poe deploy --env=preview

ingest-infra: ## Crear bucket, catálogo y pipeline (ENV=production|preview)
	$(INGEST)/infra/setup.sh $(or $(ENV),production)

ingest-seed: ## Subir la config inicial al bucket R2 (BUCKET=hack-ingest|hack-ingest-preview)
	cd $(INGEST) && bunx wrangler@4.171.0 r2 object put \
		"$(or $(BUCKET),hack-ingest)/config/search_config.json" \
		--file seed/search_config.json --content-type application/json --remote

ingest-stream-reset: ## Rehace el stream de incidents con el esquema actual (ENV=preview|production)
	$(INGEST)/infra/reset-stream.sh $(or $(ENV),preview)

# --- Datos de Carabineros desde este computador (Carabineros no responde a Cloudflare) ---

leystop-sync: ## Baja las últimas semanas de la RM y las carga en la D1 del MCP (ENV=preview|production, ULTIMAS=4)
	cd $(LEYSTOP) && uv run leystop --perfil propio update --region 13 --niveles COMUNA \
		--ultimas $(or $(ULTIMAS),4)
	cd $(LEYSTOP) && uv run leystop build-db && uv run leystop export-d1
	cd $(MCP) && bunx wrangler d1 execute \
		$(if $(filter production,$(ENV)),leystop,leystop-preview --env=preview) \
		--remote --yes --file ../collectors/leystop/data/leystop_d1.sql

# --- Recolector de Carabineros en Cloudflare (leystop-infra solo crea preview) ---

leystop-infra: ## Crear stream, sink y pipeline de Carabineros (interactivo)
	@echo "Bucket hack-ingest-preview, tabla default.leystop, esquema infra/leystop.schema.json"
	cd $(LEYSTOP) && bunx wrangler@4.171.0 basin pipelines setup --name leystop_preview

leystop-deploy: ## Desplegar hack-leystop a producción
	cd $(LEYSTOP) && uv run poe deploy --env=""

leystop-deploy-preview: ## Desplegar hack-leystop a preview
	cd $(LEYSTOP) && uv run poe deploy --env=preview

leystop-run: ## Lanzar el Workflow (PARAMS='{}' para toda la RM)
	cd $(LEYSTOP) && bunx wrangler@4.171.0 workflows trigger leystop-workflow-preview \
		'$(or $(PARAMS),{"max_unidades": 3})'
