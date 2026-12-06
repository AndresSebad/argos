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

## Prompts exactos (para ensayar)

Lo que se escribe en el chat, tal cual, y lo que debe verse. Los números entre corchetes son los del escenario (Las Condes → Vitacura, turno de noche).

### Momento 1 — El turno empieza (director)

> **Prompt:** «El turno de hoy es de noche. Arma el plan de despliegue para Las Condes y Vitacura con los casos de los sectores de la comuna.»
>
> **Debe verse:** Claude llama a `plan_despliegue` (con los casos por delito de los sectores). El panel del mapa muestra el reparto por cantidad al lado del reparto por daño esperado, con la fuente y el período de Ley STOP citados. Una unidad queda en un sector con pocos casos pero graves — es la que va a cortar la ruta en el momento 3. Las posiciones iniciales del caso salen de este plan (#30).

### Momento 2 — La llamada (wow)

> **La llamada no se escribe: suena.** Un compañero llama a nuestro número desde la sala, en altavoz: portonazo en Av. Kennedy, auto gris, dos personas, arma a la vista, huyen hacia el poniente.
>
> **Debe verse:** el caso se arma solo (agente de voz, transcripción en vivo). En el panel de `estado_caso` aparecen la transcripción, lo extraído y la ruta probable, con la fuente y la hora. Las tres fuerzas (central de Las Condes, Carabineros y central de Vitacura) ven el mismo caso. La propuesta sale sola (el sistema despacha tras la ventana de veto de D32): el operador ve «se despacha en N s» y puede frenar o cambiarla.
>
> **Prompt del operador (si pregunta):** «¿Cómo va el caso?» → `estado_caso` (con `hora` si quiere un momento del caso).

### Momento 3 — El círculo se cierra

> **Prompt:** «Cierra el caso.» (lo cierra una persona)
>
> **Debe verse:** el mapa marca la unidad que cortó la ruta — es la del plan del momento 1. El caso se guarda como hecho simulado y el plan del próximo turno se recalcula (`cerrar_caso`).

---

**Respaldo (Plan B):** si se cae la llamada o la red, el mismo caso corre en replay:

> **Prompt:** «Inicia el replay del caso Las Condes → Vitacura.» → `iniciar_replay`.
> Luego, cuando hace falta: «Avanza el replay.» → `avanzar_replay` (al siguiente evento o a una hora).

---

## El mundo vivo (D22, D27 a D30)

La demo no es un guion que se reproduce: es un sistema que está corriendo.

- **Siempre corriendo, sin crímenes.** Las patrullas de Carabineros y de Seguridad Ciudadana de cada comuna recorren en bucle una ronda por calles reales, dentro del sector que les asignó el plan del turno (D27). Son simuladas y el panel lo dice.
- **Un crimen solo entra por una llamada (o un WhatsApp).** Llamamos a un número de Twilio desde un teléfono de la lista blanca, o le escribimos por WhatsApp (texto, nota de voz o ubicación). Un agente de voz extrae qué pasó, dónde, el vehículo, el arma y hacia dónde huyeron, y registra el crimen en el mapa (D29). No hay crímenes por defecto ni otra puerta.
- **El criminal decide solo.** El auto simulado sortea su ruta entre las rutas probables del motor, con un desvío mínimo: a veces no toma la más probable (D30). El sistema no lo sabe; solo ve las señales que llegan.
- **El sistema coordina solo; la persona supervisa.** Elige la patrulla más cercana y el punto de intercepción y la despacha tras una ventana de veto corta; el operador puede frenarla o cambiarla (D32). La central vecina se suma antes del cruce (D19).
- **El estado vive en `hack-agents`** (D28), con Durable Objects que se despiertan cuando llega algo, sin una máquina prendida. El MCP lo lee y le manda las decisiones del operador.

## 1. El turno empieza (antes)

**Escena:** el director de seguridad de Las Condes arma el plan del turno de noche. Tiene 120 personas disponibles.

**Lo que se ve:**

1. Le pide el plan a Claude. Claude llama a `plan_despliegue` con los casos por delito de los sectores de la comuna.
2. El panel del mapa muestra el reparto por cantidad de denuncias al lado del reparto por daño esperado.
3. Una unidad queda en un sector con pocos casos, pero graves. Es la que va a cortar la ruta en el momento 3. Las posiciones iniciales del caso salen de este plan, no se ajustan a mano ([#30](https://github.com/AndresSebad/hack-infra-future-26/issues/30)).

**No usar cifras inventadas:** entre comunas, con datos de Carabineros, la diferencia es casi nula (ver [11-motor.md](11-motor.md)); el efecto se ve a nivel de sector.

**Estado:**

- ✅ Optimizador (`plan_despliegue`, `plan_recursos`, `dano_esperado`) y panel del mapa con el reparto por cantidad al lado del reparto por daño.
- ✅ Sectores de la comuna: las unidades vecinales del INE, con los casos de Carabineros repartidos entre ellas (estimados; ver `backend/mcp/src/sectores.ts`). Se reemplazan cuando tengamos los sectores del municipio.
- ❌ Que el plan entregue la posición de cada unidad para usarla en el momento 2 ([#30](https://github.com/AndresSebad/hack-infra-future-26/issues/30)). Mientras, los sectores de la flota están fijos en `backend/agents/src/mundo/flota.ts`.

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

**Estado:** el detalle del orquestador está en [12-orquestador.md](12-orquestador.md).

- ✅ Número con el agente de ElevenLabs: lista blanca y registro del crimen en plena llamada (`backend/mcp/src/voz.ts`, [#36](https://github.com/AndresSebad/hack-infra-future-26/issues/36)).
- ✅ Puerta de Twilio sin agente externo: llamada entrante o saliente (`llamar_denunciante`) con extracción por Mistral, y WhatsApp con texto, notas de voz (Voxtral) y ubicación (`backend/mcp/src/voz-twilio.ts`, `backend/mcp/src/whatsapp-twilio.ts`). Las denuncias aparecen en `ver_ciudad` y `mostrar_incidentes` como reales. ❌ El WhatsApp necesita registrar el número como sender de WhatsApp en Twilio (el sandbox ya no está en la consola nueva).
- ✅ Mundo vivo: patrullas simuladas de las tres fuerzas en ronda por calles reales ([#37](https://github.com/AndresSebad/hack-infra-future-26/issues/37)), el crimen de la llamada entra al mundo ([#38](https://github.com/AndresSebad/hack-infra-future-26/issues/38)), el criminal sortea su ruta ([#39](https://github.com/AndresSebad/hack-infra-future-26/issues/39)) y la captura ([#42](https://github.com/AndresSebad/hack-infra-future-26/issues/42)).
- ✅ Motor táctico: rutas probables que se actualizan con cada señal, zona de búsqueda con isócronas e intercepción con margen por unidad ([#17](https://github.com/AndresSebad/hack-infra-future-26/issues/17) a [#21](https://github.com/AndresSebad/hack-infra-future-26/issues/21)), más el agente de IA que ajusta las probabilidades de las rutas ([#45](https://github.com/AndresSebad/hack-infra-future-26/issues/45)).
- ✅ Orquestador e incidente compartido entre centrales en `hack-agents`. La central vecina se suma según D19, con umbrales configurables (**[POR DEFINIR]**, `backend/agents/src/config.ts`).
- ✅ El sistema propone y la persona decide: `proponer_respuesta`, `estado_caso`, `bandeja_central` y `decidir_propuesta`; los movimientos de patrullas esperan al operador ([#43](https://github.com/AndresSebad/hack-infra-future-26/issues/43)). ❌ Despacho automático con ventana de veto (D32, [#71](https://github.com/AndresSebad/hack-infra-future-26/issues/71)).
- ✅ Panel de patrullas (`patrullas`) que se actualiza solo cada 2,5 s, y `mover_patrulla` con confirmación ([#40](https://github.com/AndresSebad/hack-infra-future-26/issues/40)).
- ❌ Panel del caso que se actualiza solo, con rutas, zona, unidades e intercepciones ([#24](https://github.com/AndresSebad/hack-infra-future-26/issues/24)). Hoy `replay_incidente` es estático. `ver_ciudad` muestra solo las llamadas recibidas (ya no hay incidentes simulados), y `mostrar_incidentes` muestra solo llamadas reales, prensa y redes. Ninguno de los dos muestra las patrullas ni los casos del mundo vivo.
- ❌ Confirmar desde el panel y que eso llame a `enviar_alerta` ([#25](https://github.com/AndresSebad/hack-infra-future-26/issues/25)). La tool ya exige la confirmación del operador.
- ❌ Agentes de IA del vigía, la unión y la asignación conectados a los flujos ([#51](https://github.com/AndresSebad/hack-infra-future-26/issues/51)). Existen y están probados, pero nada los llama.
- ❌ *Opcional:* la voz por radio a la patrulla.

---

## 3. El círculo se cierra

En el mapa se marca la unidad que corta la ruta: es la del plan del momento 1. Al cerrarlo (lo cierra una persona), el caso se guarda como hecho simulado y el plan del próximo turno se recalcula y muestra qué cambió ([#31](https://github.com/AndresSebad/hack-infra-future-26/issues/31)).

**Estado:**

- ✅ `cerrar_caso` guarda el caso como hecho simulado y `plan_despliegue` lo suma como un término aparte ([#31](https://github.com/AndresSebad/hack-infra-future-26/issues/31)).
- ❌ Marcar que la unidad que corta la ruta es la del plan depende de [#30](https://github.com/AndresSebad/hack-infra-future-26/issues/30).

> *"Los delincuentes cruzan comunas en segundos. Ahora la seguridad también, con un solo caso para todos."*

## Plan B

- Si falla la llamada o la red, el mismo caso corre en replay (`replay_incidente`) con el audio guardado.
- Las respuestas de las fuentes y el audio se guardan de antemano (como los fixtures de `tests/fixtures/treg/`), así el replay funciona sin conexión.
- Grabación de pantalla de la demo completa.

**Estado:** ✅ replay del escenario Las Condes → Vitacura con `iniciar_replay` y `avanzar_replay`; el ReplayRunner de `hack-agents` lee el mismo escenario del MCP ([#50](https://github.com/AndresSebad/hack-infra-future-26/issues/50)). ❌ Ensayo de punta a punta ([#27](https://github.com/AndresSebad/hack-infra-future-26/issues/27)) y grabación de respaldo.
