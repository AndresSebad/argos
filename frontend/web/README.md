# Web: Argos

Segunda pantalla de la central (Next.js 16 en Cloudflare Workers). Muestra los mismos datos que
las tarjetas del chat, leídos de hack-agents. Tiene dos vistas:

- **Ciudad** (`/`): incidentes vivos (abiertos por una llamada), la ruta probable de cada uno,
  las patrullas en movimiento, las alertas de los vigías por comuna y los reportes de SoSafe.
- **Caso** (`/#caso=<id>&como=<central>`): rutas probables (el grosor es la probabilidad), zona
  alcanzable (isócronas), puntos de intercepción, unidades, señales y propuestas. «Ver como» elige
  la vista general o una central.

El sistema propone y la persona decide. Solo la central dueña de una propuesta pendiente ve
**Confirmar**, **Cambiar** y **Rechazar**, y el clic del operador es la decisión. La web va detrás
de Cloudflare Access: el operador de cada decisión es el correo de Access (la barra dice «Operando
como …»), no un nombre escrito a mano.

- **Confirmar** registra «confirmada» y hack-agents arma un aviso para cada otra central sumada
  al caso (Carabineros, la central vecina). El aviso queda en la bitácora y en «Avisos a otras
  centrales» con la marca «Simulado, no enviado»: no se envía a nadie.
- **Cambiar** pide a hack-agents otras unidades disponibles de esa central y los puntos del
  último plan, con la llegada de cada unidad que calcula el motor táctico y el margen
  recalculado (llegada del auto − llegada de la unidad). La web no calcula tiempos. Al confirmar
  el cambio se registra «cambiada» con el texto del cambio y también se arma el aviso. Cambiar no
  mueve la unidad en el mundo simulado: solo una confirmación la despacha.
- **Rechazar** pide el motivo y se registra como rechazo explícito (`resultado: "rechazada"`).
  hack-agents lo guarda como «cambiada» con `rechazada: true`, para que el MCP y el playbook, que
  solo conocen «confirmada» y «cambiada», sigan igual. Un rechazo no arma avisos.
- Las propuestas vencidas van aparte («Vencidas sin decisión»), sin botones.
- En «Decisiones» la cuenta del operador solo la ve su propia central; las otras ven «operador de
  <central>».

`/estado` muestra la salud del backend.

## Datos

| Ruta de la web | Origen | Refresco |
|---|---|---|
| `GET /api/argos/tablero` | hack-agents `GET /api/tablero` (móviles e incidentes vivos) | 5 s |
| `GET /api/argos/incidentes/:id/caso?central=&t=` | hack-agents `GET /api/incidentes/:id/caso` | 5 s |
| `GET /api/argos/incidentes/:id/alternativas?central=&propuesta=` | hack-agents `GET /api/incidentes/:id/alternativas` (solo lectura) | al abrir «Cambiar» |
| `GET /api/argos/centrales/:c/bandeja` | hack-agents `GET /api/centrales/:c/bandeja` | — |
| `POST /api/argos/centrales/:c/propuestas/:p/decision` | hack-agents, con `{ resultado: "confirmada" \| "cambiada" \| "rechazada", cambio? }` más el operador de Access | al clic |
| `GET /api/argos/yo` | `{ operador }`: el correo de Access (o el operador local) | al cargar |
| `GET /api/argos/ciudad` | hack-agents `GET /api/ciudad` (vigías y alertas) | 30 s |
| `GET /api/argos/sosafe?desde=<ms>` | D1 `sosafe` del recolector (últimas 48 h) | 60 s |

En Cloudflare las atiende `worker.ts` con [src/argos/servidor.ts](src/argos/servidor.ts), antes de
enviar el resto de `/api/*` a hack-api. Usa el service binding `AGENTS` (hack-agents) y la D1
`SOSAFE` (ver `wrangler.jsonc`). Reglas:

- Si hack-agents falla o no responde: 502 con `{ error }`. Sus errores 4xx pasan con su texto.
- El operador sale de la cabecera `Cf-Access-Authenticated-User-Email` que pone Cloudflare Access;
  el `operador` del cuerpo se ignora. Sin la cabecera, la decisión y `/yo` responden 401 («Falta la
  identidad de Cloudflare Access»), salvo en local con `ARGOS_LOCAL=1`, que usa
  `ARGOS_OPERADOR_LOCAL` (por defecto `operador-local`). El correo no se guarda ni va a los logs.
- La decisión acepta `resultado: "rechazada"` con el motivo en `cambio` o `motivo`. Necesita un
  hack-agents con el rechazo explícito (#25): uno anterior responde 400.
- Las respuestas pasan por un filtro que borra `patente` y las claves de la verdad del criminal
  (`semilla`, `posicion_ahora`, `ruta_inicial`, `ruta_final`, `cambio_en_m`, `reobjetivos`, `criminal`).
- SoSafe: solo los tipos de seguridad. Cada reporte sale como `{ id, tipo, gravedad, lng, lat,
  reportado_en, texto, fuente }`, con 4 decimales y el texto limpio (máximo 140 caracteres, sin
  teléfonos, RUT, patentes, correos ni enlaces). Nunca salen `uuid`, `share_url`, `media` ni
  `likes`. Si falta el binding o la tabla, la lista queda vacía. Los reportes no están verificados.

Todo lo del mundo vivo (móviles, incidentes, propuestas) es simulado, y la web lo marca.

## Local

`next dev` reenvía `/api/argos/*` a `ARGOS_AGENTS_URL` (por defecto `http://localhost:8796`) y
el resto de `/api/*` a `API_URL`. `/api/argos/yo` y la decisión pasan por el mismo código del
Worker ([src/argos/local.ts](src/argos/local.ts)), así que en local hace falta `ARGOS_LOCAL=1` para
decidir. Con `wrangler dev`, pon `ARGOS_LOCAL=1` en `.dev.vars`. `/api/argos/sosafe` no tiene D1 en local: responde
[src/app/api/argos/sosafe/route.ts](src/app/api/argos/sosafe/route.ts) con una lista vacía, o
con las filas de prueba de `fixtures/argos/sosafe-filas.json` si `ARGOS_SOSAFE_FIXTURE=1`.

Con hack-agents de verdad:

```bash
cd backend/agents && bun run db:local && bunx wrangler dev --port 8796 --local
cd frontend/web && ARGOS_LOCAL=1 bun run dev
```

Sin hack-agents, con un servidor falso que responde los fixtures de `fixtures/argos/` (armados
con el contrato a partir de respuestas reales, con las horas corridas a ahora):

```bash
cd frontend/web
bun run argos:falso                          # :8796
ARGOS_LOCAL=1 ARGOS_SOSAFE_FIXTURE=1 bun run dev
```

## Cómo está armado

| Archivo | Qué hace |
|---|---|
| `src/argos/tipos.ts` | Copia del contrato de hack-agents (`Tablero`, `VistaCaso`, …) |
| `src/argos/adaptadores.ts` | Funciones puras: textos, gravedad en 4 niveles, GeoJSON, cuerpo de la decisión |
| `src/argos/sosafe.ts` | Filtro y limpieza de los reportes de SoSafe |
| `src/argos/servidor.ts` | Rutas `/api/argos/*` del Worker |
| `src/argos/api.ts` | Lectura con SWR y la llamada de la decisión |
| `src/argos/estilo.ts` | Mapa base monocromo (los valores de `backend/mcp/ui/lib/estilo.ts`) |
| `src/components/argos/` | Página, mapa, panel de la ciudad, panel del caso y estilos |

## Token de Mapbox

El mapa necesita un token público (`pk.…`). Next lo incrusta al compilar.

- Local: crea `frontend/web/.env.local` con `NEXT_PUBLIC_MAPBOX_TOKEN=pk.…` (git lo ignora).
- Deploy: el workflow lo lee del secret `MAPBOX_TOKEN` de GitHub.

Sin token, las listas funcionan y el mapa muestra un aviso.

## Comandos

```bash
bun install
bun run dev      # http://localhost:3000
bun run lint
bun run test     # node:test sobre src/**/*.test.ts
bun run build
```
