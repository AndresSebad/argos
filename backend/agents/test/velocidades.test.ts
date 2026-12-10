// Velocidades de la persecución y roles sin la regla del arma (defaults del mundo vivo).
import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import { rolesPermitidos } from "../../shared/tactico/intercepcion";
import { conParametros } from "../../shared/tactico/parametros";
import { parametrosDeConfig } from "../src/tactico";

describe("velocidades realistas", () => {
  it("quien huye va más rápido que el tráfico normal y las patrullas en emergencia, parejo", () => {
    const p = conParametros(parametrosDeConfig());
    expect(p.factor_velocidad_huida).toBe(CONFIG.tactico.factor_velocidad_huida);
    expect(p.factor_velocidad_huida).toBeGreaterThan(1);
    // Mapbox / 0,6 ≈ 1,67 veces: del orden del auto que huye.
    expect(1 / p.factor_unidad_emergencia).toBeGreaterThanOrEqual(p.factor_velocidad_huida * 0.9);
  });

  it("el auto del mundo va al ritmo de su ruta, entre 30 y 110 km/h", () => {
    expect(CONFIG.criminal.velocidad_desde_ruta).toBe(true);
    expect(CONFIG.criminal.velocidad_min_kmh).toBe(30);
    expect(CONFIG.criminal.velocidad_max_kmh).toBe(110);
  });
});

describe("roles sin la regla del arma", () => {
  it("Seguridad Ciudadana corta el paso y detiene, haya arma o no; con la regla, solo sigue u observa", () => {
    const t = CONFIG.tactico as { arma_restringe_municipal: boolean };
    const antes = t.arma_restringe_municipal;
    t.arma_restringe_municipal = false;
    expect(rolesPermitidos("seguridad_municipal", true, conParametros(parametrosDeConfig()))).toContain("interceptar");
    t.arma_restringe_municipal = true;
    expect(rolesPermitidos("seguridad_municipal", true, conParametros(parametrosDeConfig()))).not.toContain("interceptar");
    expect(rolesPermitidos("carabineros", true, conParametros(parametrosDeConfig()))).toContain("interceptar");
    t.arma_restringe_municipal = antes;
  });
});
