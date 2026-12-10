// Usuarios de Argos: la tabla `usuarios` de la D1 `argos` (migración en backend/mcp/migrations).
// La comparten argos-web (login de la plataforma y página de admin) y argos-mcp (OAuth del
// conector). Cada persona entra con Google; la primera vez queda con el rol por defecto y
// deshabilitada hasta que un admin la habilite. Los correos de ADMIN_CORREOS entran siempre como
// admin y habilitados, así nadie deja a Argos sin admin.

export type Rol = "operador" | "admin";
export const ROLES: readonly Rol[] = ["operador", "admin"];
export const ROL_POR_DEFECTO: Rol = "operador";

/** Centrales que se pueden asignar a una cuenta (las del mundo vivo). Null: sin central. */
export const CENTRALES: Readonly<Record<string, string>> = {
  general: "Vista general",
  carabineros: "Carabineros",
  "municipal-13114": "Seguridad Las Condes",
  "municipal-13132": "Seguridad Vitacura",
  "municipal-13115": "Seguridad Lo Barnechea",
  "municipal-13123": "Seguridad Providencia",
};

export interface Usuario {
  correo: string;
  nombre: string | null;
  rol: Rol;
  habilitado: boolean;
  central: string | null;
  creado_en: string;
  ultimo_ingreso: string | null;
}

/** Lo mínimo de D1 que se usa aquí (así se prueba con una base falsa). */
export interface BaseUsuarios {
  prepare(sql: string): {
    bind(...valores: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
      run(): Promise<unknown>;
    };
  };
}

interface Fila {
  correo: string;
  nombre: string | null;
  rol: string;
  habilitado: number;
  central: string | null;
  creado_en: string;
  ultimo_ingreso: string | null;
}

const aUsuario = (f: Fila): Usuario => ({
  correo: f.correo,
  nombre: f.nombre,
  rol: f.rol === "admin" ? "admin" : "operador",
  habilitado: f.habilitado === 1,
  central: f.central,
  creado_en: f.creado_en,
  ultimo_ingreso: f.ultimo_ingreso,
});

export const normalizarCorreo = (correo: string) => correo.trim().toLowerCase();

/** ADMIN_CORREOS: correos separados por coma, espacio o salto de línea. */
export function correosAdmin(lista: string | undefined): Set<string> {
  return new Set(
    (lista ?? "")
      .split(/[\s,;]+/)
      .map(normalizarCorreo)
      .filter((c) => c.includes("@")),
  );
}

export async function leerUsuario(db: BaseUsuarios, correo: string): Promise<Usuario | null> {
  const f = await db.prepare("SELECT * FROM usuarios WHERE correo = ?").bind(normalizarCorreo(correo)).first<Fila>();
  return f ? aUsuario(f) : null;
}

/**
 * Anota un ingreso con Google: crea la cuenta (rol por defecto, deshabilitada) o actualiza el
 * nombre y la hora. Un correo de ADMIN_CORREOS queda admin y habilitado.
 */
export async function registrarIngreso(
  db: BaseUsuarios,
  persona: { correo: string; nombre: string | null },
  admins: Set<string>,
  ahora = new Date(),
): Promise<Usuario> {
  const correo = normalizarCorreo(persona.correo);
  const t = ahora.toISOString();
  const nombre = persona.nombre?.slice(0, 120) ?? null;
  await db
    .prepare(
      `INSERT INTO usuarios (correo, nombre, rol, habilitado, central, creado_en, ultimo_ingreso)
       VALUES (?, ?, ?, 0, NULL, ?, ?)
       ON CONFLICT (correo) DO UPDATE SET nombre = excluded.nombre, ultimo_ingreso = excluded.ultimo_ingreso`,
    )
    .bind(correo, nombre, ROL_POR_DEFECTO, t, t)
    .run();
  if (admins.has(correo)) {
    await db.prepare("UPDATE usuarios SET rol = 'admin', habilitado = 1 WHERE correo = ?").bind(correo).run();
  }
  return (await leerUsuario(db, correo))!;
}

export async function listarUsuarios(db: BaseUsuarios): Promise<Usuario[]> {
  const r = await db.prepare("SELECT * FROM usuarios ORDER BY habilitado ASC, creado_en DESC").bind().all<Fila>();
  return r.results.map(aUsuario);
}

export interface CambiosUsuario {
  rol?: Rol;
  habilitado?: boolean;
  central?: string | null;
}

/** Valida lo que llega del formulario de admin. Error legible si algo no calza. */
export function validarCambios(form: { rol?: string | null; habilitado?: string | null; central?: string | null }): CambiosUsuario | string {
  const cambios: CambiosUsuario = {};
  if (form.rol != null) {
    if (!ROLES.includes(form.rol as Rol)) return `Rol desconocido: ${form.rol}`;
    cambios.rol = form.rol as Rol;
  }
  if (form.habilitado != null) cambios.habilitado = form.habilitado === "1";
  if (form.central != null) {
    if (form.central === "") cambios.central = null;
    else if (!(form.central in CENTRALES)) return `Central desconocida: ${form.central}`;
    else cambios.central = form.central;
  }
  return cambios;
}

/**
 * Cambia rol, habilitación o central. Un admin de ADMIN_CORREOS no se puede degradar ni
 * deshabilitar: lo vuelve a subir su próximo ingreso, así que se rechaza aquí para no confundir.
 */
export async function actualizarUsuario(
  db: BaseUsuarios,
  correo: string,
  cambios: CambiosUsuario,
  admins: Set<string>,
): Promise<Usuario | string> {
  const c = normalizarCorreo(correo);
  const actual = await leerUsuario(db, c);
  if (!actual) return "No existe esa cuenta.";
  if (admins.has(c) && (cambios.rol === "operador" || cambios.habilitado === false)) {
    return "Esa cuenta está en ADMIN_CORREOS: siempre es admin y está habilitada.";
  }
  const rol = cambios.rol ?? actual.rol;
  const habilitado = cambios.habilitado ?? actual.habilitado;
  const central = cambios.central === undefined ? actual.central : cambios.central;
  await db
    .prepare("UPDATE usuarios SET rol = ?, habilitado = ?, central = ? WHERE correo = ?")
    .bind(rol, habilitado ? 1 : 0, central, c)
    .run();
  return (await leerUsuario(db, c))!;
}
