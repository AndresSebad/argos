# 13. Persecución y captura en el mundo vivo

En el mundo vivo de la demo, que una patrulla se tope con el auto que huye no significa que lo atrape. Este documento explica cómo se decide si lo detienen y de dónde salen los números. El código está en `backend/agents/src/criminal/detencion.ts` y los valores en `CONFIG.criminal.detencion`; todos son configurables.

## Lo que hace cada unidad

- **Unidad de contacto.** La primera unidad que tiene el auto a la vista (a 150 m o menos) y no está apostada más adelante pasa a seguirlo por su misma calle, unos 60 m atrás. Es una sola a la vez. Lo mantiene a la vista y avisa dónde va, pero sola no lo detiene.
- **Unidades apostadas («cortes»).** El motor manda otras unidades a puntos de la ruta probable, adonde llegan antes que el auto. Ahí esperan. **No hacen barricada**: la cartilla de Carabineros prohíbe bloquear con el móvil un vehículo en movimiento (ver más abajo).
- **Intento de detención.** Cuando el auto pasa por un punto donde hay unidades apostadas, estas intentan detenerlo una vez. Lo logran si el auto se ve obligado a frenar ahí (taco, semáforo, una maniobra) y el entorno permite actuar sin poner en riesgo a otras personas.

## Qué es realista: lo que dicen las fuentes

**Las reglas en Chile.** La Orden General N° 3376 de Carabineros (19 de marzo de 2026) aprueba la «Cartilla para el inicio de un seguimiento o persecución de un delito en un vehículo motorizado». Según la nota de BioBioChile del 2 de diciembre de 2026, que cita su apartado 5.4, la cartilla prohíbe:

- bloquear o interceptar con el móvil un vehículo en movimiento;
- chocar o rozar a propósito el vehículo perseguido;
- disparar al aire o hacia el vehículo para disuadir;
- entrar a pasajes, ferias libres o zonas con mucha gente a pie;
- seguir la persecución si se pierde el contacto visual o por radio por mucho tiempo.

No tuvimos acceso a la cartilla completa. Solo conocemos estas prohibiciones a través de la prensa.

**Cuánto se persigue en Chile.** En 2024 Carabineros participó en 131 persecuciones, una cada tres días. Entre enero y mediados de mayo de 2025 hubo 64 seguimientos y procedimientos de emergencia: 20 terminaron con personas lesionadas, una de ellas grave (T13, 20 de julio de 2025). No encontramos una cifra pública chilena de cuántas persecuciones terminan en detención.

**Cuántas terminan en detención afuera.** Hay registros públicos de Estados Unidos:

| Fuente | Resultado |
|---|---|
| Pensilvania, informe 2023 | 43 % se detiene durante la persecución; 57 % sumando las detenciones posteriores |
| Pensilvania, informe 2019 | 56 % termina con al menos una persona detenida |
| Patrulla de Carreteras de California, informe a la legislatura (2023) | 46,6 % sin apoyo aéreo; **78,6 % con apoyo aéreo** |

El dato de California es el más útil. Con un helicóptero que nunca pierde el auto de vista, la detención sube de cerca de la mitad a casi 8 de cada 10. En Argos, la red de cámaras y la unidad de contacto cumplen ese papel: el auto no se pierde de vista.

**Sobre las maniobras para detener un vehículo.** Una publicación de la Oficina de Programas de Justicia de EE. UU. sobre detención de vehículos y manejo de persecuciones dice que ninguna técnica asegura terminar una persecución de forma segura. No encontramos tasas de éxito publicadas para encerrar un vehículo entre patrullas ni para las bandas de clavos.

## Cómo se calcula la probabilidad

Probabilidad de detenerlo en un punto = base × entorno × velocidad. Nunca pasa de 95 %.

| Factor | Valor | Por qué |
|---|---|---|
| Base: unidad apostada, nadie lo sigue de cerca | 30 % | Sin bloquear, solo se detiene si el auto se frena ahí |
| Base: con la unidad de contacto detrás (a 250 m o menos) | 60 % | Presionado y siempre a la vista: el efecto del apoyo aéreo |
| Cada unidad más en el mismo punto | +10 puntos | Más gente para rodearlo cuando se frena |
| Avenida de día (07:00–21:00) | ×0,4 | Mucha gente en la vereda; la cartilla prohíbe entrar a zonas con mucha gente a pie |
| Avenida de noche | ×0,8 | Menos gente |
| Autopista (Kennedy, Costanera) | ×0,7 | Tráfico rápido: el riesgo es un choque |
| Calle residencial | ×1 | Poca gente y poco tráfico |
| Auto a 90 km/h o más | ×0,6 | A esa velocidad no se interviene; se sigue |

El tipo de vía sale de la red troncal (`shared/tactico/troncal.ts`): autopista, avenida o, si el punto está a más de 120 m de la red, calle residencial. La hora es la de Santiago.

Si el intento falla, el auto sigue. En un entorno riesgoso el resultado es «no intervino», con el motivo. En una calle tranquila, «pasó sin detenerse». La unidad que falló pasa a seguir al auto si nadie lo hace, o vuelve a su ronda.

Un caso termina en fuga si el auto llega al final de su ruta, sale del radio de búsqueda o pasan 7 minutos de persecución sin detenerlo.

## La calibración

Los valores se eligieron para que un caso típico, con dos o tres puntos apostados en la ruta, se parezca a las tasas observadas:

| Caso de la demo (Kennedy, autopista) | Por punto | Con 3 puntos | Referencia |
|---|---|---|---|
| Sin seguimiento | 30 % × 0,7 = 21 % | 1 − 0,79³ ≈ **51 %** | California sin apoyo aéreo: 46,6 %; Pensilvania: 43–57 % |
| Con unidad de contacto detrás | 60 % × 0,7 = 42 % | 1 − 0,58³ ≈ **80 %** | California con apoyo aéreo: 78,6 % |

En una calle residencial las tasas suben (66 % y 94 %). En una avenida de día bajan mucho (32 % y 56 %), que es lo esperable donde hay más gente que proteger.

## Límites

- **No es un dato chileno.** Las tasas de referencia son de EE. UU. No encontramos una cifra pública chilena de detenciones en persecuciones ni de detenidos en flagrancia por portonazo. Habría que pedirla a la Fiscalía o a Carabineros.
- **El reparto entre factores es supuesto nuestro.** Lo que se calibró es el resultado total del caso. El peso de cada factor (entorno, velocidad, unidades) no sale de un estudio.
- **Seguridad Ciudadana.** El modelo deja que sus móviles se aposten y detengan igual que Carabineros, sin la regla del arma (`arma_restringe_municipal: false`). Falta confirmar con un municipio qué hacen sus equipos en la práctica.
- **No modelamos** que el auto choque, que lo abandonen y huyan a pie, ni que la persecución se suspenda por orden de la central (CENCO). Son finales reales que podemos agregar.

## Fuentes

- BioBioChile, «Muerte del cabo Camilo Jara: manual de Carabineros prohíbe expresamente usar patrullas como barreras», 2 de diciembre de 2026: https://www.biobiochile.cl/noticias/nacional/region-metropolitana/2026/12/02/muerte-del-cabo-camilo-jara-manual-de-carabineros-prohibe-expresamente-usar-patrullas-como-barreras.shtml
- T13, «Preocupación por víctimas inocentes de persecuciones policiales: ocurre una cada tres días», 20 de julio de 2025: https://www.t13.cl/noticia/nacional/preocupacion-por-victimas-inocentes-persecuciones-policiales-20-7-2025
- Pennsylvania State Police, informes anuales de persecuciones 2019 y 2023: https://www.policepursuits.pa.gov/PDF/2019_Annual_Report.pdf y https://www.policepursuits.pa.gov/PDF/2023_Annual_Report.pdf
- California Highway Patrol, informe a la legislatura sobre persecuciones (2023): https://www.chp.ca.gov/siteassets/files/2023-chp-legislative-pursuit-report.pdf
- Office of Justice Programs (EE. UU.), «Vehicle stoppage and pursuit management: law enforcement agencies»: https://ojp.gov/library/publications/vehicle-stoppage-and-pursuit-management-law-enforcement-agencies
- Fiscalía de Chile, Reporte de Fenómenos Criminales N° 5, robo violento de vehículos: https://www.fiscaliadechile.cl/sites/default/files/documentos/INFORME_ROBO_VIOLENTO_DE_VEHICULOS.pdf
