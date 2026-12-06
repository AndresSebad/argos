# 11. El motor

El motor es la máquina que alimenta las dos fases de la demo (antes y durante). No son dos sistemas: es **una sola máquina con dos modos de uso**. Lo que se comparte es la base; lo que cambia es el modo de uso.

## Principios

- **Un motor, dos caras.** La base (fuentes → consolidación → clasificación → hechos) es común; las dos partes son dos modos de uso del mismo motor.
- **El motor nunca actúa solo.** Propone, y una persona decide. El operador confirma o cambia la propuesta.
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

- **Ingestar** datos de las fuentes existentes (TikTok/Instagram/Facebook/X vía treg, Google Maps, CMF, CSIRT, Fiscalía, Transporte, Autoseguro).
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
- **Salida:** extracción (qué pasó, dónde, hacia dónde, vehículo, arma) + propuesta (unidad más cercana, quién corta la ruta, a quién traspasar el caso) + alerta compartida + estado del replay.
- **Frecuencia:** *por evento* — en segundos, cuando entra el incidente. No hay schedule.
- **Lo que no hace:** no despacha solo. El operador confirma o cambia la propuesta.

## La gravedad (mapeo de categorías)

La Ley STOP no trae gravedad: solo 21 categorías de delito. Para el MVP, la gravedad la define el equipo, como mapeo de las 21 categorías a 4 niveles. Es provisional — no viene del dato ni de Lavín — y queda pendiente de D11.

| Nivel | Peso | Categorías |
|---|---|---|
| **Crítico** | 10 | HOMICIDIOS Y FEMICIDIOS · VIOLACIONES Y DELITOS SEXUALES |
| **Alto** | 6 | LESIONES GRAVES · LEY DE CONTROL DE ARMAS · AMENAZAS CON ARMAS · ROBOS CON VIOLENCIA E INTIMIDACIÓN · ROBOS POR SORPRESA · DELITOS EN CONTEXTO DE VIOLENCIA INTRAFAMILIAR |
| **Medio** | 3 | HURTOS · LESIONES MENOS GRAVES · LESIONES LEVES · ROBOS DE VEHÍCULOS Y SUS ACCESORIOS · ROBOS EN LUGARES HABITADOS Y NO HABITADOS · OTROS ROBOS CON FUERZA EN LAS COSAS · RECEPTACIÓN · LEY DE DROGAS · AMENAZAS Y RIÑAS |
| **Bajo** | 1 | DAÑOS · INCIVILIDADES · CONSUMO DE ALCOHOL Y DE DROGAS EN LA VÍA PÚBLICA · OTROS DESÓRDENES PÚBLICOS |

Los pesos (10/6/3/1) son arbitrarios pero razonables: cada nivel es ~2x el anterior. Se pueden ajustar en backtesting.

**Ejemplo (Las Condes, semanas 47–48):** 307 casos → 964 puntos de daño esperado. El reparto actual (por cantidad) pondría a la gente donde hay más hurtos; el plan ponderado por gravedad pondría más gente donde hay más violencia y armas. El ratio de daño esperado vs. ratio crudo (~3,4:1 vs. ~2,7:1 con Vitacura) muestra la diferencia.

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

- **Antes:** el motor recorre la base simulada y muestra el mapa de calor + el plan, y la comparación con el reparto actual.
- **Durante:** el motor reproduce el incidente (Las Condes → Vitacura), la extracción, la propuesta y el traspaso.

## Lo que queda fuera

El **después** del delito: investigación, fichas de personas, grafo de vínculos, informes para fiscalía. El motor no lo toca.

## Lo que falta definir

- Intervalo de refresco de la prevención. **[POR DEFINIR]** D15.
- Qué métrica define el daño esperado. **[POR DEFINIR]** D6, D12.
- Gravedad: mapeo provisional ya definido arriba (ver "La gravedad"). Queda pendiente de D11.
- Datos exactos que consume la fase Durante. **[POR DEFINIR]** D13.
