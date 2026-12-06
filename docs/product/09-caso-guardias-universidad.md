# 9. Caso de uso: guardias de la universidad

Un caso más simple y concreto para probar la idea con usuarios reales: el equipo de seguridad de nuestra universidad.

> **Nota (2026-12-05):** este caso es anterior al cambio de foco hacia la coordinación entre fuerzas ([10-entrevista-lavin.md](10-entrevista-lavin.md)). Su fase "Después" ya no aplica y su papel en el producto está abierto (D10 en [08-decisiones-abiertas.md](08-decisiones-abiertas.md)).

## Por qué este caso

- **Usuarios reales y accesibles:** podemos hablar con ellos esta semana, verlos trabajar y probar con ellos.
- **Problema acotado:** un campus, pocas cámaras, un equipo y una central.
- **Demo controlada:** simulamos las cámaras con teléfonos y los "incidentes" los actúa el equipo, así no se graba a nadie que no haya dado su consentimiento.
- **Las mismas tres fases:** antes, durante y después, a escala de campus.

## Paso 1: conversar con los guardias

Objetivo: entender qué hacen hoy, no venderles la idea. Se pregunta por hechos concretos, no por opiniones.

### Guía de entrevista (20 a 30 minutos)

**Su trabajo hoy**
1. ¿Cómo es un turno normal? ¿Cuántos guardias hay y cómo se reparten?
2. ¿Hay central de cámaras? ¿Cuántas cámaras hay y cuántas personas las miran?
3. ¿Cómo se comunican entre ustedes? (radio, WhatsApp, teléfono)
4. ¿Dónde anotan lo que pasa? (bitácora en papel, planilla, sistema)

**El último incidente**
5. Cuéntenme el último robo o incidente que tuvieron. ¿Cómo se enteraron?
6. ¿Cuánto tiempo pasó entre que ocurrió y que ustedes llegaron?
7. ¿Qué información les faltó en ese momento?
8. Después, ¿cómo buscaron al responsable? ¿Revisaron grabaciones? ¿Cuánto se demoraron?

**Lo que pasa fuera de su radar**
9. ¿Se enteran de robos por redes sociales o por los estudiantes (por ejemplo, cuentas de "confesiones")?
10. ¿Hay zonas u horarios donde saben que pasa más? ¿Cómo lo saben?

**Cierre**
11. Si pudieran cambiar una sola cosa de su trabajo, ¿cuál sería?
12. ¿Podemos volver a mostrarles algo y que lo prueben?

### Qué anotar

- Herramientas que usan hoy y su principal frustración.
- Tiempos reales: hasta enterarse, hasta llegar y hasta revisar grabaciones.
- Una frase textual que resuma el problema. Sirve para abrir el pitch.

## Paso 2: la demo con teléfonos como cámaras

### Cómo funciona

```
Teléfono (página /camara)                Backend                         Central (página /central)
 ─ cámara del navegador  ── cuadro c/1-2 s ─▶ visión (Claude)   ── evento ──▶ alerta con foto y lugar
                                              ¿hay algo raro?                 el guardia confirma o descarta
                                              guarda cuadro + descripción
```

- Cada teléfono abre una página web, elige su ubicación ("Entrada norte", "Estacionamiento", "Biblioteca") y empieza a transmitir.
- El backend analiza un cuadro cada 1 o 2 segundos y describe lo que ve: personas, objetos, acciones y situaciones de riesgo.
- La central muestra el plano del campus con las cámaras, las alertas y la bitácora automática.

No hace falta instalar nada ni comprar hardware. Basta con la web que ya tenemos en Cloudflare.

### Las tres fases en el campus

| Fase | Qué se ve | Efecto wow |
|---|---|---|
| **Antes** | Mapa del campus con los incidentes del último mes: bitácora de los guardias + publicaciones en redes (cuentas de confesiones, Instagram por ubicación, X) | Se ve que la mayoría de los robos de bicicletas pasan en un mismo estacionamiento, de 18:00 a 20:00, y que muchos nunca llegaron a la bitácora |
| **Durante** | Un integrante del equipo actúa un robo de bicicleta frente a una "cámara" | En segundos, la central recibe la alerta con foto, lugar y descripción: *"persona manipulando candado de bicicleta, chaqueta roja, mochila negra"*. El guardia la confirma con un toque |
| **Después** | El guardia escribe: *"persona con chaqueta roja y mochila negra"* | El sistema encuentra el momento exacto en las 3 cámaras y arma la ruta de la persona por el campus. Revisar grabaciones pasa de horas a segundos |

### Formatos posibles

| Formato | Ventaja | Riesgo |
|---|---|---|
| **Grabada** | Controlada y se puede editar | Menos impacto |
| **En vivo en el escenario** con 2 o 3 teléfonos | Mucho impacto: el jurado ve la alerta llegar | Depende de la red y la iluminación |
| **Los guardias la usan de verdad** durante una prueba de un día | La más realista: entrega datos y testimonios reales | Necesita autorización de la universidad |

Recomendación: hacer la prueba con los guardias, grabarla y en el escenario hacer la fase "Durante" en vivo, con la grabación como respaldo.

## Límites (no negociables)

- **Sin reconocimiento facial.** El sistema describe ropa, objetos y acciones; no identifica personas. La biometría es un dato sensible en la Ley 21.719.
- **Solo actuado o con consentimiento.** Los incidentes los actúa el equipo. Si se graba en espacios comunes, con aviso visible y autorización de la universidad.
- **Las grabaciones se borran** después de la demo y de la prueba.
- **El guardia decide.** El sistema sugiere y el humano confirma o descarta. Nunca actúa solo.

## Qué hay que construir

| Pieza | Esfuerzo |
|---|---|
| Página `/camara`: cámara del navegador y envío de cuadros | Bajo |
| Endpoint que recibe cuadros, llama a visión y guarda en R2 | Bajo a medio |
| Página `/central`: plano del campus, alertas y bitácora | Medio |
| Búsqueda en lenguaje natural sobre las descripciones guardadas | Medio |
| Fuentes de redes acotadas al campus (confesiones, ubicación) | Bajo: ya existen las fuentes |

## Próximos pasos

1. Coordinar la conversación con los guardias.
2. Pedir autorización a la universidad para una prueba.
3. Prototipo mínimo: un teléfono, una alerta y la central.
4. Prueba con los guardias, con grabación.
