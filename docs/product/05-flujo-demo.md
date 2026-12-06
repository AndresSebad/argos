# 5. Flujo de la demo

La demo recorre dos fases de un delito: **antes** (prevención) y **durante** (respuesta). El **después** queda fuera (ver [01-problema.md](01-problema.md)). En las dos fases se muestra lo mismo: si las fuerzas de seguridad actúan como una sola, se llega antes y a donde importa.

## Principios

- **Lo más realista posible.** Cada fase se basa en un caso o un problema real que nos contó Lavín ([10-entrevista-lavin.md](10-entrevista-lavin.md)).
- **Comparar contra cómo se hace hoy.** Cada fase muestra primero el método actual y después el nuestro, con los mismos datos.
- **Modo replay.** No dependemos de que algo ocurra en vivo: reproducimos un caso en tiempo acelerado. Así se puede repetir y no falla.
- **Cuidado con los datos.** Solo información publicada o simulada; sin datos de personas privadas en pantalla.

## Estructura (3 minutos)

| Fase | Usuario | Pregunta | Efecto wow | Tiempo |
|---|---|---|---|---|
| Antes | Director de seguridad municipal | ¿Dónde pongo a mi gente este turno? | El sector con delitos graves que hoy queda sin cobertura | 75 s |
| Durante | Central de monitoreo + Carabineros + comuna vecina | ¿Quién va y quién lo sigue si cruza a otra comuna? | El traspaso a Vitacura que hoy no ocurre | 90 s |

---

## Fase 1: Antes (plan de despliegue)

**Escena:** el director de seguridad de Las Condes arma el plan del turno de noche. Tiene 120 personas disponibles.

**Lo que se ve:**

1. **Cómo se hace hoy:** el mapa muestra los sectores ordenados por cantidad de denuncias y el reparto que sale de ese ranking.
2. **Lo que no se ve hoy:** se encienden los hechos no denunciados que vienen de redes, grupos de vecinos y prensa. Cada punto muestra su fuente.
3. **Gravedad:** el mapa cambia de "cantidad" a "daño esperado". Un sector con pocos hechos, pero con portonazos con armas entre 20:00 y 23:00, pasa a ser el más crítico.
4. **Momento wow:** el plan optimizado mueve personas a ese sector. Al lado se ve lo que ya cubre Carabineros, para no duplicar. Resumen: cuánto sube la cobertura del daño esperado con el mismo personal, calculado por `plan_despliegue` con los sectores de la comuna. **No usar cifras inventadas:** entre comunas, con Ley STOP, la diferencia es casi nula (ver [11-motor.md](11-motor.md)); el efecto se ve a nivel de sector.

**Qué se necesita:** base consolidada con gravedad, mapa con dos capas, optimizador (hecho: `plan_despliegue`) y posiciones de Carabineros (simuladas). Falta: datos de sectores para la comuna de la demo.

---

## Fase 2: Durante (coordinación en vivo)

**Escena:** un portonazo en Las Condes. Los delincuentes huyen en auto hacia Vitacura.

**Lo que se ve (en replay, con horas simuladas):**

1. `21:04` Entra la llamada a la central de Las Condes. El agente la transcribe en vivo y extrae: portonazo, auto gris, dos personas, **arma a la vista**, huyen por Av. Kennedy hacia el poniente.
2. `21:05` El agente propone: el móvil municipal más cercano sigue a distancia; por el arma, se avisa de inmediato a Carabineros. El operador confirma con un toque.
3. `21:07` Un vecino publica en un grupo de Facebook que el auto pasó por una calle cercana. El agente lo suma y actualiza la ruta probable.
4. `21:09` **Momento wow:** el auto cruza a Vitacura. **Hoy**, el móvil de Las Condes se detiene y el caso se pierde. **Con nosotros**, el agente ya traspasó el incidente a la central de Vitacura y a la comisaría del sector, con la ruta, el auto y la alerta de arma. Una unidad de Vitacura y una patrulla de Carabineros cortan la ruta.
5. Cierre de la fase: *"Tres fuerzas, una sola alerta, cero llamadas telefónicas."*

**Caso real de base:** el ejemplo de la frontera Las Condes–Vitacura que contó Lavín. **[POR VALIDAR]** buscar un caso público parecido para darle respaldo.

**Qué se necesita:** transcripción de audio, agente que extrae datos y propone acciones, mapa con unidades de las tres fuerzas, alerta compartida y motor de replay.

---

## Cierre de la demo (15 s)

Una pantalla con las dos fases y una frase:

> *"Los delincuentes no respetan los límites comunales. La seguridad tampoco debería."*

## Plan B

- Una grabación de pantalla de cada fase, por si falla la red o una fuente.
- Las respuestas de las fuentes y el audio de la llamada se guardan de antemano (como los fixtures de `tests/fixtures/treg/`), así el replay funciona sin conexión.
