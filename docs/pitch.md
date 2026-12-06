# Pitch: 2 minutos

Para el jurado. Se presenta en vivo y la demo es el producto funcionando dentro de Claude, no
una maqueta.

## El wow

> **Suena un teléfono real en la sala. En segundos, tres fuerzas de dos comunas ven el mismo
> caso en vivo, y la patrulla que le corta la ruta al auto está ahí porque el plan del turno la
> puso ahí hace un minuto.**

Son dos golpes:

1. **La llamada real.** No es una grabación: el jurado la escucha y ve cómo el caso se arma solo
   en el chat.
2. **El círculo que se cierra.** La asignación de recursos, que por sí sola es abstracta, resulta
   ser la razón por la que se atrapa al auto. Antes y durante dejan de ser dos demos: son una
   sola historia.

## Qué evalúa el jurado y cómo lo respondemos

| Criterio | Peso | Qué tiene que quedar claro |
|---|---|---|
| Impacto | 35 % | Las fuerzas que cruzan comunas detrás de un auto trabajan sobre un solo caso, y la gente está donde están los delitos graves |
| Creatividad | 25 % | No es otro dashboard: todo vive en el chat (Claude o ChatGPT), y una llamada real abre un caso que comparten todas las fuerzas |
| Funcionalidad | 25 % | La llamada, el caso y el plan corren en vivo, con datos reales de Carabineros |
| Complejidad técnica | 15 % | Recolector propio de los datos de Carabineros para todo Chile, MCP en Cloudflare con paneles en el chat, optimizador de despliegue, transcripción en vivo y orquestador de incidentes |

## Estructura

| Parte | Tiempo | Criterio |
|---|---|---|
| 1. El caso | 0:00–0:15 | Impacto |
| 2. El turno empieza (antes) | 0:15–0:40 | Funcionalidad |
| 3. La llamada (wow) | 0:40–1:25 | Impacto, creatividad, funcionalidad |
| 4. El círculo se cierra | 1:25–1:40 | Impacto |
| 5. Cómo está hecho y cierre | 1:40–2:00 | Complejidad técnica |

## Guion

### 1. El caso (0:00–0:15)

> «Julio de 2023, Vitacura. Un portonazo termina con quince móviles municipales de tres
> comunas detrás del mismo auto, cada comuna desde su propia central. Los delincuentes cruzan
> comunas en segundos. La seguridad las cruza a ciegas.»

Fuente: [Meganoticias, 24/07/2023](https://www.meganoticias.cl/nacional/420616-persecucion-vitacura-robo-auto-portonazo-dos-menores-detenidos-24-07-2023.html).
Este y otros casos están en [02-caso-frontera.md](research/02-caso-frontera.md).

### 2. El turno empieza (0:15–0:40)

En Claude, con el conector del MCP. La pregunta ya está escrita para no tipear en vivo.

1. **Pregunta:** «Soy el director de seguridad de Las Condes. Esta noche tengo 120 personas.
   ¿Dónde las pongo?», con los casos por delito de los sectores de la comuna.
2. **Lo que se ve:** Claude llama a `plan_despliegue` y el panel del mapa muestra el reparto por
   gravedad. Una unidad queda en un sector con pocos casos, pero graves.

> «Hoy se reparte por cantidad de denuncias. Nosotros repartimos por daño: de 307 casos en dos
> semanas, 61 fueron graves. Esta unidad queda aquí. Recuérdenla.»

No hay que detenerse: es la preparación del wow, no el wow.

Fuente de las cifras: Carabineros, semanas 47 y 48 de 2026, Las Condes. "Graves" son las
categorías de gravedad alta o crítica de la escala validada (D11, [11-motor.md](product/11-motor.md)).

### 3. La llamada (0:40–1:25)

1. **Suena el teléfono.** Un compañero llama desde la sala a nuestro número, en altavoz:
   «Me acaban de robar el auto en Kennedy. Eran dos, uno con pistola. Se fueron hacia el
   poniente, un auto gris.»
2. **El caso se arma solo.** En el panel de la vista del caso aparecen la transcripción, lo que
   se extrae (portonazo, auto gris, arma, hacia el poniente) y la ruta probable.
3. **El agente propone y el operador confirma.** El móvil municipal sigue a distancia (hay un
   arma) y Carabineros recibe su punto de intercepción. El agente nunca despacha solo.
4. **Antes del cruce, Vitacura ya está dentro.** La central de Vitacura aparece en el mismo caso,
   con la ruta, el auto y el arma. No hay traspaso ni llamadas: es un solo caso para todos.

> «Tres fuerzas, un solo caso, cero llamadas entre centrales.»

### 4. El círculo se cierra (1:25–1:40)

En el mapa se marca la unidad que corta la ruta: es la del plan de hace un minuto.

> «Esa patrulla está ahí porque el plan la puso ahí. Y este caso ya es un dato para el plan de
> mañana.»

### 5. Cómo está hecho y cierre (1:40–2:00)

> «Esto no es una maqueta. Construimos un recolector de los datos de Carabineros para todas
> las comunas de Chile, un optimizador que reparte a la gente según el daño y no según la
> cantidad, y un orquestador que convierte una llamada en un caso compartido por todas las
> fuerzas. Todo vive dentro del chat que ya usan, en Claude o en ChatGPT. Los delincuentes
> cruzan comunas en segundos. Ahora la seguridad también, con un solo caso para todos.»

## Lo que no decimos

- **Que el móvil municipal se detiene en el límite.** Solo lo respalda el relato de Lavín
  ([10](product/10-entrevista-lavin.md)). La prensa muestra lo contrario: los móviles cruzan,
  pero sin coordinación ([02-caso-frontera.md](research/02-caso-frontera.md)).

- **Cifras sin respaldo.** Nada de "41 % → 73 %". Entre comunas, con datos de Carabineros, el plan casi no
  cambia la cobertura (Las Condes y Vitacura: 68,7 % → 69,1 %), porque la mezcla de delitos es
  parecida. La diferencia está entre sectores, y por eso la demo usa datos de sectores.
- **La cifra negra como algo funcionando.** Las fuentes de redes existen, pero todavía no entran
  al daño esperado. Si no se conectan antes de presentar, se menciona como siguiente paso.
- **Que el agente actúa solo.** Siempre propone y una persona confirma.
- **Que la IA atiende emergencias.** La llamada la atiende el operador; el agente escucha y ayuda
  (D13).
- **Que las unidades son reales.** Las posiciones de las fuerzas son simuladas y se marcan así.

## Plan B

- Si la llamada o la red fallan, el mismo caso corre en replay (`replay_incidente`) con el
  audio guardado.
- Grabación de pantalla del pitch completo.

## Pendientes para que el guion sea verdad

Por orden de importancia:

- [ ] **El plan alimenta al durante.** Hoy las unidades del escenario están fijas en
      `backend/mcp/src/escenario.ts`. Tienen que salir de las posiciones que dejó
      `plan_despliegue`. Esto es lo que cierra el círculo.
- [ ] **Del teléfono al caso.** Un número conectado a un agente de ElevenLabs que transcribe en
      vivo, extrae los datos y abre el incidente en el orquestador. Para la demo basta un
      orquestador mínimo: un incidente, sin vigías.
- [ ] **Panel de la vista del caso que se actualiza solo:** señales que entran, ruta, central
      que se suma y punto de intercepción. Se puede partir del mapa 3D de `replay_incidente`.
- [ ] **Incidente compartido:** la central de Vitacura aparece dentro del mismo caso. Reemplaza
      a `enviar_alerta`, que hoy no guarda nada.
- [ ] **Datos de sectores de Las Condes.** Ideal: los del municipio. Si no, simulados y
      presentados como simulados.
- [ ] **Desplegar el MCP actual.** La versión publicada no tiene `dano_esperado`,
      `plan_despliegue` ni `plan_recursos`.
- [ ] **Ensayar con el guion exacto** en Claude y en ChatGPT, con la llamada real, y grabar el
      plan B.
- [ ] *Opcional:* voz por radio a la patrulla después de que el operador confirma («Patrulla 3,
      corta en Kennedy con Alonso de Córdova»). Suma wow, pero no es parte del núcleo (D24).

Ya hecho: `replay_incidente` abre el mapa 3D con la ruta, el límite comunal y las unidades.
Con el caso de la demo predice el cruce a Vitacura a las 21:09 y que Carabineros llega a cortar
la ruta en Kennedy con Alonso de Córdova antes que el auto.
