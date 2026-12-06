# backend/shared

Código puro que usan igual hack-agents y hack-mcp. Sin bindings, sin `fs`, sin nada de un
Worker. Ambos lo importan por ruta relativa (`../../shared/tactico`); wrangler lo empaqueta.

## Motor táctico (`tactico/`)

El único motor táctico del producto: rutas probables, zona de búsqueda, intercepción,
asignación por fuerza, cobertura mínima, tramos sin cobertura y cruce de comuna.

| Archivo | Qué es |
|---|---|
| `index.ts` | API pública. Importar siempre desde aquí |
| `tipos.ts` | Entrada y salida del motor (el contrato de hack-agents calza tal cual) |
| `parametros.ts` | Parámetros por defecto: D19, D26 y umbrales. Se cambian por argumento |
| `plan.ts` | `planTactico` (síncrono) y `planTacticoConRutas` (con cliente de rutas) |
| `tiempos.ts`, `red.ts`, `datos/red.json` | Red troncal, grafo y ETAs medidos con el cliente de rutas |
| `rutas/cliente.ts` | Cliente de rutas (D20): `ruta`, `alternativas`, `isocronas`, `matriz` |
| `rutas/motor.ts` | Rutas de huida (#18, #19): `rutasProbables` y `actualizar` |
| `limites.ts` | Comunas que toca cada ruta y `centralesPorRutas` (D19) |
| `rutas/grabaciones.ts` | Qué se graba como fixture para cada escenario |
| `fixtures/rutas/` | Respuestas de Mapbox grabadas. `index.ts` se genera solo |

### Rutas por calle (D20)

- `RUTAS_PROVEEDOR=fixtures` (por defecto): lee las fixtures. La demo corre sin red.
- `RUTAS_PROVEEDOR=mapbox`: llama a Mapbox con `MAPBOX_TOKEN`.
- Si falta una fixture o Mapbox falla, el cliente devuelve `{ ok: false, mensaje }` y no lanza.
- Cada salida cita "© Mapbox, © OpenStreetMap" y trae `supuestos` (pesos, umbrales, fuente).
- Sin ruta para un tramo, el tramo va en línea recta: último recurso, contado en `supuestos`.

### Rutas de huida (#18, #19)

- `rutasProbables(incidente, { cliente, hechos })`: del origen a cada salida de
  `salidas/salidas.json` a ≤ 6 km, con la ruta más rápida y las alternativas de Mapbox. Quita
  las casi iguales (> 80 % del trazado en común; queda la más corta). Puntaje: escape
  `exp(−min/4)` + dirección (coseno de los primeros 500 m) + historial (hechos parecidos a
  ≤ 300 m en 30 días; llegan como argumento). Pesos D26, softmax, de 3 a 5 rutas `R1`…
- `actualizar(rutas, senal, { historial })`: `p × (c·exp(−d²/2σ²) + 1 − c)`, normalizado. `d`
  es la distancia de la señal al tramo donde estaría el auto a esa hora (velocidad de la ruta
  × `margen_velocidad`, 0,7 a 1,4). Un eco (`eco_de`, `fuente_raiz` de otra señal o el mismo
  texto) no cuenta. A más de 3σ de todas: "no compatible", no cambia nada.
- Las rutas calzan con `RutaPredicha` (límites, asignación) y con `RutaIntercepcion`.
- Con fixtures, si no hay rutas grabadas desde el origen exacto, se usa el punto clave más
  cercano a ≤ 300 m y se avisa en `supuestos`.

Grabar (con red), desde `backend/agents` o desde aquí:

```sh
bun run rutas:grabar                      # escenarios de backend/agents/data/escenarios
bun run rutas:grabar -- otro.json --todo  # otro escenario; --todo vuelve a pedir todo
```

Para grabar lo que pide otro módulo, agrega una `Grabacion` en `tactico/rutas/grabaciones.ts`
que llame al cliente con las mismas coordenadas que usará el módulo.

## Pruebas

No tiene `node_modules` propio. Typecheck y pruebas corren desde `backend/agents`:

```sh
cd backend/agents && bun run typecheck && bun run test
```
