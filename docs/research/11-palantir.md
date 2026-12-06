# 11. Cómo funciona Palantir y qué copiamos

Investigación del 2026-12-06 para diseñar "Palantir Santiago". Resume lo que hace Palantir de verdad, según su documentación y fuentes públicas, y lo traduce al [orquestador](../product/12-orquestador.md).

## Lo que hace Palantir

### Ontology (Foundry)

- Todo se modela como **objetos** (incidente, unidad, señal), **vínculos** entre objetos, **propiedades** con tipo, **funciones** (lógica para consultar o calcular) y **acciones** (cambios autorizados que se aplican en una transacción).
- Las ediciones se conservan y se pueden materializar en datasets. Varias organizaciones pueden compartir una ontología con permisos.
- Fuentes: [arquitectura](https://www.palantir.com/docs/foundry/object-backend/overview) · [ediciones](https://www.palantir.com/docs/foundry/object-edits/overview) · [ontologías compartidas](https://www.palantir.com/docs/foundry/ontologies/ontologies-overview)

### Agentes (AIP)

- Los agentes usan las **acciones y funciones de la Ontology como herramientas**.
- **Cada acción se configura para ejecutarse sola o para esperar confirmación humana.**
- **Automate** dispara acciones o sesiones de agentes ante eventos.
- **Agent Manager** muestra cada sesión como un hilo de mensajes y llamadas a herramientas que se puede inspeccionar.
- **AIP Evals** prueba funciones y agentes con casos y métricas.
- Los agentes actúan con los permisos del usuario.
- Fuentes: [herramientas y confirmación](https://www.palantir.com/docs/foundry/chatbot-studio/tools) · [Logic](https://www.palantir.com/docs/foundry/logic/overview) · [Automate](https://www.palantir.com/docs/foundry/automate/overview) · [Agent Manager](https://www.palantir.com/docs/foundry/agent-manager/session-debugging) · [Evals](https://www.palantir.com/docs/foundry/aip-evals/overview) · [AI FDE](https://www.palantir.com/docs/foundry/ai-fde/security-and-governance)

### Gotham (seguridad pública)

- Integra fuentes y las muestra como objetos relacionados. El analista pasa de la búsqueda al grafo, al mapa (Gaia) y a la línea de tiempo con la misma evidencia.
- **Funciones:** Graph, Gaia, Timeline, Object Explorer, Dossier, búsqueda federada que muestra el origen de cada resultado, y alertas por reglas (por ejemplo, entrar o salir de un área).
- Fuentes: [ficha de Gotham 2026](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/580753378939715-service-definition-document-2026-01-29-1205.pdf) · [seguridad](https://www.palantir.com/docs/gotham/security/overview)

### Maven, TITAN y Gaia (mando y control)

- **Maven** fusiona detecciones, reportes y datos en una **imagen operativa común** que comparten las unidades en terreno y los cuarteles.
- La IA marca posibles objetos. Un operador valida, el mando decide y las unidades se coordinan desde la vista compartida.
- **Gaia:** mapa con capas, tracks asociados a objetos, el modo **Follow Along** (seguir la vista de otro operador) y un globo 3D en desarrollo (2026).
- Fuentes: [OTAN](https://www.ncia.nato.int/newsroom/news/nato-acquires-aienabled-warfighting-system) · [Project Convergence](https://blog.palantir.com/palantir-joins-forces-with-u-s-army-for-project-convergence-capstone-19c79f3c748a) · [Follow Along](https://blog.palantir.com/frontend-engineering-at-palantir-redefining-real-time-map-collaboration-8845ebb928d1) · [globo 3D](https://blog.palantir.com/frontend-engineering-at-palantir-plotlines-in-three-js-c0c47f310715)

### Interfaz

- **Gaia:** mapa como superficie principal, capas a la izquierda y ficha de objeto a la derecha.
- **Map:** se dibuja un área para filtrar. La **línea de tiempo inferior** tiene cursor, reproducción y **View latest**, y atenúa los objetos fuera del rango.
- **Vertex y Graph:** nodos y relaciones, con "Search Around" para expandir.
- **Workshop:** apps operativas con selección sincronizada entre componentes.
- **Propuestas de la IA:** se muestran con su evidencia, el cambio previsto y los botones Aprobar o Rechazar, y queda registrado quién decidió.
- Fuentes: [capas](https://www.palantir.com/docs/foundry/map/core-concepts) · [timeline](https://www.palantir.com/docs/foundry/map/timeline) · [Vertex](https://www.palantir.com/docs/foundry/vertex/graphs-explore/) · [AIPCon 6](https://www.youtube.com/watch?v=SePXznjZ-1A)

## Cómo se traduce a Palantir Santiago

| Palantir | Palantir Santiago |
|---|---|
| Ontology | Ontología común de las fuerzas: Señal, Incidente, Unidad, Central, Serie, Zona de búsqueda, Propuesta, Decisión |
| Acciones con confirmación opcional | Niveles de autonomía por acción: investigar es automático; mover una unidad lo confirma una persona |
| Automate | Playbooks por tipo de caso que lanzan agentes especialistas |
| Agent Manager | El hilo de cada agente, visible en la ficha del caso |
| AIP Evals | Cada corrección del operador se vuelve una prueba del playbook |
| Gaia y la imagen operativa común | Sala de situación de todo Santiago y vista del caso |
| Timeline y View latest | Rebobinar un caso |

## Fuentes de Santiago para la demo

Fueron verificadas por los subagentes. Las integraciones institucionales se simulan con `simulada: true`.

| Fuente | Uso | Acceso |
|---|---|---|
| DPA (IDE Chile) + OpenStreetMap | Límites comunales y calles reales | Pública |
| Ley STOP, CEAD | Contexto y prevención | Pública (ya hay recolector) |
| Transporte Informa | Cortes viales que cambian los tiempos | Pública (ya hay conector) |
| Central 1402, GPS municipal, CCTV, lectores de patentes | Llamada, posiciones, avistamientos | Institucional: simulados en la demo |

