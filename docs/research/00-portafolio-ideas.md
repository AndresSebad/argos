# Portafolio de investigación: qué vale la pena averiguar antes de las 13:00

Estado: sábado 5 de diciembre de 2026, 22:20. Entrega: domingo 6, 13:00. Pitch en mesa desde las 13:45.
Quien orquesta: `lead`. Motor de los agentes: `deepseek-harness-inkling` con `reasoning_effort: max`, tokens ilimitados.

## El filtro

Una línea de investigación entra solo si cumple las tres:

1. **Desbloquea una decisión abierta** de [08-decisiones-abiertas.md](../product/08-decisiones-abiertas.md). Si no mueve D4, D8, D11, D12, D13 o D14, es curiosidad.
2. **Sube un criterio de la rúbrica**: impacto, creatividad, funcionalidad o complejidad técnica. La mayoría sube funcionalidad, que es el criterio donde un equipo se cae: el flujo tiene que correr de punta a punta.
3. **Deja un artefacto verificable**: una tabla, un endpoint que responde, un caso con dos fuentes, un número con cita. Un brief sin artefacto es una opinión.

Y el corte: si una línea no cabe antes de las 9:00, no se abre. Desde las 9:00 el equipo escribe el pitch y graba el respaldo.

## Ola 1, en curso

| # | Pregunta | Decisión | Criterio | Artefacto | Archivo |
|---|---|---|---|---|---|
| 1 | ¿De dónde salen denuncias formales con comuna y período? | D4 | Funcionalidad, impacto | Fuentes probadas con HTTP real, licencia y granularidad; recomendación única | `01-datos-denuncias.md` |
| 2 | ¿Qué caso público sostiene el cruce Las Condes–Vitacura? | D8 | Impacto | Ficha de replay con 5–6 hitos y dos fuentes por hito | `02-caso-frontera.md` |
| 3 | ¿Cómo se pesa la gravedad sin que sea un número inventado? | D11 | Complejidad, creatividad | Tabla por artículo del Código Penal, método CHI, JSON de pesos | `03-indice-gravedad.md` |
| 4 | ¿Qué modelo reparte 120 personas maximizando daño cubierto? | D12 | Complejidad, funcionalidad | Formulación, CP-SAT, voraz de respaldo, métrica honesta | `04-optimizador.md` |
| 5 | ¿Puede un inspector municipal perseguir fuera de su comuna? | D8 | Impacto, credibilidad | Norma y artículo por afirmación; frases de pitch | `05-atribuciones-legales.md` |
| 6 | ¿Qué existe ya y qué hay de nuevo en nuestra combinación? | — | Creatividad | Mapa de competencia y objeciones con respuesta | `06-competencia.md` |
| 7 | ¿Con qué geodatos se dibuja el mapa y se detecta el cruce? | D14 | Funcionalidad | Límites oficiales, método de sectores, puntos de cruce con coordenadas | `07-geodatos.md` |
| 8 | ¿Es creíble "120 personas por turno"? | D8, D14 | Impacto | Dotación, cámaras y móviles reales por comuna, cada cifra con fuente | `08-dotacion-real.md` |
| 10 | ¿Se puede transcribir la llamada en vivo y en 15 segundos? | D13 | Funcionalidad, premio ElevenLabs | Latencia por etapa, arquitectura, guion actuado, plan B | `10-voz-intake.md` |

Prioridad si algo se cae: 1 y 7 primero (sin datos ni mapa no hay demo), luego 2 y 3 (sin caso ni gravedad no hay efecto wow), después 5 (protege el pitch), y al final 6 y 10.

## Ola 2, solo si la ola 1 cierra antes de las 9:00

| # | Pregunta | Por qué |
|---|---|---|
| 11 | ¿Qué comparte hoy Carabineros con un municipio y por qué canal? | La capa "descontar lo que ya cubre Carabineros" de la fase 1 necesita saber qué se puede asumir. Entrevistas públicas, convenios, notas. |
| 12 | ¿Qué pasa legalmente si el agente se equivoca y la unidad no llega? | La responsabilidad del operador y del municipio en el pitch, en dos párrafos. |
| 13 | ¿Cómo se ve un plan de patrullaje real por escrito? | Un documento municipal o una orden de servicio filtrada o publicada da forma a la salida del optimizador. |
| 14 | ¿Qué mide hoy el Ministerio de Seguridad Pública como éxito municipal? | Define la métrica que el director ya reporta, para engancharla al producto en vez de inventar una. |
| 15 | ¿Qué se puede pedir por Ley de Transparencia esta semana y qué llega a tiempo? | Con suerte, una planilla municipal real para reemplazar datos simulados. |
| 16 | ¿Cómo se calcula el tiempo de respuesta real desde una central? | El "antes" de la fase 2 necesita un número de comparación creíble. |

## Descartadas, con motivo

- **Reconocimiento facial y biometría.** Fuera de alcance del MVP y agrega una discusión legal que no vamos a ganar en el pitch.
- **Fichas de personas y grafo de vínculos.** Es el "después" del delito, ya descartado en D9.
- **Predicción de delito con machine learning.** Ruido grande para una demo de 3 minutos; el índice de gravedad explica mejor y se discute menos.
- **App móvil para funcionarios.** Ya está fuera del MVP.
- **Precios y modelos de negocio.** No está en la rúbrica.

## Cómo se usa cada brief

1. El agente escribe su archivo y devuelve un resumen. Nadie más lo edita.
2. `lead` revisa contra el artefacto esperado: si falta la recomendación o la cita, el brief se devuelve una vez.
3. Lo que se convierte en código o en guion se copia a la decisión correspondiente en `08-decisiones-abiertas.md` y se marca como tomada, con fecha y motivo.
4. Lo que no se usa se queda en `docs/research/` como respaldo para preguntas del jurado. `docs/` se publica, así que esto también es evidencia pública de trabajo.

## Lo que este portafolio no resuelve

- La calidad de los agentes no reemplaza la decisión del equipo: cada brief propone, el equipo elige y firma.
- Nada de esto prueba que un municipio vaya a adoptar el producto. La validación sigue siendo la entrevista, no la investigación.
