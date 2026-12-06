# hack-mcp

Servidor MCP con los datos semanales de Ley STOP por comuna, para usarlos desde Claude,
ChatGPT o cualquier cliente MCP. Incluye un panel interactivo (MCP App) que el host muestra
dentro del chat.

- **Worker de Cloudflare** (TypeScript), sin estado: `createMcpHandler` de `agents`, sin
  Durable Objects. Transporte Streamable HTTP en `/mcp`.
- **Datos en D1** (`leystop`), cargados desde el recolector (`leystop export-d1`).
- **Panel** en `ui/`, compilado a un solo HTML y servido como `ui://leystop/panel.html`
  (`text/html;profile=mcp-app`). Usa el puente estándar de MCP Apps, no `window.openai`, así
  que el mismo panel sirve en Claude y en ChatGPT.
- **URL para Claude y ChatGPT:** `https://hack-mcp.andres-seba-ai.workers.dev/mcp` (cuenta de
  Cloudflare del equipo). `hack-web` también reenvía `/mcp` (service binding `MCP`), pero
  está detrás de Cloudflare Access y esos clientes no pasan el login; por eso `hack-mcp`
  tiene su propia URL pública en `workers.dev`. `hack-mcp-preview` no tiene URL pública.

## Tools

Todas son de solo lectura (`readOnlyHint: true`) y devuelven `structuredContent` con la fuente.

| Tool | Para qué |
|---|---|
| `catalogo_datos` | Semanas cargadas, regiones con datos y las 21 categorías de delito |
| `buscar_comunas` | Buscar comunas por nombre (sin importar tildes) o región |
| `serie_semanal` | Casos por semana de 1 a 5 comunas, total o de un delito, vs. el año anterior |
| `ranking_comunas` | Comunas de una semana ordenadas por casos o por variación |
| `delitos_comuna` | Desglose de una comuna por delito en una semana |
| `mostrar_panel` | Abre el panel con la serie y el desglose (MCP App) |

Las comunas y los delitos se pueden pasar por nombre o por parte del nombre
("las condes", "sorpresa"). Si el nombre es ambiguo, la tool responde con las opciones.

## Local

```bash
make mcp-db-local   # build-db + export-d1 + carga en la D1 local (Miniflare)
make mcp-dev        # servidor en http://localhost:8788/mcp
```

Con el servidor corriendo:

```bash
cd backend/mcp
bun run smoke       # prueba de humo: initialize, tools, recurso UI y cada tool
bun run host        # host de prueba en http://localhost:5174 que muestra el panel
                    # (?comunas=Maipú,La Florida&tema=oscuro)
```

El host de prueba hace lo mismo que Claude o ChatGPT: llama `mostrar_panel`, lee el recurso
`ui://`, monta el iframe con sandbox y conecta el puente (`AppBridge`). Las llamadas que hace
el panel (cambiar de delito) se reenvían al servidor real.

También se puede probar con el inspector oficial:
`bunx @modelcontextprotocol/inspector` → Streamable HTTP → `http://localhost:8788/mcp`.

## Desplegar

Las bases `leystop` y `leystop-preview` ya existen en la cuenta del equipo (la de
`hack-web`) y sus ids están en `wrangler.jsonc`. Para desplegar:

```bash
export CLOUDFLARE_ACCOUNT_ID=659eb51bdead676dfe2b57714dcec01b   # cuenta del equipo
make mcp-db-remote            # o ENV=preview make mcp-db-remote
cd backend/mcp && bun run deploy                # solo el MCP
bun run smoke https://hack-mcp.andres-seba-ai.workers.dev/mcp
```

`make deploy` despliega MCP, API y web, en ese orden.

`hack-web` necesita que `hack-mcp` exista antes de desplegarse, por eso va primero.

### Demo con URL propia (`env.demo`)

Copia aparte con URL pública en `workers.dev`, para probar sin tocar el despliegue del
equipo. Hoy está en la cuenta de Cloudflare de Ignacio:
`https://hack-mcp-demo.ignaciopalma.workers.dev/mcp`.

```bash
export CLOUDFLARE_ACCOUNT_ID=<cuenta donde está leystop-demo>
bunx wrangler d1 execute leystop-demo --env demo --remote --yes \
  --file ../collectors/leystop/data/leystop_d1.sql      # recargar datos
bun run build:ui && bunx wrangler deploy --env demo      # redesplegar
bun run smoke https://hack-mcp-demo.ignaciopalma.workers.dev/mcp
```

Para otra cuenta: `wrangler d1 create leystop-demo` y cambiar el `database_id` de `env.demo`.

## Conectarlo en Claude y ChatGPT

No hace falta publicarlo en ningún directorio para usarlo:

- **Claude** (web y escritorio): Configuración → Conectores → Agregar conector personalizado
  → `https://hack-mcp.andres-seba-ai.workers.dev/mcp`. En planes Team/Enterprise lo agrega un Owner para la
  organización. El plan Free permite un conector personalizado.
- **ChatGPT**: Plugins → + → *Add custom MCP server* →
  `https://hack-mcp.andres-seba-ai.workers.dev/mcp`. Las
  políticas de la cuenta o del workspace deciden quién puede hacerlo.

No pide autenticación: los datos son públicos y agregados por comuna. Si se agregan datos de
municipios o de otra fuerza, hay que agregar OAuth antes de compartir la URL.

## Datos y límites

- Cada valor es la cantidad de **casos policiales registrados** en una semana (lunes a
  domingo), con la misma semana del año anterior. No incluye lo que no se denuncia.
- El nivel más fino es **comuna × semana**: no hay sector, calle ni hora.
- Solo se exportan conteos semanales. Las ventanas de 28 días y año a la fecha se solapan y
  un agente que las sume cuenta lo mismo varias veces; `umbral` no se exporta porque no está
  documentado.
- Qué semanas y comunas hay depende de lo que haya bajado el recolector; `catalogo_datos` lo
  dice.
