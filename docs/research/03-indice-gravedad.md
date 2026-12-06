# 03 — Índice de gravedad de delitos (Cambridge Crime Harm Index, adaptado a Chile)

**Estado:** investigación (no es spec vinculante). **D11 se cerró el 2026-12-06 con la escala de 4 niveles (10/6/3/1)** ([08](../product/08-decisiones-abiertas.md)); este índice queda como alternativa.
**Contexto:** La propuesta de valor usa la pena legal como peso para el mapa "cantidad → daño esperado" ([03-propuesta-de-valor.md](../product/03-propuesta-de-valor.md)); el optimizador ([04-optimizador.md](04-optimizador.md)) ya lo referencia (`w_tipo: portonazo con arma = 5, robo con violencia = 4, hurto = 1, auto sospechoso = 0.5`, **a definir**). Este documento define el método y la tabla.

**Fuentes (lectura 2026-12-06):** [CCHI — Cambridge Centre for Evidence-Based Policing](https://www.cambridge-ebp.co.uk/crime-harm-index) · [Sherman, Neyroud & Neyroud (2016), *Policing* 10(3)](https://academic.oup.com/policing/article/10/3/171/1753592) · [Cambridge Journal of Evidence-Based Policing, 2020](https://link.springer.com/article/10.1007/s41887-020-00043-2) · [CP chileno, BCN](https://www.bcn.cl/leychile/navegar?idNorma=1984) · [Fiscalía Nacional — Robo Violento de Vehículos, 2026](https://www.fiscaliadechile.cl/sites/default/files/documentos/INFORME_ROBO_VIOLENTO_DE_VEHICULOS.pdf) · [Academia Judicial — penas](https://academiajudicial.cl/wp-content/uploads/2024/02/MD61-Determinacion_aplicacion-y-ejecucion-de-penas.pdf).

## 1. El método CCHI

**Fuente primaria:** Sherman, Neyroud & Neyroud (2016), *Policing* 10(3), 171–184. Mantenido por el Cambridge Centre for Evidence-Based Policing (gratuito).

**Lógica:** contar delitos "iguales" esconde el riesgo real. El CCHI asigna a cada tipo de delito un **peso = días de cárcel que la pena legal sugiere**; luego pondera la cantidad de hechos por ese peso.

> Daño total = Σ (cantidad de hechos del tipo i × días de cárcel del tipo i)

Regla central: el peso es el **punto de partida** (starting point) de las directrices de sentencia, no la pena media real ni la máxima. Motivos: (a) la pena media real está contaminada por el historial delictivo del autor; (b) el starting point es una recomendación para un primer autor, estable y replicable; (c) cumple un triple criterio: democrático, confiable, barato de adoptar.

Para delitos con multa o servicio comunitario, el CCHI convierte la pena en horas de trabajo. Homicidio: 15 años ≈ 5.475 días.

**Cómo lo usan las policías:** Leicestershire ("harm spots", reasignar patrullaje); Metropolitan Police (estrategia VAWG, sospechosos de mayor daño); Cambridgeshire Constabulary (gestión de sospechosos).

**Lo que NO es:** no mide daño real; es una regla transparente para comparar tipos de delito. No predice sentencias.

## 2. Traducción a Chile

Chile no tiene directrices de sentencia: el CP da **rangos**. Usamos el **punto medio del rango** como regla principal (más informativa para rankear), con el piso como sensibilidad.

Unidades de referencia (Academia Judicial): prisión 1–60 días; presidio/reclusión menor 61–5.000 (mín. 61–540, medio 541–1.095, máx. 1.096–1.825); presidio/reclusión mayor 5y1d–20y (mín. 1.826–3.650, medio 3.651–5.475, máx. 5.476–7.300).

| Tipo del catálogo | Figura CP | Pena abstracta | Rango (días) |
|---|---|---|---|
| Portonazo (robo de vehículo por sorpresa/distracción) | Art. 436 inc. final (Ley 21.170, 2019) | Presidio menor grado máximo | 1.096–1.825 |
| Robo con violencia | Art. 436 inc. 1 | Presidio mayor mín.–máx. | 1.826–7.300 |
| Robo con intimidación | Art. 436 inc. 1 | Presidio mayor mín.–máx. | 1.826–7.300 |
| Robo con fuerza en lugar habitado | Art. 440 | Presidio mayor grado mínimo | 1.826–3.650 |
| Robo de vehículo | Art. 443 inc. 2 | Presidio menor grado máximo | 1.096–1.825 |
| Hurto | Art. 446 (escala por valor) | 4–40 UTM → presidio menor grado medio | 541–1.095 |
| Hurto de accesorios | *Inferido:* Art. 443 inc. 1 | Presidio menor medio–máx. | 541–1.825 |
| Lesiones | Art. 397 n° 2 (graves, >30 días) | Presidio menor grado medio | 541–1.095 |
| Amenazas | Art. 296 n° 3 (no condicionales) | Presidio menor grado mínimo | 61–540 |
| Desórdenes | Art. 269 inc. 1 | Reclusión menor grado mínimo | 61–540 |
| Daño | Art. 487 (residual) | Reclusión menor grado mínimo o multa | 61–540 |

**Notas de inferencia:** Portonazo = término coloquial (Fiscalía, 2026) → art. 436 inc. final; con violencia → art. 436 inc. 1 (peso 100). Hurto de accesorios: no hay figura legal propia → art. 443 inc. 1 (inferido); como hurto puro → art. 446 (peso 18). Lesiones: caso base = graves (>30 días, art. 397 n° 2); menos graves (art. 399) → peso 7; gravísimas (art. 397 n° 1) → peso 60. Amenazas: caso base = simple no condicional (art. 296 n° 3); con propósito logrado (n° 1) → peso 26; sin propósito (n° 2) → peso 13. Desórdenes: art. 269 inc. 1 (turbar tranquilidad pública). Daño: caso base = daño residual (art. 487); calificado (art. 485, >40 UTM) → peso 26.

## 3. Regla de conversión y normalización

> `base_dias = (piso + techo) / 2` del rango legal en días (punto medio).
> `peso_100 = round(base_dias / base_dias_max × 100)`, donde `base_dias_max = 4.563` (robo con violencia/intimidación, el delito más pesado del catálogo).

**TABLA COMPLETA** (peso 1–100):

| Tipo | Artículo | Pena abstracta | Rango (días) | Base (días) | Peso |
|---|---|---|---|---|---|
| Robo con violencia | 436 inc. 1 | Presidio mayor mín.–máx. | 1.826–7.300 | 4.563 | **100** |
| Robo con intimidación | 436 inc. 1 | Presidio mayor mín.–máx. | 1.826–7.300 | 4.563 | **100** |
| Robo con fuerza en lugar habitado | 440 | Presidio mayor grado mínimo | 1.826–3.650 | 2.738 | **60** |
| Portonazo (sin violencia) | 436 inc. final | Presidio menor grado máximo | 1.096–1.825 | 1.460 | **32** |
| Robo de vehículo | 443 inc. 2 | Presidio menor grado máximo | 1.096–1.825 | 1.460 | **32** |
| Hurto de accesorios (inferido) | 443 inc. 1 | Presidio menor medio–máx. | 541–1.825 | 1.183 | **26** |
| Hurto (4–40 UTM) | 446 n° 2 | Presidio menor grado medio | 541–1.095 | 818 | **18** |
| Lesiones (graves, >30d) | 397 n° 2 | Presidio menor grado medio | 541–1.095 | 818 | **18** |
| Amenazas (simples) | 296 n° 3 | Presidio menor grado mínimo | 61–540 | 300 | **7** |
| Desórdenes | 269 inc. 1 | Reclusión menor grado mínimo | 61–540 | 300 | **7** |
| Daño (residual) | 487 | Reclusión menor grado mínimo | 61–540 | 300 | **7** |

**Sensibilidad (piso del rango, estilo CCHI):** robo con violencia/intimidación → 40; portonazo/robo de vehículo → 24; hurto/lesiones → 12; amenazas/desórdenes/daño → 1. El orden no cambia, solo la escala.

## 4. Puntos débiles y cómo mitigarlos

1. **Pena en abstracto vs. efectiva.** La pena real varía por atenuantes (art. 68–71), reincidencia, agrupación (art. 456 bis), género (art. 400), víctima. Mitigación: mostrar siempre la fuente (artículo + rango) junto al peso.
2. **Grados y atenuantes.** El juez puede bajar un grado; el peso punto-medio es una estimación, no una sentencia. Mitigación: en pantalla mostrar el rango y decir "punto medio del rango legal, no sentencia".
3. **Delitos con multa.** Hurto, amenazas simples, daños residuales y lesiones menos graves admiten multa en vez de prisión. Mitigación: marcar "con multa alternativa" en el payload.
4. **Nombres que la ciudadanía no usa.** "Portonazo", "hurto de accesorios", "desórdenes" son términos coloquiales. Mitigación: mostrar el nombre coloquial y la figura legal al lado.
5. **Riesgo de que un juez discuta el peso.** El peso es punto medio del rango, no consenso judicial. Mitigación en el pitch: "no es una sentencia; es una regla transparente para comparar tipos de delito".

## 5. Qué significa exactamente "cobertura del daño esperado"

**Significa:** la fracción del daño esperado total del turno que queda cubierta por el plan. Formalmente ([04-optimizador.md](04-optimizador.md) §5):

> `C(P) = Σ_i h_i(1−c_i) z_i(P) / Σ_i h_i(1−c_i)`

donde `h_i = Σ_f Σ_e g(e) φ_f` es el daño esperado del sector `i` (hechos ponderados por gravedad y franja), `c_i` es la cobertura previa de Carabineros, y `z_i(P)` = 1 si el sector queda cubierto (unidad dentro de `T`).

**NO significa:** no es cobertura de personas; no es probabilidad de prevención; no es seguridad real garantizada; no es justicia retributiva; no incluye hechos no denunciados confirmados (se reportan como rango); no es efectividad de la respuesta; no implica que el sector esté seguro. Es una métrica de **reparto de recursos**, no de seguridad.

## 6. Tabla implementable (JSON)

```json
{
  "metodo": "peso = punto medio del rango legal en días; normalizado a 1-100 contra el delito más pesado del catálogo",
  "pesos": {
    "portonazo":        {"peso": 32, "bd": 1460, "r": [1096, 1825], "fuente": "art. 436 inc. final"},
    "robo_con_violencia":{"peso": 100, "bd": 4563, "r": [1826, 7300], "fuente": "art. 436 inc. 1"},
    "robo_con_intimidacion":{"peso": 100, "bd": 4563, "r": [1826, 7300], "fuente": "art. 436 inc. 1"},
    "robo_con_fuerza_habitado":{"peso": 60, "bd": 2738, "r": [1826, 3650], "fuente": "art. 440"},
    "robo_de_vehiculo":  {"peso": 32, "bd": 1460, "r": [1096, 1825], "fuente": "art. 443 inc. 2"},
    "hurto":             {"peso": 18, "bd": 818,  "r": [541, 1095],  "fuente": "art. 446 n° 2"},
    "hurto_de_accesorios":{"peso": 26, "bd": 1183, "r": [541, 1825],  "fuente": "art. 443 inc. 1 (inferido)"},
    "lesiones":          {"peso": 18, "bd": 818,  "r": [541, 1095],  "fuente": "art. 397 n° 2"},
    "amenazas":          {"peso": 7,  "bd": 300,  "r": [61, 540],    "fuente": "art. 296 n° 3"},
    "desordenes":        {"peso": 7,  "bd": 300,  "r": [61, 540],    "fuente": "art. 269 inc. 1"},
    "daño":              {"peso": 7,  "bd": 300,  "r": [61, 540],    "fuente": "art. 487"}
  }
}
```

**Justificación de una línea por grupo:**
- **Portonazo / robo de vehículo:** misma pena legal (presidio menor grado máximo) — peso 32.
- **Robo con violencia / intimidación:** misma figura (art. 436) — peso 100.
- **Robo con fuerza en lugar habitado:** presidio mayor grado mínimo — peso 60.
- **Hurto:** escala por valor; default 4–40 UTM — peso 18.
- **Hurto de accesorios:** inferido como robo en vehículo — peso 26.
- **Lesiones:** graves (>30 días) — peso 18.
- **Amenazas:** simples no condicionales — peso 7.
- **Desórdenes / daño:** reclusión menor grado mínimo — peso 7.

## Tabla implementable

La tabla completa está en §3. La JSON está en §6. Usar `peso` como `w_tipo`; no usar `base_dias` como peso directo.

## Qué queda sin verificar

- Que la UTM vigente (2026) haga que el default 4–40 UTM sea el más representativo; el valor exacto de UTM no está fijado aquí.
- Que el mapeo "portonazo → art. 436 inc. final" sea el correcto para el catálogo del producto (Fiscalía 2026 lo usa coloquialmente).
- Que el mapeo "hurto de accesorios → art. 443 inc. 1" sea el correcto (inferido; podría ser hurto puro, art. 446).
- Que el peso "lesiones" (grado medio, >30 días) y "amenazas" (no condicional, art. 296 n° 3) sean el caso base correcto.
- Que α (ajuste por arma) sea 1.0–2.0 (a definir en el optimizador).
- Que el peso no capture la pena con multa (hurto, amenazas simples, daños residuales).
- Que la normalización a 1–100 use el delito más pesado del catálogo (robo con violencia/intimidación, 4.563 días) — no el homicidio (no está en el catálogo).
