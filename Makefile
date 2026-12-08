SHELL := /bin/bash

WEB := frontend/web
API := backend/orchestrator
LEYSTOP := backend/collectors/leystop
MCP := backend/mcp
AGENTS := backend/agents
INGEST := backend/ingest
SOSAFE := backend/collectors/sosafe/worker
VOZ := backend/voz
# La cuenta de Cloudflare sale del entorno (en CI, del secreto CLOUDFLARE_ACCOUNT_ID). En local,
# si el login de wrangler tiene varias cuentas: export CLOUDFLARE_ACCOUNT_ID=<id> antes de make.
export CLOUDFLARE_ACCOUNT_ID

.PHONY: help install dev test lint fmt cf-preview cf-login infra migrate secretos deploy diagrams \
	mcp-dev mcp-db-local mcp-db-remote \
	agents-dev agents-db-local agents-test agents-e2e agents-deploy \
	ingest-sync-sources ingest-dev ingest-test ingest-cf-dev ingest-run ingest-deploy leystop-sync \
	sosafe-dev sosafe-test sosafe-db-local sosafe-token sosafe-deploy sosafe-run sosafe-estado sosafe-parar sosafe-reanudar sosafe-reset-grilla

help: ## Mostrar comandos disponibles
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

install: ## Instalar dependencias de web, orchestrator, recolector, MCP, agentes, voz e ingest
	cd $(WEB) && bun install
	cd $(API) && uv sync
	cd $(LEYSTOP) && uv sync
	cd $(MCP) && bun install
	cd $(AGENTS) && bun install
	cd $(VOZ) && bun install
	cd $(INGEST) && uv sync
	cd $(SOSAFE) && bun install

dev: ## Local: Next (:3000) + Granian (:8080)
	@echo "Levantando web (:3000) y orchestrator (:8080)... Ctrl+C para detener."
	@trap 'kill 0' INT TERM EXIT; \
		(cd $(WEB) && bun run dev) & \
		(cd $(API) && uv run poe dev) & \
		wait

test: ingest-sync-sources ## Tests del orchestrator, recolector, agentes, MCP, voz, ingest y sosafe
	cd $(API) && uv run poe test
	cd $(LEYSTOP) && uv run poe test
	cd $(AGENTS) && bun run test
	cd $(MCP) && bun run build:ui && bun test
	cd $(VOZ) && bun run test
	cd $(INGEST) && uv run poe test
	cd $(SOSAFE) && bun run test

lint: ## Lint de web, orchestrator, recolector, MCP, agentes, voz e ingest
	cd $(WEB) && bun run lint
	cd $(API) && uv run poe lint
	cd $(LEYSTOP) && uv run poe lint
	cd $(MCP) && bun run build:ui && bun run typecheck
	cd $(AGENTS) && bun run typecheck
	cd $(VOZ) && bun run typecheck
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

# Un solo entorno: producción, desde main y por CI (.github/workflows/deploy.yml). Estos targets
# son los mismos pasos que corre CI, por si hay que hacerlo desde un computador.

infra: ## Crear lo que wrangler deploy no crea (R2, retención, colas, config de ingest). Idempotente
	infra/bootstrap.sh

# Cada dueño versiona sus tablas en su carpeta migrations/, con su propia tabla de control.
# Las tablas de Carabineros no: las reemplaza entera la carga (make leystop-sync).
migrate: ## Migraciones D1: argos (agents, ingest, voz) y sosafe
	cd $(AGENTS) && bunx wrangler d1 migrations apply argos --remote
	cd $(INGEST) && bunx wrangler@4.171.0 d1 migrations apply argos --remote
	cd $(VOZ) && bunx wrangler d1 migrations apply argos --remote
	cd $(SOSAFE) && bunx wrangler d1 migrations apply sosafe --remote

secretos: ## Subir los secretos que estén en el entorno (ver infra/secretos.sh)
	infra/secretos.sh

# Orden por los service bindings: cada Worker después de aquellos a los que llama.
deploy: ingest-sync-sources ## Desplegar todo a producción (API, agentes, voz, MCP, web, ingest y SoSafe)
	cd $(API) && uv run poe deploy
	cd $(AGENTS) && bun run deploy
	cd $(VOZ) && bun run deploy
	cd $(MCP) && bun run deploy
	cd $(WEB) && bun run deploy
	cd $(INGEST) && uv run poe deploy
	cd $(SOSAFE) && bun run deploy

diagrams: ## Regenerar los diagramas de arquitectura (requiere d2)
	@for f in docs/architecture/[!_]*.d2; do d2 $$f $${f%.d2}.svg; done

mcp-dev: ## MCP en local (:8788) con la base D1 local
	cd $(MCP) && bun run dev

mcp-db-local: ## Carga los datos de Carabineros en la D1 local
	cd $(LEYSTOP) && uv run leystop build-db && uv run leystop export-d1
	cd $(MCP) && bunx wrangler d1 execute argos --local --file ../collectors/leystop/data/leystop_d1.sql

mcp-db-remote: ## Carga los datos de Carabineros en la D1 `argos` de Cloudflare
	cd $(LEYSTOP) && uv run leystop build-db && uv run leystop export-d1
	cd $(MCP) && bunx wrangler d1 execute argos --remote --yes --file ../collectors/leystop/data/leystop_d1.sql

# --- Agentes (backend/agents, Worker argos-agents) ---

agents-dev: ## argos-agents en local (:8790), modo replay sin red
	cd $(AGENTS) && bun run dev

agents-db-local: ## Migraciones D1 de argos-agents en local
	cd $(AGENTS) && bun run db:local

agents-test: ## Typecheck y tests de argos-agents
	cd $(AGENTS) && bun run typecheck && bun run test

agents-e2e: ## Prueba de punta a punta (con agents-dev corriendo)
	cd $(AGENTS) && bun run e2e

agents-deploy: ## Desplegar argos-agents (antes que el MCP)
	cd $(AGENTS) && bun run deploy

# --- Reportes ciudadanos de SoSafe (backend/collectors/sosafe/worker, Worker argos-sosafe) ---
# La D1 `sosafe`, el bucket y su retención los crea `make infra`. El token se renueva a mano: ver README.

sosafe-dev: ## argos-sosafe en local (:8792), con `.dev.vars`
	cd $(SOSAFE) && bun run dev

sosafe-test: ## Typecheck y tests de argos-sosafe
	cd $(SOSAFE) && bun run typecheck && bun run test

sosafe-db-local: ## Migraciones de la D1 local de argos-sosafe
	cd $(SOSAFE) && bun run db:local

sosafe-token: ## Renovar SOSAFE_TOKEN y subirlo a argos-sosafe (llamada + 4 dígitos)
	cd $(SOSAFE) && bun scripts/login.ts --subir

sosafe-deploy: ## Desplegar argos-sosafe
	cd $(SOSAFE) && bun run deploy

# `SOSAFE_URL` es https://argos-sosafe.<subdominio>.workers.dev

sosafe-run: ## Hacer una pasada de recolección (no hay cron: nada corre solo) (SOSAFE_URL=...)
	curl -sS -X POST -H "authorization: Bearer $$SOSAFE_ADMIN_TOKEN" "$${SOSAFE_URL:?falta SOSAFE_URL}/api/run" -d '{}'

sosafe-parar: ## Frenar la recolección sin borrar nada (SOSAFE_URL=...)
	curl -sS -X POST -H "authorization: Bearer $$SOSAFE_ADMIN_TOKEN" "$${SOSAFE_URL:?falta SOSAFE_URL}/api/parar" -d '{}'

sosafe-reanudar: ## Volver a recolectar (SOSAFE_URL=...)
	curl -sS -X POST -H "authorization: Bearer $$SOSAFE_ADMIN_TOKEN" "$${SOSAFE_URL:?falta SOSAFE_URL}/api/reanudar" -d '{}'

sosafe-estado: ## Estado del recolector y salud (SOSAFE_URL=...)
	@curl -sS -H "authorization: Bearer $$SOSAFE_ADMIN_TOKEN" "$${SOSAFE_URL:?falta SOSAFE_URL}/api/estado"
	@echo
	@curl -sS -o /dev/null -w "health: %{http_code}\n" -H "authorization: Bearer $$SOSAFE_ADMIN_TOKEN" "$${SOSAFE_URL:?falta SOSAFE_URL}/api/health"

sosafe-reset-grilla: ## Borrar la grilla para que se siembre con el BBOX actual
	cd $(SOSAFE) && bunx wrangler d1 execute sosafe --remote --command "DELETE FROM ingest_celdas"

# --- Servicio de ingesta (backend/ingest) ---

ingest-sync-sources: ## Copia las fuentes del orchestrator al servicio de ingesta
	cd $(INGEST) && uv run poe sync-sources

ingest-dev: ingest-sync-sources ## Ingest local con Granian (:8081), datos en .local-data/
	cd $(INGEST) && uv run poe dev

ingest-test: ingest-sync-sources ## Tests del servicio de ingesta
	cd $(INGEST) && uv run poe test
	cd $(SOSAFE) && bun run test

ingest-cf-dev: ingest-sync-sources ## Worker argos-ingest en local con Wrangler (:8788)
	cd $(INGEST) && uv run poe cf-dev

ingest-run: ## Correr la ingesta una vez (no hay cron: nada corre solo)
	cd $(INGEST) && bunx wrangler workflows trigger argos-ingest-fuentes '{"trigger": "manual"}'

ingest-deploy: ingest-sync-sources ## Desplegar argos-ingest
	cd $(INGEST) && uv run poe deploy

# --- Datos de Carabineros desde este computador (Carabineros no responde a Cloudflare: HTTP 522) ---

leystop-sync: ## Baja las últimas semanas de la RM y las carga en la D1 `argos` (ULTIMAS=4)
	cd $(LEYSTOP) && uv run leystop --perfil propio update --region 13 --niveles COMUNA \
		--ultimas $(or $(ULTIMAS),4)
	cd $(LEYSTOP) && uv run leystop build-db && uv run leystop export-d1
	cd $(MCP) && bunx wrangler d1 execute argos --remote --yes --file ../collectors/leystop/data/leystop_d1.sql
