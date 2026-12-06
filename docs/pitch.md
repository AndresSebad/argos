# Pitch: 2 minutos

Para el jurado. Se presenta en vivo y la demo es el producto funcionando dentro de Claude, no
una maqueta.

## Qué evalúa el jurado y cómo lo respondemos

| Criterio | Peso | Qué tiene que quedar claro |
|---|---|---|
| Impacto | 35 % | Con la misma gente, se cubren mejor los delitos que más daño hacen, y un delincuente ya no se escapa por cruzar una línea en el mapa |
| Creatividad | 25 % | No es otro dashboard: es un agente que vive en el chat que el director ya usa y pone a todas las fuerzas sobre los mismos datos |
| Funcionalidad | 25 % | Todo lo que se ve corre en vivo, con datos reales de Carabineros |
| Complejidad técnica | 15 % | Recolector propio de Ley STOP para todo Chile, servidor MCP en Cloudflare, optimizador y panel que funciona igual en Claude y en ChatGPT |

## Estructura

| Parte | Tiempo | Criterio |
|---|---|---|
| 1. El caso | 0:00–0:20 | Impacto |
| 2. El problema, con datos | 0:20–0:45 | Impacto |
| 3. Demo en vivo: antes | 0:45–1:15 | Funcionalidad, creatividad |
| 4. Demo en vivo: durante | 1:15–1:40 | Funcionalidad, impacto |
| 5. Cómo está hecho y cierre | 1:40–2:00 | Complejidad técnica |

## Guion

### 1. El caso (0:00–0:20)

> «Un móvil de Seguridad Ciudadana de Las Condes sigue a un auto que acaba de hacer un
> portonazo. El auto cruza a Vitacura y el móvil se tiene que detener. Nadie de Vitacura toma
> el seguimiento. El delincuente se escapa por una línea en el mapa. Nos lo contó Joaquín
> Lavín.»

### 2. El problema, con datos (0:20–0:45)

> «En una misma ciudad trabajan Carabineros, la PDI y la Seguridad Ciudadana de cada comuna.
> Cada una con su central, sus datos y su límite. Y antes del delito pasa algo parecido: cada
> comuna reparte a su gente según cuántas denuncias tiene cada sector, no según cuán graves
> son. En Las Condes, en las dos últimas semanas, Carabineros registró 307 casos, y 61 fueron
> graves: robos con violencia o por sorpresa, armas, violencia intrafamiliar. Un sector con
> pocos casos, pero de esos, hoy recibe poca gente.»

Fuente de las cifras: Ley STOP, semanas 47 y 48 de 2026. "Graves" son las categorías de
gravedad alta o crítica de la escala provisional del equipo ([11-motor.md](product/11-motor.md)).

### 3. Demo en vivo: antes (0:45–1:15)

En Claude, con el conector del MCP. Las preguntas ya están escritas para no tipear en vivo.

1. **Pregunta:** «Soy el director de seguridad de Las Condes. Esta noche tengo 120 personas.
   ¿Dónde las pongo?», y se pegan los casos por delito de los sectores de la comuna.
2. **Lo que se ve:** Claude llama a `plan_despliegue` y muestra el reparto por cantidad de
   casos al lado del reparto por daño esperado, sector por sector, con la cobertura de cada uno.

> «Mismas 120 personas. El sector con robos con violencia pasa de X a Y personas, y la
> cobertura del daño esperado sube de A % a B %. El director no instaló nada: le preguntó a
> Claude.»

X, Y, A y B salen de la corrida real con los datos de sectores de la demo (ver pendientes).

### 4. Demo en vivo: durante (1:15–1:40)

1. **Entra el incidente:** «21:04, portonazo en Av. Kennedy, auto gris, dos personas, arma a
   la vista, huyen hacia el poniente.»
2. **El agente extrae y propone:** qué unidad sigue, que se avise a Carabineros por el arma, y
   que se sume la central de Vitacura si cruza el límite.
3. **El operador confirma.** El agente nunca despacha solo.
4. **El auto cruza a Vitacura:** la central de Vitacura y la comisaría reciben la misma alerta,
   con la ruta, el auto y el arma.

> «Tres fuerzas, una sola alerta, cero llamadas telefónicas.»

### 5. Cómo está hecho y cierre (1:40–2:00)

> «Esto no es una maqueta. Construimos un recolector de los datos de Carabineros para todas
> las comunas de Chile, un servidor que cualquier director conecta en Claude o ChatGPT en un
> minuto, y un optimizador que reparte a la gente según el daño, no según la cantidad.
> Los delincuentes no respetan los límites comunales. La seguridad tampoco debería.»

## Lo que no decimos

- **Cifras sin respaldo.** Nada de "41 % → 73 %". Entre comunas, con Ley STOP, el plan casi no
  cambia la cobertura (Las Condes y Vitacura: 68,7 % → 69,1 %), porque la mezcla de delitos es
  parecida. La diferencia está entre sectores, y por eso la demo usa datos de sectores.
- **La cifra negra como algo funcionando.** Las fuentes de redes existen, pero todavía no llegan
  al MCP. Si no se conectan antes de presentar, se menciona como siguiente paso.
- **Que el agente actúa solo.** Siempre propone y una persona confirma.

## Pendientes para que el guion sea verdad

- [ ] **Desplegar el MCP actual.** La versión publicada no tiene `dano_esperado`,
      `plan_despliegue` ni `plan_recursos`.
- [ ] **Datos de sectores de Las Condes para la demo.** Ideal: los del municipio. Si no, unos
      simulados que se presenten como simulados. Con ellos se calculan X, Y, A y B.
- [x] **Tools de la fase durante:** `replay_incidente`, `proponer_respuesta` y `enviar_alerta`
      (con confirmación), escenario simulado. `replay_incidente` abre el mapa 3D con la ruta,
      el límite comunal y las unidades, y un botón para avanzar. Con el caso de la demo se
      predice el cruce a Vitacura a las 21:09 y Carabineros llega a cortar la ruta en Kennedy
      con Alonso de Córdova antes que el auto.
- [ ] **Alerta que de verdad llega a otra central:** hoy `enviar_alerta` no guarda nada.
      Para la demo basta mostrar la alerta; para algo real hace falta persistencia y OAuth.
- [ ] **Ensayar con las preguntas exactas** en Claude y en ChatGPT, y grabar la pantalla como
      plan B.
