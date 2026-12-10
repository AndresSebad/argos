<p align="center">
  <img src="docs/assets/argos-banner.svg" alt="Argos: todas las fuerzas de seguridad de una ciudad, trabajando como una sola" width="100%">
</p>

<p align="center">
  <a href="https://argossecurity.app"><b>Plataforma</b></a> ·
  <a href="docs/product/README.md"><b>Producto</b></a> ·
  <a href="docs/product/05-flujo-demo.md"><b>Demo</b></a> ·
  <a href="backend/mcp/README.md"><b>Servidor MCP</b></a> ·
  <a href="docs/pitch.md"><b>Pitch</b></a> ·
  <a href="AGENTS.md"><b>Guía para agentes</b></a>
</p>

<p align="center">
  <img alt="MCP" src="https://img.shields.io/badge/MCP-Claude%20%C2%B7%20ChatGPT-111111">
  <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers%20%C2%B7%20D1%20%C2%B7%20Durable%20Objects-F38020?logo=cloudflare&logoColor=white">
  <img alt="Twilio" src="https://img.shields.io/badge/Twilio-voz%20%C2%B7%20WhatsApp-F22F46?logo=twilio&logoColor=white">
  <img alt="Mistral" src="https://img.shields.io/badge/Mistral-extracci%C3%B3n%20%C2%B7%20Voxtral-FA520F">
  <img alt="Mapbox" src="https://img.shields.io/badge/Mapbox-mapas%203D-000000?logo=mapbox&logoColor=white">
</p>

---

**Argos** hace que Carabineros, la PDI y la Seguridad Ciudadana de cada comuna trabajen como una
sola fuerza, **antes** del delito (dónde poner a cada persona del turno) y **durante** el delito
(un caso compartido en vivo entre centrales). El después, la investigación y las causas judiciales,
queda fuera.

No es una web más: **la interfaz es el chat**. Argos es un servidor MCP que se conecta a Claude o
ChatGPT, y sus tools abren paneles con mapas dentro de la conversación.

## El problema

| | Hoy | Con Argos |
|---|---|---|
| **P1. Recursos** | Se reparten por cantidad de denuncias | Se reparten por **daño esperado**: cantidad × gravedad (crítico 10, alto 6, medio 3, bajo 1) |
| **P2. Coordinación** | Cada comuna sigue al auto desde su central; en 2023, quince móviles de tres comunas persiguieron al mismo auto | Un **caso compartido**: la central vecina se suma antes de que el auto cruce el límite |
| **P3. Cifra negra** | Solo se ve lo denunciado | Llamadas, WhatsApp, prensa, redes y reportes vecinales en el **mismo mapa**, con su fuente |

Detalle en [01-problema.md](docs/product/01-problema.md) y
[03-propuesta-de-valor.md](docs/product/03-propuesta-de-valor.md).

## Cómo funciona

Consulta la [arquitectura](#arquitectura) para ver el sistema y sus flujos.

### Antes: el plan del turno

1. El director le pide el plan a Claude: `plan_despliegue` reparte a las personas del turno por
   **daño esperado** y lo muestra al lado del reparto por cantidad.
2. Los datos son reales: Carabineros por comuna y semana, más los casos cerrados y corroborados.

### Durante: del llamado al accionable

1. **Entra la denuncia** por una llamada o un WhatsApp (texto, nota de voz o ubicación) a la
   central. Solo números de la lista blanca.
2. **Mistral extrae** qué pasó, dónde, el vehículo, si hay arma y hacia dónde huyeron. Los audios
   se transcriben con Voxtral.
3. **Aparece en el mapa** al instante (`ver_ciudad`, `mostrar_incidentes`), marcado como denuncia
   real, primero y distinto de lo que viene de prensa.
4. **Se vuelve un accionable:** `llamadas_recientes` trae cada crimen listo para
   `proponer_respuesta`, que calcula rutas probables, zona de búsqueda, quién sigue, quién corta la
   ruta y qué central se suma.
5. **El sistema propone y el operador supervisa.** Cada central ve sus propuestas en
   `bandeja_central`. El sistema despacha al vencer el veto (D32). El operador puede frenar o
   cambiar la propuesta con `decidir_propuesta` y es quien cierra el caso.

## Pruébalo

**Plataforma:** [argossecurity.app](https://argossecurity.app), la sala común en la web.

**Desde el chat:** agrega el conector en Claude o ChatGPT con esta URL:

```
https://mcp.argossecurity.app/mcp
```

Y pregúntale, por ejemplo:

- *¿Cómo está la ciudad ahora?*
- *¿Qué pasa cerca de Kennedy con Manquehue?*
- *Arma el plan del turno de noche para Las Condes con 120 personas.*
- *¿Qué denuncias entraron por teléfono?* → *Proponme una respuesta para la última.*
- *Llámame* (Twilio llama a un número de la lista blanca y toma la denuncia).

La web y el conector piden entrar con Google; un admin tiene que habilitar la cuenta.
La puerta de voz está en [backend/voz/README.md](backend/voz/README.md).
Todas las tools están en [backend/mcp/README.md](backend/mcp/README.md#tools).

## Arquitectura

### Sistema

![Arquitectura del sistema Argos](docs/architecture/svg/sistema.svg)

Claude y ChatGPT abren las herramientas y los paneles de `argos-mcp`. El Worker pasa los casos a
`argos-agents` por un enlace interno de Cloudflare. La sala web y el MCP piden login con Google; las cuentas las habilita un admin.

### De la llamada al cierre

![Flujo de una llamada hasta el cierre](docs/architecture/svg/llamada.svg)

Twilio transcribe la llamada. Argos extrae los datos y abre o actualiza el caso.
El operador puede frenar o cambiar el despacho durante 15 segundos. El operador cierra el caso.

### Coordinación entre agentes

![Agentes, centrales y ventana de veto](docs/architecture/svg/agentes.svg)

Un incidente reúne los hallazgos de los especialistas y las propuestas de respuesta.
Cada central recibe las propuestas para sus unidades. El sistema ejecuta las que siguen pendientes al vencer el veto.

### Prevención por turno

![Fuentes, daño esperado y plan de despliegue](docs/architecture/svg/prevencion.svg)

El plan reparte la dotación según el daño esperado. Los casos cerrados y corroborados pueden cambiar
el plan siguiente. Prensa, redes y SoSafe aportan contexto al mapa.

<details>
<summary><b>Diagramas D2</b></summary>

### Arquitectura general

![Arquitectura general en D2](docs/architecture/general.svg)

### Nivel 1: contexto

![C4 nivel 1: contexto](docs/architecture/c4-context.svg)

### Nivel 2: contenedores

![C4 nivel 2: contenedores](docs/architecture/c4-containers.svg)

Las fuentes están en `docs/architecture/*.d2`. Para regenerarlos: `make diagrams`
(requiere [D2](https://d2lang.com/) y conexión para descargar los logos).

</details>

| Pieza | Qué es | Tecnología |
|---|---|---|
| [backend/mcp](backend/mcp/README.md) | **La puerta de entrada del producto:** servidor MCP con OAuth y paneles (MCP Apps) | Worker TS, D1, KV, Mapbox GL |
| [backend/voz](backend/voz/README.md) | La puerta de voz: llamadas de Twilio | Worker TS, Twilio, Mistral |
| [backend/agents](backend/agents/README.md) | Orquestador `argos-agents`: incidente compartido entre centrales, mundo vivo y replay | Durable Objects, Workflows, Queues |
| [backend/shared](backend/shared/README.md) | Motor táctico único: rutas probables, zona e intercepción | TypeScript, rutas grabadas o estimadas |
| [backend/collectors/leystop](backend/collectors/leystop/README.md) | Recolector de los datos de Carabineros (portal Ley STOP) | Python, exporta a D1 |
| [backend/collectors/sosafe/worker](backend/collectors/sosafe/worker/README.md) | Recolector de reportes ciudadanos de SoSafe | Worker `argos-sosafe`, escribe en D1 |
| [backend/ingest](backend/ingest/README.md) | Fuentes de datos, ingesta y gravedad de prensa y redes | Workflow, R2, Parquet |
| [frontend/web](frontend/web/README.md) | La sala común (secundaria: el producto vive en el chat) | Next.js 16, React 19, Tailwind 4 |
| [docs/product](docs/product/README.md) | Definición de producto y decisiones | Markdown |

## Privacidad (Ley 21.719)

- El foco es **territorial**: nada de reconocimiento facial ni perfiles de personas.
- No se muestran RUT, teléfonos ni nombres de privados. El número de quien denuncia solo se compara
  con la lista blanca y no se guarda; el texto pasa por un filtro de datos personales.
- Cada dato muestra su **fuente**. Lo que solo tendría la municipalidad (sectores, dotación,
  móviles) es simulado y lo dice.

Detalle en [07-legal-y-privacidad.md](docs/product/07-legal-y-privacidad.md).

---

## Para desarrollar

Todo se despliega en Cloudflare Workers. Las reglas del repo están en [AGENTS.md](AGENTS.md):
léelas antes de tocar código.

```
.
├── backend/mcp/                # servidor MCP y paneles
├── backend/voz/                # puerta de voz (Twilio)
├── backend/agents/             # orquestador argos-agents
├── backend/shared/             # motor táctico compartido
├── backend/collectors/leystop/ # datos de Carabineros
├── backend/ingest/             # fuentes, ingesta y gravedad (Workflow + R2)
├── frontend/web/               # Next.js
├── docs/product/               # producto
├── docs/architecture/          # diagramas SVG y fuentes D2
└── Makefile
```

### Requisitos

- [Bun](https://bun.sh/) ≥ 1.4
- [uv](https://docs.astral.sh/uv/) ≥ 0.13.4 (`uv self update`)
- Node.js ≥ 22 (lo usa Wrangler)
- Python 3.14 (lo gestiona uv)

### Setup

```bash
make install
```

### Desarrollo

```bash
make dev
```

- Web: http://localhost:3000

### Comandos (`make help`)

| Comando | Descripción |
|---|---|
| `make install` | Instala dependencias |
| `make dev` | Web en local |
| `make test` | Tests del backend |
| `make lint` | ESLint y Ruff |
| `make deploy` | Deploy a producción |
| `make diagrams` | Regenera los diagramas |
| `make mcp-dev` | MCP en local (:8788) con la D1 local |
| `make agents-dev` | argos-agents en local (:8790), modo replay sin red |
| `make leystop-sync` | Baja las últimas semanas de Carabineros y las carga en la D1 del MCP |

### Deploy en Cloudflare

Un solo entorno: producción. Cada push a `main` lo prueba y despliega. Los secretos y los pasos
están en [infra/README.md](infra/README.md).

### Tests y calidad

```bash
make test   # pytest
make lint   # eslint + ruff
```

### VS Code

Abrir el workspace con las carpetas principales como raíces:

```bash
code hack-infra-future.code-workspace
```
### Capa de datos (fuentes)

Cada fuente (PDI, Carabineros, prensa, redes sociales, etc.) implementa el contrato de
[`app/sources/base.py`](backend/ingest/src/app/sources/base.py):

- Crea un archivo por fuente en `backend/ingest/src/app/sources/` (ej. `pdi.py`).
- Hereda de `DataSource` e implementa `async search(data: SourceInput) -> list[SourceOutput]`.
- Solo lectura de datos: sin lógica de API, worker ni MCP.
- Para sitios web, hereda de `WebSource` (`sources/common.py`) e implementa `_fetch()`.
- Registra el conector en `sources/registry.py` y agrega su caso en `tests/sources/`.
- Un criterio que no aparece en los datos devuelve `[]`; nunca se ignora.
- No cambies `base.py` sin acordarlo con el equipo.

#### Redes sociales (TikTok, Instagram, Facebook)

`tiktok.py`, `instagram.py` y `facebook.py` buscan contenido público a través de
[treg.to](https://treg.to) (`clients/treg_client.py`). Requieren `TREG_TOKEN`
(en local, en `backend/ingest/.env`; en producción, el secreto `TREG_TOKEN` de GitHub, que va a argos-ingest).

| `SourceInput` | Qué hace |
|---|---|
| `query` (+ `commune`) | Búsqueda por palabra clave. La comuna se agrega al texto: las redes no buscan por lugar. En Instagram, cada `#hashtag` se busca aparte |
| `plate` (sin `query`) | Busca la patente como texto |
| `username` | Publicaciones de esa cuenta (en Facebook, página o perfil) |
| `since` / `until` | Facebook filtra en el proveedor; TikTok e Instagram, por fecha de publicación |

- Los comentarios de los primeros videos/posts salen como `SourceOutput` propios con
  `category="comentario"` y `metadata.parent_id`.
- `occurred_at` queda vacío: la hora de publicación no es la del hecho.
- Se extraen patentes, teléfonos, RUT y @usuarios del texto.
- Cada llamada tiene un tope de USD 0,05 (`X-Treg-Route-Max-Cost`).

