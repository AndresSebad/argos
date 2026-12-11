# 13. Persecución y captura en el mundo vivo

En el mundo vivo de la demo, que una patrulla se tope con el auto que huye no significa que lo atrape. Este documento explica cómo se decide si lo detienen y de dónde salen los números.

La idea central sale de los datos: **una persecución casi nunca termina porque una patrulla «para» el auto. Termina por un evento**: el auto choca, los ocupantes se bajan y corren, o el auto queda en panne. Las patrullas no detienen el auto; lo presionan y están cerca cuando eso pasa.

El código está en `backend/agents/src/criminal/eventos.ts` (los eventos) y `backend/agents/src/criminal/detencion.ts` (el intento en un punto apostado). Los valores están en `CONFIG.criminal.eventos` y `CONFIG.criminal.detencion`; todos son configurables.

## Lo que hace cada unidad

- **Unidad de contacto.** La primera unidad que tiene el auto a la vista (a 150 m o menos) y no está apostada más adelante pasa a seguirlo por su misma calle, unos 60 m atrás. Es una sola a la vez. Lo mantiene a la vista y avisa dónde va, pero sola no lo detiene.
- **Apoyo.** Si otra unidad se topa con el auto mientras la de contacto lo sigue, se suma detrás de ella (a unos 120 m). Es lo habitual: una o dos unidades persiguen y las demás cortan. Si la de contacto lo pierde, el apoyo lo sigue teniendo y toma el contacto.
- **Perderlo de vista.** La unidad que lo sigue puede perderlo: 10 % por minuto de persecución, y 25 % más si el auto dobla en un cruce. Calibrado con California, donde el 16 % de las persecuciones termina porque el auto evadió a la policía; no hay cifra chilena. Al perderlo avisa por radio; el último punto es donde lo vio, unos segundos antes del aviso. Busca en esa zona 3 minutos y después vuelve a su ronda. La cartilla (OG 3376) manda no seguir si se pierde el contacto visual.
- **Corte pasado.** Si el auto ya pasó por el punto de una unidad que iba a cortarlo (y la de contacto lo informa), esa unidad deja el corte y pasa a lo siguiente que sirva (ver «Cuando un corte ya no sirve»).
- **Cuando un corte ya no sirve.** Una unidad cuyo corte quedó atrás, o que tuvo el auto de frente sin detenerlo mientras otra ya lo sigue, no se queda esperando. En este orden (`backend/agents/src/mundo/recorte.ts`):
  1. **Otro corte más adelante**, si todavía llega antes. Toma un punto del plan del incidente (lo que ve el sistema, nunca la ruta real del auto) al que el auto aún no llega y que no corta otra unidad. Tiene que llegar con al menos 15 s de ventaja. Se elige primero la ruta más probable y, dentro de ella, el punto que el auto alcanza antes. Es una propuesta que se ejecuta sola tras la ventana de veto.
  2. **Apoyo**, si no alcanza ningún corte, al auto lo sigue una sola unidad y esta queda a menos de 500 m de él.
  3. **Libre**: si no, vuelve a su ronda.

  El intento fallido y el corte que quedó atrás van solo a la bitácora; el mapa y los paneles muestran lo que cada unidad hace ahora. Los valores están en `CONFIG.criminal.contacto.tras_corte`.
- **Unidades apostadas («cortes»).** El motor manda otras unidades a puntos de la ruta probable, adonde llegan antes que el auto. Ahí esperan. **No hacen barricada**: la cartilla de Carabineros prohíbe bloquear con el móvil un vehículo en movimiento (ver más abajo).
- **Intento de detención en un punto.** Cuando el auto pasa por un punto donde hay unidades apostadas, estas intentan encerrarlo una vez. Lo logran rara vez: solo si el auto se ve obligado a frenar ahí (taco, semáforo, una maniobra) y el entorno permite actuar sin poner en riesgo a otras personas.
- **Eventos de la huida.** Mientras huye, el auto puede chocar, quedar en panne o los ocupantes pueden bajarse y correr. Es lo más común. Si hay unidades del caso cerca, los detienen; si no, escapan a pie.

## Qué es realista: lo que dicen las fuentes

**Las reglas en Chile.** La Orden General N° 3376 de Carabineros (19 de marzo de 2026) aprueba la «Cartilla para el inicio de un seguimiento o persecución de un delito en un vehículo motorizado». Según la nota de BioBioChile del 2 de diciembre de 2026, que cita su apartado 5.4, la cartilla prohíbe:

- bloquear o interceptar con el móvil un vehículo en movimiento;
- chocar o rozar a propósito el vehículo perseguido;
- disparar al aire o hacia el vehículo para disuadir;
- entrar a pasajes, ferias libres o zonas con mucha gente a pie;
- seguir la persecución si se pierde el contacto visual o por radio por mucho tiempo.

No tuvimos acceso a la cartilla completa. Solo conocemos estas prohibiciones a través de la prensa.

**Cuánto se persigue en Chile.** En 2024 Carabineros participó en 131 persecuciones, una cada tres días. Entre enero y mediados de mayo de 2025 hubo 64 seguimientos y procedimientos de emergencia: 20 terminaron con personas lesionadas, una de ellas grave (T13, 20 de julio de 2025). No encontramos una cifra pública chilena de cuántas persecuciones terminan en detención.

**Cómo terminan en Chile: muestra de prensa.** No hay estadística pública chilena de cómo terminan las persecuciones. Armamos una muestra con 35 persecuciones de autos robados o en fuga en la Región Metropolitana, 2022–2026, publicadas en 24 Horas, T13, Meganoticias, Emol, CNN Chile, BioBioChile, Chilevisión, Radio Agricultura, El Dínamo y Puranoticia. Se clasificaron por el titular y el resumen de cada nota.

| Cómo terminó | Casos | % |
|---|---|---|
| Choque (otro auto, poste, casa, patrulla; vuelco) | 23 | 66 % |
| ↳ y después siguieron a pie | 5 de 23 | |
| Se bajaron del auto (lo abandonaron o quedó en panne) y huyeron a pie | 8 | 23 % |
| ↳ detenidos a pocas cuadras | 5 de 8 | |
| ↳ escaparon todos | 3 de 8 | |
| Violencia (disparos o intento de atropello a carabineros) | 3 | 9 % |
| Cercado sin choque (seguido con helicóptero hasta detenerlo) | 1 | 3 % |

En 2 casos escapó parte de los ocupantes. **No hubo ningún caso de una patrulla apostada en un cruce que detuviera el auto.** Varios terminaron chocando contra una patrulla o un móvil municipal, que en la práctica funciona como encierro.

Sesgo: la prensa cuenta casi siempre las persecuciones que terminan con detenidos o con un choque espectacular. Los escapes están subrepresentados. La muestra sirve para saber *cómo* terminan, no *cuántas* terminan en detención.

**Cómo terminan en California, con números.** El informe 2024 de la Patrulla de Carreteras de California a la legislatura (datos de 2023) registra 13.627 persecuciones de todas las policías del estado y clasifica cada una por el evento que la terminó y si hubo detención:

| Evento que la terminó | Con detención | Sin detención | % detenidos tras el evento |
|---|---|---|---|
| El sospechoso se detuvo solo | 2.210 | 49 | 98 % |
| Choque del auto perseguido | 1.361 | 183 | **88 %** |
| Abandonaron el auto y huyeron a pie | 1.224 | 518 | **70 %** |
| El auto quedó inutilizado (panne) | 643 | 31 | **95 %** |
| Detención forzada (maniobra policial) | 432 | 2 | 100 % |
| La policía suspendió la persecución | 430 | 3.660 | 11 % |
| El auto evadió a la policía | 204 | 2.024 | 9 % |

En total, 49,2 % terminó en detención. Con apoyo aéreo, 76,6 %; sin él, 44,1 %. Un 15,7 % de las persecuciones empezó por un auto robado. La duración es corta: 28 % dura un minuto o menos, 46 % entre 2 y 5 minutos y 14 % entre 6 y 10; 73,8 % termina dentro de las primeras 5 millas (8 km). La detención forzada es solo el 3,2 % de los casos.

En Pensilvania (informe 2022, 2.718 persecuciones), 28,6 % tuvo un choque y 57 % terminó con al menos una persona detenida. Entre las que empezaron por un auto robado, **41,8 % tuvo un choque**: el doble que las que empezaron por una infracción de tránsito.

Lo que sacamos para el modelo:

1. El final lo decide un evento. El choque es el más común en Chile (2 de cada 3) y en los autos robados de Pensilvania.
2. Tras el evento, que haya unidades cerca decide la detención: 88 % tras un choque, 70 % a pie, 95 % en panne (California).
3. La detención en un punto (maniobra policial) es rara: 3 % en California, 1 de 35 en la prensa chilena.
4. Mantener el auto a la vista sube mucho la detención (el helicóptero de California). En Argos lo hacen las cámaras y la unidad de contacto.

**Cuántas terminan en detención afuera.** Resumen de los registros públicos de Estados Unidos:

| Fuente | Resultado |
|---|---|
| Pensilvania, informe 2023 | 43 % se detiene durante la persecución; 57 % sumando las detenciones posteriores |
| Pensilvania, informe 2019 | 56 % termina con al menos una persona detenida |
| Patrulla de Carreteras de California, informe a la legislatura (2023) | 46,6 % sin apoyo aéreo; **78,6 % con apoyo aéreo** |
| Patrulla de Carreteras de California, informe 2024 (datos de 2023) | 49,2 % en total; 44,1 % sin apoyo aéreo; 76,6 % con apoyo aéreo |

El dato de California es el más útil. Con un helicóptero que nunca pierde el auto de vista, la detención sube de cerca de la mitad a casi 8 de cada 10. En Argos, la red de cámaras y la unidad de contacto cumplen ese papel: el auto no se pierde de vista.

**Sobre las maniobras para detener un vehículo.** Una publicación de la Oficina de Programas de Justicia de EE. UU. sobre detención de vehículos y manejo de persecuciones dice que ninguna técnica asegura terminar una persecución de forma segura. No encontramos tasas de éxito publicadas para encerrar un vehículo entre patrullas ni para las bandas de clavos.

## Cómo se calculan los eventos de la huida

En cada revisión del mundo (cada 4 s reales, unos 12 s de persecución con `ritmo` 3) el auto puede tener un evento. Cada evento tiene una tasa por minuto de persecución:

| Evento | Tasa por minuto, presionado | Ajustes |
|---|---|---|
| Choque | 0,15 | ×1,3 en avenida de día (tráfico), ×0,9 avenida de noche, ×1 autopista, ×0,8 calle; ×1,5 a 90 km/h o más |
| Se bajan y corren | 0,07 | |
| Panne | 0,012 | |

**Presionado** quiere decir que alguna unidad del caso (con misión o la de contacto) está a 400 m o menos del auto. Sin nadie cerca, el conductor baja el ritmo y se mezcla con el tráfico: las tasas de choque y de bajarse se multiplican por 0,25.

Ocurrido el evento, se cuentan las unidades del caso a 500 m o menos (las que llegan en el primer minuto) y se sortea la detención:

| Evento | 0 unidades | 1 | 2 | 3 o más | Referencia (California) |
|---|---|---|---|---|---|
| Choque | 0 % | 80 % | 88 % | 93 % | 88 % |
| A pie | 0 % | 45 % | 70 % | 85 % | 70 % |
| Panne | 0 % | 85 % | 92 % | 95 % | 95 % |

Si no los detienen, el caso termina en fuga: «chocó y huyeron a pie». El final queda marcado donde pasó el evento.

**Calibración.** Con la unidad de contacto detrás durante 4 minutos de persecución (la duración típica de la demo), una simulación de 4.000 casos da: un evento en más de la mitad de los casos; de ellos, cerca de 65 % choques y 30 % a pie, como en la muestra de prensa; y detención en 30 % a 60 % de los casos solo por eventos. Sin nadie cerca, pocos eventos y ninguna detención. Lo verifica `backend/agents/test/eventos.test.ts`.

## Cómo se calcula la probabilidad en un punto apostado

Probabilidad de detenerlo en un punto = base × entorno × velocidad. Nunca pasa de 95 %. Es baja a propósito: es el 3 % de California y 1 de 35 casos en la prensa chilena.

| Factor | Valor | Por qué |
|---|---|---|
| Base: unidad apostada, nadie lo sigue de cerca | 10 % | Sin bloquear, solo se detiene si el auto se frena ahí |
| Base: con la unidad de contacto detrás (a 250 m o menos) | 25 % | Queda encerrado entre las dos |
| Cada unidad más en el mismo punto | +10 puntos | Más gente para rodearlo cuando se frena |
| Avenida de día (07:00–21:00) | ×0,4 | Mucha gente en la vereda; la cartilla prohíbe entrar a zonas con mucha gente a pie |
| Avenida de noche | ×0,8 | Menos gente |
| Autopista (Kennedy, Costanera) | ×0,7 | Tráfico rápido: el riesgo es un choque |
| Calle residencial | ×1 | Poca gente y poco tráfico |
| Auto a 90 km/h o más | ×0,6 | A esa velocidad no se interviene; se sigue |

El tipo de vía sale de la red troncal (`shared/tactico/troncal.ts`): autopista, avenida o, si el punto está a más de 120 m de la red, calle residencial. La hora es la de Santiago.

Si el intento falla, el auto sigue. En un entorno riesgoso el resultado es «no intervino», con el motivo. En una calle tranquila, «pasó sin detenerse». La unidad que falló pasa a seguir al auto si nadie lo hace. Si otra ya lo sigue, sigue el orden de «Cuando un corte ya no sirve»: otro corte más adelante, apoyo o su ronda. Puede intentar de nuevo en el corte nuevo.

Un caso también termina en fuga si el auto llega al final de su ruta, sale del radio de búsqueda o pasan 7 minutos de persecución sin detenerlo.

## La calibración del caso completo

Un caso típico de la demo (Kennedy, autopista, unos 4 minutos de persecución) combina los dos mecanismos:

| Caso | Puntos apostados (3) | Eventos | Total aproximado | Referencia |
|---|---|---|---|---|
| Sin seguimiento | 1 − (1 − 0,07)³ ≈ 20 % | pocos y casi sin unidades cerca | **≈ 25–30 %** | California sin apoyo aéreo: 44 %; Pensilvania: 43–57 % |
| Con unidad de contacto detrás | 1 − (1 − 0,175)³ ≈ 44 % | ≈ 40 % del resto | **≈ 65–70 %** | California con apoyo aéreo: 77 % |

Sin seguimiento queda bajo la referencia de EE. UU. a propósito: allá las persecuciones incluyen muchas por infracciones de tránsito, donde el conductor se detiene solo (16 % del total en California). Con un auto robado eso casi no pasa: en la muestra chilena no hubo ninguno.

Lo que Argos cambia es la presión: con la unidad de contacto y las cámaras, el auto no se pierde, hay más eventos y, cuando pasan, hay unidades cerca. Las unidades apostadas adelante ayudan menos por «cortar» que por estar cerca del lugar donde el auto termina.

## Límites

- **No es un dato chileno.** Las tasas de referencia son de EE. UU. No encontramos una cifra pública chilena de detenciones en persecuciones ni de detenidos en flagrancia por portonazo. Habría que pedirla a la Fiscalía o a Carabineros.
- **El reparto entre factores es supuesto nuestro.** Lo que se calibró es el resultado total del caso. El peso de cada factor (entorno, velocidad, unidades) no sale de un estudio.
- **Seguridad Ciudadana.** El modelo deja que sus móviles se aposten y detengan igual que Carabineros, sin la regla del arma (`arma_restringe_municipal: false`). Falta confirmar con un municipio qué hacen sus equipos en la práctica.
- **La muestra chilena es de prensa.** Sirve para el reparto entre choque y huida a pie, no para la tasa de detención (los escapes salen poco en las noticias).
- **Detención parcial.** En la prensa, a veces escapa parte de los ocupantes. El modelo da un solo resultado por caso: detenidos o escaparon.
- **No modelamos** la violencia (disparos, intento de atropello), que se suspenda la persecución por orden de la central (CENCO), ni que los ocupantes que escaparon a pie se busquen después.

## Fuentes

- BioBioChile, «Muerte del cabo Camilo Jara: manual de Carabineros prohíbe expresamente usar patrullas como barreras», 2 de diciembre de 2026: https://www.biobiochile.cl/noticias/nacional/region-metropolitana/2026/12/02/muerte-del-cabo-camilo-jara-manual-de-carabineros-prohibe-expresamente-usar-patrullas-como-barreras.shtml
- T13, «Preocupación por víctimas inocentes de persecuciones policiales: ocurre una cada tres días», 20 de julio de 2025: https://www.t13.cl/noticia/nacional/preocupacion-por-victimas-inocentes-persecuciones-policiales-20-7-2025
- California Highway Patrol, «Report to the Legislature, Senate Bill 719, Police Pursuits» 2024 (datos de 2023), con el evento que terminó cada persecución, su duración y su distancia: https://www.chp.ca.gov/siteassets/forms/programs--services/2024-sb-719-pursuit-report.pdf
- Pennsylvania State Police, informe anual de persecuciones 2022 (motivo de término y choques según el motivo de inicio): https://www.policepursuits.pa.gov/PDF/2022_Annual_Report.pdf
- Muestra de prensa: las 35 notas están listadas al final de este documento.
- Pennsylvania State Police, informes anuales de persecuciones 2019 y 2023: https://www.policepursuits.pa.gov/PDF/2019_Annual_Report.pdf y https://www.policepursuits.pa.gov/PDF/2023_Annual_Report.pdf
- California Highway Patrol, informe a la legislatura sobre persecuciones (2023): https://www.chp.ca.gov/siteassets/files/2023-chp-legislative-pursuit-report.pdf
- Office of Justice Programs (EE. UU.), «Vehicle stoppage and pursuit management: law enforcement agencies»: https://ojp.gov/library/publications/vehicle-stoppage-and-pursuit-management-law-enforcement-agencies
- Fiscalía de Chile, Reporte de Fenómenos Criminales N° 5, robo violento de vehículos: https://www.fiscaliadechile.cl/sites/default/files/documentos/INFORME_ROBO_VIOLENTO_DE_VEHICULOS.pdf

## Anexo: la muestra de prensa

Choque:

- https://www.biobiochile.cl/noticias/nacional/region-metropolitana/2026/11/14/persecucion-policial-deja-5-detenidos-y-4-carabineros-lesionados-tras-brutal-colision-en-pudahuel.shtml
- https://www.chilevision.cl/noticias/casos-policiales/dos-sujetos-fueron-detenidos-persecucion-por-cuatro-comunas-de-santiago-termino-con-violento-choque-en-colina/
- https://www.radioagricultura.cl/noticias/nacional/persecucion-policial-termina-con-cuatro-detenidos-chocaron-con-vehiculo-municipal-de-santiago_20260131/
- https://www.cnnchile.com/pais/persecucion-robo-barrio-brasil-choque-san-miguel-tres-detenidos/
- https://www.24horas.cl/actualidad/nacional/dos-adolescentes-detenidos-tras-persecucion-que-termino-con-choque
- https://www.24horas.cl/actualidad/nacional/extensa-persecucion-termina-con-un-choque-y-dos-detenidos-en-santiago
- https://www.meganoticias.cl/nacional/453538-persecucion-region-metropolitana-santiago-cuatro-detenidos-auto-incendiado-choque-arbol-brk-23-7-2024.html
- https://www.cnnchile.com/pais/joven-detenido-choque-persecucion-maipu/
- https://www.meganoticias.cl/nacional/500703-persecucion-colision-vehiculo-robado-patrulla-carabineros-menores-de-edad-detenidos-2-10-2025.html
- https://www.emol.com/noticias/Nacional/2026/05/15/1200172/tres-detenidos-robo-vehiculo-talagante.html
- https://www.emol.com/noticias/Nacional/2026/06/18/1203164/persecucion-auto-robado-la-reina.html
- https://www.cnnchile.com/pais/persecucion-14-comunas-lo-barnechea-curacavi/
- https://www.24horas.cl/actualidad/nacional/banda-dedicada-al-robo-de-autos-choco-tras-escapar-de-carabineros-
- https://www.meganoticias.cl/nacional/470490-video-persecucion-policial-providencia-santiago-nunoa-robo-de-auto-hoy-detenidos-fds01-21-12-2024.html
- https://www.meganoticias.cl/nacional/531595-tres-detenidos-tras-tour-delictual-en-providencia-terminaron-chocando-vehiculo-contra-porton-14-09-2026.html
- https://www.meganoticias.cl/nacional/493881-robo-violencia-vitacura-casa-persecucion-renca-costanera-norte-un-detenido-brk-31-7-025.html
- https://www.24horas.cl/actualidad/nacional/persecucion-termino-con-disparos-y-un-auto-volcado-en-estacion-central
- https://www.cnnchile.com/pais/persecucion-puente-alto-auto-volcado/
- https://www.eldinamo.cl/politica/2022/11/03/persecucion-termino-con-delincuente-chocando-en-la-costanera-norte-habia-realizado-portonazo/
- https://www.24horas.cl/actualidad/nacional/persecucion-termino-con-colision-entre-carabineros-y-delincuentes-
- https://www.24horas.cl/actualidad/nacional/robaron-autos-chocaron-persecucion-puente-alto
- https://www.24horas.cl/actualidad/nacional/auto-escapo-de-control-policial-y-colisiono-con-carabineros
- https://www.t13.cl/noticia/nacional/dos-menores-fueron-detenidos-tras-encerrona-frustrada-providencia-sujetos-choca-16-6-2023

Se bajaron del auto:

- https://puranoticia.pnt.cl/nacional/caen-dos-sujetos-tras-persecucion-en-estacion-central-escapaban-en-auto
- https://www.meganoticias.cl/nacional/532177-persecucion-termina-con-hombre-detenido-en-vitacura-intento-escapar-escondido-en-un-cerro-auto-robado-21-09-2026.html
- https://www.emol.com/noticias/Nacional/2024/11/18/1148763/robo-violento-las-condes-mujer.html
- https://www.24horas.cl/actualidad/nacional/persecucion-deja-dos-detenidos-en-puente-alto-transitaban-en-auto-robado
- https://www.24horas.cl/actualidad/nacional/delincuentes-fueron-detenidos-tras-quedar-en-panne-en-plena-persecucion
- https://www.meganoticias.cl/nacional/530816-persecucion-disparos-sujetos-vehiculo-robado-macul-zanjon-03-09-2026.html (escaparon)
- https://www.24horas.cl/actualidad/nacional/delincuentes-dispararon-a-carabineros-para-evadir-control-pedro-aguirre-cerda (escaparon)
- https://www.t13.cl/noticia/nacional/persecucion-nocturna-carabineros-recupera-dos-autos-robados (escaparon)

Violencia:

- https://www.biobiochile.cl/noticias/nacional/region-metropolitana/2025/07/09/amp/carabinero-atropellado-en-control-a-auto-robado-en-santiago-tres-detenidos-uno-herido-de-bala.shtml
- https://www.meganoticias.cl/nacional/533172-persecucion-penalolen-detenidos-baleados-intento-atropello-carabineros-04-10-2026.html
- https://www.emol.com/noticias/Nacional/2025/07/05/1171289/carabinero-detiene-hombre-parapetado-maipu.html

Cercado:

- https://www.24horas.cl/actualidad/nacional/dos-personas-detenidas-por-presunto-robo-a-vehiculo-persecucion-tres-comunas-rm
