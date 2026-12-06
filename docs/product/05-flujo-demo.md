# 5. Flujo de la demo

La demo es **una sola historia** que recorre las dos fases de un delito: **antes** (prevención) y **durante** (respuesta). El **después** queda fuera (ver [01-problema.md](01-problema.md)). El guion hablado está en el [pitch](../pitch.md).

La historia: empieza el turno, el director arma el plan, entra una llamada real por un portonazo y la patrulla que corta la ruta es la que el plan puso ahí. Así se muestra lo mismo en las dos fases: si las fuerzas de seguridad actúan como una sola, se llega antes y a donde importa.

## El wow

> **Suena un teléfono real en la sala. En segundos, tres fuerzas de dos comunas ven el mismo caso en vivo, y la patrulla que le corta la ruta al auto está ahí porque el plan del turno la puso ahí hace un minuto.**

## Principios

- **Lo más realista posible.** La historia se basa en el caso real que nos contó Lavín ([10-entrevista-lavin.md](10-entrevista-lavin.md)).
- **Una llamada real, con replay de respaldo.** La llamada se hace en vivo, no se graba (D24). Si algo falla, el mismo caso corre en replay con el audio guardado.
- **Todo dentro del chat.** Lo que se ve son paneles que abre el MCP en Claude o ChatGPT, no una web aparte (D25).
- **Comparar contra cómo se hace hoy.** El plan se muestra al lado del reparto por cantidad, y el caso al lado de lo que pasa hoy en el límite comunal.
- **Datos reales siempre que se puedan conseguir.** Todo lo que es público (datos de Carabineros, límites comunales, calles, comisarías, cuadrantes, prensa y redes) va con el dato real y su fuente. Solo se inventa lo que únicamente tendría la municipalidad (sectores internos, dotación por turno, móviles y cámaras municipales), y aun así tiene que ser verosímil y cuadrar con lo público: por ejemplo, los casos de los sectores suman lo que Carabineros dice para la comuna. Lo inventado se marca como simulado. Sin datos de personas privadas en pantalla.

## Estructura (2 minutos)

| Momento | Usuario | Qué se ve | Tiempo |
|---|---|---|---|
| El turno empieza | Director de seguridad municipal | El plan por gravedad deja una unidad en un sector con pocos casos, pero graves | 25 s |
| La llamada (wow) | Central de Las Condes + Carabineros + central de Vitacura | La llamada abre un caso que las tres fuerzas ven en vivo, antes del cruce de comuna | 45 s |
| El círculo se cierra | — | La patrulla que corta la ruta es la que puso el plan | 15 s |

---

## El mundo vivo (D22, D27 a D30)

La demo no es un guion que se reproduce: es un sistema que está corriendo.

- **Siempre corriendo, sin crímenes.** Las patrullas de Carabineros y de Seguridad Ciudadana de cada comuna recorren en bucle una ronda por calles reales, dentro del sector que les asignó el plan del turno (D27). Son simuladas y el panel lo dice.
- **Un crimen solo entra por una llamada.** Llamamos a un número de Twilio desde un teléfono de la lista blanca. Un agente de voz extrae qué pasó, dónde, el vehículo, el arma y hacia dónde huyeron, y registra el crimen en el mapa (D29). No hay crímenes por defecto ni otra puerta.
- **El criminal decide solo.** El auto simulado sortea su ruta entre las rutas probables del motor, con un desvío mínimo: a veces no toma la más probable (D30). El sistema no lo sabe; solo ve las señales que llegan.
- **El sistema propone, la persona decide.** Propone la patrulla más cercana y el punto de intercepción; el operador confirma (D16). La central vecina se suma antes del cruce (D19).
- **El estado vive en `hack-agents`** (D28), con Durable Objects que se despiertan cuando llega algo, sin una máquina prendida. El MCP lo lee y le manda las decisiones del operador.

## 1. El turno empieza (antes)

**Escena:** el director de seguridad de Las Condes arma el plan del turno de noche. Tiene 120 personas disponibles.

**Lo que se ve:**

1. Le pide el plan a Claude. Claude llama a `plan_despliegue` con los casos por delito de los sectores de la comuna.
2. El panel del mapa muestra el reparto por cantidad de denuncias al lado del reparto por daño esperado.
3. Una unidad queda en un sector con pocos casos, pero graves. Es la que va a cortar la ruta en el momento 3. Las posiciones iniciales del caso salen de este plan, no se ajustan a mano ([#30](https://github.com/AndresSebad/hack-infra-future-26/issues/30)).

**No usar cifras inventadas:** entre comunas, con datos de Carabineros, la diferencia es casi nula (ver [11-motor.md](11-motor.md)); el efecto se ve a nivel de sector.

**Qué se necesita:** optimizador (hecho: `plan_despliegue`), panel del mapa (hecho), datos de sectores de la comuna (falta) y que el plan entregue la posición de cada unidad para usarla en el momento 2 (falta).

---

## 2. La llamada (durante)

**Escena:** un portonazo en Las Condes. Los delincuentes huyen en auto hacia Vitacura.

**Lo que se ve:**

1. **Suena el teléfono.** Un compañero llama a nuestro número desde la sala, en altavoz: portonazo en Av. Kennedy, auto gris, dos personas, **arma a la vista**, huyen hacia el poniente.
2. **El caso se arma solo.** Un agente de ElevenLabs transcribe en vivo. En el panel de la vista del caso aparecen la transcripción, lo extraído y la ruta probable.
3. **El agente propone y el operador confirma.** El móvil municipal más cercano sigue a distancia (hay un arma). Carabineros recibe su punto de intercepción. El agente nunca despacha solo.
4. **Vitacura ya está dentro.** Antes de que el auto cruce, la central de Vitacura aparece en el mismo caso, con la ruta, el auto y el arma. **Hoy**, cada comuna sigue al auto desde su propia central: en julio de 2023, quince móviles municipales de tres comunas persiguieron al mismo auto ([02](../research/02-caso-frontera.md)).
5. *Opcional:* tras la confirmación, una voz le habla a la patrulla por radio: «Patrulla 3, corta en Kennedy con Alonso de Córdova» (D24).

**Caso real de base:** el ejemplo de la frontera Las Condes–Vitacura que contó Lavín, más casos de prensa de huidas que cruzan comunas en el sector oriente ([02-caso-frontera.md](../research/02-caso-frontera.md)). La prensa muestra móviles municipales que cruzan sin coordinación, no que se detengan en el límite: la demo cuenta esa versión.

**Qué se necesita:** número de teléfono con el agente de ElevenLabs, orquestador mínimo (un incidente, sin vigías), panel de la vista del caso que se actualiza solo, incidente compartido entre centrales y unidades simuladas de las tres fuerzas. El detalle del orquestador está en [12-orquestador.md](12-orquestador.md).

---

## 3. El círculo se cierra

En el mapa se marca la unidad que corta la ruta: es la del plan del momento 1. Al cerrarlo (lo cierra una persona), el caso se guarda como hecho simulado y el plan del próximo turno se recalcula y muestra qué cambió ([#31](https://github.com/AndresSebad/hack-infra-future-26/issues/31)).

> *"Los delincuentes cruzan comunas en segundos. Ahora la seguridad también, con un solo caso para todos."*

## Plan B

- Si falla la llamada o la red, el mismo caso corre en replay (`replay_incidente`) con el audio guardado.
- Las respuestas de las fuentes y el audio se guardan de antemano (como los fixtures de `tests/fixtures/treg/`), así el replay funciona sin conexión.
- Grabación de pantalla de la demo completa.
