# 11. El motor

El motor es la máquina que alimenta las dos fases de la demo (antes y durante). No son dos sistemas: es **una sola máquina con dos modos de uso**. Lo que se comparte es la base; lo que cambia es el modo de uso.

## Principios

- **Un motor, dos caras.** La base (fuentes → consolidación → clasificación → hechos) es común; las dos partes son dos modos de uso del mismo motor.
- **El motor coordina solo, con veto.** Despachar y cortar una ruta se ejecutan tras una ventana de veto corta; el operador puede frenar o cambiar la acción. Cerrar el caso es del operador (D32).
- **Trazabilidad.** Cada dato muestra su fuente original.
- **Cifra negra.** Lo no denunciado se suma a lo denunciado: la base ve ambos.
- **Demo determinística.** El motor corre en modo replay con datos guardados, para que la demo funcione sin conexión y sin que algo ocurra en vivo.

## La división

```
                        FUENTES (redes, prensa, oficiales, Google Maps)
                                      │
                                      ▼
                              ┌───────────────┐
                              │   NÚCLEO COMÚN │
                              │ consolidar →   │
                              │ clasificar →   │
                              │ hechos         │
                              └───────┬───────┘
                                      │
              ┌───────────────────────┴───────────────────────┐
              ▼                                               ▼
     ┌─────────────────┐                            ┌─────────────────┐
     │   PREVENCIÓN    │                            │    DURANTE      │
     │  (antes)        │                            │  (durante)      │
     │  mapa + plan    │                            │  agente + alerta│
     └─────────────────┘                            └─────────────────┘
```

### 1. Núcleo común (la base)

Lo único que las dos fases comparten. Su trabajo:

- **Ingestar** datos de las fuentes existentes (X vía treg, Google Maps, CMF, CSIRT, Fiscalía, Transporte, Autoseguro). En vivo, de treg solo se usa X (D31): TikTok, Instagram y Facebook existen como fuentes, pero quedan fuera.
- **Consolidar** cada fuente en un hecho: tipo, gravedad, fuente, si fue denunciado, lugar y hora.
- **Clasificar** cada hecho: tipo de delito, gravedad, presencia de armas. Hoy es un stub; luego es LLM.
- **Resultar**: la base de hechos — la única fuente de verdad para ambas partes.

### 2. Prevención (antes del delito)

- **Pregunta que responde:** *"con las personas que tengo en este turno, ¿dónde pongo a cada una?"*
- **Entrada:** hechos consolidados (recientes/históricos) + personas disponibles + sectores + posiciones de Carabineros.
- **Salida:** mapa de calor (cantidad vs. daño esperado) + plan de despliegue (cuántas personas por sector, con justificación) + comparación contra el reparto actual por cantidad de denuncias.
- **Frecuencia:** *batch* — se refresca al inicio del turno o cada N horas. No es en vivo.
- **Lo que no hace:** no mueve unidades en tiempo real ni decide por sí mismo.

### 3. Durante el delito

- **Pregunta que responde:** *"¿quién va y quién lo sigue si cruza a otra comuna?"*
- **Entrada:** un incidente (texto/audio transcrito) + posiciones de unidades de todas las fuerzas + mapa.
- **Salida:** extracción (qué pasó, dónde, hacia dónde, vehículo, arma) + propuesta (unidad más cercana, quién corta la ruta, qué central vecina sumar al incidente) + incidente compartido + estado del replay.
- **Frecuencia:** *por evento* — en segundos, cuando entra el incidente. No hay schedule.
- **Lo que no hace:** no despacha solo. El operador confirma o cambia la propuesta.
- **Cómo está hecho (MCP):** el modelo del host extrae el incidente del texto; `proponer_respuesta` predice la ruta por el corredor de huida (40 km/h, distancia por calles = 1,3 × línea recta), detecta el cruce de comuna y elige unidades: la municipal más cercana sigue (a distancia si hay arma), Carabineros corta la ruta donde alcanza a llegar antes que el vehículo, y una unidad de la comuna vecina espera en el cruce. `enviar_alerta` exige `confirmado_por_operador: true`. Escenario de la demo en `backend/mcp/src/escenario.ts`.

## La gravedad (mapeo de categorías)

Los datos de Carabineros no traen gravedad: solo 21 categorías de delito. La gravedad se define como un mapeo de las 21 categorías a 4 niveles. Está validada y cierra D11 ([08](08-decisiones-abiertas.md)).

| Nivel | Peso | Categorías |
|---|---|---|
| **Crítico** | 10 | HOMICIDIOS Y FEMICIDIOS · VIOLACIONES Y DELITOS SEXUALES |
| **Alto** | 6 | LESIONES GRAVES · LEY DE CONTROL DE ARMAS · AMENAZAS CON ARMAS · ROBOS CON VIOLENCIA E INTIMIDACIÓN · ROBOS POR SORPRESA · DELITOS EN CONTEXTO DE VIOLENCIA INTRAFAMILIAR |
| **Medio** | 3 | HURTOS · LESIONES MENOS GRAVES · LESIONES LEVES · ROBOS DE VEHÍCULOS Y SUS ACCESORIOS · ROBOS EN LUGARES HABITADOS Y NO HABITADOS · OTROS ROBOS CON FUERZA EN LAS COSAS · RECEPTACIÓN · LEY DE DROGAS · AMENAZAS Y RIÑAS |
| **Bajo** | 1 | DAÑOS · INCIVILIDADES · CONSUMO DE ALCOHOL Y DE DROGAS EN LA VÍA PÚBLICA · OTROS DESÓRDENES PÚBLICOS |

Los pesos (10/6/3/1) son arbitrarios pero razonables: cada nivel es ~2x el anterior. Se pueden ajustar en backtesting.

**Ejemplo real (Carabineros, semanas 47–48/2026, con recencia):**

| Comuna | Casos | Daño esperado | Daño por caso |
|---|---|---|---|
| Providencia | 465 | 1.346 | 2,9 |
| Las Condes | 307 | 814 | 2,7 |
| Vitacura | 115 | 242 | 2,1 |
| Lo Barnechea | 89 | 224 | 2,5 |

## El plan de despliegue (cómo se calcula)

- **Zonas:** sectores de una comuna, si el director entrega sus casos por delito (`sectores`), o comunas con datos de Carabineros (`comunas`, vista entre comunas o para Carabineros).
- **Modelo de cobertura (supuesto, no medición):** una zona con daño esperado *D* y *p* personas cubre *D × (1 − e^(−p/escala))*. Hay rendimientos decrecientes: la primera persona en una zona rinde más que la décima. `escala` son las personas con que una zona queda cubierta al 63 %; por defecto, personas ÷ zonas.
- **Reparto actual:** proporcional a la cantidad de casos (resto mayor, suma exacta).
- **Nuestro plan:** asigna de a una persona donde más daño cubre. Con esta cobertura, ese reparto voraz es el óptimo.
- **Piso de cobertura a tiempo (D6, D12):** con unidades vecinales (zonas con centro), antes del reparto por daño se pone una unidad donde deja a 10 minutos o menos el mayor daño que todavía no lo está, hasta que ninguna zona queda más lejos o se acaban las unidades. Así ningún sector queda pelado, aunque tenga poco daño. La salida `a_tiempo` dice qué fracción del daño queda a tiempo con cada reparto y qué zonas no alcanzan, con sus minutos. Los minutos son estimados: distancia recta entre centros × 1,35 (tortuosidad de las calles) ÷ 30 km/h, más 1 minuto de despacho. No miden tráfico. Los valores están en `PARAMETROS_TIEMPO` (`backend/mcp/src/prevencion.ts`).
- **Unidades:** `plan_recursos` optimiza en unidades completas (camioneta = 2 personas); las personas que no completan una unidad se informan.

**Lo que muestran los datos:** entre comunas la mezcla de delitos es parecida (2,1 a 2,9 puntos por caso), así que el plan casi no cambia la cobertura (Las Condes + Vitacura, 120 personas: 68,7 % → 69,1 %). **La ganancia está dentro de la comuna**, entre sectores con mezclas muy distintas (un sector de hurtos vs. uno con robos con violencia y armas). Carabineros no baja a sector: por eso el plan acepta los datos de sectores que ya tiene el director en su planilla.

## El ciclo de consultas

| | Prevención | Durante |
|---|---|---|
| **Trigger** | Temporal (al inicio del turno / cada N horas) | Evento (incidente entra, alerta llega) |
| **Ritmo** | Batch, minutos a horas | En segundos |
| **Datos** | Hechos históricos consolidados | Incidente en vivo + posiciones de unidades |
| **Salida** | Plan + mapa de calor | Propuesta + alerta |

La prevención es una consulta periódica que refresca la base; durante es una reacción instantánea a un evento. No es lo mismo.

## La demo (modo replay)

Las dos fases se reproducen con datos guardados, en tiempo acelerado:

- **Antes:** el motor recorre la base de hechos y muestra el mapa de calor + el plan, y la comparación con el reparto actual.
- **Durante:** el motor reproduce un incidente que cruza entre comunas, la extracción, la propuesta y el incidente compartido entre centrales.

## Lo que queda fuera

El **después** del delito: investigación, fichas de personas, grafo de vínculos, informes para fiscalía. El motor no lo toca.

## Lo que falta definir

- Intervalo de refresco de la prevención. **[POR DEFINIR]** D15.
- Qué métrica define el daño esperado. **[POR DEFINIR]** D6, D12. Implementado como modelo configurable (ver "El plan de despliegue").
- Datos exactos que consume la fase Durante. **[POR DEFINIR]** D13.
- El detalle de la fase Durante está en [12-orquestador.md](12-orquestador.md).
