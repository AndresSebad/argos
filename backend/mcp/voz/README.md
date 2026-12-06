# Puerta de voz: agente de ElevenLabs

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
