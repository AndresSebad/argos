# 5. Flujo de la demo

La demo recorre las tres fases de un delito: **antes** (prevención), **durante** (respuesta) y **después** (investigación). En cada fase se muestra lo mismo: con la información que ya existe en fuentes abiertas, se puede actuar **antes y mejor** que hoy.

## Principios

- **Lo más realista posible.** Cada fase se basa en un caso real de Chile, con publicaciones, videos y notas de prensa reales.
- **Modo replay.** No dependemos de que ocurra algo en vivo. Reproducimos un caso real ya pasado, en tiempo acelerado: las publicaciones aparecen en el orden y la hora en que se publicaron de verdad. Así es real, se puede repetir y no falla.
- **El efecto wow viene de encontrar algo, no de mostrar mucho.** En cada fase, el sistema muestra algo que una persona no habría visto a tiempo.
- **Cuidado con los datos.** Se difuminan rostros y datos de terceros que no son parte del caso. Solo se usa información publicada.

## Estructura (3 minutos)

| Fase | Usuario | Pregunta | Efecto wow | Tiempo |
|---|---|---|---|---|
| Antes | Analista de seguridad municipal | ¿Dónde y cuándo va a pasar? | Patrones que nunca llegaron a una denuncia formal | 50 s |
| Durante | Central de monitoreo / Carabineros | ¿Qué está pasando ahora? | Alerta con patente y dirección minutos antes que la denuncia | 60 s |
| Después | Investigador / fiscal | ¿Quién fue y dónde está el auto? | Patente leída de un video, saltos entre datos, ruta en el mapa | 70 s |

---

## Fase 1: Antes (prevención)

**Escena:** el encargado de seguridad de una comuna arma el plan de patrullaje de la semana. Hoy solo cuenta con las denuncias formales, que llegan tarde y son una fracción de lo que pasa (la "cifra negra").

**Lo que se ve:**

1. Elige la comuna y los últimos 30 días.
2. Aparece un mapa de calor alimentado por denuncias de prensa, grupos vecinales de Facebook, TikTok, Instagram por ubicación y X.
3. El sistema agrupa los reportes por modo de operar: "auto sospechoso merodeando", "portonazo", "encerrona".
4. **Momento wow:** aparece un sector con 9 reportes en redes de un mismo auto merodeando, entre 20:00 y 22:00, que nunca llegó a una denuncia. Al lado, un resumen: *"Patrón: auto gris, mismo horario, 3 calles. Recomendación: patrullaje preventivo de 20:00 a 22:00 en este sector."*

**Caso real de base (por validar):** la banda de encerronas y portonazos de Pudahuel, Colina y Lampa desbaratada en octubre de 2026. La idea es reconstruir las señales que había en redes **antes** de la detención.

**Qué se necesita:** fuentes con comuna y fecha, clasificación por modo de operar (LLM), mapa de calor y agrupación por zona y horario.

---

## Fase 2: Durante (respuesta)

**Escena:** un portonazo en curso. La víctima todavía está haciendo la denuncia, pero los vecinos ya están publicando.

**Lo que se ve (en replay, con las horas reales):**

1. `21:04` Un vecino publica en un grupo de Facebook: *"acaban de robar un auto en [calle], se fueron hacia [dirección]"*.
2. `21:06` El sistema detecta la publicación (comuna + palabras clave) y crea un incidente en el mapa.
3. `21:09` Aparece un video en TikTok o Instagram. El sistema extrae la patente y la descripción del auto.
4. `21:11` **Momento wow:** el sistema cruza la patente y descubre que ese mismo auto fue reportado como "sospechoso" la semana anterior en otra comuna. Envía una alerta a la central con la patente, la foto, la última ubicación conocida y la dirección de huida.
5. Contador al pie de pantalla: *"Alerta generada 23 minutos antes de la denuncia formal."*

**Caso real de base:** Quinta Normal, junio de 2026. Mientras la víctima hacía la denuncia, alguien le avisó por redes sociales dónde estaba el auto, y así lo recuperaron.

**Qué se necesita:** búsqueda periódica por comuna y palabras clave, extracción de patentes, cruce con reportes anteriores, vista de alerta y motor de replay.

---

## Fase 3: Después (investigación)

**Escena:** un fiscal o investigador recibe el caso al día siguiente. Tiene un video viral del robo y nada más.

**Lo que se ve:**

1. Se pega el enlace de un video real (YouTube o TikTok) de un robo de auto.
2. **Momento wow 1:** la patente no está en el texto de la publicación. El sistema la lee de un cuadro del video y la marca sobre la imagen.
3. Con esa patente, busca solo en todas las fuentes. Los resultados aparecen en vivo, fuente por fuente.
4. **Momento wow 2:** el grafo crece solo. La patente aparece en una publicación de Marketplace con otra patente pero el mismo auto, con un teléfono de contacto. Ese teléfono aparece en otras dos publicaciones de venta.
5. El mapa dibuja el recorrido: dónde se robó, dónde se vio después y dónde se ofrece a la venta.
6. Cierre: un informe de una página para la fiscalía, con cada afirmación enlazada a su fuente. *"Lo que tomaba días, en 70 segundos."*

**Casos reales de base (por validar):**

- 64 autos robados que se vendían por redes sociales, con 85 empresas falsas (abril de 2024).
- Camioneta robada en La Reina, recuperada por el propio dueño investigando en Facebook a pesar de la patente falsa (2022).
- Robo grabado en video en Cuesta Barriga: personas identificaron a los ladrones por la patente del auto (noviembre de 2025).

**Qué se necesita:** extracción de frames y visión para leer patentes, motor que siga los datos encontrados (máximo 2 niveles), grafo, mapa con ruta e informe con LLM.

---

## Cierre de la demo (10 s)

Una pantalla con las tres fases y una frase:

> *"La información ya existe. Está repartida. Nosotros la juntamos a tiempo."*

## Casos candidatos

| Caso | Fase | Fecha | Fuente | Estado |
|---|---|---|---|---|
| Banda de encerronas y portonazos en Pudahuel, Colina y Lampa | Antes | Oct 2026 | [Emol](https://www.emol.com/noticias/Nacional/2026/10/16/1214333/banda-criminal-portonazos-encerronas.html) | Por validar |
| Auto recuperado por un dato en redes, Quinta Normal | Durante | Jun 2026 | [Radio Agricultura](https://www.radioagricultura.cl/noticias/nacional/el-dato-aparecio-en-redes-sociales-asi-recuperaron-un-auto-robado-en-quinta-normal_20260608/) | Por validar |
| Misma banda roba dos autos en 24 horas, Conchalí | Durante | — | [CHV](https://www.chilevision.cl/noticias/casos-policiales/misma-banda-robo-violentamente-dos-autos-en-24-horas-en-conchali/) | Por validar |
| Portonazo grabado por cámaras en Conchalí | Durante | Nov 2025 | [Meganoticias](https://www.meganoticias.cl/nacional/506697-video-portonazo-conchali-violento-24-11-2025.html) | Por validar |
| 64 autos robados vendidos por redes sociales | Después | Abr 2024 | [BioBio](https://www.biobiochile.cl/noticias/nacional/region-metropolitana/2024/04/26/recuperan-64-autos-robados-que-vendian-ilegalmente-por-redes-sociales-indagan-85-empresas-falsas.shtml) | Por validar |
| Camioneta robada recuperada vía Facebook, La Reina | Después | May 2022 | [Meganoticias](https://www.meganoticias.cl/nacional/377404-camioneta-robada-facebook-18-05-2022.html) | Por validar |
| Robo grabado en Cuesta Barriga, ladrones identificados por la patente | Después | Nov 2025 | [The Clinic](https://www.theclinic.cl/2025/11/24/hombres-fueron-grabados-robando-un-chivo-a-plena-luz-del-dia-en-cuesta-barriga-y-habrian-amenazado-a-testigos-con-cuchillos/) | Por validar |

Para validar un caso hay que revisar:

- Que existan el video y las publicaciones originales, y que se puedan recuperar con nuestras fuentes.
- Que haya patente o datos que el sistema pueda extraer.
- Que no exponga a personas privadas que no forman parte del hecho.

## Plan B

- Una grabación de pantalla de cada fase, por si falla la red o una fuente.
- Las respuestas de las fuentes del caso se guardan de antemano (como los fixtures de `tests/fixtures/treg/`), así el replay funciona sin conexión.
