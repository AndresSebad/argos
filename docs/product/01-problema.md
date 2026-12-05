# 1. Problema

## Contexto

La información sobre delitos e incidentes en Chile está repartida entre muchas fuentes que no se conectan entre sí:

- **Fuentes oficiales:** PDI, Carabineros, Fiscalía.
- **Prensa:** medios nacionales y regionales.
- **Redes sociales:** TikTok, Instagram, Facebook, X, donde los vecinos publican antes que nadie (videos de portonazos, autos robados, avisos de comunidad).

Cada fuente tiene su formato, su forma de buscar y su desfase de tiempo. Para saber qué se dice de una patente, un teléfono o una comuna, hay que revisarlas una por una y cruzar los datos a mano.

## Problema

> **[POR DEFINIR]** Elegir una de las dos formulaciones (ver [08-decisiones-abiertas.md](08-decisiones-abiertas.md), D2).

**Opción A, foco en la entidad:**
Quien investiga un hecho (una patente, un teléfono, una cuenta) tarda horas en juntar lo que se sabe de él en fuentes abiertas y no ve las conexiones con otros hechos.

**Opción B, foco en el territorio:**
Quien decide sobre seguridad en una comuna no tiene una vista actualizada de lo que pasa ahí: se entera tarde, por canales sueltos y sin poder ver patrones.

## Por qué ahora

- Las redes sociales se volvieron la primera fuente de reportes ciudadanos, pero nadie las cruza con los datos oficiales.
- Hoy es barato extraer entidades (patentes, RUT, teléfonos) de texto libre a gran escala.
- La Ley 21.719 (vigente desde diciembre de 2026) obliga a hacer bien desde el principio cualquier tratamiento de datos personales: es un buen momento para construir algo que cumpla por diseño.

## Cómo sabremos que lo resolvimos

> **[POR DEFINIR]** Métrica principal según el usuario elegido. Ejemplos:

- Tiempo para tener una ficha consolidada de una entidad: de horas a menos de 1 minuto.
- Cantidad de fuentes consultadas en una sola búsqueda.
- Cantidad de conexiones entre hechos que el usuario no habría encontrado a mano.
