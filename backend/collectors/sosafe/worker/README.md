# argos-sosafe

Recolector del feed público de reportes ciudadanos de SoSafe. Camina una grilla sobre Gran
Santiago, pide cada celda y deja los reportes en la D1 `sosafe`, que **`argos-mcp` y `argos-web` ya
leen de solo lectura** (binding `SOSAFE`). No expone datos: solo escribe.

No hay API pública documentada. El contrato salió de ingeniería inversa del APK oficial
`cl.sosafe.panicbuttonandroid.app` y está abajo.

## Reglas

- **Plan de USD 5.** Nada de Workflows, Queues, Basin, Pipelines, Workers AI ni Durable Objects.
  Un cron, una D1 y un bucket R2. Si algo tiene que crecer, se sube por vars, no con un servicio nuevo.
- **El esquema de `reports` es compartido** con el MCP y la web: no se agregan ni renombran
  columnas, solo filas.
- **El token es un secret** y no va al repo ni a la D1. Se renueva a mano con `bun scripts/login.ts`.
- **Una sola cuenta y un solo entorno a la vez.** El token es de una cuenta real y está atado a
  un `deviceId`: dos Workers con el mismo token pueden hacer que SoSafe cierre la sesión. Hoy
  corre preview; antes de producción, decidir cuál manda o separar la grilla por entorno.

## Contrato

```
POST https://api-v3.sosafeapp.com/app-content/map/reports
x-sosafe-accesstoken: <32 hex>
x-sosafe-deviceid: <uuid>
x-sosafe-locale: es
x-sosafe-proto: x128
content-type: application/json

{"latitude": -33.4372, "longitude": -70.6506, "filterCode": "all-reports", "radius": 400}
```

- Devuelve `{"success":true,"data":{"reports":[...],"reportTypes":{...}}}` en **JSON plano**: el
  `x128` hace creer que va cifrado, pero el cifrado solo aplica al login y a la API legada.
- **Tope de 300 reportes por llamada**, sin paginación. Por eso la grilla achica el radio cuando
  una celda satura: con radio grande solo se ven las últimas ~48 h.
- `reportTypes` viene como objeto indexado por id y **en inglés**. El nombre en español sale del
  catálogo `GET /app-reports/report-types` (`nameLocalized.es`), que se refresca una vez al día.
  Del catálogo se toman solo los `types`: las categorías comparten el espacio de ids (la 6 es
  "MERCADO" y pisaría al tipo 6, "Actividad sospechosa").
- `all-reports` trae todo; `home-filters` lista los demás filtros.

## Grilla

Quadtree sobre el bbox, con celdas cuadradas consultadas por su circunradio (así las 4 hijas
cubren el padre exacto; el script viejo dejaba agujeros). Raíces de 2 km, cada 10 minutos, y hasta dos niveles,
porque **bajo ~350 m de radio el servidor devuelve 0** aunque haya reportes: el piso útil es 400.

La saturación no es "volvieron 300". Es un **hueco**: la celda vuelve con el tope **y** su reporte
más viejo es más nuevo que la última vez que se miró bien. Si los 300 cubren todo lo posterior a
la pasada anterior, no hay nada tapado y no se parte. Una celda en el piso queda marcada
`suelo` y se sigue pidiendo.

El estado (celdas, `due`, consumo, lease) vive en D1, no en memoria: sobrevive reinicios y
despliegues. Se pide primero lo más atrasado, así nadie se queda sin turno.

## Frescura y dedup

- Los ids se comparan contra la D1 antes de insertar (`SELECT id ... IN`), así solo se escriben
  los reportes nuevos.
- R2 guarda el crudo comprimido de las celdas saturadas (1 de cada 2) y 1 de cada
  `MUESTREO_CRUDOS` del resto, 7 días: sirve para reprocesar sin volver a pegarle a la API. No
  agrega exposición, porque `uuid` y `share_url` ya están en columnas de la D1.
- El `createdAt` se normaliza a `YYYY-MM-DD HH:MM:SS` UTC, que es como lo compara `argos-mcp`; si
  se escribe ISO crudo, la ventana de horas del MCP se rompe.
- Un 401/403 deja el Worker en `degradado` y corta las llamadas hasta que el token cambie o
  vuelva a responder. Un token muerto con 200 vacío se vería igual que "no hay delitos": por eso
  `/api/health` también responde 503 si el cron o los datos llevan más de `FRESCURA_MAX_MIN`
  minutos parados.

## Rutas HTTP

Todas con `Authorization: Bearer $SOSAFE_ADMIN_TOKEN`.

| Ruta | |
|---|---|
| `GET /api/health` | `503` solo si está degradado o sin frescura; `200` con `motivo` si está parado o en el tope. Para el chequeo de uptime |
| `GET /api/estado` | Tablero: consumo, celdas por profundidad, último cron y último error |
| `GET /api/frescura` | Último scrapeo, volumen de 24 h y 2 h, desglose por tipo |
| `POST /api/run` | Corre una pasada ahora, sin mirar tope ni degradado |
| `POST /api/parar` | Detiene la recolección. `{"parar":false}` o `/api/reanudar` la retoman |

## Secretos

Se guardan en GitHub y los sube CI (`infra/secretos.sh`): `SOSAFE_ADMIN_TOKEN` (la clave de las
rutas) y `SOSAFE_TOKEN` (la sesión de SoSafe, ver abajo).

`SOSAFE_DEVICE_ID` va como var: es el id del emulador al que está atado el token.

Opcional `SOSAFE_ALERTA_URL`: un webhook (ntfy, Slack, Discord) al que se le hace un `POST`
`{que, motivo, at}` la primera vez que el Worker entra en degradado. Sin eso, uno se entera
mirando el tablero.

### Operación

Nada corre solo: no hay cron. Desde la raíz, con `SOSAFE_URL` y `SOSAFE_ADMIN_TOKEN` en el entorno:

| Qué | Cómo |
|---|---|
| Hacer una pasada | `make sosafe-run` |
| Ver el estado | `make sosafe-estado` |
| Frenar o reanudar | `POST /api/parar` y `POST /api/reanudar` |
| Tormenta de 429 | Bajar `CONCURRENCIA`/`CELDAS_POR_CORRIDA` en `wrangler.jsonc` y mergear |

### Cuando el token muere

El Worker no se loguea solo: el token no tiene refresh y la verificación es una **llamada
entrante** al teléfono de la cuenta, cuyos 4 dígitos hay que leer. Al recibir 401/403 el Worker queda en
`degradado` y deja de pedir.

```bash
make sosafe-token     # llama al teléfono, pide los 4 dígitos y guarda el token en Cloudflare y GitHub
```

El script descifra la respuesta con `md5hex(clave + deviceId)` (últimos 16 caracteres) y
AES-128-CBC sin padding, con IV fijo; el `access_token` sale de ahí. El mismo `device_id` siempre,
o el token deja de calzar. Apenas cambia el secret, el próximo tick sale de `degradado`.

## Local

```bash
cp dev.vars.example .dev.vars      # completar SOSAFE_TOKEN
bun run db:local                  # migraciones en la D1 local
bun run dev                       # :8792
curl -H "authorization: Bearer dev-admin" localhost:8792/api/estado
```

`TOPE_DIARIO` y las cadencias cortas del `dev.vars.example` son para ver el ciclo sin esperar.

## Si se vuelve a automático

Se agrega `"crons": ["* * * * *"]` en `wrangler.jsonc`; el lease en D1 evita corridas solapadas.
`TOPE_DIARIO` frena el consumo: si la grilla crece, subir el tope o alargar `INTERVALO_MIN`.

## Migraciones D1

Las aplica CI (`make migrate`), con control propio en `d1_migrations_sosafe`. La base la leen
también argos-mcp y la web. En local, `bun run db:local`.

## Mapa de archivos

| Archivo | |
|---|---|
| `src/index.ts` | Router, auth y cron de seguridad |
| `src/corrida.ts` | Una pasada: lease, celdas vencidas, token y degradado |
| `src/grilla.ts` | Quadtree, prueba de hueco e intervalos, puro y testeado |
| `src/api.ts` | Cliente del endpoint, backoff y `TokenCaido` |
| `src/catalogo.ts` | Catálogo de tipos traducido |
| `src/d1.ts` | Consultas, inserciones en lotes y frescura |
| `src/cripto.ts` | Descifrado del login (solo lo usa el script) |
| `scripts/login.ts` | Renovación manual del token |
| `migrations/` | Esquema |

## Costo

Diseñado para el plan de USD 5: sin Durable Objects ni Workflows. Hoy es manual y no consume sin
uso; con un cron por minuto pediría pocas celdas cada vez (~24k llamadas al día con la grilla actual), dentro de las 10M requests y
los 30M ms de CPU incluidos. R2 guarda uno de cada dos crudos de celda saturada y uno de cada
diez del resto, comprimidos: ~250k operaciones al mes contra 1M incluidas. `TOPE_DIARIO` frena
solo y `parar` lo corta en seco. Si se sube `CELDAS_POR_CORRIDA` hay que mirar el costo de R2.

## Límites conocidos

- El feed **no es histórico**: devuelve los 300 más nuevos por punto. La profundidad sale de
  teselar fino, no de paginar.
- Solo reportes del mapa: ni comentarios, ni "me gusta", ni detalle.
- `location.description` es texto libre del usuario: sirve para tendencia, no para censo.
- El token depende de una cuenta real y de que no cierren su sesión.
- El egress de Cloudflare es compartido: si SoSafe aprieta, hay que bajar `CONCURRENCIA` o
  `TOPE_DIARIO`.
- La grilla solo crece: las hijas no se vuelven a juntar. Si las llamadas suben de más, se borra la
  tabla `ingest_celdas` y la próxima pasada la vuelve a sembrar.
- Los reportes que SoSafe borra o esconde se quedan en la tabla: es solo inserción.
- Un mismo token usado desde dos lugares (Worker y emulador a la vez) puede hacer que SoSafe cierre la sesión.
