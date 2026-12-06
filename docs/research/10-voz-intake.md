# 10 — Voz en vivo: entrada de audio de la llamada (ElevenLabs) y su plan B

**Estado:** investigación (no es spec vinculante). **Decisión D13 abierta** — recomendación abajo.
**Contexto:** Fase 2 de la demo. A las 21:04 entra una llamada actuada a la central de Las Condes; el agente la transcribe en vivo, extrae datos del incidente y propone unidad y qué central vecina sumar al incidente. Criterio de terminado MVP: alerta + propuesta en < 15 s. Sponsor ElevenLabs premia el mejor uso (3 meses Scale; Pro al 1.º).

**Fuentes (lectura 2026-12-05):** [ElevenLabs pricing API](https://elevenlabs.io/pricing/api) · [ElevenLabs pricing](https://elevenlabs.io/pricing) · [docs modelos](https://elevenlabs.io/docs/overview/models) · [docs Realtime](https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime) · [Deepgram pricing](https://deepgram.com/pricing) · [AssemblyAI pricing](https://www.assemblyai.com/blog/speech-to-text-api-pricing) · [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) · [Ley 21.719](https://www.bcn.cl/leychile/navegar?idNorma=1209272).

## 1. Qué ofrece ElevenLabs hoy (STT)

ElevenLabs tiene dos modos de STT:

| Modelo | Precio | Latencia | Idiomas | Notas |
|---|---|---|---|---|
| **Scribe v3** (batch) | $0.20/h | no streaming; ~150–685 ms a primer texto | 90+ | diarización hasta 32 hablantes, timestamps, 1.000 keyterms, archivos hasta 3 GB / 10 h |
| **Scribe v3 Live** | $0.22/h | **~150 ms** (mediana tiempo a transcripción comprometida) | 90+ | streaming WS, VAD/turn-prediction, keyterms hasta 100, multilingual mode |
| Scribe v2 / v2 Realtime | $0.20 / $0.22 por h | ~150 ms | 90+ | v2 Realtime = predecesor de v3 Live; mismo endpoint WS |

- URL: `wss://api.elevenlabs.io/v1/speech-to-text/realtime?model_id=scribe_v3_live` (mismo endpoint para v2 Realtime). Header `xi-api-key`. Eventos `partial_transcript` (interino) y `committed_transcript` (final). Commit manual (default), VAD o turn prediction. Audio: PCM 8–48 kHz y mu-law. Keyterms como query param repetido. Sin diarización streaming en Live (diarización es batch).
- **Idiomas:** 90+, incluye español. Scribe v3 baja 27 % errores vs v2 (FLEURS); Live baja 43 % sWER vs v2 Realtime. No hay WER publicado de español chileno.
- **Precios por minuto:** ~$0.0037/min en batch ($0.20/h) y ~$0.0037/min en Live ($0.22/h). En créditos de la app: 330 créditos/min (STT).
- **Plan Free (sin tarjeta):** 10.000 créditos/mes (~10 min TTS); 4,5 h Scribe batch y 2,5 h realtime. Concurrencia 8 STT / 6 realtime. Sin licencia comercial; atribución "elevenlabs.io" o "11.ai" si publicas audio. Sin rollover.
- **Plan Creator ($22/mes):** 121.000 créditos/mes (la hackathon dice 131K — confirmar). Commercial license. Perk del evento: 1 mes Creator gratis.
- **API access:** disponible en Free y todos los planes; los créditos se descuentan al usar.

## 2. Latencia del camino completo

Camino: micrófono del navegador → codificación → subida al Worker → STT → LLM de extracción → render.

| Etapa | Estimación |
|---|---|
| MediaRecorder (chunks 250 ms) | 250 ms |
| Subida WS browser→Worker | 50–150 ms |
| Worker→ElevenLabs (relay) | 100–300 ms |
| STT (Scribe v3 Live) | ~150 ms modelo + 100–200 ms red |
| Partial→UI | 50–150 ms |
| **Primer texto en pantalla** | **~0,7–1,5 s** |
| Segmento comprometido (turn end) | +0,5–1 s |
| Extracción LLM (~400 tokens out) | 1–2 s |
| Render de propuesta | 100–300 ms |
| **Total hasta propuesta** | **~3–6 s** |

El criterio de 15 s se cumple con holgura. Lo que se pierde: codificación/subida si los chunks son grandes, latencia del LLM (mayor tramo variable) y reconexión de WS si el wifi falla. Mitigación: chunks de 250 ms, VAD, JSON estricto con temperatura 0, y lanzar extracción sobre el último segmento committed.

## 3. Arquitectura en Workers

```
Browser (MediaRecorder)
   │  wss://tu-worker.workers.dev/audio  (chunks PCM/Opus 250 ms)
   ▼
Worker (proxy) ──outbound WebSocket──▶ ElevenLabs realtime WS
   │                                      (key server-side)
   │  partial_transcript / committed_transcript
   ▼
Worker ──ws──▶ Browser: {type:"partial"|"committed", text, ts, confidence}
   │
   ▼
Agente: al committed → LLM extracción → {tipo, vehículo, color, ocupantes, arma, huida, punto}
   ▼
UI: transcripción parcial + propuesta (no bloqueante; la UI sigue viva)
```

- **MediaRecorder** en el navegador: `audio/webm;codecs=opus`, `timeslice: 250` (robusto, sin AudioWorklet). Alternativa: PCM 16 kHz mono vía AudioWorklet (Scribe acepta PCM 8–48 kHz).
- **WebSocket** browser→Worker: chunks binarios; el Worker los reenvía al WS saliente a ElevenLabs. El Worker no guarda audio (privacidad).
- **Worker como proxy:** la API key vive en el Worker (env var), nunca en el cliente. El Worker hace relay, no re-procesa.
- **Evento de transcripción** (JSON por WS al browser): `{type:"partial"|"committed", text, ts, seq}`. El agente escucha `committed` y dispara extracción; la UI renderiza `partial` en vivo y `committed` como línea final.
- **No bloquear la UI:** canal aparte; la extracción se dispara al committed y la propuesta se pinta sin esperar. Si el STT falla, la UI sigue mostrando la parcial y el operador confirma con texto.
- **Reconexión:** si el WS cae, el Worker reabre; el browser re-conecta con backoff. Fallback: POST de audio completo (batch Scribe v3).

Alternativa sin WS: MediaRecorder → `POST /transcribe` con chunks → Worker acumula → POST al endpoint batch de ElevenLabs. Más simple, sin partials. Es el plan B.

## 4. Prompt de extracción

Entrada: transcripción committed (o partial si la llamada se corta). Salida JSON estricto:

```json
{
  "tipo": "portonazo|robo|violencia|otro|desconocido",
  "arma": "arma|sin_arma|desconocido",
  "vehiculo": {"marca_modelo": "...", "color": "...", "patente": "..."},
  "ocupantes": {"cantidad": 2, "descripcion": "..."},
  "direccion_huida": "poniente|oriente|norte|sur|desconocido",
  "punto": "Av. Kennedy al poniente",
  "confianza": 0.0-1.0,
  "incertidumbre": ["campo no mencionado"]
}
```

Reglas:
- **No inventar:** si un campo no se menciona, devolver `null` y agregarlo a `incertidumbre`. Nunca rellenar con "gris" o "dos personas" por defecto.
- **Confianza baja:** si la transcripción es ambigua, `confianza < 0.7` y la propuesta se marca como "propuesta tentativa".
- **Correcciones:** si la parcial cambia de "dos" a "tres", el committed prevalece; si hay contradicción, la última committed manda y se loguea.
- **Punto geográfico:** solo extraer lo que dice la transcripción ("Av. Kennedy"), no inferir la comuna. Sumar a Vitacura se propone por el cruce de límite, no por el nombre.
- **Prompt:** "Eres un asistente que extrae datos de una llamada de denuncia. Devuelve SOLO JSON válido. Si no estás seguro, usa null. No inventes."

## 5. Ley 21.719 con el audio

Ley 21.719 (vigente desde 2026-12-01, sustituye a la 19.628). Para la demo (llamada actuada, datos simulados):

- **Consentimiento:** el denunciante (actuado) da consentimiento previo e inequívoco al inicio ("te grabo la llamada"). En producción, aviso "esta llamada será grabada y transcrita".
- **Aviso:** el operador ve "grabando/transcribiendo" antes de iniciar.
- **Retención:** no guardar audio por defecto. Solo el texto transcrito (mínimo necesario) para ese incidente. Plazo: hasta el cierre del incidente o 7 días (definir; la ley no fija plazos, manda conservar solo lo necesario).
- **Borrado:** tras el incidente o al cumplirse el plazo, borrar audio y texto (lógico + físico).
- **Órganos públicos:** Carabineros/municipios tratan datos para funciones legales sin consentimiento (art. 21), pero la demo no es un órgano público real; conservar minimización. No mostrar RUT, teléfonos ni nombres de personas privadas.
- **Minimización:** solo texto + metadatos, no audio crudo. No cruzar con otras bases.

## 6. Alternativas si ElevenLabs falla

| Proveedor | Precio | Latencia | Idiomas | Notas |
|---|---|---|---|---|
| **Deepgram Nova-3** (streaming) | $0.29/h (promo, monolingual) / $0.35/h (multilingual); lista Nov 2026: $0.0077/min (~$0.46/h) | sub-300 ms | 50+ | $200 crédito inicial; API key |
| **AssemblyAI** (Universal-3.5 Pro) | $0.21/h batch; realtime $0.45/h | realtime ~0.44 s | 18–90+ | free tier 185 h; realtime menos maduro |
| **Whisper en Workers AI** | $0.0005/min (~$0.03/h); 10.000 neurons/día gratis (~243 min/día) | batch; ~1–3 s | multilingual | corre en el Worker mismo; sin partials |
| **Transcripción precomputada** | $0 | 0 (fijo) | cualquiera | no es en vivo; plan B de la demo |

**Recomendación:** Deepgram como plan B inmediato (mismo patrón WS, latencia similar, 50+ idiomas, $200 crédito). Whisper en Workers AI si se quiere cero dependencias externas. Transcripción precomputada si el audio en vivo falla.

## 7. Guion de la llamada (60–80 s, chileno)

**Actuación:** un actuador en la central de Las Condes. Fondo: ruido de oficina. Una corrección del denunciante.

> **T+0s:** "¿Central Las Condes?" — "Sí, digame." — "Hola, tengo una denuncia. Se llevaron a mi primo, un portonazo..."
> **T+6s:** "...en la Av. Kennedy, cerca de Vitacura. Viene un auto gris..."
> **T+12s:** "...dos personas, una con un arma a la vista..."
> **T+18s:** "...se van hacia el poniente. No sé si es un auto..."
> **T+24s:** (ruido, silencio) "...ah, perdón, no, son tres personas, no dos..."
> **T+30s:** "...y el auto es gris oscuro, no gris claro..."
> **T+36s:** "...Av. Kennedy, al poniente. Ya se fueron."
> **T+42s:** "...¿puede la central avisar a Carabineros?"
> **T+48s:** "...y también a Vitacura, porque cruzaron la frontera."
> **T+54s:** "...¿hay alguien en la comisaría de Vitacura?"
> **T+60s:** (silencio) "...¿eso es todo?" — "Sí, gracias."

**Ruido y corrección:** el actuador dice "dos personas" y corrige a "tres personas". El sistema toma la última committed ("tres") y marca la incertidumbre.

**Plan B si el audio en vivo falla:** transcripción precomputada de un audio real o sintético (mismo guion) + replay. El flujo de la demo no cambia; el efecto wow es el mismo.

## 8. Cómo ganar el premio ElevenLabs

El premio premia el **mejor uso**, no el más forzado. ElevenLabs es un sponsor de voz; el uso natural es:

1. **Scribe v3 Live** para transcribir la llamada en vivo (el core de la demo). Esto es uso legítimo, no un truco.
2. **Scribe v3 (batch)** para transcribir y diarizar la grabación de la llamada como respaldo del replay (análisis post-incidente).
3. **TTS con Eleven v4 Turbo** para que el agente responda en voz ("Unidad en camino. Vitacura ya ve el caso."). Es el uso natural del sponsor.
4. **Keyterms** ("portonazo", "Kennedy", "arma") para mejorar la precisión de la transcripción.
5. **No** forzar dubbing, music, o sound effects para que parezca "uso de ElevenLabs". El premio premia el uso honesto.

**Nota sobre el perk:** 1 mes Creator gratis (131K según el deck; 121K en la página de pricing — confirmar). Con eso alcanza para ~360 min de STT batch o ~550 min de Live. Más que suficiente.

## Qué queda sin verificar

- **WER de Scribe v3 Live en español chileno** (no está publicado; hay que validar con audio real).
- **Latencia real del camino browser→Worker→ElevenLabs** (estimada; no medida).
- **Créditos exactos del Creator en el perk del evento** (131K vs 121K).
- **Soporte de Scribe v3 Live en el SDK JS/TS** (el SDK oficial no soporta turn prediction, multilingual mode ni keyterm library; hay que conectar WebSocket directo).
- **Concurrencia de Scribe v3 Live** (no publicada; el Free da 6 realtime streams).
- **Ley 21.719:** retención y borrado específicos para audio de llamadas (la ley no fija plazos; el plazo es una decisión de producto).
