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
| [src/llm.ts](src/llm.ts) | Extracción con Mistral (opcional) |
| [src/crimen.ts](src/crimen.ts) | Del texto al crimen: categoría, gravedad, ubicación, almacén |
| [src/esquinas.json](src/esquinas.json) | 7.267 cruces de calles de las comunas de D23, de OpenStreetMap (ODbL). `bun run esquinas` lo regenera |
| [../shared/voz/contrato.ts](../shared/voz/contrato.ts) | El contrato `CrimenLlamada`, que usan argos-voz, argos-mcp y argos-agents |

No usa `<ConversationRelay>`, `<Stream>` ni `<Record>`, que están bloqueados en las cuentas trial.

## Configuración

Todo lo pone el pipeline (ver [infra/README.md](../../infra/README.md)):

- Secretos desde GitHub: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_NUMERO`, `VOZ_NUMEROS` (los
  números que pueden llamar, separados por coma) y `LLM_API_KEY` (Mistral). Sin `TWILIO_AUTH_TOKEN` o
  `VOZ_NUMEROS`, la línea dice «no está configurada» y corta.
- `VOZ_URL_PUBLICA` en [wrangler.jsonc](wrangler.jsonc): la URL de este Worker, para las llamadas
  salientes. Cambia con la cuenta de Cloudflare.

A mano, una vez, en Twilio: el número → Voice → «A call comes in»: Webhook, HTTP POST,
`https://argos-voz.<subdominio>.workers.dev/voz/entrante`.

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

- `bun run test`: conversación con Twilio firmada, reglas, ubicación, LLM y llamada saliente, sin red.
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
