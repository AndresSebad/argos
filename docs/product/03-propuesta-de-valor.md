# 3. Propuesta de valor

## En una frase

> *Todas las fuerzas de seguridad de una ciudad trabajando como una sola: un mapa común de lo que pasa (denunciado o no), un plan de patrullaje que pone a la gente donde está el riesgo real y un agente que coordina a todos en vivo cuando algo ocurre.*

## Las tres piezas

### 1. Base consolidada de delitos (la base de todo)

Una sola base con todos los hechos de la zona, sin importar de dónde vengan.

| Campo | Ejemplo |
|---|---|
| Tipo de delito | Portonazo, robo con violencia, hurto, auto sospechoso |
| Gravedad | Puntaje según el daño (ver más abajo) |
| ¿Hubo armas? | Sí / no / no se sabe |
| Lugar y hora del hecho | Sector, calle, `occurred_at` |
| Fuente | Denuncia formal, Carabineros, Seguridad Ciudadana, red social, prensa, Google Maps |
| ¿Denunciado? | Sí / no. Lo no denunciado es la cifra negra |

Las fuentes de redes sociales que ya existen alimentan la parte no denunciada. En vivo, de treg solo se usa X (D31), más Google Maps.

### 2. Plan de despliegue optimizado (antes del delito)

Responde: *con las personas que tengo en este turno, ¿dónde pongo a cada una?*

- **Hoy:** más gente donde hay más denuncias.
- **Con nosotros:** más gente donde el **daño esperado** es mayor. El daño esperado de un sector suma sus hechos (denunciados y no denunciados) ponderados por gravedad, para ese día y horario.
- **Entre fuerzas:** el plan considera lo que ya cubre Carabineros y las comunas vecinas, para no duplicar y no dejar huecos.
- **Gravedad:** cada categoría de delito tiene un peso en una escala de 4 niveles (crítico 10, alto 6, medio 3, bajo 1). Así un robo con violencia pesa el doble que un hurto. Escala validada (D11), detalle en [11-motor.md](11-motor.md).

### 3. Agente coordinador en vivo (durante el delito)

Cuando ocurre un incidente:

1. **Escucha:** recibe la denuncia, la llamada o el mensaje de radio (transcrito en vivo) y las publicaciones en redes de la zona.
2. **Entiende:** extrae qué pasó, dónde, hacia dónde va, el vehículo y si hay armas.
3. **Propone:** qué unidad de qué fuerza está más cerca, quién corta la ruta de escape y qué central vecina sumar al incidente si cruza a otra comuna.
4. **Avisa:** manda la alerta a cada fuerza involucrada, al mismo tiempo y con la misma información.
5. **La persona supervisa:** el sistema despacha y corta rutas solo, tras una ventana de veto corta en la que el operador puede frenar o cambiar la acción (D32). Cerrar el caso es del operador.

También sirve para coordinar tareas que no son delitos, como dirigir el tránsito a la salida de un colegio entre un carabinero y un inspector municipal.

## En qué se diferencia

- **Pone a todas las fuerzas en el mismo mapa.** Hoy cada una optimiza su parte; nadie optimiza el todo.
- **Cuenta lo que no se denuncia.** Los sistemas oficiales solo ven denuncias formales.
- **Pesa la gravedad, no solo la cantidad.**
- **Coordina en segundos, no por teléfono.**
- **Cada fuerza conserva sus datos.** Comparte solo lo necesario y recibe valor a cambio, lo que baja el recelo entre instituciones.

## Qué no es

- No es un sistema de vigilancia de personas ni de reconocimiento facial.
- No reemplaza al operador ni al jefe de seguridad: propone, y ellos deciden.
- No investiga delitos pasados ni apoya causas judiciales (el después queda fuera).
