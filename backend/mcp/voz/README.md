# Puerta de voz

Hay dos formas de atender la llamada. Las dos registran el crimen con la misma lógica (`armarCrimen`:
categoría de Carabineros, gravedad D11, esquina o geocodificador, sin datos personales) en D1
`crimenes_llamada`, y las dos se leen desde el MCP con la tool `llamadas_recientes`.

## Opción A: solo Twilio (funciona en cuenta trial)

```
Teléfono ──► Twilio ──► POST /voz/entrante        (firma de Twilio + lista blanca)
                   ├──► POST /voz/twilio/que      «¿Qué pasó?»        <Gather input="speech" es-CL>
                   ├──► POST /voz/twilio/donde    «¿Dónde?»           → registra el crimen
                   ├──► POST /voz/twilio/comuna   solo si la esquina es ambigua
                   └──► POST /voz/twilio/detalles huida, vehículo, arma → actualiza y corta

Claude / ChatGPT ──► /mcp: llamadas_recientes ──► proponer_respuesta ──► enviar_alerta (con confirmación)
```

El código está en [src/voz-twilio.ts](../src/voz-twilio.ts). No usa `<ConversationRelay>`, `<Stream>` ni
`<Record>`, que están bloqueados en las cuentas trial. Twilio transcribe y este worker entiende el texto
con reglas (sin LLM): comuna dicha, arma, vehículo y huida.

Puesta en marcha:

1. Secretos del worker (nunca en el repo ni en el chat):
   ```bash
   cd backend/mcp
   bunx wrangler secret put TWILIO_AUTH_TOKEN   # Auth Token de la consola de Twilio
   bunx wrangler secret put VOZ_NUMEROS         # números verificados que pueden llamar, separados por coma
   ```
   Sin estos dos secretos la línea dice «no está configurada» y corta.
2. Desplegar: `bun run deploy`.
3. En Twilio, el número trial → Voice → «A call comes in»: Webhook, HTTP POST,
   `https://hack-mcp.andres-seba-ai.workers.dev/voz/entrante`.
4. Llamar desde un número verificado y decir «me hicieron un portonazo», luego «Kennedy con
   Manquehue en Las Condes», luego «se fueron en un sedán gris por Kennedy hacia el poniente».
5. En Claude: «¿qué denuncias entraron?» → `llamadas_recientes` → `proponer_respuesta`.

**Entender la llamada con un LLM (recomendado):** con el secret `LLM_API_KEY`, cada respuesta pasa por
Mistral (`mistral-small-latest`, API compatible con OpenAI, igual que `backend/ingest`). El modelo solo
extrae tipo, categoría Ley STOP, lugar, comuna, huida, vehículo, personas y arma
([src/voz-llm.ts](../src/voz-llm.ts)); la gravedad sale de la categoría y las coordenadas del
geocodificador. Corrige errores del reconocimiento de voz («pórtico» → portonazo) y entiende hitos
(«Universidad del Desarrollo»). Sin clave, o si falla o tarda más de 7 s, quedan las reglas.

```bash
bunx wrangler secret put LLM_API_KEY   # clave de Mistral; opcionales LLM_BASE_URL y LLM_MODEL
```

**En el mapa:** `ver_ciudad` y `mostrar_incidentes` suman las llamadas con punto de la ventana, con
`reportado_por: "Llamada a la central"` (el resto sigue simulado). Si solo se sabe la comuna, el punto
es el centro de la comuna con `precision: "comuna"` (aproximado). Los hitos se buscan como POI en la
Search Box API de Mapbox.

**Que Twilio te llame (sin llamada internacional):** la tool MCP `llamar_denunciante` le pide a la
API de Calls que llame al primer número de `VOZ_NUMEROS` (o al que se indique, si está en la lista).
Al contestar sigue el mismo flujo desde `/voz/entrante`. Necesita además:

```bash
bunx wrangler secret put TWILIO_ACCOUNT_SID   # AC..., de la consola de Twilio
# Opcional: TWILIO_NUMERO (si no, usa el primer número de la cuenta) y
# VOZ_URL_PUBLICA (si no, la URL por la que llega el MCP: hack-mcp.andres-seba-ai.workers.dev)
```

En Claude: «llámame» → contestas, aprietas una tecla después del aviso del trial y dictas la denuncia.

Límites de la cuenta trial: solo llaman números verificados (hasta 5) y del mismo país, cada llamada
parte con el aviso de cuenta trial y hay 75 minutos de voz.

## Opción B: agente de ElevenLabs

La única forma de meter un crimen en el mundo vivo de la demo (D29, issue
[#36](https://github.com/AndresSebad/hack-infra-future-26/issues/36)). Se llama a un número, un
agente de ElevenLabs conversa en español, extrae los datos y los registra en el mapa durante la
llamada.

```
Teléfono ──► Twilio ──► Agente ElevenLabs ──► POST /voz/inicio   (¿el número está en la lista blanca?)
                              │
                              └─────────────► POST /voz/crimen   (registrar_crimen, en plena llamada)
                                                    │
                                                    ├─► D1 crimenes_llamada
                                                    └─► hack-agents POST /voz/crimen (binding AGENTS)
```

El código está en [src/voz.ts](../src/voz.ts) y el contrato en
[src/voz-contrato.ts](../src/voz-contrato.ts). `hack-agents` puede importar el contrato directo.

## Archivos

| Archivo | Qué es |
|---|---|
| [prompt.md](prompt.md) | Primer mensaje y system prompt del agente |
| [registrar_crimen.json](registrar_crimen.json) | Definición de la webhook tool, como referencia para el dashboard |
| [../src/esquinas.json](../src/esquinas.json) | 7.267 cruces de calles de las comunas de D23, de OpenStreetMap (ODbL). Se regenera con `bun scripts/esquinas.ts` |

## Cómo se ubica el lugar

1. **Lugar conocido** del escenario de la demo, solo si coincide completo.
2. **Esquina** («Kennedy con Manquehue», «Apoquindo y Tobalaba»): se busca en `src/esquinas.json`, sin
   red. Incluye cruces a distinto nivel, como Manquehue sobre Kennedy. Si hay varias esquinas con
   esos nombres en lugares distintos, el agente pregunta la comuna.
3. **Geocodificador** (Mapbox) para direcciones con número. Los resultados que son solo una calle se
   descartan: Mapbox no resuelve esquinas y devuelve el centro de una calle, que puede quedar a
   kilómetros (probado: «Kennedy & Manquehue» cayó en Cerrillos).
4. **Sin ubicar:** el crimen se registra igual y el agente pide una esquina o una referencia.

## Puesta en marcha

Hay que hacerlo a mano una vez. Necesita cuentas de ElevenLabs y Twilio.

1. **Secretos del worker** (nunca en el repo):
   ```bash
   cd backend/mcp
   openssl rand -hex 32 | bunx wrangler secret put VOZ_SECRETO
   bunx wrangler secret put VOZ_NUMEROS   # nuestros números, separados por coma: +56 9 ..., +56 9 ...
   ```
   Para probar en local, pon los mismos valores en `backend/mcp/.dev.vars`, que git ignora.
2. **Número:** comprar un número de voz en Twilio. ElevenLabs no vende números.
   **Por confirmar:** si Twilio entrega números de Chile para esto o si usamos uno de EE. UU.
   (llamar a EE. UU. desde Chile tiene costo para quien llama).
3. **Agente** en ElevenLabs → Agents → Create:
   - Idioma: español. Voz: una voz en español latino.
   - Primer mensaje y system prompt: copiar de [prompt.md](prompt.md).
   - Tools: activar `end_call` (system tool) y crear la webhook tool `registrar_crimen` con los
     campos de [registrar_crimen.json](registrar_crimen.json). El header `Authorization` es de
     tipo **Secret**, con valor `Bearer <VOZ_SECRETO>`.
   - Variables dinámicas: `autorizado` y `token_llamada` (las llena el webhook de inicio).
4. **Lista blanca:** en la pestaña Security del agente, activar «Fetch initiation client data from a
   webhook» y poner la URL `https://<worker-del-mcp>/voz/inicio?clave=<VOZ_SECRETO>`.
5. **Conectar el número:** ElevenLabs → Agents → Phone Numbers → Import from Twilio (SID y token de
   Twilio) y asignar el agente a las llamadas entrantes.
6. **Probar:** llamar desde un número de la lista y decir «me hicieron un portonazo en Kennedy con
   Manquehue». Revisar lo que llegó:
   ```bash
   curl -H "Authorization: Bearer $VOZ_SECRETO" https://<worker-del-mcp>/voz/crimenes
   ```
   Llamar desde otro número: el agente debe decir que no está autorizado y cortar.

## Pendiente de verificar en la documentación de ElevenLabs

Lo que no se pudo confirmar al escribir esto (2026-12-06):

- El nombre exacto de la variable de sistema del id de la conversación (`{{system__conversation_id}}`).
- Si el webhook de inicio acepta headers propios. Por eso la clave va en `?clave=`.
- El formato exacto de la respuesta del webhook de inicio. Se usa
  `{"type": "conversation_initiation_client_data", "dynamic_variables": {...}}`.
- El timeout de las webhook tools. El registro responde en menos de 1 s con un lugar conocido y en
  1 a 2 s si hay que geocodificar.

## Privacidad (Ley 21.719)

- El número que llama solo se compara con la lista blanca: no se guarda ni se registra en logs.
- No se guarda el audio.
- Patentes, RUT y teléfonos se borran del texto antes de guardar (`sinDatosPersonales`).
- La ubicación se guarda redondeada a ~100 m.
- Todo crimen lleva `simulado: true`: la demo no recibe denuncias reales.
