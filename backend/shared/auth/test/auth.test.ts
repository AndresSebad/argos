// Pruebas del inicio de sesión común (web y MCP): sesión firmada, cuentas y Google, sin red.
// La tabla usuarios corre en SQLite en memoria con la misma migración que va a D1.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { controlarAcceso } from "../../../../frontend/web/src/argos/acceso";
import { personaDeGoogle, urlGoogle } from "../google";
import { paginaAdmin, paginaConectar, paginaEntrar } from "../paginas";
import { COOKIE_SESION, firmar, leerCookie, verificar } from "../sesion";
import {
  actualizarUsuario,
  correosAdmin,
  leerUsuario,
  listarUsuarios,
  registrarIngreso,
  validarCambios,
  type BaseUsuarios,
} from "../usuarios";

const MIGRACION = readFileSync(new URL("../../../mcp/migrations/mcp_0001_usuarios.sql", import.meta.url), "utf8");

// node:sqlite (Node 22+): sin tipos en este proyecto, que usa los de Workers.
interface Sentencia {
  get(...v: unknown[]): unknown;
  all(...v: unknown[]): unknown[];
  run(...v: unknown[]): unknown;
}
const { DatabaseSync } = (await import("node:sqlite" as string)) as {
  DatabaseSync: new (ruta: string) => { exec(sql: string): void; prepare(sql: string): Sentencia };
};

/** D1 falsa sobre SQLite: solo lo que usa usuarios.ts. */
function baseFalsa(): BaseUsuarios {
  const db = new DatabaseSync(":memory:");
  db.exec(MIGRACION);
  return {
    prepare(sql: string) {
      const st = db.prepare(sql);
      return {
        bind: (...v: unknown[]) => ({
          first: async <T>() => (st.get(...v) as T) ?? null,
          all: async <T>() => ({ results: st.all(...v) as T[] }),
          run: async () => st.run(...v),
        }),
      };
    },
  };
}

describe("sesión firmada", () => {
  it("lee lo que firmó, y nada si cambian un byte, la clave o venció", async () => {
    const t = Date.parse("2026-12-08T10:00:00Z");
    const v = await firmar({ correo: "ana@muni.cl" }, "clave", 60, t);
    expect(await verificar(v, "clave", t + 1000)).toMatchObject({ correo: "ana@muni.cl" });
    expect(await verificar(v, "otra", t)).toBeNull();
    expect(await verificar(v, "clave", t + 61_000)).toBeNull();
    const [cuerpo, firma] = v.split(".");
    const otro = await firmar({ correo: "admin@x.cl" }, "otra", 60, t);
    expect(await verificar(`${otro.split(".")[0]}.${firma}`, "clave", t)).toBeNull();
    expect(await verificar(`${cuerpo}.${firma.slice(0, -1)}x`, "clave", t)).toBeNull();
    expect(await verificar(null, "clave", t)).toBeNull();
  });

  it("lee una cookie entre otras", () => {
    const r = new Request("https://x", { headers: { cookie: "a=1; __Host-argos-sesion=abc.def; b=2" } });
    expect(leerCookie(r, "__Host-argos-sesion")).toBe("abc.def");
    expect(leerCookie(r, "nada")).toBeNull();
  });
});

describe("cuentas", () => {
  it("la primera vez entra como operador deshabilitado", async () => {
    const db = baseFalsa();
    const u = await registrarIngreso(db, { correo: " Ana@Muni.cl ", nombre: "Ana" }, new Set());
    expect(u).toMatchObject({ correo: "ana@muni.cl", rol: "operador", habilitado: false, central: null });
    // Volver a entrar no la habilita ni le cambia el rol.
    await actualizarUsuario(db, "ana@muni.cl", { central: "municipal-13114" }, new Set());
    const otra = await registrarIngreso(db, { correo: "ana@muni.cl", nombre: "Ana P." }, new Set());
    expect(otra).toMatchObject({ nombre: "Ana P.", habilitado: false, central: "municipal-13114" });
  });

  it("ADMIN_CORREOS entra como admin habilitado y no se puede degradar", async () => {
    const db = baseFalsa();
    const admins = correosAdmin("jefe@argos.cl, otro@argos.cl\nmal");
    expect([...admins]).toEqual(["jefe@argos.cl", "otro@argos.cl"]);
    expect(await registrarIngreso(db, { correo: "jefe@argos.cl", nombre: null }, admins)).toMatchObject({ rol: "admin", habilitado: true });
    expect(await actualizarUsuario(db, "jefe@argos.cl", { habilitado: false }, admins)).toMatch(/ADMIN_CORREOS/);
    expect((await leerUsuario(db, "jefe@argos.cl"))?.habilitado).toBe(true);
  });

  it("un admin habilita, asigna central y la lista pone primero a los pendientes", async () => {
    const db = baseFalsa();
    await registrarIngreso(db, { correo: "a@x.cl", nombre: null }, new Set());
    await registrarIngreso(db, { correo: "b@x.cl", nombre: null }, new Set());
    const r = await actualizarUsuario(db, "a@x.cl", { habilitado: true, central: "carabineros" }, new Set());
    expect(r).toMatchObject({ habilitado: true, central: "carabineros" });
    expect((await listarUsuarios(db)).map((u) => u.correo)).toEqual(["b@x.cl", "a@x.cl"]);
    expect(await actualizarUsuario(db, "nadie@x.cl", { habilitado: true }, new Set())).toBe("No existe esa cuenta.");
  });

  it("el formulario solo acepta roles y centrales conocidos", () => {
    expect(validarCambios({ rol: "admin", habilitado: "1", central: "municipal-13132" })).toEqual({
      rol: "admin",
      habilitado: true,
      central: "municipal-13132",
    });
    expect(validarCambios({ central: "" })).toEqual({ central: null });
    expect(validarCambios({ rol: "dios" })).toMatch(/Rol desconocido/);
    expect(validarCambios({ central: "'; DROP TABLE usuarios" })).toMatch(/Central desconocida/);
  });
});

describe("Google", () => {
  const cliente = { clientId: "id", clientSecret: "secreto" };

  it("pide solo correo y nombre, con PKCE", async () => {
    const u = new URL(await urlGoogle({ cliente, vuelta: "https://w/auth/callback", state: "s", verificador: "v" }));
    expect(u.searchParams.get("scope")).toBe("openid email profile");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("state")).toBe("s");
  });

  it("acepta solo correos verificados", async () => {
    const respuestas = (perfil: unknown) =>
      (async (url: string | URL | Request) =>
        String(url).includes("token")
          ? Response.json({ access_token: "t" })
          : Response.json(perfil)) as unknown as typeof fetch;
    const o = { cliente, vuelta: "https://w/auth/callback", codigo: "c", verificador: "v" };
    expect(await personaDeGoogle(o, respuestas({ email: "Ana@Gmail.com", email_verified: true, name: "Ana" }))).toEqual({
      correo: "ana@gmail.com",
      nombre: "Ana",
    });
    await expect(personaDeGoogle(o, respuestas({ email: "x@y.cl", email_verified: false }))).rejects.toThrow(/verificado/);
  });
});

describe("páginas", () => {
  it("escapan lo que viene de afuera", () => {
    const html = paginaConectar({ cliente: '<script>alert(1)</script>', destino: "x", local: true, handle: '"><x' });
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(paginaEntrar({ accion: "/auth/google", error: "<b>" })).toContain("&lt;b&gt;");
    expect(paginaAdmin({ yo: "a", usuarios: [], accion: "/admin", volver: "/", salir: "/salir" })).toContain("Todavía no entra nadie.");
  });
});

describe("acceso a la plataforma (argos-web)", () => {
  const WEB = "https://argos-web.example";
  const configurado = (db: BaseUsuarios) => ({ DB: db, GOOGLE_CLIENT_ID: "c", GOOGLE_CLIENT_SECRET: "s", SESION_CLAVE: "k" });
  const pedir = async (ruta: string, correo?: string, init: RequestInit = {}) => {
    const h = new Headers(init.headers);
    if (correo) h.set("cookie", `${COOKIE_SESION}=${await firmar({ correo }, "k", 60)}`);
    return new Request(`${WEB}${ruta}`, { ...init, headers: h });
  };

  it("sin secretos se cierra", async () => {
    const r = await controlarAcceso(await pedir("/"), { DB: baseFalsa() });
    expect(r.respuesta?.status).toBe(503);
  });

  it("sin sesión: la página va a /login y la API responde 401", async () => {
    const env = configurado(baseFalsa());
    expect((await controlarAcceso(await pedir("/"), env)).respuesta?.headers.get("location")).toBe("/login");
    expect((await controlarAcceso(await pedir("/api/argos/tablero"), env)).respuesta?.status).toBe(401);
    // ARGOS_LOCAL solo vale en localhost.
    expect((await controlarAcceso(await pedir("/"), { ...env, ARGOS_LOCAL: "1" })).respuesta?.status).toBe(302);
  });

  it("cuenta pendiente no pasa; habilitada sí; deshabilitarla corta la sesión", async () => {
    const db = baseFalsa();
    await registrarIngreso(db, { correo: "ana@muni.cl", nombre: null }, new Set());
    const env = configurado(db);
    expect((await controlarAcceso(await pedir("/", "ana@muni.cl"), env)).respuesta?.status).toBe(403);
    await actualizarUsuario(db, "ana@muni.cl", { habilitado: true }, new Set());
    expect((await controlarAcceso(await pedir("/", "ana@muni.cl"), env)).usuario?.correo).toBe("ana@muni.cl");
    expect((await controlarAcceso(await pedir("/admin", "ana@muni.cl"), env)).respuesta?.status).toBe(403);
    await actualizarUsuario(db, "ana@muni.cl", { habilitado: false }, new Set());
    expect((await controlarAcceso(await pedir("/", "ana@muni.cl"), env)).respuesta?.status).toBe(403);
  });

  it("el admin guarda solo desde su propio sitio", async () => {
    const db = baseFalsa();
    const env = { ...configurado(db), ADMIN_CORREOS: "jefe@argos.cl" };
    await registrarIngreso(db, { correo: "jefe@argos.cl", nombre: null }, correosAdmin(env.ADMIN_CORREOS));
    await registrarIngreso(db, { correo: "ana@muni.cl", nombre: null }, new Set());
    const enviar = async (origin: string) =>
      controlarAcceso(
        await pedir("/admin", "jefe@argos.cl", {
          method: "POST",
          headers: { origin, "content-type": "application/x-www-form-urlencoded" },
          body: "correo=ana%40muni.cl&habilitado=1&central=carabineros",
        }),
        env,
      );
    expect((await enviar("https://malo.example")).respuesta?.status).toBe(403);
    expect((await leerUsuario(db, "ana@muni.cl"))?.habilitado).toBe(false);
    expect((await enviar(WEB)).respuesta?.status).toBe(302);
    expect(await leerUsuario(db, "ana@muni.cl")).toMatchObject({ habilitado: true, central: "carabineros" });
  });
});
