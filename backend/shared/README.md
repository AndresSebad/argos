# backend/shared

Código puro que usan argos-agents, argos-mcp y argos-voz. Sin bindings, sin `fs`, sin nada de un
Worker, y sin dependencias de npm: cada uno lo importa por ruta relativa (`../../shared/...`) y
wrangler lo empaqueta dentro de su Worker. No se despliega solo.

| Ruta | Qué es | Lo usan |
|---|---|---|
| `tactico/` | Motor táctico (abajo) | agents, mcp |
| `escenarios/las-condes-vitacura.json` | El escenario de la demo (D22): centrales, unidades, lugares, eventos | mcp, agents, voz |
| `voz/contrato.ts` | `CrimenLlamada` y `faltantes`: la llamada que registra argos-voz | voz, mcp, agents |
| `texto.ts` | `normalizar` (sin tildes, mayúsculas) | mcp, voz |
| `gravedad.ts` | Gravedad D11 de las 21 categorías de Carabineros | mcp, voz |

## Motor táctico (`tactico/`)

El único motor táctico del producto: rutas probables, zona de búsqueda, intercepción,
asignación por fuerza, cobertura mínima, tramos sin cobertura y cruce de comuna. argos-agents
(`src/tactico`) y argos-mcp (`src/durante.ts`) llaman al mismo `planTactico`.

| Archivo | Qué es |
|---|---|
| `index.ts` | API pública. Importar siempre desde aquí |
| `tipos.ts` | Entrada y salida del motor (el contrato de argos-agents calza tal cual) |
| `parametros.ts` | Parámetros por defecto: D19, D26 y umbrales. Se cambian por argumento |
| `plan.ts` | `planTactico` (async): `rutasProbables` + `actualizar` por señal, `zonaBusquedaIsocronas`, `centralesPorRutas` (D19) e `intercepcion` |
| `zona.ts` | Zona de búsqueda con isócronas desde la última señal confiable (#20) |
| `intercepcion.ts` | Puntos, márgenes y roles por unidad (#21) |
| `asignacion.ts` | Unidades elegibles y cobertura mínima (PlanTurno) |
| `tiempos.ts`, `red.ts`, `datos/red.json` | Red troncal, grafo y ETAs medidos con el cliente de rutas |
| `rutas/cliente.ts` | Cliente de rutas (D20): `ruta`, `alternativas`, `isocronas`, `matriz` |
| `rutas/motor.ts` | Rutas de huida (#18, #19): `rutasProbables` y `actualizar` |
| `limites.ts` | Comunas que toca cada ruta y `centralesPorRutas`: la única regla D19 |
| `rutas/grabaciones.ts` | Qué se graba como fixture para cada escenario |
| `fixtures/rutas/` | Rutas grabadas de Mapbox (ya no se graban más) |

### Rutas por calle (D20)

- Argos no llama a Mapbox para las rutas: usa las grabadas y, si falta una, la inventa
  (`tactico/rutas/estimadas.ts`). Cada salida cita su fuente y trae `supuestos` (pesos, umbrales, fuente).
- **En local, rutas por calle con Valhalla** (`tactico/rutas/valhalla.ts`): `make rutas-local` levanta
  Valhalla en Docker con las calles de Santiago (OpenStreetMap, sin costo ni límites) y
  `RUTAS_VALHALLA_URL=http://localhost:8002` en el `.dev.vars` de `backend/agents` y `backend/mcp`
  lo activa. Orden: la ruta grabada; si no hay, Valhalla (con caché en memoria); si Valhalla no
  responde, la inventada. Sin la variable (producción), nada cambia.
- Sin matriz para una unidad, su ETA va en línea recta × tortuosidad: último recurso, avisado
  en `supuestos.avisos`. Sin isócronas, la zona va en círculos (también avisado).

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
- Las rutas calzan con `RutaPredicha` (límites) y con `RutaIntercepcion`. `aRutaProbable`
  llena `duracion_s` (D18 la usa para ubicar al auto).
- En `planTactico`, cada señal unida después de la llamada mueve las probabilidades en orden de
  hora. Un avistamiento firme (otra llamada, terreno, cámara; confianza ≥ 0,6) compatible con
  alguna ruta (a ≤ 3σ) también solo las mueve: con confianza alta, concentra la probabilidad en
  la ruta que pasa por ahí. Si no calza con ninguna, re-ancla las rutas en su punto y hora; las
  señales posteriores las siguen moviendo.
- Con fixtures, si no hay rutas grabadas desde el origen exacto, se usa el punto clave más
  cercano a ≤ 300 m y se avisa en `supuestos`.

## Pruebas

No tiene `node_modules` propio. Typecheck y pruebas corren desde `backend/agents`:

```sh
cd backend/agents && bun run typecheck && bun run test
```

## Login (`auth/`)

`usuarios.ts` (tabla `usuarios` de la D1 `argos`), `google.ts` (OpenID Connect con PKCE),
`sesion.ts` (cookie firmada de la web) y `paginas.ts` (entrar, pendiente, conectar y admin, con el
estilo del tablero). Los usan `frontend/web/src/argos/acceso.ts` y `backend/mcp/src/index.ts`.
