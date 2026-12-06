---
name: issues
description: Cómo trabaja el equipo las tareas de hack-infra-future-26 en GitHub Issues (épica #13, T##, etiquetas, decisiones D##, ramas, PRs y cierre). Úsala al tomar, implementar, actualizar o cerrar un issue, al preguntar "qué falta" o "quién tiene qué", o al abrir un PR de una tarea.
---

# Cómo trabajamos los issues

Las tareas viven **solo en GitHub Issues** del repo `AndresSebad/hack-infra-future-26`
(se sacó el kanban de `docs/plan`; no hay GitHub Project). Todo con `gh`.

## Estructura

- **Épica #13** · «El caso en vivo (fase Durante)»: agrupa todo. Cada issue dice `Parte de #13.`
- **Título:** `T## · <qué se logra>` (ej. `T21 · Mundo vivo: patrullas en ronda continua por su sector`).
  El próximo número es el T más alto + 1 (hoy el último es T33, #51).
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

## El flujo completo

Cuando el usuario te pide tomar un issue, hazlo **de punta a punta**: tomar → implementar →
verificar → PR → cerrar. El cierre del issue es el paso final, no opcional.

### 1. Tomar

1. Ver estado: `gh issue list --state open --limit 50 --json number,title,assignees,labels`.
2. Asignarse y avisar: `gh issue edit N --add-assignee @me` y un comentario corto con la rama y
   hacia dónde va el PR. Si otro ya lo tiene, coordinar en un comentario, no pisarlo.
   No tengas más de dos issues a la vez.

### 2. Implementar

3. Rama propia desde la base correcta:
   - trabajo sobre el orquestador `backend/agents` → sale de `feat/hack-agents` (de V1TSO) y el
     PR va hacia esa rama (o hacia `dev` cuando la suya entre);
   - lo demás → sale de `dev`, PR hacia `dev`.
4. Commits en español, estilo `feat(agents): ... (#N)`. Nunca subir secretos (`VOZ_SECRETO`,
   `VOZ_NUMEROS` son secretos de wrangler).

### 3. Verificar (antes del PR)

5. En `backend/agents`: `bun run typecheck && bun run test` (y `wrangler dev --local` para probar
   rutas). En `backend/mcp`: `bun run smoke` y `bun run host` (AGENTS.md).
   Si falta bun en el PATH: `export PATH=/opt/homebrew/bin:$PATH`.

### 4. PR

6. PR con: qué hace, pruebas corridas, límites. `Cierra #N` si lo completa. Commit y push forman
   parte del flujo: van cuando el usuario te pide tomar el issue (esa es la autorización).
   Nunca mergees el PR por cuenta propia.

### 5. Cerrar el issue — cuando esté listo

7. Verificar que se cumplieron **todos** los criterios de aceptación del issue. Si falta algo,
   no se cierra: se dice qué falta y se deja abierto.
8. Si el PR apunta a la rama por defecto y lleva `Cierra #N`, GitHub cierra el issue al mergear:
   verificar con `gh issue view N`.
9. Si el PR va a otra rama (p. ej. `feat/hack-agents`) o aún no mergea, cerrar el issue a mano:

   ```bash
   gh issue close N --comment "<qué se hizo y cómo se verificó; qué quedó pendiente, si algo>"
   ```

   El comentario dice qué se hizo y cómo se verificó (tests, smoke, host) y qué queda fuera
   (p. ej. verificación en navegador que queda para la demo). Así el issue no se cierra a ciegas.
10. Confirmar el cierre con `gh issue view N` y reportarlo al usuario.

## Quién tiene qué (6 dic 2026)

| Persona | Issues |
|---|---|
| V1TSO | #22 (T09 · Simulador de patrullas) |
| Lucas-CE | sin asignados (#37 cerrado: mundo vivo fusionado en `feat/hack-agents`, #40 cerrado) |
| AndresSebad | #36 (T20 · Agente de ElevenLabs) |
| IgnacioPalma | #24 (T11 · Panel MCP del caso) |
| Libres | #23 (T10), #25 (T12), #26 (T13), #27 (T14), #30 (T16), #31 (T17), #45 (T28), #50 (T32), #51 (T33) |

Esto cambia: confirmar siempre con `gh issue list` antes de afirmarlo.

## Reglas del producto que afectan a los issues

- Primero la tool MCP, después la pantalla. Tools en español, `structuredContent` con fuente y período.
- El agente propone, la persona decide: nada despacha ni mueve unidades sin confirmación
  explícita del operador (`operador` / `confirmado_por_operador`).
- Datos de demo: lo público va real y con fuente; lo inventado, verosímil y `simulado: true`.
- Privacidad Ley 21.719: sin RUT, teléfonos, patentes ni nombres.
