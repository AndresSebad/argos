# 3. Propuesta de valor

## En una frase

> **[POR DEFINIR]** Borrador:
> *Una sola búsqueda que cruza fuentes oficiales, prensa y redes sociales y te muestra, en segundos, todo lo que se sabe públicamente sobre un hecho, una patente o una comuna.*

## Qué entrega

| Capacidad | Descripción | Estado |
|---|---|---|
| Búsqueda unificada | Un solo formulario (RUT, nombre, patente, teléfono, usuario, comuna, texto libre, fechas) que consulta todas las fuentes en paralelo | Contrato listo (`SourceInput`) |
| Resultados normalizados | Todas las fuentes responden con el mismo formato (`SourceOutput`) | Contrato listo |
| Extracción de entidades | Patentes, RUT, teléfonos y @usuarios que aparecen en el texto | Hecho en redes sociales |
| Vista consolidada | **[POR DEFINIR]** Ficha de entidad, mapa, línea de tiempo o grafo de vínculos | Pendiente |
| Resumen | **[POR DEFINIR]** Resumen generado con un LLM, citando las fuentes | Pendiente |

## En qué se diferencia

- **Cruza fuentes formales e informales.** Los sistemas oficiales no miran redes sociales y las herramientas de monitoreo de redes no miran fuentes oficiales.
- **Contrato de datos único.** Agregar una fuente es implementar una clase (`DataSource.search`) sin tocar el resto del sistema.
- **Trazabilidad.** Cada dato conserva su fuente, URL, autor y fecha de obtención.
- **Costo controlado.** Cada llamada a redes sociales tiene un tope de gasto (USD 0,05).

## Qué no es

- No es un sistema de vigilancia de personas.
- No reemplaza a las fuentes oficiales ni emite juicios sobre culpabilidad.
- No publica ni comparte resultados con terceros.
