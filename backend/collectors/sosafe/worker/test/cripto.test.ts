import { describe, expect, it } from "vitest";

import login from "./fixtures/login.json";
import { CLAVE, IV, cifrar, derivar, descifrar, sesionDesde } from "../src/cripto";

const DEVICE = "853fa103-b443-498c-a75a-354618632438";

describe("derivar", () => {
  it("son los últimos 16 del md5 de clave + device", () => {
    // Valor calculado con `md5("HYP3R!-S3CR3T?-" + device)`.
    expect(derivar(CLAVE, DEVICE)).toBe("f47146e8668ae790");
    expect(derivar(CLAVE, DEVICE)).toHaveLength(16);
    expect(IV).toHaveLength(16);
  });
});

describe("descifrar", () => {
  it("abre una respuesta con la forma de phone-login y trae el access_token", () => {
    // Fixture sintética (cifrada con `cifrar`), para no dejar los datos de la cuenta en el repo.
    const sesion = sesionDesde(login.data, DEVICE);
    expect(sesion.access_token).toMatch(/^[0-9a-f]{32}$/);
    expect(sesion.user?.email).toBe("vecina@example.com");
  });

  it("el JSON descifrado sale entero, sin basura de relleno", () => {
    const claro = JSON.parse(descifrar(login.data, DEVICE)) as { success: boolean; user: { phone: string } };
    expect(claro.success).toBe(true);
    expect(claro.user.phone).toContain("+56");
  });

  it("también lee el token cuando viene en la raíz, sin `user`", () => {
    const plano = { success: true, email: "vecina@example.com", access_token: "b".repeat(32) };
    const sesion = sesionDesde(cifrar(JSON.stringify(plano), DEVICE), DEVICE);
    expect(sesion.access_token).toBe("b".repeat(32));
    expect(sesion.user?.email).toBe("vecina@example.com");
  });

  it("con otro device cambia la clave y falla el JSON", () => {
    expect(() => sesionDesde(login.data, "00000000-0000-0000-0000-000000000000")).toThrow();
  });
});

describe("cifrar", () => {
  it("ida y vuelta con el relleno del mcrypt", () => {
    const texto = JSON.stringify({ success: true, user: { access_token: "a".repeat(32) } });
    expect(descifrar(cifrar(texto, DEVICE), DEVICE)).toBe(texto);
  });
});
