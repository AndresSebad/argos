SHELL := /bin/bash

WEB := frontend/web
API := backend/orchestrator
LEYSTOP := backend/collectors/leystop
MCP := backend/mcp

.PHONY: help install dev test lint fmt cf-preview cf-login deploy deploy-preview diagrams mcp-dev mcp-db-local mcp-db-remote

help: ## Mostrar comandos disponibles
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

install: ## Instalar dependencias de web y orchestrator
	cd $(WEB) && bun install
	cd $(API) && uv sync
	cd $(LEYSTOP) && uv sync
	cd $(MCP) && bun install

dev: ## Local: Next (:3000) + Granian (:8080)
	@echo "Levantando web (:3000) y orchestrator (:8080)... Ctrl+C para detener."
	@trap 'kill 0' INT TERM EXIT; \
		(cd $(WEB) && bun run dev) & \
		(cd $(API) && uv run poe dev) & \
		wait

test: ## Tests del orchestrator y del recolector
	cd $(API) && uv run poe test
	cd $(LEYSTOP) && uv run poe test

lint: ## Lint de web, orchestrator, recolector y MCP
	cd $(WEB) && bun run lint
	cd $(API) && uv run poe lint
	cd $(LEYSTOP) && uv run poe lint
	cd $(MCP) && bun run build:ui && bun run typecheck

fmt: ## Formatear el orchestrator
	cd $(API) && uv run poe fmt

cf-preview: ## Probar los dos Workers en local (:3000)
	cd $(WEB) && bunx opennextjs-cloudflare build
	@trap 'kill 0' INT TERM EXIT; \
		(cd $(API) && uv run poe cf-dev) & \
		(cd $(WEB) && bunx wrangler dev --port 3000) & \
		wait

cf-login: ## Iniciar sesión en Cloudflare
	cd $(WEB) && bunx wrangler login

deploy: ## Desplegar a producción (MCP, API y luego web)
	cd $(MCP) && bun run deploy --env=""
	cd $(API) && uv run poe deploy --env=""
	cd $(WEB) && bun run deploy --env=""

deploy-preview: ## Desplegar al entorno preview
	cd $(MCP) && bun run deploy --env=preview
	cd $(API) && uv run poe deploy --env=preview
	cd $(WEB) && bun run deploy --env=preview

diagrams: ## Regenerar los diagramas de arquitectura (requiere d2)
	@for f in docs/architecture/[!_]*.d2; do d2 $$f $${f%.d2}.svg; done

mcp-dev: ## MCP en local (:8788) con la base D1 local
	cd $(MCP) && bun run dev

mcp-db-local: ## Carga los datos de Ley STOP en la D1 local
	cd $(LEYSTOP) && uv run leystop build-db && uv run leystop export-d1
	cd $(MCP) && bunx wrangler d1 execute leystop --local --file ../collectors/leystop/data/leystop_d1.sql

mcp-db-remote: ## Carga los datos de Ley STOP en la D1 de Cloudflare (ENV=preview para preview)
	cd $(LEYSTOP) && uv run leystop build-db && uv run leystop export-d1
	cd $(MCP) && bunx wrangler d1 execute $(if $(filter preview,$(ENV)),leystop-preview --env=preview,leystop) --remote --file ../collectors/leystop/data/leystop_d1.sql
