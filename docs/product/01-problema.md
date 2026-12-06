# 1. Problema

## Contexto

En una misma zona de Santiago actúan varias fuerzas de seguridad: Carabineros, PDI, la Seguridad Ciudadana de cada comuna y, a veces, guardias privados. Cada una tiene su propia información, sus propios turnos y su propia central. Casi no comparten datos ni se coordinan entre ellas, y durante años se vieron más como competencia que como equipo (ver [10-entrevista-lavin.md](10-entrevista-lavin.md)).

A eso se suma que la información sobre delitos está incompleta: muchos hechos no se denuncian porque denunciar cuesta tiempo y rara vez sirve. Esos hechos aparecen en redes sociales, grupos de vecinos y prensa, pero no en las estadísticas oficiales.

## Problema

**Las fuerzas de seguridad de una ciudad no actúan como un todo.** Eso se traduce en tres problemas concretos:

| # | Problema | Ejemplo real | Fase |
|---|---|---|---|
| P1 | **Los recursos se reparten mal.** Se asignan según la cantidad de denuncias de cada sector, sin considerar la gravedad de los delitos ni los hechos que no se denuncian. | 120 funcionarios por turno repartidos según un ranking de denuncias: un sector con pocos delitos pero con armas queda casi sin cobertura. | Antes |
| P2 | **No hay coordinación durante un incidente.** Cada fuerza se mueve por su cuenta y se detiene en el límite de su jurisdicción. | Un móvil de Las Condes sigue a un delincuente, este cruza a Vitacura y nadie toma el seguimiento. | Durante |
| P3 | **La información está incompleta y repartida.** Cada fuerza ve solo sus datos, y la cifra negra (lo no denunciado) no la ve nadie. | Robos que se comentan en grupos de vecinos y nunca llegan a una denuncia formal. | Antes y durante |

## Qué queda fuera

El **después** del delito (investigación, seguimiento judicial, atención a la víctima) queda fuera del producto. Es muy complejo y agrega poco valor frente a P1, P2 y P3, que ya están validados.

## Por qué ahora

- **Hay voluntad política de coordinarse.** Según Lavín, el recelo entre Carabineros y Seguridad Ciudadana empezó a ceder, pero no existe la herramienta que haga la coordinación fácil.
- **Las redes sociales son la primera fuente de reportes ciudadanos.** Ya tenemos fuentes funcionando (TikTok, Instagram, Facebook, X, Google Maps) para medir la cifra negra. En vivo, de treg solo se usa X (D24).
- **Los agentes de IA ya pueden escuchar, resumir y proponer acciones en segundos**, lo que hace posible coordinar en vivo a varias fuerzas.
- **La Ley 21.719** (vigente desde diciembre de 2026) obliga a tratar bien los datos personales desde el principio: es buen momento para diseñar algo que cumpla por diseño.

## Cómo sabremos que lo resolvimos

> **[POR DEFINIR]** Elegir la métrica principal (ver [08-decisiones-abiertas.md](08-decisiones-abiertas.md), D6). Candidatas:

- **Cobertura ponderada por gravedad:** qué parte del daño esperado de la comuna queda cubierta por el plan de patrullaje, comparado con el reparto actual por cantidad de denuncias. *(P1)*
- **Tiempo de respuesta:** minutos desde el primer aviso hasta que llega la unidad más cercana, sin importar de qué fuerza sea. *(P2)*
- **Coordinación entre jurisdicciones:** porcentaje de incidentes que cruzan un límite comunal en que la central vecina ya está en el incidente compartido antes del cruce. *(P2)*
- **Cifra negra capturada:** cantidad de hechos que el sistema detecta y que no tienen denuncia formal. *(P3)*
