# 4. Alcance del MVP

El MVP es lo mínimo que hace funcionar el [flujo de la demo](05-flujo-demo.md) de punta a punta: todo el Gran Santiago en el mapa, un turno y un incidente que cruza el límite entre dos comunas. El [orquestador](12-orquestador.md) une las dos fases.

## Entra

| # | Funcionalidad | Pieza | Notas |
|---|---|---|---|
| 1 | Base consolidada de hechos para todas las comunas del Gran Santiago | Base | Denuncias (datos abiertos o simulados) + redes sociales ya implementadas. Cada hecho con tipo, gravedad, fuente y si fue denunciado |
| 2 | Clasificación de cada hecho | Base | Tipo de delito, gravedad y presencia de armas a partir del texto (Jev) |
| 3 | Mapa de calor: cantidad vs. daño esperado | Antes | Dos capas para comparar el método actual con el nuestro |
| 4 | Plan de despliegue para un turno | Antes | Entrada: personas disponibles y sectores. Salida: cuántas personas por sector, con su justificación |
| 5 | Unidades de las fuerzas en el mapa | Durante | Posiciones simuladas de Seguridad Ciudadana de ambas comunas y de Carabineros. **Hecho** en el MCP (`replay_incidente`); falta mapa |
| 6 | Orquestador e investigador | Durante | Une las señales en un incidente, lo clasifica y propone qué unidad va; la central vecina se suma al incidente compartido. Ver [12-orquestador.md](12-orquestador.md). **Hecho:** el modelo del host extrae y `proponer_respuesta` propone |
| 7 | Alerta compartida | Durante | La misma alerta llega a la central de cada fuerza; el operador confirma. **Hecho a medias:** `enviar_alerta` exige confirmación y arma la alerta, pero sin persistencia no la ve otra central |

## Queda fuera

- **Todo el después del delito:** investigación, fichas de personas, grafo de vínculos, lectura de patentes en videos para causas, informes para fiscalía.
- Integraciones reales con sistemas de Carabineros o de las municipalidades (se simulan).
- Cuentas, roles y permisos (para la demo se usa un acceso fijo).
- App móvil para los funcionarios en terreno.

## Puede entrar si sobra tiempo

- Audio en vivo: el agente escucha una llamada real actuada y transcribe mientras ocurre.
- Re-optimización en vivo: después del incidente, el plan del turno se ajusta para cubrir el hueco que dejaron las unidades despachadas.
- Coordinación de tareas no delictuales (tránsito a la salida de un colegio).

## Criterio de terminado

- Para una comuna, el plan de despliegue se genera en menos de 10 segundos y muestra la diferencia con el reparto por cantidad de denuncias.
- Un incidente que cruza el límite comunal suma a la central vecina al incidente compartido y le entrega su propuesta en menos de 15 segundos.
- La demo funciona desplegada en Cloudflare, no solo en local.
