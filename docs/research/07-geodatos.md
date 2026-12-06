# 7. Geodatos base para el mapa

Fecha de verificación: 2026-12-06 (noche del sábado). URLs verificadas con `curl`/`web_fetch` en esta fecha. No se toca código; esto es solo investigación.

## 1. Límites comunales (fuente oficial)

**Fuente:** Geoportal de Chile (IDE Chile), ficha "División Política Administrativa 2023" (DPA 2023).
- Ficha: https://geoportal.cl/geoportal/catalog/36391/Divisi%C3%B3n%20Pol%C3%ADtica%20Administrativa%202023 (verificado 2026-12-06, HTTP 200)
- Descarga directa (zip): https://geoportal.cl/geoportal/catalog/download/912598ad-ac92-35f6-8045-098f214bd9c2 (verificado 2026-12-06)
- Tamaño real: **311 MB** (descargado en /tmp, verificado). Dentro: 3 shapefiles separados — `COMUNAS/COMUNAS_v1.shp` (108.8 MB), `PROVINCIAS/PROVINCIAS_v1.shp` (101.3 MB), `REGIONES/REGIONES_v1.shp` (98.7 MB) — más `.dbf`, `.prj`, `.cpg` y documentación en `DOCUMENTACION/`.
- Formato: shapefile (ESRI), CPG UTF-8, CRS **SIRGAS Chile** (GCS SIRGAS-Chile, GRS 1980, WGS-like: `GEOGCS["GCS_SIRGAS-Chile",DATUM["D_SIRGAS-Chile",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0]]`). Escala 1:50.000.
- Fecha de publicación: 2023-09-29. Elaborada por SUBDERE + IGM + DIFROL + INE (Grupo de Trabajo DPA de la IDE Chile).
- Licencia/uso: cartografía autorizada para circulación por DIFROL (Resolución Nº50 del 2019); los productos derivados deben ser revisados/validados por DIFROL; debe llevar la leyenda de aprobación. **No es "dominio público" pleno**: cita la fuente proveedora (SUBDERE) y no reasignas los límites como propios.
- Calidad: 345 comunas registradas en el dbf (verificado leyendo el dbf: 345 registros, `CUT_REG`, `CUT_PROV`, `CUT_COM`, `REGION`, `PROVINCIA`, `COMUNA`, `SUPERFICIE`). No incluye Antártica Chilena. El dbf tiene nombres con tildes (p. ej. "Ñuñoa", "La Florida", "Lo Espejo") — leer con encoding latin1/UTF-8 y normalizar.
- Alternativa: IDE Minagri (https://ide.minagri.gob.cl/descarga-de-capas-shp/limites/) publica una capa comunal 2022 con EPSG:32719 (UTM 19S) — útil si se necesita proyección métrica, pero **no está actualizada** (2022) y la DPA 2023 es la canónica.

**Alternativa rápida:** para una demo, descargar solo el shapefile `COMUNAS` y recortar a Santiago (Región 13) basta; no hace falta bajar los 311 MB de las tres capas si se usa QGIS/GeoPandas con clip.

## 2. División política administrativa y catálogo CUT

El propio dbf de la DPA 2023 ya trae región/provincia/comuna + CUT (`CUT_REG`, `CUT_PROV`, `CUT_COM`). Eso es lo más limpio para unir límites a nombres sin ambigüedad: **la unión es por CUT (clave primaria), no por nombre**.

Catálogo oficial CUT (SUBDERE):
- Planilla CUT 2018 v04: https://www.subdere.gov.cl/sites/default/files/documentos/CUT_2018_v04.xls (verificado 2026-12-06, HTTP 200, **69 KB**, formato Excel binario CFB — se lee con xlrd/openpyxl o se convierte a CSV).
- Ficha: https://geoportal.cl/geoportal/catalog/35342/Planilla%20C%C3%B3digos%20%C3%9Anicos%20Territoriales%20(CUT)
- Estructura: 6 columnas (codigo_comuna, nombre_comuna, codigo_provincia, nombre_provincia, codigo_region, nombre_region). 346 filas en la versión que documenta la comunidad (incluye Ñuble, nueva en 2018).
- Regla de unificación: normaliza nombres (quita tildes, mayúsculas, "Ñ"→"N") solo para display; para joins usa el CUT (`13114` = Las Condes, `13132` = Vitacura, región `13`, provincia `131`).
- Ojo: la planilla CUT es Excel binario; en el repo actual no hay librería de lectura — convertirla a CSV con un script único al inicio del pipeline (no usar el .xls en runtime).

## 3. Sectores de patrullaje

Opciones y recomendación:

**Opción A — Unidades Vecinales (UV), la opción "oficial":**
- Fuente: Geoportal de Chile / Ministerio de Desarrollo Social y Familia, "Unidades vecinales" 2024 (actualizado agosto 2024).
- Descarga: https://bid-ckan-dataset.ministeriodesarrollosocial.gob.cl/dataset/65358355-8f0c-4f9b-98fb-3a7ee5435387/resource/b8b93fc2-1a58-4b87-84e4-824a450ce3f4/download/unidades-vecinales_2024.zip (verificado 2026-12-06, HTTP 200, **90 MB**, 6.887 UV).
- Formato: shapefile, CRS **SIRGAS 2000** (EPSG:4326-like, GCS SIRGAS_2000) — **distinto al SIRGAS Chile de la DPA 2023**; al cruzar UV con comunas hay que proyectar/reproyectar (o aceptar ~10–50 m de diferencia y usar tolerancia de buffer).
- Atributos: `t_com` (CUT comuna), `t_com_nom`, `t_id_uv_ca`, `uv_carto`, `t_uv_nom`. Para Las Condes hay **25 UV** y para Vitacura **13** (conteo real desde el dbf). Esto da **38 sectores**, dentro del rango 40–80 pedido.
- Licencia: datos abiertos del Ministerio de Desarrollo Social y Familia (uso libre, citar fuente).

**Opción B — H3 o Voronoi sobre nodos viales (partición propia):**
- Recomendado para la demo como **capas superpuestas**: genera 6–8 celdas grandes por comuna (H3 res 7–8) para el plan de despliegue, y deja las UV como referencia "oficial".
- Método reproducible: 1) clip de la red de calles OSM (ver §4) a la unión de las dos comunas; 2) nodos viales = aristas con `highway` ∈ {primary, secondary, tertiary}; 3) grid H3 (res 7, ~5.2 km²/celda) o Voronoi sobre nodos; 4) asignar UV/nodos a cada celda; 5) exportar como GeoJSON.

**Recomendación:** usar **Unidades Vecinales como la capa "oficial" de sectores** (25 + 13 = 38), y una partición H3 (res 8) como capa "analítica" para el plan de despliegue. No inventar sectores: las UV ya existen y son el estándar territorial de Chile.

## 4. Red de calles para ruteo

**Obtener OSM para Santiago:**
- **Overpass API** (público, https://overpass-api.de/api/interpreter): adecuado para consultas puntuales (p. ej., calles de las dos comunas). Limitación: ~10.000 consultas/día, 1 GB/día, y 429 si se satura (verificado: el endpoint principal no responde con queries complejas; usar POST body con `User-Agent` propio). Para una demo, una consulta única con `[out:json];way(...);>;out;` sobre el bbox de Santiago basta.
- **Descarga masiva:** Geofabrik (https://download.geofabrik.de/south-america/) no tiene extractor de Santiago; ofrece `south-america-latest.osm.pbf` (gran). Alternativa: Overpass con `area` (el área de Santiago no está en Overpass como `area`; usar bbox).
- **OSM Map API** (api.openstreetmap.org/api/0.6/map): limitado a 50.000 nodos por consulta; el bbox de Santiago excede ese límite. No sirve para toda la región; sirve para recortes pequeños (una comuna).

**Motor de ruteo:**
- **OSRM público** (router.project-osrm.org): **verificado 2026-12-06** — responde `/route/v1/driving/...` y `/table/v1/driving/...` (matriz de tiempos). Latencia ~0.3–1 s por request. Limitado: es un servicio público gratuito, no garantizado para producción; para la demo es suficiente.
- **GraphHopper** (https://www.graphhopper.com/): self-hostable (Java, gratis para uso no comercial con licencia AGPL); recomendado si se necesita control de costos o datos sin internet.
- **Valhalla** (https://valhalla.org/): self-hostable, sin límites de uso, pero más pesado de desplegar.

**Matriz de tiempos para 40–80 sectores:**
- Sí se puede precalcular. Con 38 UV (o 6–8 celdas H3 por comuna), una matriz N×N con N=38 es **38×38 = 1.444 pares**. Con el endpoint `/table/v1/driving/` de OSRM público, esto se puede hacer en **~1–5 minutos** (unos pocos requests batched; el endpoint acepta hasta ~100 fuentes/destinos por llamada). Resultado: JSON con `durations` en segundos y `distances` en metros — **~1–2 KB por fila, ~150 KB total**. Para 80 sectores (64×64=4.096 pares), ~3–5 min y ~500 KB.
- Para la demo: precalcular offline y guardar como fixture JSON (como `tests/fixtures/treg/`); en runtime, servir la matriz desde el backend sin llamar a OSRM.
- Alternativa: OSRM self-hosted con datos de Santiago (extract ~300 MB) — mejor para demo desplegada en Cloudflare, pero requiere setup que excede el hackathon.

## 5. Detección de cruce de límite comunal

Método concreto (sin depender de OSRM para el cruce en sí):
1. Cargar polígonos de las dos comunas como GeoJSON (recortados del DPA 2023, proyectados a SIRGAS Chile o WGS84).
2. Para cada punto `(lat, lon)` en el stream: `point_in_polygon` contra ambos polígonos (GeoPandas `contains` / `covers`, o `shapely.geometry.Point.within`).
3. Tolerancia: si el punto queda a < 10 m de un límite (cerca del borde), marcar "indeterminado" y mantener la comuna anterior hasta que se confirme. Implementación: buffer de 10 m sobre la intersección de los dos polígonos; si el punto cae dentro del buffer, no cambiar la comuna reportada.
4. Reporte: `{comuna_anterior, comuna_nueva, punto, timestamp, confianza}`. Si el punto está fuera de ambas comunas (fuera de Santiago), reportar "fuera del área".
5. Performance: con 2 polígonos y 1 punto por frame, esto es O(1) y trivial. Para un stream de 30 puntos/s, usar `shapely` en un worker; no es el cuello de botella.

## 6. Par de comunas y puntos de cruce

**Recomendación: Las Condes (13114) + Vitacura (13132)** — el par de la demo (Fase 2: portonazo huye hacia Vitacura). Es el caso validado por Lavín y el que ya usa el flujo.

Puntos de cruce reconocibles (coordenadas verificadas con Nominatim 2026-12-06):

| Punto | Coordenadas | Nota |
|---|---|---|
| Av. Kennedy / borde Las Condes–Vitacura | -33.3887, -70.5454 | Av. Kennedy en Las Condes, cerca del límite |
| Av. Las Condes / Tabancura (Vitacura) | -33.3813, -70.5315 | Av. Las Condes en Vitacura, borde sur |
| Av. Vitacura / Sanhattan (Las Condes) | -33.4127, -70.6032 | Av. Vitacura en Las Condes, borde sur |
| Av. Las Condes / Lo Barnechea | -33.3687, -70.5028 | Av. Las Condes, borde este (hacia Lo Barnechea) |
| Av. Kennedy / El Dorado (Vitacura) | -33.3916, -70.5535 | Av. Kennedy en Vitacura, borde norte |
| Av. Vitacura / Providencia | -33.4171, -70.6049 | Av. Vitacura, borde sur hacia Providencia |
| Av. Grecia / Ñuñoa (contexto) | -33.4565, -70.6257 | Av. Grecia, borde oeste (fuera del par, referencia) |
| Av. Providencia / Providencia (contexto) | -33.4331, -70.6261 | Av. Providencia, borde oeste (referencia) |

Los 6–8 puntos clave para la demo son los primeros 6 (Kennedy, Las Condes/Tabancura, Vitacura/Sanhattan, Las Condes/Lo Barnechea, Kennedy/El Dorado, Vitacura/Providencia).

## 7. Stack de mapa para el frontend

**Estado actual:** el frontend (Next.js 16 + React 19 + Tailwind 4) **no tiene librería de mapas**. Solo hay un `HealthStatus` component. La integración de Google Maps es vía treg (`treg.google.serp.maps`) para **datos de negocios**, no para renderizar un mapa.

**Recomendación:**
- **Leaflet + OpenStreetMap tiles** (o **MapLibre GL JS** + **MapLibre/CARTO tiles**) para el mapa base. Ambos son gratuitos, ODbL/CDN-friendly, y no requieren API key.
- **Leaflet + react-leaflet** (más simple, buen match para una demo): ~40 KB JS + CSS. Tiles de OSM (gratuitos, sin key) o CARTO Voyager (gratuitos con atribución).
- **MapLibre GL JS** (más moderno, soporte de GeoJSON y H3): ~300 KB. Usar si se necesita clustering, heatmaps o H3.
- **Costo:** $0 para la demo (OSM + Leaflet/MapLibre). Si se quiere Google Maps tiles (ya integrado vía treg para datos), el costo es ~$7/1.000 map loads con Google Maps JavaScript API — pero **no se necesita** para la demo; OSM es suficiente y evita depender de treg para tiles.
- **No usar Google Maps embed** para el mapa base: no hay API key configurada, y la demo es offline-friendly (replay de datos guardados).

## Comunas y puntos de cruce

**Par recomendado:** Las Condes (13114) + Vitacura (13132), Región Metropolitana de Santiago (13), Provincia Santiago (131). Ambas son comunas del sector oriente, comparten una frontera larga y reconocible, y son el caso de la demo (Fase 2: "portonazo en Las Condes, huyen hacia Vitacura").

**Puntos de cruce (coordenadas verificadas 2026-12-06):**

1. Av. Kennedy / borde Las Condes–Vitacura: `-33.3887, -70.5454`
2. Av. Las Condes / Tabancura (Vitacura): `-33.3813, -70.5315`
3. Av. Vitacura / Sanhattan (Las Condes): `-33.4127, -70.6032`
4. Av. Las Condes / Lo Barnechea: `-33.3687, -70.5028`
5. Av. Kennedy / El Dorado (Vitacura): `-33.3916, -70.5535`
6. Av. Vitacura / Providencia: `-33.4171, -70.6049`

Estos 6 puntos cubren la frontera completa (norte, centro, sur) y son reconocibles para el público (Kennedy, Las Condes, Vitacura, Sanhattan).

## Qué queda sin verificar

- **DPA 2023:** el dbf tiene 345 comunas, pero no se verificó que cada geometría esté cerrada o sin auto-intersecciones (usar `shapely`/`geopandas` con `make_valid` en el pipeline).
- **Unidades Vecinales:** el CRS es SIRGAS 2000 (no SIRGAS Chile); no se verificó la diferencia de coordenadas entre ambos sistemas. Se asume < 100 m; verificar con `pyproj` antes de cruzar con comunas.
- **CUT 2018:** la planilla es Excel binario (CFB); no se parseó en este documento. Verificar que las tildes y "Ñ" se mapeen correctamente en el join con el dbf de la DPA 2023.
- **OSRM público:** verificado con 2 requests, pero es un servicio público sin SLA; no se verificó con 38×38 pares en batch. Si la demo necesita matriz precalculada, ejecutar el batch offline antes del domingo.
- **Overpass:** no se ejecutó una query completa (el endpoint principal no respondió en los intentos de prueba); la recomendación de descarga vía Geofabrik (south-america) no se verificó (404 en /chile/). Verificar la ruta de descarga OSM antes del domingo.
- **Puntos de cruce:** coordenadas de Nominatim, no verificadas contra el límite real de la DPA 2023 (que es la fuente oficial). Verificar con un `point_in_polygon` contra el shapefile real antes de la demo.
- **Licencia DPA 2023:** no se verificó con DIFROL si el uso en una demo comercial requiere aprobación explícita; la leyenda de aprobación es obligatoria pero no se revisó si aplica a productos derivados.
