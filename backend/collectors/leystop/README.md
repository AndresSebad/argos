# leystop-collector

Recolector de las estadísticas públicas de
[leystop.carabineros.cl/estadistica/registros](https://leystop.carabineros.cl/estadistica/registros).

La página es una app React que carga sus datos desde una API JSON sin autenticación.
El recolector consulta esa API directamente, por defecto igual que lo hace el proyecto
[dashboard-regional-chile](https://github.com/manuelcarvallo97-tech/dashboard-regional-chile),
pero para todas las comunas (ver "Cómo pide los datos").

## Uso

```bash
cd backend/collectors/leystop
uv sync

uv run leystop catalogo            # semanas + regiones/provincias/comunas (~75 peticiones)
uv run leystop backfill --niveles COMUNA   # histórico de todas las comunas (~72 mil peticiones)
uv run leystop backfill            # todo el histórico, todos los niveles (~87 mil)
uv run leystop update              # semanas nuevas; para el cron semanal
uv run leystop build-db            # arma data/leystop.sqlite desde los JSON crudos
uv run leystop export-d1           # escribe data/leystop_d1.sql para la D1 del MCP
```

El `.sql` de `export-d1` lo carga el servidor MCP (`backend/mcp`, ver su README). Lleva solo
comunas y conteos semanales, en tablas simples para un agente.

Opciones útiles:

| Opción | Para qué |
|---|---|
| `backfill --desde 180 --hasta 207` | Rango de ids de semana |
| `backfill --niveles NACIONAL REGION` | Solo algunos niveles |
| `backfill --region 13` | Solo unidades dentro de esas regiones (13 = Metropolitana; también en `update`) |
| `update --refrescar 2` | Vuelve a bajar las 2 semanas más recientes por si las corrigen |
| `--perfil navegador\|propio` / `LEYSTOP_PERFIL` | Cómo se presenta (default `navegador`, ver abajo) |
| `--intervalo 1.5` | Segundos mínimos entre peticiones |
| `--concurrencia 1` | Peticiones en paralelo |
| `--pausa-semana 2` | Segundos de pausa entre semanas |
| `--data-dir` / `LEYSTOP_DATA_DIR` | Dónde guardar (default `./data`) |
| `--user-agent` / `LEYSTOP_USER_AGENT` | Reemplaza el User-Agent del perfil |

Las corridas se pueden cortar y retomar: lo que ya está en `data/raw/` no se vuelve a pedir.

Código de salida `3`: el WAF bloqueó la IP (ver abajo). Hay que esperar horas antes de
volver a correr el mismo comando.

## Cargar en el MCP (lo que se usa hoy)

Carabineros no responde a Cloudflare (la prueba del 06/12/2026 dio HTTP 522), así que el
recolector corre en un computador y carga la D1 del MCP:

```bash
make leystop-sync                 # preview: últimas 4 semanas de la RM
make leystop-sync ENV=production  # la D1 `leystop` que usa hack-mcp
make leystop-sync ULTIMAS=8
```

`export-d1` reemplaza las tablas de Ley STOP de la D1 con lo que haya en `data/`; la tabla
`hechos` (la escribe ingest) no se toca. Si la D1 tiene semanas que no están en `data/`, se
pierden: usa `ULTIMAS` para cubrirlas.

## En Cloudflare (Worker `hack-leystop`, sin uso)

No se despliega: Carabineros no responde desde Cloudflare. Queda el código por si eso cambia.

Corre a mano como un Workflow. Baja la semana más reciente de la Región Metropolitana con
el perfil `propio`, guarda el JSON crudo en el bucket de ingest (`leystop/`) y publica las filas
por delito en la tabla Iceberg `default.leystop`. Ante un CAPTCHA, un 404 u otro error se
detiene sin reintentar y lo deja en `leystop/runs/{id}/summary.json`.

**Aún no se ha probado en Cloudflare**: no sabemos si el WAF acepta peticiones desde ahí.

```bash
# desde la raíz del repo
make leystop-infra            # stream, sink y pipeline (preview); copiar el id en wrangler.jsonc
make leystop-deploy-preview
make leystop-run              # prueba chica: 3 unidades
make leystop-run PARAMS='{}'  # la semana completa de la RM
```

Parámetros: `semanas` (cuántas de las más recientes, default 1) y `max_unidades`.

## Tamaño

1 país + 16 regiones + 56 provincias + 346 comunas = 419 unidades × 207 semanas
(01/2023 a 48/2026) ≈ 87 mil peticiones; solo comunas, ≈ 72 mil. La API tarda ~3 s por
respuesta y con los valores por defecto va una a la vez, así que el histórico de comunas
toma ~3 días corriendo seguido (a ~3,5 s por petición). Conviene hacerlo por tramos (`--desde/--hasta`).
El `update` semanal son 419 peticiones, unos 20 minutos.

## Cómo pide los datos

Con `--perfil navegador` (default) copia lo que hace `dashboard-regional-chile`
(`actualizar_datos.py`, `cargar_historico_delitos.py`):

- Headers de Chrome desde la pestaña Registros: User-Agent de Chrome, `Referer:
  /estadistica/registros`, `X-Requested-With: XMLHttpRequest`, `Sec-Fetch-*`, `sec-ch-ua*`.
- Sesión: antes de pedir datos abre `/estadistica`, guarda las cookies (sesión de Laravel
  y `XSRF-TOKEN`) y manda el token decodificado como `X-XSRF-TOKEN`.
- Renueva la sesión antes de cada semana y después de un 403.
- Una petición a la vez, al menos 1,5 s entre peticiones y 2 s entre semanas.
- 429: espera al menos 30 s. 403: espera 60 s, abre sesión nueva y reintenta.

Diferencias con la referencia, a propósito:

- Baja `COMUNA` (y los demás niveles), no solo las 16 regiones.
- Ante el CAPTCHA **se detiene**. La referencia lo ignora sin avisar y sigue pidiendo,
  lo que deja semanas incompletas sin aviso y alarga el bloqueo.
- Verifica el certificado TLS (la referencia usa `verify=False`).

`--perfil propio` usa un User-Agent que identifica al proyecto y no abre sesión. La API
también responde así.

## WAF: lo que hay que saber

El sitio está detrás de un WAF. Cuando detecta "entrada inválida" (en la práctica,
varios **404** seguidos), bloquea **toda la IP** con un CAPTCHA, incluso para
`/api/semanas`. Ese CAPTCHA llega con **HTTP 200** y HTML ("Validation request",
"error code 421").

Por eso el recolector:

- arma las rutas solo con ids que entrega la propia API (catálogo), nunca adivinados;
- se detiene completo ante el primer CAPTCHA, sin reintentar;
- se detiene tras 3 respuestas 404 en una corrida;
- reintenta con espera creciente solo los 429, 5xx y errores de red;
- espacia las peticiones (`--intervalo`) y limita la concurrencia.

No intentes saltarte el CAPTCHA. Si aparece, para y espera.

Lo que vimos el 05/12/2026 con el perfil `navegador`: tras ~550 peticiones en ~80 minutos
(catálogo, una semana completa de comunas y otra de RM), un `/api/estadistica/205/COMUNA/13501`
válido respondió **404 en 28 ms** (las respuestas reales tardan ~3,5 s, así que ese 404 lo
puso el WAF) y la petición siguiente ya fue el CAPTCHA. En ese momento la pausa se contaba
desde la salida de la petición anterior y, como la API tarda más que la pausa, en la
práctica iban pegadas. Ahora la pausa cuenta desde que llega la respuesta.

Un 404 sobre una ruta que salió del catálogo es aviso de bloqueo, no un dato faltante.

## Datos

`data/raw/estadistica/{semana}/{nivel}/{id}.json` guarda cada respuesta tal cual, con
`fetched_at` y la URL. Es la fuente de verdad; la base se reconstruye desde ahí.

`build-db` genera estas tablas SQLite:

| Tabla | Contenido |
|---|---|
| `semanas` | id, año, semana, fechas ISO |
| `unidades` | nivel (`NACIONAL`, `REGION`, `PROVINCIA`, `COMUNA`), id, nombre, padre |
| `estadistica` | una fila por (semana, nivel, unidad) con todos los campos escalares de la respuesta. Si la API agrega un campo, aparece como columna nueva |
| `estadistica_delito` | el arreglo `registros`: una fila por (semana, unidad, delito) con `ultima_semana`, `ultimos_28_dias`, `anno_a_la_fecha` (cada uno con su `_anterior`) y `umbral`. 21 categorías |

Campos de `estadistica`, entre otros: `casos` y `casos_anno_a_la_fecha` (con su
`_anterior` del año previo), `casos_ultima_semana`, `casos_ultimos_28_dias`,
`tasa_de_registro`, `mayor_registro_1..5_nombre/valor`, `decomisos_*`,
`allanamientos_*`, `vehiculos_recuperados_*`, `especialidades_*`.

Ojo:

- Cada respuesta es una foto de ventanas móviles (última semana, 28 días, año a la
  fecha) a la fecha de esa semana, no un registro por delito.
- Para el conteo semanal por comuna y delito usa `estadistica_delito.ultima_semana`.
  Es lo mismo que guarda el proyecto de referencia
  [dashboard-regional-chile](https://github.com/manuelcarvallo97-tech/dashboard-regional-chile)
  (`registros_leystop_delitos`), que solo baja el nivel `REGION`.
- `umbral` (y `casos_umbrales`, que repite los mismos valores) no está documentado y
  viene **igual para todas las unidades** de una semana (Colina = país en la semana 207),
  así que parece una referencia nacional y no un dato de la comuna. Verificar antes de
  publicarlo.
- El reglamento de 2023 cambió las categorías de delito, así que no siempre son
  comparables entre años.

## Mapa de la API (diciembre 2026)

Sacado del bundle JS de la página. Nada de esto está documentado y puede cambiar.

| Ruta | Respuesta | Estado |
|---|---|---|
| `GET /api/semanas` | Semanas publicadas (id, nombre, fechas) | Se usa |
| `GET /api/regiones[/{fecha_iso}]` | Regiones | Se usa |
| `GET /api/regiones/{id}/provincias[/{fecha_iso}]` | Provincias | Se usa |
| `GET /api/provincias/{id}/comunas[/{fecha_iso}]` | Comunas | Se usa |
| `GET /api/estadistica/{semana}/{NACIONAL\|REGION\|PROVINCIA\|COMUNA}/{id}` | Datos del tablero | Se usa (`NACIONAL` va con id `0`) |
| `GET /api/comunas/{id}/unidades[/{fecha_iso}]` | Comisarías de una comuna | Responde; no se usa |
| `GET /api/cvnacional/{semana}`, `cvregiones`, `cvprovincias`, `cvcomunas` | Comisaría Virtual | Respondió `[]`; no se usa |
| `GET /api/meses` | Meses del Modelo de Gestión por Resultado (MGR) | Responde `[]` |
| `GET /api/mgr/{mes}/{nivel}/{id}/{delito}` | Indicadores MGR | Ver abajo |
| `GET /api/unidades/{id}/delitos[/{fecha_iso}]` | Delitos de una comisaría (MGR) | 404 en la prueba |

**MGR no se recolecta.** La página dice "Información en proceso de ser cargada",
`/api/meses` está vacío y `/api/mgr/{mes}/NACIONAL/0/0` devolvió solo ceros para los
meses 1 a 23 (los ids altos dan 404). Niveles que acepta el frontend: `NACIONAL`,
`REGION`, `PROVINCIA`, `COMUNA`, `UNIDAD` (comisaría) y `DELITO` (comisaría + delito).
Si `/api/meses` empieza a devolver datos, vale la pena agregarlo.

## Desarrollo

```bash
uv run poe test   # pytest, sin red
uv run poe lint
uv run poe fmt
```
