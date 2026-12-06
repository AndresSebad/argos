# Tablero: el caso en vivo (fase Durante)

Meta: que el panel del caso en el MCP produzca el mismo efecto que el mock de la sala, pero
**calculado**. El panel hace zoom al incidente y muestra las patrullas de todas las fuerzas
moviéndose, las rutas probables de huida con su probabilidad, la zona de búsqueda, los puntos
donde se puede interceptar y una propuesta que el operador confirma antes de avisar a Carabineros.

Las fichas con el detalle de cada tarea están en [tareas.md](tareas.md).

## Cómo se usa

- Cada tarjeta es una línea: `**ID** título · dueño · tamaño · depende de`.
- Para tomar una tarea, pon tu nombre en la tarjeta y muévela a **En curso** en el mismo commit
  en que empiezas a trabajar. No tengas más de dos tareas en curso a la vez.
- Una tarea pasa a **Hecho** solo cuando cumple **todos** los criterios de aceptación de su
  ficha, incluidos `bun run smoke` y `bun run host` en `backend/mcp`.
- Si una tarea necesita una decisión de [08-decisiones-abiertas.md](../product/08-decisiones-abiertas.md),
  va en **Bloqueado** con la decisión que espera. No resuelvas la decisión en el código: déjala configurable.
- Tamaños: **S** (menos de 2 h), **M** (medio día), **L** (un día o más).
- Prioridad: **P0** es imprescindible para la demo, **P1** suma al efecto y **P2** es si sobra tiempo.

## Bloqueado

- [ ] **T01** Cerrar las decisiones que bloquean el motor (D8, D20, D22, D26) · dueño: — · S · P0 · bloquea a T02, T03, T05, T06

## Por hacer

- [ ] **T02** Escenario de demo en formato replay · dueño: — · M · P0 · depende de T01 (D8, D22)
- [ ] **T03** Cliente de rutas con caché y fixtures · dueño: — · M · P0 · depende de T01 (D20)
- [ ] **T04** Salidas candidatas: accesos a autopista y cruces de límite comunal · dueño: — · M · P0
- [ ] **T05** Motor de rutas: candidatas y puntaje inicial · dueño: — · L · P0 · depende de T03, T04
- [ ] **T06** Motor de rutas: actualización con cada señal · dueño: — · M · P0 · depende de T05
- [ ] **T07** Zona de búsqueda con isócronas · dueño: — · S · P0 · depende de T03
- [ ] **T08** Puntos de intercepción y margen por unidad · dueño: — · M · P0 · depende de T05, T09
- [ ] **T09** Simulador de patrullas (posición y movimiento) · dueño: — · M · P0 · depende de T02, T03
- [ ] **T10** Tools MCP del caso: `proponer_respuesta` v2 y `estado_caso` · dueño: — · M · P0 · depende de T06, T07, T08
- [ ] **T12** Del panel a la alerta: confirmación del operador y `enviar_alerta` · dueño: — · S · P1 · depende de T11
- [ ] **T13** Puntos calientes como contexto del caso · dueño: — · S · P1 · depende de T05
- [ ] **T14** Ensayo de la demo de punta a punta · dueño: — · M · P0 · depende de T11, T12

## En curso

- [ ] **T11** Panel MCP del caso: zoom, rutas, zona, unidades e intercepciones · dueño: Ignacio · L · P0 · depende de T10. Primera versión: tarjeta del caso con los datos actuales de `replay_incidente` (eventos, ruta, unidades); rutas probables, zona e intercepción llegan con T10

## En revisión

_(vacío)_

## Hecho

- [x] **T15** Definir qué pasa con la sala web frente a D25 · dueño: Ignacio · S · P2. La web se mantiene; los paneles MCP toman su paleta y son solo oscuros

## Mapa de dependencias

```mermaid
flowchart LR
  T01[T01 Decisiones] --> T02[T02 Escenario]
  T01 --> T03[T03 Cliente de rutas]
  T03 --> T05[T05 Puntaje inicial]
  T04[T04 Salidas] --> T05
  T05 --> T06[T06 Señales]
  T03 --> T07[T07 Zona]
  T02 --> T09[T09 Patrullas]
  T03 --> T09
  T05 --> T08[T08 Intercepción]
  T09 --> T08
  T06 --> T10[T10 Tools]
  T07 --> T10
  T08 --> T10
  T10 --> T11[T11 Panel]
  T11 --> T12[T12 Alerta]
  T05 --> T13[T13 Puntos calientes]
  T11 --> T14[T14 Ensayo]
  T12 --> T14
```

Camino crítico: T01 → T03 → T05 → T06 → T10 → T11 → T14. T04, T07 y T09 se pueden hacer en
paralelo desde el principio.
