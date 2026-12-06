# Pitch — 2 minutos

Pitch de hackathon. Audiencia: jurado. Duración: 2 minutos.

**Wow:** la demo interactiva (mapa 3D + traspaso en vivo). No una frase, no una promesa — el espectador ve el mapa cambiar de cantidad a daño esperado y ve el auto cruzar el límite comunal.

**Caso real:** Las Condes → Vitacura, el caso de Lavín ([10-entrevista-lavin.md](product/10-entrevista-lavin.md)). La demo no muestra un caso inventado: muestra el caso que nos contó una persona real.

**No es:** "todos podemos usar esto". Es "esto cambia cómo trabaja este usuario real" — el director de seguridad de una comuna y la central de monitoreo.

## Estructura (4 actos)

| Acto | Tiempo | Qué pasa |
|---|---|---|
| **Hook** | 0:00–0:20 | La frase que duele, sin contexto |
| **Problema** | 0:20–0:50 | Lavín: el móvil que se detiene en el límite + el reparto por cantidad |
| **Demo (wow)** | 0:50–1:50 | La demo interactiva: antes y durante |
| **Cierre** | 1:50–2:00 | La frase + "es el caso real de Lavín" + el ask |

## Script

### 1. Hook (0:00–0:20)

> *«Los delincuentes no respetan los límites comunales. La seguridad tampoco debería.»*

Sin contexto, sin explicación. El jurado escucha la frase y ya está pensando en el problema.

### 2. Problema (0:20–0:50)

> «Lavín nos contó esto: un móvil de Las Condes sigue a un delincuente, este cruza a Vitacura, y el móvil se detiene. Nadie toma el seguimiento.»
> «Y al mismo tiempo, la comuna reparte 120 personas por turno por cantidad de denuncias — no por daño. Un sector con pocos delitos pero armas queda casi sin cobertura.»

Tres problemas, uno en cada frase:

- **P1** recursos mal repartidos (cantidad, no gravedad)
- **P2** sin coordinación en vivo (el traspaso se pierde)
- **P3** cifra negra invisible (lo no denunciado no se ve)

### 3. Demo — wow (0:50–1:50)

La demo interactiva (`demo-motor.html`), modo replay, datos simulados pero el caso real de Lavín.

> **Nota sobre el caso real:** la demo usa el caso de Lavín (Las Condes→Vitacura). El playlist "Atrapados" de Meganoticias ([link](https://www.youtube.com/playlist?list=PLNJ7mzVqQ8Uv-05OieumabgoJ9H6wy3Be)) da casos reales de criminalidad para validar los números: por ejemplo, "Atrapados 133 — bandas criminales se esconden en casas de familiares". El objetivo es que el pitch diga "no es una simulación inventada" con algo verificable.

**Fase 1 — Antes (~40 s):**

> «Esto es el motor. Mira el mapa: cada bloque es un sector. El reparto actual asigna por cantidad de denuncias. Ahora cambia a daño esperado: Kennedy tiene 42 denuncias —pocas— pero 520 puntos de daño. El reparto actual deja 8 personas ahí; el plan por daño pone 43. Cobertura sube de 41% a 73%.»

El wow: el mapa cambia de cantidad a daño. El espectador ve que el mismo 120 personas se mueve a otro lugar.

**Fase 2 — Durante (~40 s):**

> «Ahora durante. 21:04 — portonazo en Kennedy. El agente escucha la llamada, extrae: portonazo, auto gris, dos personas, arma a la vista, huyen por Av. Kennedy hacia el poniente. El operador confirma. 21:09 — el auto cruza a Vitacura. Hoy se pierde. Con nosotros, tres fuerzas reciben la misma alerta en segundos.»

El wow: el auto cruza el límite y el traspaso pasa. Tres fuerzas, una sola alerta, cero llamadas telefónicas.

### 4. Cierre (1:50–2:00)

> «No es una simulación inventada. Es el caso real de Lavín — Las Condes y Vitacura. Qué necesitamos: validación con un director de seguridad, datos abiertos, y que alguien nos cuente su caso.»

## Lo que se ve en pantalla

| Acto | Pantalla |
|---|---|
| Hook | Título + frase |
| Problema | Mapa 3D estático o slide del caso de Lavín |
| Demo | `demo-motor.html` completo (3D + mapa 2D) |
| Cierre | Pantalla con las dos fases y la frase |

## Lo que falta (datos reales)

- [x] **Link del canal de YouTube** — playlist: `https://www.youtube.com/playlist?list=PLNJ7mzVqQ8Uv-05OieumabgoJ9H6wy3Be`
  - Es **"Atrapados" de Meganoticias** (3,5M suscriptores) — un programa de criminalidad con casos reales: bandas criminales en casas de familiares, robo a mano armada, Carabineros en procedimientos. El primer video visible es "Atrapados 133".
  - Esto nos da casos reales de criminalidad para validar la demo.
- [ ] **Validar los números de la demo** (602 casos, 1446 puntos de daño, 41%→73%) con datos reales (Ley STOP + el contexto de "Atrapados").
- [ ] **D7** — qué pide el hackathon (enunciado y criterios de evaluación).
- [ ] **D6** — métrica principal (cobertura ponderada por gravedad · tiempo de respuesta · traspasos entre comunas · cifra negra capturada).

## Plan B

- Grabación de pantalla de la demo, por si falla la red o una fuente.
- Los datos de la demo (replay) guardados de antemano, como los fixtures de `tests/fixtures/treg/`.
