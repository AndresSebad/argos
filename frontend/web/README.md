# Web: sala común

Front de la sala común de Santiago (Next.js 16 en Cloudflare Workers). Tiene dos vistas:

- **Sala de situación** (`/`): imagen operativa de las 34 comunas, con incidentes, unidades,
  vigías y lo pendiente de confirmar.
- **Caso** (`/#caso`): el incidente INC-2041 con rutas probables de huida, zona de búsqueda,
  puntos de intercepción, propuestas por central, vínculos, agentes y bitácora. La línea de
  tiempo rebobina el caso.

`/estado` muestra la salud del backend.

## Datos

Es un **mock**. Incidentes, unidades, llamadas, posts, propuestas y la bitácora son de ejemplo
y están en [src/components/sala/datos.js](src/components/sala/datos.js). Los límites
comunales, las calles, las rutas y las isócronas de `src/components/sala/geo/` son reales
(Mapbox). Para conectar el backend, reemplaza las constantes de `datos.js` por llamadas a
`/api` sin cambiar su forma.

## Cómo está armado

| Archivo | Qué hace |
|---|---|
| `src/components/sala/sala.tsx` | Componente cliente: monta el marco y carga el motor en el navegador |
| `src/components/sala/marco.js` | Marco HTML (barra, riel, mapa, panel, línea de tiempo) |
| `src/components/sala/motor.js` | Estado, mapa de Mapbox, paneles y línea de tiempo |
| `src/components/sala/datos.js` | Datos simulados |
| `src/components/sala/sala.css` | Estilos (paleta oscura tipo Blueprint) |

El estado del caso se deriva del instante `t` (segundos desde las 21:00) y de las decisiones
de cada central. Parámetros de URL para demos:

```
/?t=560&aud=pr#caso                  caso a las 21:09:20, visto por la Central Providencia
/?t=900&dec=P-4:no:500,P-3:alt:520#caso   P-4 rechazada y P-3 cambiada a Z-2
/?ct=pend                            sala de situación en «Por confirmar»
```

`aud`: `gen`, `nu`, `pr`, `ca`. `rt` (pestaña del caso): `aip`, `prop`, `vin`, `ag`, `bit`.

## Token de Mapbox

El mapa necesita un token público (`pk.…`). Next lo incrusta al compilar.

- Local: crea `frontend/web/.env.local` con `NEXT_PUBLIC_MAPBOX_TOKEN=pk.…` (git lo ignora).
- Deploy: el workflow lo lee del secret `MAPBOX_TOKEN` de GitHub.

Sin token, la sala funciona y el mapa muestra un aviso.

## Comandos

```bash
bun install
bun run dev      # http://localhost:3000
bun run lint
bun run build
```
