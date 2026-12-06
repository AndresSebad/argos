# 6. Fuentes de datos

Todas las fuentes implementan el mismo contrato ([base.py](../../backend/orchestrator/src/app/sources/base.py)): reciben un `SourceInput` y devuelven una lista de `SourceOutput`. Los detalles técnicos están en el [README principal](../../README.md#capa-de-datos-fuentes).

## Estado

| Fuente | Tipo | Estado | Dónde | Notas |
|---|---|---|---|---|
| Carabineros (portal Ley STOP) | Oficial | Hecha | `backend/collectors/leystop` → D1 del MCP | Casos registrados por comuna × semana y 21 categorías. Es la fuente del MCP hoy. Sin sector, calle ni hora. Resuelve en parte D4 |
| TikTok | Red social | Hecha | `orchestrator/.../sources/tiktok.py` | Vía treg.to |
| Instagram | Red social | Hecha | `instagram.py` | Vía treg.to |
| Facebook | Red social | Hecha | `facebook.py` | Vía treg.to |
| X | Red social | Hecha | `x.py` | Vía treg.to |
| Google Maps | Negocios | Hecha | `google_maps.py` | Vía treg.to; negocios con teléfono público (no mostrar datos de privados) |
| Fiscalía, CMF, CSIRT, Transporte, Autoseguro | Web pública | Hechas | `fiscalia.py`, `cmf.py`, `csirt.py`, `transporte.py`, `autoseguro.py` | Fuentes web públicas del orchestrator |
| Sectores del municipio | Usuario | Hecha (entrada de tool) | `plan_despliegue` y `plan_recursos` (`sectores`) | El director entrega casos por delito de cada sector; no se guardan |
| Prensa | Medios | Pendiente | | **[POR DEFINIR]** Qué medios y cómo (RSS, buscador, scraping) |
| PDI | Oficial | Pendiente | | **[POR DEFINIR]** Revisar qué publica de forma abierta |

**Brecha:** las fuentes del orchestrator y el pipeline de `backend/ingest` (R2/Iceberg) todavía no llegan al MCP. Hoy el MCP solo lee los datos de Carabineros.

## Prioridad sugerida

1. **Conectar al MCP los hechos de redes** (ingest u orchestrator) para mostrar la cifra negra (P3) en la demo.
2. **Prensa:** fácil de integrar, da credibilidad y equilibra el ruido de las redes.
3. **PDI** u otra fuente oficial con datos abiertos útiles.

## Reglas para agregar una fuente

- Un archivo por fuente en `backend/orchestrator/src/app/sources/`.
- Solo datos públicos, obtenidos respetando los términos de uso de la fuente.
- Completar todos los campos de `SourceOutput` que la fuente entregue; lo que no calce va en `metadata`.
- `occurred_at` es la fecha del hecho, no la de la publicación. Si no se sabe, se deja vacío.
- Tests con respuestas reales guardadas como fixtures, como en `tests/fixtures/treg/`.
