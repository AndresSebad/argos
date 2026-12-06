---
name: issues
description: Cómo trabaja el equipo las tareas de hack-infra-future-26 en GitHub Issues (épica #13, T##, etiquetas, decisiones D##, ramas y PRs). Úsala al tomar, crear, actualizar o cerrar un issue, al preguntar "qué falta" o "quién tiene qué", o al abrir un PR de una tarea.
---

# Cómo trabajamos los issues

Las tareas viven **solo en GitHub Issues** del repo `AndresSebad/hack-infra-future-26`
(se sacó el kanban de `docs/plan`; no hay GitHub Project). Todo con `gh`.

## Estructura

- **Épica #13** · «El caso en vivo (fase Durante)»: agrupa todo. Cada issue dice `Parte de #13.`
- **Título:** `T## · <qué se logra>` (ej. `T21 · Mundo vivo: patrullas en ronda continua por su sector`).
  El próximo número es el T más alto + 1 (hoy el último es T24, #40).
- **Etiquetas** (siempre las tres):
  - prioridad `P0` (la demo no funciona sin esto) · `P1` · `P2`
  - `tamaño: S` · `tamaño: M` · `tamaño: L`
  - área: `área: motor` · `área: datos` · `área: mcp` · `área: panel` · `área: demo` · `área: decisión`
- **Cuerpo** (plantilla):

  ```markdown
  **Prioridad:** P0 · **Tamaño:** M · **Depende de:** #37 (T21), #23 (...)

  Parte de #13.

  **Objetivo.** Una o dos frases: qué cambia para el operador o la demo. Cita las decisiones (D22, D29...).

  **Qué hacer**
  1. Paso concreto, con archivos o tools a reusar.
  2. ...

  **Hecho cuando**
  - [ ] Criterio verificable.
  - [ ] Otro.
  ```
- Las dependencias se escriben en el cuerpo («Depende de») y se enlazan como *blocked by* cuando se pueda.

## Decisiones (D##)

- Viven en `docs/product/08-decisiones-abiertas.md` (abiertas y «tomadas» con fecha).
- Lo marcado **[POR DEFINIR]** no se resuelve en el código: se pregunta al usuario **con opciones**
  (AskUserQuestion) y, al cerrarla, se mueve a «tomadas» y se quitan los [POR DEFINIR] de
  `docs/product/12-orquestador.md` y `docs/architecture/orquestador.md`.
- Decisiones clave del momento: D22 mundo vivo continuo · D27 ronda por sector del plan ·
  D28 estado en hack-agents (Durable Objects, no el MCP) · D29 el crimen entra solo por una
  llamada (Twilio, lo hace Andrés) · D30 el criminal sortea su ruta con desvío mínimo 20 % y
  semilla (el sistema no la ve).
- Ojo con números repetidos entre ramas (pasó con D27 vs. D31): revisar `dev` y la rama de V1TSO antes de numerar.

## Tomar un issue

1. Ver estado: `gh issue list --state open --limit 50 --json number,title,assignees,labels`.
2. Asignarse y avisar: `gh issue edit N --add-assignee @me` y un comentario corto con la rama y
   hacia dónde va el PR. Si otro ya lo tiene, coordinar en un comentario, no pisarlo.
3. Rama propia desde la base correcta:
   - trabajo sobre el orquestador `backend/agents` → sale de `feat/hack-agents` (de V1TSO) y el
     PR va hacia esa rama (o hacia `dev` cuando la suya entre);
   - lo demás → sale de `dev`, PR hacia `dev`.
4. Antes del PR: en `backend/agents` `bun run typecheck && bun run test` (y `wrangler dev --local`
   para probar rutas); en `backend/mcp` `bun run smoke` y `bun run host` (AGENTS.md).
   Si falta bun en el PATH: `export PATH=/opt/homebrew/bin:$PATH`.
5. PR con: qué hace, pruebas corridas, límites. `Cierra #N` si lo completa. Commits en español,
   estilo `feat(agents): ... (#N)`.
6. Commit y push **solo cuando el usuario lo pide**. Nunca subir secretos (`VOZ_SECRETO`,
   `VOZ_NUMEROS` son secretos de wrangler).

## Quién tiene qué (6 dic 2026)

| Persona | Issues |
|---|---|
| V1TSO | motor táctico y orquestador `hack-agents`: #16–#21, #38 (crimen de la llamada entra al mundo vivo), #39 (criminal elige ruta) |
| Lucas-CE | #37 mundo vivo: PR #41 ya fusionado en `feat/hack-agents` (aún no en `dev`, por eso #37 sigue abierto; falta: sectores desde #30) |
| AndresSebad | #36 llamada con Twilio (reusa lo de `backend/mcp/src/voz.ts`, commit 4224883) |
| IgnacioPalma | #24 panel MCP del caso |
| Libres | #15, #22, #23, #25, #26, #27, #30, #31, #40 (ver y mover patrullas desde el MCP) |

Esto cambia: confirmar siempre con `gh issue list` antes de afirmarlo.

## Reglas del producto que afectan a los issues

- Primero la tool MCP, después la pantalla. Tools en español, `structuredContent` con fuente y período.
- El agente propone, la persona decide: nada despacha ni mueve unidades sin confirmación
  explícita del operador (`operador` / `confirmado_por_operador`).
- Datos de demo: lo público va real y con fuente; lo inventado, verosímil y `simulado: true`.
- Privacidad Ley 21.719: sin RUT, teléfonos, patentes ni nombres.
