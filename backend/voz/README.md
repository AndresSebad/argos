# argos-voz: la puerta de voz

La única forma de meter un crimen al mundo vivo de la demo (D29). Se llama al número de Twilio, una
voz pregunta qué pasó, dónde y cómo huyeron, y el crimen queda en el mapa durante la llamada.

```
Teléfono ──► Twilio ──► argos-voz  POST /voz/entrante        (firma de Twilio + lista blanca)
                                   POST /voz/twilio/que      «¿Qué pasó?»     <Gather input="speech" es-CL>
                                   POST /voz/twilio/donde    «¿Dónde?»        → registra el crimen
                                   POST /voz/twilio/comuna   solo si la esquina es ambigua
                                   POST /voz/twilio/detalles huida, vehículo, arma → actualiza y corta
                                        │
                                        ├─► D1 `argos`, tabla crimenes_llamada (migrations/)
                                        └─► argos-agents POST /voz/crimen (binding AGENTS): el crimen entra al mundo vivo

Claude / ChatGPT ──► argos-mcp: llamadas_recientes (lee crimenes_llamada) ──► proponer_respuesta ──► …
                                llamar_denunciante ──► argos-voz (RPC `llamar`) ──► Twilio llama a la persona
```

| Archivo | Qué es |
|---|---|
| [src/index.ts](src/index.ts) | Entrada del Worker: rutas HTTP de Twilio y el método RPC `llamar` |
| [src/twilio.ts](src/twilio.ts) | La conversación (TwiML), la firma de Twilio, las reglas y la llamada saliente |
| [src/agente.ts](src/agente.ts) | La tool `registrar_crimen` del agente de voz de ElevenLabs (WhatsApp o navegador) |
| [agente/](agente/) | Prompt y definición de la tool para pegar en ElevenLabs |
| [src/llm.ts](src/llm.ts) | Extracción con Mistral (opcional) |
| [src/crimen.ts](src/crimen.ts) | Del texto al crimen: categoría, gravedad, ubicación, almacén |
| [src/esquinas.json](src/esquinas.json) | 7.267 cruces de calles de las comunas de D23, de OpenStreetMap (ODbL). `bun run esquinas` lo regenera |
| [../shared/voz/contrato.ts](../shared/voz/contrato.ts) | El contrato `CrimenLlamada`, que usan argos-voz, argos-mcp y argos-agents |

No usa `<ConversationRelay>`, `<Stream>` ni `<Record>`, que están bloqueados en las cuentas trial.

## Agente de voz de ElevenLabs (WhatsApp o navegador)

La segunda puerta, sin número de Twilio: la persona habla por WhatsApp (o desde el navegador) con un
agente de ElevenLabs que conversa en español. El agente entiende la conversación y, en plena llamada,
llama a la webhook tool `registrar_crimen`. El crimen entra por el mismo camino que el de Twilio
(D1 y argos-agents), con la fuente «Llamada a la central (agente de voz ElevenLabs)».

```
WhatsApp / navegador ──► Agente ElevenLabs ──► argos-voz POST /voz/agente/crimen  (Bearer VOZ_SECRETO)
                                                   ├─► D1 crimenes_llamada
                                                   └─► argos-agents POST /voz/crimen
```

- No llama a Mistral: el LLM del agente ya extrae. Solo ubica, calcula la gravedad y guarda (~1 s).
- Cada llamada a la tool manda todos los datos; un dato vacío («», «null», «no sé») no pisa uno ya dicho.
- Lista blanca: si la tool manda `llamante` (`system__caller_id`) y hay `VOZ_NUMEROS`, solo pasan
  esos números. Desde el navegador no hay número: ahí protege que el agente sea privado.
- Sin `VOZ_SECRETO`, la ruta responde 503.
- Interruptor: `echo cerrada | bunx wrangler secret put VOZ_LINEA` cierra la línea al tiro (el agente
  se despide y no entra nada); `echo abierta | ...` la abre. No hay que tocar ElevenLabs ni desplegar.

Puesta en marcha, a mano, una vez:

1. Secreto: `openssl rand -hex 32`. Ese valor va en GitHub (secret `VOZ_SECRETO`, lo carga el
   pipeline) y en ElevenLabs → Secrets, con nombre `VOZ_SECRETO`. Para local, en `.dev.vars`.
2. Agente: primer mensaje y system prompt de [agente/prompt.md](agente/prompt.md). Tools: activar
   `end_call` y crear la webhook tool con [agente/registrar_crimen.json](agente/registrar_crimen.json)
   (`conversation_id` y `llamante` como variables dinámicas de sistema).
3. Canal: WhatsApp (importar la cuenta de WhatsApp Business en ElevenLabs, asignar el agente y
   activar llamadas) o el widget del agente en el navegador.

Por verificar en ElevenLabs: si `system__caller_id` llega en llamadas de WhatsApp y si aceptan el
número de prueba de Meta.

## Configuración

Todo lo pone el pipeline (ver [infra/README.md](../../infra/README.md)):

- Secretos desde GitHub: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_NUMERO`, `VOZ_NUMEROS` (los
  números que pueden llamar, separados por coma) y `LLM_API_KEY` (Mistral). Sin `TWILIO_AUTH_TOKEN` o
  `VOZ_NUMEROS`, la línea dice «no está configurada» y corta.
- `VOZ_URL_PUBLICA` en [wrangler.jsonc](wrangler.jsonc): la URL de este Worker, para las llamadas
  salientes. Cambia con la cuenta de Cloudflare.

A mano, una vez, en Twilio: el número → Voice → «A call comes in»: Webhook, HTTP POST,
`https://voz.argossecurity.app/voz/entrante`.

## Entender la llamada

Twilio transcribe y este Worker entiende el texto. Con `LLM_API_KEY`, cada respuesta pasa por Mistral
(`mistral-small-latest`), que solo extrae tipo, categoría Ley STOP, lugar, comuna, huida, vehículo,
personas y arma. Corrige errores del reconocimiento de voz («pórtico» → portonazo) y entiende hitos
(«Universidad del Desarrollo»). Sin clave, o si falla o tarda más de 7 s, quedan las reglas.

La gravedad sale de la categoría (D11). Las coordenadas salen del orden de [Cómo se ubica el lugar](#cómo-se-ubica-el-lugar).

## Cómo se ubica el lugar

1. **Lugar conocido** del escenario de la demo, solo si coincide completo.
2. **Esquina** («Kennedy con Manquehue», «Apoquindo y Tobalaba»): se busca en `src/esquinas.json`, sin
   red. Incluye cruces a distinto nivel, como Manquehue sobre Kennedy. Si hay varias esquinas con
   esos nombres en lugares distintos, la voz pregunta la comuna.
3. **Geocodificador** (Mapbox) para direcciones con número e hitos (Search Box, solo POI). Si Mapbox
   devuelve solo una calle, se descarta: Mapbox no resuelve esquinas y el centro de una calle puede
   quedar a kilómetros (probado: «Kennedy & Manquehue» cayó en Cerrillos).
4. **Solo la comuna:** el centro de la comuna, marcado `precision: "comuna"` (aproximado).
5. **Sin ubicar:** el crimen se registra igual y queda en `faltan` para el operador.

## Probar

- `bun run test`: conversación con Twilio firmada, tool del agente de ElevenLabs, reglas, ubicación, LLM y llamada saliente, sin red.
- Tool del agente en local (`bun run dev`, con `VOZ_SECRETO` en `.dev.vars`):
  ```bash
  curl -X POST localhost:8794/voz/agente/crimen -H "Authorization: Bearer $VOZ_SECRETO" \
    -H 'content-type: application/json' \
    -d '{"conversation_id":"prueba1","tipo":"portonazo","lugar":"Kennedy con Manquehue","comuna":"Las Condes"}'
  ```
- En vivo: llamar desde un número de `VOZ_NUMEROS` y decir «me hicieron un portonazo», luego «Kennedy
  con Manquehue en Las Condes», luego «se fueron en un sedán gris por Kennedy hacia el poniente».
  Después, en Claude: «¿qué denuncias entraron?» → `llamadas_recientes`.
- Saliente: en Claude, «llámame al +56 9 …» (el número hay que darlo; el MCP no dice cuáles hay) → `llamar_denunciante`. En trial, primero suena un aviso: apretar una tecla.

Límites de la cuenta trial: solo llaman números verificados (hasta 5) y del mismo país, cada llamada
parte con el aviso de cuenta trial y hay 75 minutos de voz.

## Privacidad (Ley 21.719)

- El número que llama solo se compara con la lista blanca: no se guarda ni se registra en logs.
- No se guarda el audio.
- El tipo, el vehículo y la descripción se guardan como los dijo la persona, con patente si la dio: sirve
  para identificar el delito.
- La ubicación se guarda redondeada a ~100 m.
- Todo crimen lleva `simulado: true`: la demo no recibe denuncias reales.
