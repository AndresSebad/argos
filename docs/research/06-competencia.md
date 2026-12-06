# 6. Estado del arte y competencia

Fecha de investigación: 2026-12-05. Fuentes con URL y fecha. Lo inferido va marcado como *(inferido)*.

## 1. Qué existe en Chile

**SOSAFE** — app ciudadana de reportes de seguridad y emergencias, 1.000.000+ usuarios (2,5M según su sitio), 30+ municipios ([sosafe.app](https://sosafe.app/), [blog](https://blog.sosafeapp.com/5-mitos-sobre-sosafe/)). Reporta hechos con foto y ubicación, muestra lo que ocurre en tiempo real en la comuna y coordina con la central del municipio y con Carabineros/Bomberos (convenio, [ciperchile](https://ciperchile.cl/wp-content/uploads/tramitacionfinal430012.pdf)). Tiene API institucional (v3.5/v3.6, [swaggerhub](https://api.swaggerhub.com/apis/SOSAFE2/api-sosafe_v_3)) y widget público. No es coordinación interfuerzas ni despliegue: es un canal de reportes por comuna.

**SITIA** (Sistema Integrado de Teleprotección con Inteligencia Artificial) — liderado por la Subsecretaría de Prevención del Delito con Carabineros; integra cámaras de municipios, Carabineros, centros comerciales y buses RED en un centro centralizado de análisis ([sitia.gob.cl](https://www.sitia.gob.cl/), [interior.gob.cl 2024-05-07](https://www.interior.gob.cl/noticias/2024/05/07/gobierno-presenta-avances-de-sistema-que-integra-camaras-de-televigilancia-de-carabineros-municipios-y-centros-comerciales/)). Primera etapa: 1.500–2.000 cámaras, 8 comunas (Renca, Independencia, Lo Prado, Quinta Normal, Santiago, Estación Central, Providencia, Vitacura) ([sitia.gob.cl 2025-04](https://www.sitia.gob.cl/anuncian-incorporacion-de-1-500-camaras-al-programa-de-sistema-integrado-de-teleproteccion-con-inteligencia-artificial/)). Es el referente más cercano a "capa común": pero comparte **cámaras**, no incidentes ni despliegues.

**Carabineros** — 32 CENCO que coordinan el fono 133, alarmas Alpha II/III y radio trunking ([carabineros.cl](https://www.carabineros.cl/detalleNoticia.php?ramid=059c879715)). Canal operativo, no analítica ni despliegue.

**PDI** — Centro de Análisis Criminal: estadísticas y análisis de delitos, focos criminales ([pdichile.cl](https://www.pdichile.cl/instituci%C3%B3n/unidades/analisis-criminal)). No es operativa.

**Subsecretaría de Prevención del Delito** — estadísticas DMCS y violencia intrafamiliar; portal CEAD con grupos delictuales ponderados por daño social y penal (5 familias, 22 grupos, 35 subgrupos) ([cead.spd.gov.cl](https://cead.spd.gov.cl/estadisticas-delictuales/)). Publica estadísticas trimestrales/anuales; no opera monitoreo ni despliegue.

**Municipalidades** — cada comuna tiene su propia central y cuerpo de seguridad: San Bernardo (23 cámaras, 24/7, [sanbernardo.cl](https://www.sanbernardo.cl/direccion-seguridad-publica/)); Viña del Mar (215 puntos en 4 fases, 83 estrenados, conectados con drones y Carabineros, [munivina.cl](https://www.munivina.cl/noticias/vina-del-mar-tiene-nuevo-sistema-de-televigilancia-y-moderna-central-de-monitoreo-para-combatir-la-delincuencia-en-la-ciudad/)); Chillán (66 cámaras en CENCO + 86 en estadio, [nubleactual](https://www.nubleactual.cl/region-de-nuble/municipalidad-de-chillan-moderniza-sala-de-monitoreo-de-red-de-camaras-de-la-central-de-comunicaciones-de-carabineros/)); Puerto Montt (proyecto CIMU, [diariochiloe 2025-08](https://www.diariochiloe.cl/noticia/actualidad/2025/08/municipio-y-carabineros-avanzan-en-proyecto-para-unificar-centrales-de-vigilancia-en-puerto-montt)); Iquique (Centro de Alerta Municipal, [municipioiquique.cl](https://www.municipioiquique.cl/seguridad/seguridad.html)). Son sistemas **locales**.

**Proveedores** — SOSAFE (SaaS de reportes ciudadanos), Sonda (integración de cámaras para SITIA), Supervigilancia y similares (monitoreo municipal). No hay proveedor que venda "capa común entre fuerzas".

**Coordinación entre comunas** — no existe como sistema publicado (inferido: no se encontró ninguna plataforma; puede existir en silencio). Lo único intercomunal es SITIA (cámaras) y convenios de colaboración entre municipios y Carabineros.

## 2. Qué existe internacionalmente

**Real-Time Crime Centers (RTCC)** — centros centralizados que agregan cámaras, bodycams, 911, ALPR y datos en una sola vista en vivo. Chicago SDSC (Hollywood et al. 2019: 3–7% reducción de delitos violentos y patrimoniales, [sciencedirect](https://www.sciencedirect.com/science/article/abs/pii/S0047235223001162)); Miami RTCC (Guerette & Przeszlowski 2023: +66% odds de clearance; 2025: +71%, [tandfonline](https://www.tandfonline.com/doi/full/10.1080/24751979.2025.2475515)). Es la arquitectura más parecida a lo que queremos, pero **intra-agencia**.

**Axon Fusus** — inteligencia en tiempo real: mapa único de ubicación de oficiales, alertas, dispatch, ALPR, video ([axon.com](https://www.axon.com/products/axon-fusus)). >100 agencias. No es interfuerzas.

**Motorola CommandCentral** — plataforma cloud unificada de voz, video y datos para centros de comando, vista 360° ([motorolasolutions.com](https://www.motorolasolutions.com/en_us/products/command-center-software.html)). Infraestructura intra-agencia.

**Flock Safety** — ALPR: 6.000+ comunidades, 20B+ escaneos/mes, 100k+ cámaras, 1M+ investigaciones en 2025 ([flocksafety.com](https://www.flocksafety.com/products/license-plate-readers)). Lectura de placas, no coordinación.

**Peregrine** — inteligencia en tiempo real para fuerzas de seguridad, 500+ agencias, 125M+ personas, FedRAMP High, AI apagada por defecto ([peregrine.io](https://peregrine.io/law-enforcement)). Datos de una agencia; no es interfuerzas.

**Citizen** — app gratuita de alertas de incidentes y video en vivo ([citizen.com](https://citizen.com/)). Es un feed público de eventos, no un sistema operativo.

**ShotSpotter / SoundThinking** — detección acústica de disparos, alertas en <60s, 180+ agencias ([soundthinking.com](https://www.soundthinking.com/law-enforcement/leading-gunshot-detection-system/)). No es de coordinación.

**PredPol / Geolitica** — predicción de delitos por hotspots, desarrollado con LAPD (2010). La LAPD lo cerró en abril 2020 sin poder medir efectividad ([buzzfeednews 2020](https://www.buzzfeednews.com/article/carolinehaskins1/los-angeles-police-department-dumping-predpol-predictive)). Absorbida por SoundThinking 2023. CrimeSolutions lo califica "prometedor", pero la LAPD no pudo replicar la medición.

**Cambridge Crime Harm Index (CHI)** — pondera delitos por gravedad (días de prisión según sentencing guidelines) ([crim.cam.ac.uk](https://www.crim.cam.ac.uk/research/thecambridgecrimeharmindex)). Es el referente para ponderar gravedad, pero **excluye los delitos no denunciados** (Sherman 2016).

## 3. Qué resuelve cada referente

| Referente | (a) Hechos no denunciados | (b) Gravedad en despliegue | (c) Incidente compartido entre jurisdicciones | (d) Capa común entre fuerzas |
|---|---|---|---|---|
| SOSAFE | Parcial (reportes ciudadanos, no denuncias formales) | No | No | No (por comuna) |
| SITIA | No | No | No | Parcial (cámaras, no incidentes) |
| Carabineros CENCO | No | No | No (radio, no sistema) | No |
| PDI Análisis Criminal | No | No | No | No |
| SPD/CEAD | No (estadísticas, no operativas) | Parcial (pondera por daño social en agregados) | No | No |
| RTCC (Chicago/Miami) | No | No | No | No (intra-agencia) |
| Axon Fusus | No | No | No | No |
| Motorola CommandCentral | No | No | No | No |
| Flock Safety | No | No | No | No |
| Peregrine | No | No | No | No |
| Citizen | Parcial (feed público) | No | No | No |
| ShotSpotter | No (solo disparos) | No | No | No |
| PredPol | No | Parcial (hotspots, no gravedad) | No | No |
| Cambridge CHI | No (excluye no denunciados) | Parcial (pondera, no despliega) | No | No |

**Huecos:** nadie suma hechos no denunciados con denuncias formales en una sola base; nadie pondera gravedad en el despliegue de recursos; nadie comparte un incidente en vivo entre jurisdicciones; nadie es una capa común entre fuerzas que no comparten sistema (SITIA es el más cercano, pero solo cámaras).

## 4. ¿Los centros de tiempo real mejoran resultados?

La evidencia es **escasa y mixta**. Hollywood et al. (2019): Chicago SDSC → 3–7% reducción de delitos violentos y patrimoniales. Guerette & Przeszlowski (2023): Miami RTCC → +66% odds de clearance; extensión 2025 → +71%. No hay evidencia de reducción generalizada ni de impacto en adjudicación (Justice Evaluation Journal 2025). ShotSpotter: pilotos (Durham 2024, St. Louis 2021) muestran detección rápida, resultados mixtos. PredPol: LAPD lo cerró sin medir efectividad. **Honestidad: los RTCC parecen mejorar clearance, no reducir delitos, y nadie ha evaluado coordinación interfuerzas.**

## 5. Lo que sí es nuevo en nuestra combinación

1. **Base única de hechos denunciados y no denunciados con gravedad** — Cambridge CHI excluye no denunciados; SOSAFE no cruza con denuncias formales; RTCC no son base de datos.
2. **Plan de despliegue ponderado por daño esperado entre fuerzas** — no es "más gente donde hay más denuncias" ni "hotspots"; es un optimizador que considera lo que ya cubre otra fuerza.
3. **Agente coordinador con incidente compartido entre jurisdicciones** — ningún sistema comparte un incidente entre comunas o fuerzas en tiempo real; SITIA no lo hace.
4. **Capa común entre fuerzas que no comparten sistema** — cada fuerza conserva sus datos; solo se comparte lo necesario. Diferencia con SITIA (centraliza cámaras) y con los RTCC (intra-agencia).

**Cómo mostrarlo sin decir "somos los primeros":** mostrar la tabla de huecos (sección 3) y decir "SITIA integra cámaras; nosotros integramos incidentes y despliegues". Mostrar la fase 2 (incidente compartido Las Condes + Vitacura) como el único flujo que ningún referente cubre. Mostrar la fase 1 (daño esperado vs. cantidad) como la diferencia frente a cualquier ranking de denuncias.

## 6. Objeciones y respuestas

**"Esto lo hace SOSAFE"** — SOSAFE es un canal de reportes ciudadanos por comuna, no coordinación interfuerzas ni despliegue. No pondera gravedad, no suma hechos no denunciados con denuncias formales, no comparte incidentes entre comunas. Nosotros usamos SOSAFE como fuente de lo no denunciado.

**"Los municipios no comparten datos"** — Por eso no pedimos que compartan todo. Cada fuerza conserva sus datos; solo se comparte lo mínimo (incidente, ubicación, arma, ruta probable). SITIA muestra que la interconexión parcial es posible, pero no comparte incidentes ni despliegues. Nosotros comparamos **posiciones de cobertura**, no bases de datos completas.

**"Sin integración real es un mockup"** — Honestidad: la demo es un replay con datos reales de SOSAFE y contexto real de SITIA/Carabineros, pero la integración en vivo es futura. Lo que funciona hoy: la base consolidada, el optimizador, el agente con propuesta humana. Lo simulado: posiciones de Carabineros y el incidente compartido entre comunas. Decimos esto explícitamente.

## Qué queda sin verificar

- Qué datos exactos publica Carabineros (estadísticas, posiciones en vivo) y si existen APIs abiertas.
- Si SOSAFE tiene datos históricos de comuna con gravedad (no solo reportes ciudadanos).
- Evaluaciones independientes de SITIA o de los centros de monitoreo municipales (solo hay anuncios de prensa).
- Si existe algún sistema que comparta incidentes entre comunas en Latinoamérica (Chile, Colombia, Perú).
- Si Peregrine o Fusus tienen modo multi-agencia (la documentación no lo aclara).
- Si Cambridge CHI tiene versión chilena o adaptada a la pena fijada por el Código Penal chileno.
- La fecha y el alcance exacto de SITIA (1.500 cámaras en 2025; ¿cuáles están activas hoy?).
