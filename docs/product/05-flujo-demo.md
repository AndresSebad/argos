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
- **Datos reales siempre que se puedan conseguir.** Todo lo que es público (datos de Carabineros, límites comunales, calles, comisarías, cuadrantes, prensa y redes) va con el dato real y su fuente. Solo se inventa lo que únicamente tendría la municipalidad (sectores internos, dotación por turno, móviles y cámaras municipales), y aun así tiene que ser verosímil y cuadrar con lo público: por ejemplo, los casos de los sectores suman lo que Carabineros dice para la comuna. Lo inventado no se rotula como simulado en el producto (ver AGENTS.md). Sin datos de personas privadas en pantalla.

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
> **Debe verse:** el mapa marca la unidad que cortó la ruta — es la del plan del momento 1. El caso se guarda como hecho y el plan del próximo turno se recalcula (`cerrar_caso`).

---

**Respaldo (Plan B):** si se cae la llamada o la red, el mismo caso corre en replay:

> **Prompt:** «Inicia el replay del caso Las Condes → Vitacura.» → `iniciar_replay`.
> Luego, cuando hace falta: «Avanza el replay.» → `avanzar_replay` (al siguiente evento o a una hora).

---

## El mundo vivo (D22, D27 a D30)

La demo no es un guion que se reproduce: es un sistema que está corriendo.

- **Siempre corriendo, sin crímenes.** Las patrullas de Carabineros y de Seguridad Ciudadana de cada comuna recorren en bucle una ronda por calles reales, dentro del sector que les asignó el plan del turno (D27).
- **Un crimen solo entra por una llamada (o un WhatsApp).** Llamamos a un número de Twilio desde un teléfono de la lista blanca, o le escribimos por WhatsApp (texto, nota de voz o ubicación). Un agente de voz extrae qué pasó, dónde, el vehículo, el arma y hacia dónde huyeron, y registra el crimen en el mapa (D29). No hay crímenes por defecto ni otra puerta.
- **El criminal decide solo.** El auto del criminal sortea su ruta entre las rutas probables del motor, con un desvío mínimo: a veces no toma la más probable (D30). El sistema no lo sabe; solo ve las señales que llegan.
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
- ✅ Mundo vivo: patrullas de las tres fuerzas en ronda por calles reales ([#37](https://github.com/AndresSebad/hack-infra-future-26/issues/37)), el crimen de la llamada entra al mundo ([#38](https://github.com/AndresSebad/hack-infra-future-26/issues/38)), el criminal sortea su ruta ([#39](https://github.com/AndresSebad/hack-infra-future-26/issues/39)) y la captura ([#42](https://github.com/AndresSebad/hack-infra-future-26/issues/42)).
- ✅ Motor táctico: rutas probables que se actualizan con cada señal, zona de búsqueda con isócronas e intercepción con margen por unidad ([#17](https://github.com/AndresSebad/hack-infra-future-26/issues/17) a [#21](https://github.com/AndresSebad/hack-infra-future-26/issues/21)), más el agente de IA que ajusta las probabilidades de las rutas ([#45](https://github.com/AndresSebad/hack-infra-future-26/issues/45)).
- ✅ Orquestador e incidente compartido entre centrales en `hack-agents`. La central vecina se suma según D19, con umbrales configurables (**[POR DEFINIR]**, `backend/agents/src/config.ts`).
- ✅ El sistema coordina y la persona supervisa: `proponer_respuesta`, `estado_caso`, `bandeja_central` y `decidir_propuesta`. Despacho automático con ventana de veto (D32, [#71](https://github.com/AndresSebad/hack-infra-future-26/issues/71)): la patrulla sale sola a los 15 s salvo que el operador la frene o la cambie ([#43](https://github.com/AndresSebad/hack-infra-future-26/issues/43)).
- ✅ Panel de patrullas (`patrullas`) que se actualiza solo cada 2,5 s, y `mover_patrulla` con confirmación ([#40](https://github.com/AndresSebad/hack-infra-future-26/issues/40)).
- ❌ Panel del caso que se actualiza solo, con rutas, zona, unidades e intercepciones ([#24](https://github.com/AndresSebad/hack-infra-future-26/issues/24)). Hoy `replay_incidente` es estático. `ver_ciudad` muestra solo las llamadas recibidas (nada inventado), y `mostrar_incidentes` muestra solo llamadas reales, prensa y redes. Ninguno de los dos muestra las patrullas ni los casos del mundo vivo.
- ✅ En el dashboard, dentro de la ventana de veto: **Frenar** con motivo (rechazo explícito) y **Cambiar** con otra unidad u otro punto y el margen recalculado (se ejecuta esa versión). Cuando la acción se ejecuta se arma el aviso a las otras centrales, marcado «aviso preparado, no se envía» ([#25](https://github.com/AndresSebad/hack-infra-future-26/issues/25)). ❌ Que ese aviso llame a `enviar_alerta`: la tool sigue aparte y exige la confirmación del operador.
- ❌ Agentes de IA del vigía, la unión y la asignación conectados a los flujos ([#51](https://github.com/AndresSebad/hack-infra-future-26/issues/51)). Existen y están probados, pero nada los llama.
- ❌ *Opcional:* la voz por radio a la patrulla.

---

## 3. El círculo se cierra

En el mapa se marca la unidad que corta la ruta: es la del plan del momento 1. Al cerrarlo (lo cierra una persona), el caso se guarda como hecho y el plan del próximo turno se recalcula y muestra qué cambió ([#31](https://github.com/AndresSebad/hack-infra-future-26/issues/31)).

**Estado:**

- ✅ `cerrar_caso` guarda el caso como hecho y `plan_despliegue` lo suma como un término aparte ([#31](https://github.com/AndresSebad/hack-infra-future-26/issues/31)).
- ❌ Marcar que la unidad que corta la ruta es la del plan depende de [#30](https://github.com/AndresSebad/hack-infra-future-26/issues/30).

> *"Los delincuentes cruzan comunas en segundos. Ahora la seguridad también, con un solo caso para todos."*

## Plan B

- Si falla la llamada o la red, el mismo caso corre en replay (`replay_incidente`) con el audio guardado.
- Las respuestas de las fuentes y el audio se guardan de antemano (como los fixtures de `tests/fixtures/treg/`), así el replay funciona sin conexión.
- Grabación de pantalla de la demo completa.

**Estado:** ✅ replay del escenario Las Condes → Vitacura con `iniciar_replay` y `avanzar_replay`; el ReplayRunner de `hack-agents` lee el mismo escenario del MCP ([#50](https://github.com/AndresSebad/hack-infra-future-26/issues/50)). ❌ Ensayo de punta a punta ([#27](https://github.com/AndresSebad/hack-infra-future-26/issues/27)) y grabación de respaldo.

---

## Ensayo ([#27](https://github.com/AndresSebad/hack-infra-future-26/issues/27))

Guía para ensayar la demo igual cada vez, en menos de 3 minutos. Los tres ensayos seguidos y el video de respaldo los hace el equipo: se anotan en el registro del final.

### Antes de empezar

1. **Revisión automática (5 s, solo lectura).** En `backend/agents`: `bun run ensayo:prod`. Llama las tools de lectura del MCP de producción en el orden de la demo y revisa que cada salida traiga fuente, período y la marca de simulado, sin patentes, RUT, teléfonos ni correos. No escribe nada. Si dice «Sin restos de un replay en la sala: AVISO», hay un incidente de un replay abierto: ciérralo antes (paso 8, con `cerrar_caso`), porque una llamada en el mismo lugar puede proponer una unidad del replay, que no se mueve.
2. **Conector.** En Claude y en ChatGPT, el conector personalizado apunta a `https://hack-mcp.andres-seba-ai.workers.dev/mcp`. Abre un chat nuevo en cada host para que tome la lista de tools actual.
3. **Dashboard Argos.** Abre `https://hack-web.andres-seba-ai.workers.dev` en una segunda pantalla. Está detrás de Cloudflare Access: entra con el correo del equipo. La barra debe decir «Operando como …». Ese correo queda como el operador de cada decisión y solo lo ve su propia central.
4. **Teléfono.** El teléfono que llama está en la lista blanca del número de Twilio. Prueba el altavoz.
5. **Plan B listo.** En el computador de la demo, `hack-agents` y la web en local (ver «Plan B sin red»), ya iniciados.

### Prompts y qué debe verse

Escribe los prompts tal cual. Si el modelo elige otra tool, repite el prompt con el nombre de la tool al final («usa plan_despliegue»).

| Paso | Prompt (Claude o ChatGPT) | Tool | Qué debe verse |
|---|---|---|---|
| 1. El turno | «Soy el director de seguridad de Las Condes. Tengo 120 personas para el turno de noche. ¿Dónde las pongo? Usa las unidades vecinales de Las Condes.» | `plan_despliegue` | Reparto por cantidad de casos al lado del reparto por daño esperado. Una unidad queda en un sector con pocos casos, pero graves. El modelo cita «Carabineros de Chile (Ley STOP)» con las semanas y dice que los casos por unidad vecinal son estimados |
| 2. Patrullas | «Muéstrame las patrullas en ronda ahora.» | `patrullas` | Panel con las patrullas de Las Condes, Vitacura y Carabineros en movimiento. El modelo dice que son simuladas |
| 3. La llamada | Un compañero llama al número desde la sala, en altavoz: «Me acaban de hacer un portonazo en Kennedy con Manquehue, en Las Condes. Eran dos, uno con pistola. Se fueron en un sedán gris por Kennedy hacia el poniente.» | (agente de voz) | La llamada termina sin errores. En el dashboard aparece el incidente con su ruta probable |
| 4. El caso | «¿Entró alguna denuncia nueva? Arma la respuesta para la más grave.» | `llamadas_recientes` y `proponer_respuesta` | Rutas probables con su probabilidad, quién sigue, quién corta (con arma, Carabineros) y que Vitacura se suma antes del cruce. Dice «simulado» y que nada sale sin confirmación |
| 5. La bandeja | «¿Qué propuestas tiene pendientes Seguridad Ciudadana de Las Condes?» (o la central que el caso nombra como dueña) | `bandeja_central` | La patrulla más cercana con ETA, rol y motivo, en estado pendiente. La unidad sigue en ronda |
| 6. La ventana de veto | Nada: se deja correr la ventana (15 s). Para mostrar el control, en otro caso: clic en **Cambiar** en el dashboard (otra unidad u otro punto, con el margen) o **Frenar** con el motivo, como la central dueña | (`decidir_propuesta` si se frena o se cambia desde el chat) | La propuesta dice «se ejecuta en N s». Sin veto, la patrulla sale sola y la bitácora dice «Ejecutó sin veto · Argos (sistema)». Con un cambio, sale la versión cambiada. Frenada, no sale nada |
| 7. Avisar | «Envía la alerta a Vitacura y Carabineros con este resumen.» Cuando el modelo pregunte, «Sí, envíala.» | `enviar_alerta` | La misma alerta para las tres centrales, marcada como envío simulado. Sin la confirmación, no envía nada |
| 8. Cerrar | «Cierra el caso: lo detuvieron en Kennedy. Está corroborado.» Después: «¿Qué cambió en el plan del turno?» | `cerrar_caso` y `plan_despliegue` | El caso queda cerrado como hecho simulado y el plan muestra qué zona subió y por qué, aparte de las cifras de Carabineros |

Si la patrulla no atrapa al auto, el paso 8 se hace igual: el cierre lo decide el operador. El auto simulado sortea su ruta (D30): a veces escapa.

Con D32 ([#71](https://github.com/AndresSebad/hack-infra-future-26/issues/71)) la patrulla sale sola después de la ventana del paso 6 y el operador puede frenarla o cambiarla en ese plazo. Los pasos 3 y 4 de `bun run ensayo` lo prueban: frenar se responde en la terminal; con `--confirmar` no se frena y el ensayo espera el despacho del sistema.

### Plan B sin red

Si falla la llamada pero hay red, usa el replay desde el chat:

| Prompt | Tool | Qué debe verse |
|---|---|---|
| «Inicia la demo del replay.» | `iniciar_replay` | El caso en su hora de inicio (21:04), sin eventos. Reinicia lo simulado para todas las centrales |
| «Avanza hasta las 21:06:30.» | `avanzar_replay` | Entra la llamada del escenario y se abre el incidente |
| «¿Cómo va el caso a las 21:07?» | `estado_caso` | Panel del caso: rutas, zona, patrullas, propuestas y bitácora. Todo simulado |
| Pasos 5 a 8 de la tabla de arriba | | Igual que en vivo |

Si no hay red, en el computador de la demo:

```sh
cd backend/agents && bun run db:local && bun run dev -- --var MODO_DIOS_CLAVE:x         # :8790, modo replay
cd frontend/web && ARGOS_LOCAL=1 ARGOS_AGENTS_URL=http://localhost:8790 bun run dev    # :3000
cd backend/agents && bun run ensayo -- --web http://localhost:3000                      # pregunta antes de confirmar y de cerrar
```

El ensayo local inyecta la misma llamada (portonazo con arma en Kennedy con Manquehue), espera el incidente, pregunta al operador antes de confirmar y de cerrar, y al final corre el replay de demo (`scripts/e2e.ts`). Muestra el dashboard local mientras corre. Sin red, el mapa base de Mapbox no carga: mira antes cómo se ve el dashboard así. Si eso también falla, pasa el video de respaldo.

Para repetir un ensayo local desde cero, reinicia `hack-agents` con un `--persist-to` nuevo: el replay deja su incidente abierto y sus unidades en el mapa, y el ensayo lo avisa en el paso 0.

### Lista: cifras con fuente y simulado dicho

Revisa en cada ensayo, en la respuesta del modelo y en lo que dice quien presenta:

- [ ] Cada cifra de casos dice «Carabineros de Chile (Ley STOP)» y las semanas (por ejemplo «semanas 47 a 48/2026»). Si el modelo no las dice, pídelas: «¿De qué fuente y qué semanas son esas cifras?».
- [ ] Los casos por unidad vecinal se dicen «estimados» a partir de la cifra de la comuna.
- [ ] Las patrullas, las propuestas, la huida del auto y el caso del replay se dicen «simulados», en voz alta.
- [ ] La llamada se presenta como una llamada de prueba nuestra, no como una denuncia real.
- [ ] Las calles, los límites comunales y los tiempos de ruta (Mapbox) se dicen reales.
- [ ] Prensa y redes (`hechos_recientes`, `mostrar_incidentes`) se presentan aparte de Carabineros, sin sumar, como publicaciones sin verificar.
- [ ] Ninguna pantalla muestra patentes, RUT, teléfonos, nombres de privados ni el correo de un operador de otra central.
- [ ] Nada se despacha, se avisa ni se cierra sin que el operador lo diga en el chat o haga clic en el dashboard (con D32, el despacho sale solo tras la ventana de veto; el cierre sigue siendo del operador).
- [ ] Los umbrales de cuándo se suma la central vecina (D19) siguen **[POR DEFINIR]**: si preguntan, se dice que son configurables.

### Registro de ensayos

| # | Fecha y hora | Host (Claude, ChatGPT o replay) | ¿Sin fallas? | Tiempo | Notas |
|---|---|---|---|---|---|
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |

Video de respaldo: carpeta del equipo (pendiente).
