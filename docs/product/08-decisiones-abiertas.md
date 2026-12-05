# 8. Decisiones abiertas

Cada decisión tiene un dueño y una fecha límite. Cuando se cierre, se mueve a la tabla de abajo y se actualiza el archivo afectado.

## Abiertas

| ID | Decisión | Opciones | Afecta a | Dueño | Fecha límite |
|---|---|---|---|---|---|
| D1 | ¿Quién es el usuario principal? | Analista municipal · Investigador o fiscal · Periodista · Vecino | [02](02-usuarios.md), [05](05-flujo-demo.md) | | |
| D2 | ¿Foco en la entidad o en el territorio? | Entidad (patente, teléfono, cuenta) · Territorio (comuna, tendencias) | [01](01-problema.md), [05](05-flujo-demo.md), [07](07-legal-y-privacidad.md) | | |
| D3 | ¿Qué vista consolidada se construye? | Ficha de entidad · Mapa · Línea de tiempo · Grafo de vínculos | [03](03-propuesta-de-valor.md), [04](04-alcance-mvp.md) | | |
| D4 | ¿Qué fuente no social se integra primero? | Prensa · Carabineros · PDI | [06](06-fuentes-de-datos.md) | | |
| D5 | ¿Se incluye un resumen con LLM? | Sí, en el MVP · Solo si sobra tiempo · No | [03](03-propuesta-de-valor.md), [04](04-alcance-mvp.md) | | |
| D6 | ¿Cuál es la métrica principal? | Tiempo para tener la ficha · Fuentes por búsqueda · Conexiones nuevas | [01](01-problema.md) | | |
| D7 | ¿Qué pide el hackathon? | Pegar aquí el enunciado y los criterios de evaluación | Todos | | |
| D8 | ¿Qué caso real se usa en cada fase de la demo? | Ver "Casos candidatos" en el archivo 05 | [05](05-flujo-demo.md) | | |
| D9 | ¿Se muestran las tres fases o se profundiza en una? | Las tres (3 min) · Solo "Después" con más detalle | [04](04-alcance-mvp.md), [05](05-flujo-demo.md) | | |
| D10 | ¿La demo principal es el caso de los guardias o el caso ciudad? | Guardias (campus) · Ciudad (fuentes abiertas) · Guardias como prueba + ciudad como visión | [05](05-flujo-demo.md), [09](09-caso-guardias-universidad.md) | | |

## Decisiones tomadas

| ID | Decisión | Elegida | Por qué | Fecha |
|---|---|---|---|---|
| — | Contrato de datos común para todas las fuentes | `SourceInput` / `SourceOutput` | Permite sumar fuentes sin tocar el resto | — |
| — | Redes sociales vía treg.to | TikTok, Instagram, Facebook | Un solo proveedor con tope de costo por llamada | — |
