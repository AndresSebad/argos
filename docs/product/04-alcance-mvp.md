# 4. Alcance del MVP

El MVP es lo mínimo que hace funcionar el [flujo de la demo](05-flujo-demo.md) de punta a punta, con datos reales.

## Entra

| # | Funcionalidad | Notas |
|---|---|---|
| 1 | Formulario de búsqueda | Campos de `SourceInput`. Mostrar solo los que use el usuario principal |
| 2 | Endpoint de búsqueda en el orquestador | Llama a todas las fuentes en paralelo, junta los resultados y tolera que una fuente falle |
| 3 | Fuentes de redes sociales | TikTok, Instagram y Facebook (ya implementadas) |
| 4 | Al menos 1 fuente no social | **[POR DEFINIR]** Prensa es la más fácil de integrar |
| 5 | Lista de resultados | Fuente, título, extracto, fecha, enlace |
| 6 | Entidades extraídas | Patentes, teléfonos y @usuarios destacados y clicables para buscar de nuevo |
| 7 | Una vista consolidada | **[POR DEFINIR]** Elegir una sola: ficha, mapa, línea de tiempo o grafo (D3) |

## Queda fuera

- Cuentas de usuario, roles y permisos (para la demo se usa un acceso fijo).
- Alertas y monitoreo continuo.
- Historial de búsquedas guardado.
- Más de 4 fuentes.
- App móvil.
- Integraciones con sistemas oficiales que pidan convenio.

## Puede entrar si sobra tiempo

- Resumen con LLM, citando las fuentes.
- Exportar la ficha a PDF (el almacenamiento en R2 ya existe).
- Deduplicar el mismo hecho reportado por varias fuentes.

## Criterio de terminado

- Una búsqueda real devuelve resultados de al menos 2 fuentes en menos de 15 segundos.
- Si una fuente falla, la búsqueda igual muestra el resto y avisa cuál falló.
- La demo funciona desplegada en Cloudflare, no solo en local.
