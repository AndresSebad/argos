# Matriz de tiempos del plan táctico

De dónde salen los tiempos de viaje sigue abierto (**POR DEFINIR D20**). Hoy se usa una matriz
precalculada con OSRM (OpenStreetMap) sobre los puntos clave de la red troncal de la primera
etapa (`src/tactico/troncal.ts`).

| Archivo | Qué es |
|---|---|
| `red.json` | Puntos clave (con su comuna) y tramos, con la forma de cada tramo |
| `tiempos.json` | Matriz de segundos y metros entre todos los puntos |

Regenerar (con red):

```sh
bun scripts/matriz.ts
```

Sin red, `bun scripts/matriz.ts --sin-red` escribe `red.json` con líneas rectas y no toca
`tiempos.json`. Sin matriz, el plan usa el respaldo: línea recta × tortuosidad y velocidad por
tipo de vía (`src/tactico/parametros.ts`).

En vivo, la matriz se lee de R2 (`CONFIG.tactico.clave_matriz`):

```sh
bunx wrangler r2 object put hack-agents/matriz/tiempos.json --file data/matriz/tiempos.json --remote
```

En replay se usa la copia empaquetada: la demo funciona sin conexión.

Para sumar una comuna: agregar sus puntos y tramos en `src/tactico/troncal.ts` y regenerar.
