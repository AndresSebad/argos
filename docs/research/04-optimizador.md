# 04 — Modelo de optimización del plan de patrullaje

**Estado:** borrador de investigación (no es spec vinculante). **Decisión D12 abierta** — recomendación abajo.
**Contexto:** Fase 1 de la demo. 120 personas en un turno, ~40–80 sectores, objetivo < 10 s, comparación contra el reparto actual (cantidad de denuncias).

## 1. Literatura: qué aporta cada modelo

| Modelo | Qué aporta | Limitación |
|---|---|---|
| **MCLP** (Church & ReVelle, 1974, [doi:10.1007/BF01942293](https://doi.org/10.1007/BF01942293)) | Máximo daño/demanda cubierta dentro de un radio con un número fijo de instalaciones. Es el modelo base de "dónde poner unidades". | Iguala el radio; no modela cuánta gente va a cada sector ni la demanda por franja horaria. |
| **Set covering determinístico** (ReVelle & Rosing, 2000; [MathWorld](https://mathworld.wolfram.com/SetCoveringDeployment.html)) | Mínimo conjunto de ubicaciones para cubrir toda la demanda. Simple de explicar. | No pondera daño ni gravedad; ignora la dotación (K unidades) y el reparto entre sectores. |
| **Double Standard Model** (Gendreau, Laporte & Semet, 1997; [revisión](https://www.semanticscholar.org/paper/Covering-models-and-optimization-techniques-for-and-Li-Zhao/855766861fecd2f0acced81b4c7c210617603244)) | Dos radios: cubrir todo con $r_2$ y maximizar lo cubierto con $r_1 < r_2$. Útil para "cobertura mínima + máxima calidad". | Doble estándar es sobre *radios*, no sobre *personas*; más complejo de justificar en una demo. |
| **Cobertura con demanda probabilística** (MEXCLP, Daskin 1983; [revisión queuing PLSCP](https://www.sciencedirect.com/science/article/abs/pii/0038012194900035)) | Modela unidades ocupadas/no disponibles; maximiza cobertura esperada. | Exige tasa de ocupación por unidad y franja; demasiado para el MVP. |
| **Juegos de patrullaje** (patrolling games, p. ej. [STOP 2017](https://geogroup.ai/publication/2017stopspeedradar/2017STOPSpeedRadar.pdf)) | Patrullas como estrategia contra un adversario inteligente; estocástico/no determinista. | Objetivo de un adversario, no de cobertura de daño; inviable para 10 s en una demo. |
| **Backup / doble cobertura** (Curtin, Hayslett-McCall & Qiu, 2010, [doi:10.1007/s11067-007-9035-6](https://doi.org/10.1007/s11067-007-9035-6); Daskin & Stern, 1981) | Garantiza cobertura redundante (2 unidades) en sectores críticos. | Exige 2× unidades; no cabe con 120. |

**Recomendación:** MCLP ponderado + restricción de dotación, con la demanda = daño esperado por sector y franja. Es el más simple que sigue siendo defendible frente a un juez técnico: tiene nombre, literatura, fórmula legible y se resuelve rápido. El doble estándar es un buen *argumento* ("cobertura mínima en todos + maximización en críticos") pero no lo implementamos.

## 2. Modelo recomendado

**Conjuntos**
- $I = \{1,\dots,n\}$: sectores ($n \approx 40$–$80$).
- $F = \{1,\dots,m\}$: franjas horarias del turno ($m \approx 4$–$6$, p. ej. 18–20, 20–22, 22–00, 00–02).

**Parámetros**
- $h_{i,f}$: daño esperado del sector $i$ en la franja $f$ (ver §3). $h_i = \sum_f h_{i,f}\,\phi_f$, con $\phi_f$ = prioridad de la franja (pico > valle).
- $c_i \in [0,1]$: fracción de cobertura previa de Carabineros en el sector $i$ (simulada; 0 = sin cobertura).
- $t_{ij}$: tiempo de viaje de la unidad en el sector $j$ al sector $i$ (matriz de $n\times n$, centroids + tiempos simulados).
- $T$: umbral de respuesta (p. ej. 8–10 min). Una unidad en $j$ cubre a $i$ si $t_{ji} \le T$.
- $K = 120$: personas disponibles en el turno.
- $m_{\min}$: mínimo de personas por sector asignado (p. ej. 2).
- $H_{\text{hueco}}$: umbral de daño bajo el cual un sector se declara "hueco" (debe quedar cubierto).

**Variables**
- $x_i \in \mathbb{Z}_{\ge 0}$: personas del turno asignadas al sector $i$.
- $u_i \in \{0,1\}$: 1 si el sector $i$ recibe al menos $m_{\min}$ personas.
- $z_i \in \{0,1\}$: 1 si el sector $i$ queda cubierto (por alguna unidad dentro de $T$).

**Función objetivo**
$$\max \sum_{i\in I} h_i\,(1-c_i)\,z_i$$

Maximiza el daño esperado **no cubierto por Carabineros** que queda cubierto por nosotros; el factor $(1-c_i)$ evita duplicar cobertura existente.

**Restricciones**
$$\sum_i x_i = K \quad \text{(dotación)}$$
$$x_i \ge m_{\min}\,u_i,\;\; x_i \le K\,u_i \quad \text{(mínimo por sector asignado)}$$
$$z_i \le \sum_{j:\,t_{ji}\le T} u_j,\;\; z_i \ge u_i \quad \text{(cubierto si hay unidad dentro de }T\text{)}$$
$$z_i = 1 \;\; \forall i \text{ con } h_i(1-c_i) \ge H_{\text{hueco}} \quad \text{(huecos: sectores críticos obligatorios)}$$

**Ojo:** con $K=120$ y $T$ de 8–10 min, los huecos pueden volverse infactibles (un sector crítico sin ninguna unidad a menos de $T$). En implementación se relaja con holgura: $z_i \ge 1 - s_i$, con $s_i \in \{0,1\}$ y penalización $M\sum s_i$ en el objetivo. Si la solución deja $s_i=1$, la respuesta debe declararlo ("sector crítico sin unidad alcanzable"), no esconderlo.

Extensión por franja (no en MVP): $x_{i,f}$, $z_{i,f}$ con $\sum_i x_{i,f}=K$ por franja; el MVP usa $x_i$ agregado y $h_i$ ya ponderado por franja.

**Nota sobre D12:** "ambos con pesos" es posible (penalizador de $\max_i t_i$) pero complica la explicación. **Recomendación:** objetivo único = cobertura del daño esperado ponderado; el tiempo de respuesta máximo se reporta como métrica secundaria, no como objetivo.

## 3. Cómo se calcula $h_i$ (y qué es estimación)

Por hecho $e$ en sector $i$:
$$g(e) = w_{\text{tipo}(e)} \cdot (1 + \alpha\,\mathbb{1}[\text{arma}])$$
donde $w_{\text{tipo}}$: portonazo con arma $=5$, robo con violencia $=4$, hurto $=1$, auto sospechoso $=0.5$ (valores **a definir**, D11; propuesta: usar la pena fija de la ley como peso, como el *Cambridge Crime Harm Index*).

Por franja:
$$h_{i,f} = \sum_{e \in i,\; \text{hora}(e) \in f} g(e)$$

Por sector:
$$h_i = \sum_f h_{i,f}\,\phi_f$$

**No denunciados:** se suman con el mismo $g(e)$ pero se **marca como estimación** ($\kappa$ factor de cifra negra, p. ej. $\kappa = 1.5$–$3$, **no** se aplica en el MVP; se reporta como rango). Es la cifra negra: los hechos de redes/prensa no tienen confirmación oficial.

**Decaimiento por franja:** $\phi_f$ decrece con la distancia al pico (p. ej. 1.0 en 20–23, 0.6 en 18–20 y 23–02). Es una **decisión de diseño**, no un dato.

**Descuento por cobertura previa:** $h_i^{\text{efectivo}} = h_i\,(1-c_i)$. $c_i$ es simulado (porcentaje de cobertura de Carabineros por sector); no es un dato real.

**Explícitamente estimación:** gravedad (D11), $\kappa$, $\phi_f$, $c_i$, $t_{ij}$, $T$. Todo esto se declara en el payload.

## 4. Implementación

**Formulación OR-tools CP-SAT** (offline/referencia): variables $x_i$ enteras, $u_i, z_i$ binarias; objetivo lineal; restricciones lineales. En Python: `cp_model.CpModel()`, `add_bool_var`, `add_int_var`, `add_linear_expression`. Con $n=80$ y $K=120$ es un problema pequeño: CP-SAT lo resuelve en **1–5 s** (verificable localmente).

**Plan B en Worker (Cloudflare):** CP-SAT no corre en Workers (binario nativo; no hay build wasm usable y confiable). Heurística voraz en TypeScript puro:
1. Inicializar $x_i = 0$, $u_i = 0$.
2. Calcular $\Delta_j = \sum_{i:\,t_{ji}\le T} h_i(1-c_i)\,\mathbb{1}[i \text{ no cubierto aún}]$ (ganancia por asignar $m_{\min}$ a $j$).
3. Asignar $m_{\min}$ personas al sector con mayor $\Delta_j$ hasta agotar $K$ o cubrir huecos.
4. Rellenar sobrante a los sectores con mayor $h_i(1-c_i)$ no saturados.

Complejidad: $O(n^2 m)$, $< 100$ ms en JS. **Cabe en 10 s sin duda**; CP-SAT queda como benchmark offline para mostrar que la heurística pierde < 10 % frente al óptimo.

**Estimación de tiempos:** heurística voraz $< 100$ ms; CP-SAT 1–5 s; ambos bajo el umbral de 10 s. En un Worker, la heurística es la única opción viable.

## 5. Métrica de comparación

**Cobertura ponderada por gravedad:**
$$C(P) = \frac{\sum_i h_i\,(1-c_i)\,z_i(P)}{\sum_i h_i\,(1-c_i)}$$

- $P_{\text{actual}}$: reparto por cantidad de denuncias (hoy).
- $P_{\text{óptimo}}$: plan del optimizador.
- $\Delta = C(P_{\text{óptimo}}) - C(P_{\text{actual}})$.

**Para evitar mejora artificial:** mismos datos ($h_i$, $c_i$, $t_{ij}$, $T$, $K$), mapa congelado, mismo umbral, misma dotación; solo cambia la asignación. La comparación se reporta con el mismo $h_i$ en ambos planes, nunca re-calculado.

## 6. Pseudocódigo

```
function generarPlan(sectores, hechos, K, T, c):
  h_i, h_i_franjas = calcularDañoEsperado(hechos)   # §3
  T_ij = matrizTiempos(sectores)                      # centroids → t_ij
  if modo == "worker":
    x = heuristicaVoraz(h_i, T_ij, K, T, c)
  else:
    x, u, z = resolverCPSAT(h_i, T_ij, K, T, c)       # §2
  z = cobertura(x, T_ij, T)                           # z_i = 1 si ∃j: x_j>0 y t_ji<=T
  C_actual = cobertura(repartoPorCantidad(sectores), T_ij, T)
  C_opt    = cobertura(x, T_ij, T)
  return {
    sectores: [{id, nombre, h_i, c_i, unidades: x_i, cubierto: z_i, razon: ...}],
    resumen: {K, C_actual, C_opt, delta: C_opt - C_actual},
    meta: {generado_en, modelo: "MCLP ponderado", solver: modo, estimaciones: [...]}
  }
```

**Payload (forma):**
```json
{
  "sectores": [
    {"id": "i-12", "nombre": "Sector 12", "h_i": 42.3, "c_i": 0.4,
     "unidades": 9, "cubierto": true,
     "razon": "Daño esperado alto (portonazos 20-23h), sin cobertura previa"}
  ],
  "resumen": {"K": 120, "cobertura_actual": 0.41, "cobertura_optima": 0.73,
              "delta": 0.32},
  "meta": {"generado_en": "2026-12-06T11:00:00Z", "modelo": "MCLP ponderado",
           "solver": "greedy-worker", "estimaciones": ["gravedad", "franjas", "c_i", "t_ij"]}
}
```

**Pruebas mínimas que pediría un revisor:**
1. $\sum_i x_i = K$ y $x_i \ge m_{\min}u_i$ en cada solución.
2. $z_i = 1 \Rightarrow \exists j: t_{ji}\le T$ y $x_j>0$.
3. Huecos: todo sector con $h_i(1-c_i) \ge H_{\text{hueco}}$ tiene $z_i=1$.
4. $C(P_{\text{óptimo}}) \ge C(P_{\text{actual}})$ (mismo $h_i$, mismo umbral).
5. Rendimiento: $< 10$ s (heurística $< 100$ ms, CP-SAT $< 5$ s).
6. $h_i$ es monótono en gravedad y en hechos no denunciados (no decrece si se añade un hecho).
7. Edge cases: sector vacío ($h_i=0$), sector con $c_i=1$ (no se asigna), $K < n\cdot m_{\min}$ (error claro).

## 7. Limitaciones para el pitch

- **$h_i$ es una estimación**, no un dato. Gravedad (D11), cifra negra, $\phi_f$, $c_i$ son supuestos.
- **$t_{ij}$ es sintético** (centroids + tiempos simulados), no tráfico real.
- **$c_i$ es simulado**; no hay integración real con Carabineros.
- **Modelo determinístico**: no modela ocupación de unidades, ni re-optimización en vivo, ni movimiento entre franjas.
- **Unidades homogéneas**: no hay distinción entre móviles, patrullas, etc.
- **El MVP maximiza cobertura, no tiempo de respuesta** (D12 abierto; se reporta como métrica secundaria).
- **Heurística en Worker** puede perder < 10 % frente a CP-SAT; se reporta como gap, no como óptimo.
- **No es vigilancia**: el mapa muestra sectores, no personas; datos públicos o simulados.

## Qué queda sin verificar

- Tiempo real de CP-SAT en la máquina del Worker (estimación, no medición).
- Que la heurística voraz respete huecos en todos los casos (no implementado).
- $c_i$, $t_{ij}$ y $\phi_f$: todos son simulados/a definir; no hay fuente real.
- El factor de cifra negra $\kappa$: no se aplica; solo se reporta como rango.
- Gravedad por delito (D11): no definida todavía.
- Tiempo de CP-SAT en producción Cloudflare: no es posible; se usa heurística.
- Que el reparto actual (cantidad de denuncias) sea comparable: depende de que el mapa esté congelado.
