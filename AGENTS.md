# AGENTS.md

Guía para agentes (y personas) que trabajan en este repo. Léela antes de tocar código.

## Qué estamos construyendo

**Argos** es un producto para que **todas las fuerzas de seguridad de una ciudad trabajen como una sola**
(Carabineros, PDI, Seguridad Ciudadana de cada comuna), **antes y durante** el delito. El
después (investigación, causas judiciales) queda fuera.

El detalle está en [docs/product/](docs/product/README.md). Lo esencial:

- **Problemas:** recursos repartidos por cantidad de denuncias y no por gravedad (P1), cero
  coordinación durante un incidente que cruza el límite comunal (P2) e información incompleta:
  la cifra negra no la ve nadie (P3).
- **Usuarios:** el director de seguridad municipal (antes) y el operador de la central de
  monitoreo (durante). Los ciudadanos son fuente de datos, no usuarios.
- **Un motor, dos modos** ([11-motor.md](docs/product/11-motor.md)): un núcleo común
  (fuentes → consolidar → clasificar → hechos) que alimenta **Prevención** (mapa de daño
  esperado + plan de despliegue por turno) y **Durante** (agente que extrae, propone y avisa).

## Agent-first: el producto se usa desde ChatGPT y Claude

La interfaz principal **no es una web propia**: es un **servidor MCP** que el usuario conecta
en Claude o ChatGPT como conector personalizado. El chat es la UI; nuestras tools y paneles
son el producto.

Implicaciones al diseñar cualquier funcionalidad:

1. **Primero la tool, después la pantalla.** Toda capacidad nueva se expone como tool MCP en
   [backend/mcp/](backend/mcp/README.md). La web (`frontend/web`) es secundaria.
2. **Tools pensadas para un LLM:**
   - Nombres y descripciones claras en español, que digan cuándo usarla y qué no hace.
   - Entradas tolerantes: nombres parciales y sin tildes ("las condes"); si hay ambigüedad,
     devolver las opciones en vez de fallar.
   - Salidas con `structuredContent`, siempre con **fuente y período** para que el modelo pueda
     citarlas ("Carabineros, semana 48/2026").
   - Declarar los límites de los datos (granularidad, qué no incluyen) para que el agente no
     invente ni sume ventanas que se solapan.
   - Marcar `readOnlyHint: true` en las que solo leen.
3. **Paneles como MCP Apps**, no `window.openai`: un solo HTML (`ui://...`, perfil
   `mcp-app`) que funciona igual en Claude y en ChatGPT. Ver `ui/` en el MCP.
4. **El sistema coordina solo; la persona supervisa y puede intervenir** (D32). Despachar y
   cortar una ruta se ejecutan solos tras una ventana de veto corta (configurable); en ella el
   operador puede frenar o cambiar la acción. Cerrar el incidente sigue siendo del operador.
   Todo queda en la bitácora con quién o qué lo decidió.
5. **Probar como lo haría el host:** `bun run smoke` y `bun run host` en `backend/mcp`
   antes de dar algo por terminado.

## Mapa del repo

| Ruta | Qué es |
|---|---|
| [backend/mcp/](backend/mcp/README.md) | Servidor MCP + panel (Worker TS, D1). **La puerta de entrada del producto** |
| [backend/voz/](backend/voz/README.md) | `argos-voz`: la puerta de voz. Twilio llama aquí; registra el crimen de la llamada y lo pasa al mundo vivo. El MCP solo lee las llamadas |
| [backend/agents/](backend/agents/README.md) | Orquestador `argos-agents`: agentes (DOs), playbooks (Workflows), Queue y replay. El MCP lo llama por service binding |
| [backend/shared/](backend/shared/README.md) | Código puro común (no se despliega): motor táctico, escenario de la demo, contrato de la voz, `normalizar`, gravedad D11 y el login (`auth/`). Lo importan mcp, agents, voz y la web |
| [backend/collectors/leystop/](backend/collectors/leystop/README.md) | Recolector de los datos de Carabineros (portal Ley STOP, Python) que exporta a D1 |
| [backend/collectors/sosafe/worker/](backend/collectors/sosafe/worker/README.md) | Recolector `argos-sosafe` de reportes ciudadanos de SoSafe: quadtree y prueba de hueco, a mano, que escriben en la D1 `sosafe`, que leen el MCP y la web |
| [backend/ingest/](backend/ingest/README.md) | Job `argos-ingest` (Workflow Python): prensa y redes → hechos con comuna y gravedad, en D1. Ahí viven las fuentes de datos (`src/app/sources/`) |
| [frontend/web/](frontend/web/README.md) | Next.js 16: la sala común, con login y administración de usuarios. Tiene su propio `AGENTS.md` |
| [docs/product/](docs/product/README.md) | Definición de producto y decisiones abiertas |
| [Issues](https://github.com/AndresSebad/hack-infra-future-26/issues/13) | Tareas en GitHub Issues: la épica #13 agrupa las de la fase Durante |
| `docs/architecture/` | Diagramas D2 (`make diagrams`) |

Todo se despliega en **Cloudflare Workers**. Comandos en el [Makefile](Makefile)
(`make help`): `make install`, `make test`, `make lint`, `make mcp-dev`, `make mcp-db-local`.

## Reglas

- **Fuentes de datos:** una por archivo en `backend/ingest/src/app/sources/`, con el
  contrato `SourceInput` / `SourceOutput` de `base.py`. No cambies `base.py` sin acordarlo con
  el equipo. `occurred_at` es la fecha del hecho, no la de publicación.
- **Tests con fixtures** de respuestas reales (como `backend/ingest/tests/fixtures/treg/`), para que corran
  sin conexión.
- **La demo es en vivo** (D22, D29): el mundo vivo corre siempre y el crimen entra por una
  llamada real. No se arma un guion maqueteado. El replay (`iniciar_replay`) es solo el
  respaldo para casos extremos (se cae la llamada o la red), ver
  [05-flujo-demo.md](docs/product/05-flujo-demo.md#plan-b).
- **Privacidad (Ley 21.719)** ([07](docs/product/07-legal-y-privacidad.md)): el foco es
  territorial. Nada de reconocimiento facial ni perfiles de personas. No mostrar RUT,
  teléfonos ni nombres de privados. Cada dato muestra su fuente.
- **Datos de la demo:** lo que se puede conseguir (público) va real y con fuente. Solo se inventa
  lo que únicamente tendría la municipalidad, verosímil y coherente con lo público
  ([05](docs/product/05-flujo-demo.md)). **Nada de lo que muestra el MCP ni el dashboard web dice
  "simulado"** (D33; instrucciones, tools, respuestas ni paneles): `limpiarSalida`
  (`backend/mcp/src/salida.ts`) limpia cada respuesta del MCP y `bun run smoke` falla si
  alguna lo dice. Los avisos a otras centrales igual no se envían a nadie real.
- **Auth:** la web y el MCP piden login con Google; la cuenta la habilita un admin (tabla
  `usuarios`, código común en `backend/shared/auth/`). Ningún Worker nuevo queda público sin su
  propia llave. En local, `MCP_SIN_LOGIN=1` en `backend/mcp/.dev.vars` (solo vale en localhost).
- **Decisiones abiertas:** lo marcado **[POR DEFINIR]** está en
  [08-decisiones-abiertas.md](docs/product/08-decisiones-abiertas.md). No lo resuelvas por tu
  cuenta en el código; pregunta o deja la opción configurable.
- **Mapas:** Mapbox siempre en estilo **monocromo** (Standard con `theme: "monochrome"`, ver
  `backend/mcp/ui/lib/estilo.ts`). El color queda solo para nuestros datos.
- **Idioma:** documentación, nombres de tools y textos para el usuario en español.
