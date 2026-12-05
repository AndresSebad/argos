# 6. Fuentes de datos

Todas las fuentes implementan el mismo contrato ([base.py](../../backend/orchestrator/src/app/sources/base.py)): reciben un `SourceInput` y devuelven una lista de `SourceOutput`. Los detalles técnicos están en el [README principal](../../README.md#capa-de-datos-fuentes).

## Estado

| Fuente | Tipo | Estado | Busca por | Notas |
|---|---|---|---|---|
| TikTok | Red social | Hecha | Texto, comuna, patente, usuario | Vía treg.to |
| Instagram | Red social | Hecha | Texto, #hashtag, patente, usuario | Vía treg.to |
| Facebook | Red social | Hecha | Texto, patente, página o perfil, fechas | Vía treg.to |
| Prensa | Medios | Pendiente | Texto, comuna, fechas | **[POR DEFINIR]** Qué medios y cómo (RSS, buscador, scraping) |
| Carabineros | Oficial | Pendiente | **[POR DEFINIR]** | Revisar qué publica de forma abierta |
| PDI | Oficial | Pendiente | **[POR DEFINIR]** | Revisar qué publica de forma abierta |
| X | Red social | Pendiente | Texto, usuario | Revisar costo y acceso |

## Prioridad sugerida

1. **Prensa:** fácil de integrar, da credibilidad y equilibra el ruido de las redes.
2. **Una fuente oficial:** la que tenga datos abiertos más útiles para el usuario elegido.
3. **X:** solo si el costo y el acceso lo permiten.

## Reglas para agregar una fuente

- Un archivo por fuente en `backend/orchestrator/src/app/sources/`.
- Solo datos públicos, obtenidos respetando los términos de uso de la fuente.
- Completar todos los campos de `SourceOutput` que la fuente entregue; lo que no calce va en `metadata`.
- `occurred_at` es la fecha del hecho, no la de la publicación. Si no se sabe, se deja vacío.
- Tests con respuestas reales guardadas como fixtures, como en `tests/fixtures/treg/`.
