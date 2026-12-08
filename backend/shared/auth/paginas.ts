// Páginas del inicio de sesión: entrar, cuenta pendiente, error, conectar un cliente MCP y la
// administración de usuarios. HTML autocontenido (sin scripts ni recursos externos), con los
// tokens del tablero (frontend/web/src/components/argos/tema.css): oscuro, cajas cuadradas con
// borde blanco fino, rótulos en mayúsculas y la bandera de Argos. El color queda para el estado.

import { CENTRALES, ROLES, type Usuario } from "./usuarios";

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** La bandera de Argos: la misma del encabezado del tablero (icono.tsx → Logo). */
export const BANDERA = `<svg class="bandera" viewBox="0 0 60 40" fill="none" aria-hidden="true">
<path d="M0 0H60V40H0V0Z" fill="black"/><path d="M0.5 0.5H20V20H0.5V0.5Z" fill="black" stroke="white"/>
<path d="M0 20H60V40H0V20Z" fill="black" stroke="white"/>
<path d="M10.0002 5L8.45508 9.75528L10.8327 10.5278" fill="white"/><path d="M10.0005 5L11.5456 9.75528L9.16797 10.5278" fill="white"/>
<path d="M14.7559 8.45483L9.75676 8.45666L9.75586 10.9548" fill="white"/><path d="M14.7567 8.45386L10.7108 11.3937L9.24219 9.37209" fill="white"/>
<path d="M12.9403 14.0446L11.3959 9.28979L9.01758 10.0628" fill="white"/><path d="M12.9391 14.045L8.89453 11.1066L10.3645 9.0835" fill="white"/>
<path d="M7.0625 14.045L11.1071 11.1066L9.63711 9.0835" fill="white"/><path d="M7.0625 14.0446L8.60686 9.28979L10.9852 10.0628" fill="white"/>
<path d="M5.24609 8.45386L9.29201 11.3937L10.7606 9.37209" fill="white"/><path d="M5.24609 8.45483L10.2452 8.45666L10.2461 10.9548" fill="white"/>
<path d="M0.5 0.5H59.5V39.5H0.5V0.5Z" stroke="white"/></svg>`;

const G = `<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="currentColor" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62zM9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18zM3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33zM9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59A9 9 0 0 0 9 0 9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>`;

const ESTILO = `
:root{color-scheme:dark;--b0:#0f1216;--b1:#161a1f;--b2:#1c2127;--bd:#2c323a;--tx:#f6f7f9;--tx2:#abb3bf;--tx3:#738091;
--blue:#4c90f0;--green:#32a467;--orange:#ec9a3c;--red:#e76a6e;--sans:"Helvetica Neue",Helvetica,Arial,sans-serif;
--fina:0.5px solid rgb(255 255 255/.6);--media:0.5px solid rgb(255 255 255/.25);--suave:0.5px solid rgb(255 255 255/.12)}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%;background:var(--b0);color:var(--tx);font:13px/1.45 var(--sans);-webkit-font-smoothing:antialiased}
body{min-height:100vh;display:flex;flex-direction:column;
background-image:linear-gradient(rgb(255 255 255/.035) 1px,transparent 1px),linear-gradient(90deg,rgb(255 255 255/.035) 1px,transparent 1px);
background-size:32px 32px;background-position:-1px -1px}
.barra{display:flex;align-items:center;gap:10px;height:40px;padding:0 16px;border-bottom:var(--fina);background:#000}
.barra .bandera{width:30px;height:20px}
.barra .marca{font-weight:500;letter-spacing:.02em}
.barra .der{margin-left:auto;display:flex;gap:16px;align-items:center;color:var(--tx3);font-size:11.5px}
.barra a{color:var(--tx2);text-decoration:none}.barra a:hover{color:#fff}
main{flex:1;display:grid;place-items:center;padding:32px 16px}
.caja{width:100%;max-width:400px;background:#000;border:var(--fina)}
.caja.ancha{max-width:1040px}
.cabeza{display:flex;align-items:stretch;border-bottom:var(--fina)}
.cabeza .icono{flex:none;width:64px;display:grid;place-items:center;border-right:var(--fina);padding:12px}
.cabeza .icono .bandera{width:42px;height:28px}
.cabeza .titulos{padding:12px 16px;display:grid;gap:2px;align-content:center}
.rotulo{margin:0;font-size:10.5px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--tx3)}
h1{margin:0;font-size:18px;font-weight:500;letter-spacing:.01em}
.cuerpo{padding:16px;display:grid;gap:14px}
p{margin:0;color:var(--tx2)}
.boton{all:unset;box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:10px;height:40px;width:100%;
background:#fff;color:#000;font:500 13px var(--sans);cursor:pointer;border:1px solid #fff}
.boton:hover{background:#e5e8eb}.boton:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.boton svg{width:16px;height:16px}
.boton.sec{background:transparent;color:var(--tx2);border:var(--media)}.boton.sec:hover{color:#fff;background:rgb(255 255 255/.06)}
.fila-botones{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.aviso{border-left:2px solid var(--orange);padding:8px 10px;background:rgb(236 154 60/.08);color:var(--tx)}
.aviso.error{border-color:var(--red);background:rgb(231 106 110/.08)}
.dato{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-top:var(--suave);font-size:12px}
.dato span:first-child{color:var(--tx3)}.dato span:last-child{color:#fff;text-align:right;word-break:break-all}
.pie{padding:10px 16px;border-top:var(--suave);font-size:11.5px;color:var(--tx3)}
.estado{display:inline-flex;align-items:center;gap:6px}.estado::before{content:"";width:7px;height:7px;background:var(--tx3)}
.estado.si::before{background:var(--green)}.estado.no::before{background:var(--orange)}
table{width:100%;border-collapse:collapse;font-size:12px}
th{text-align:left;font-size:10.5px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--tx3);padding:8px 12px;border-bottom:var(--media)}
td{padding:8px 12px;border-top:var(--suave);color:var(--tx2);vertical-align:middle}
td.correo{color:#fff}
select{background:var(--b1);color:var(--tx);border:var(--media);border-radius:0;height:28px;padding:0 6px;font:12px var(--sans)}
.mini{all:unset;cursor:pointer;height:28px;padding:0 10px;border:var(--media);color:var(--tx);font:500 12px var(--sans);display:inline-flex;align-items:center}
.mini:hover{background:rgb(255 255 255/.08)}
form.fila{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:0}
.tabla{overflow-x:auto}
@media (max-width:640px){.fila-botones{grid-template-columns:1fr}.barra .der .ocultable{display:none}}
`;

function marco(o: { titulo: string; barraDerecha?: string; cuerpo: string }): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<link rel="icon" href="/favicon.ico" sizes="32x32 48x48"><link rel="icon" href="/icon.svg" type="image/svg+xml"><title>${esc(o.titulo)} · Argos</title><style>${ESTILO}</style></head>
<body><header class="barra">${BANDERA}<span class="marca">Argos</span><span class="der">${o.barraDerecha ?? ""}</span></header>
<main>${o.cuerpo}</main></body></html>`;
}

function caja(o: { rotulo: string; titulo: string; cuerpo: string; pie?: string; ancha?: boolean }): string {
  return `<section class="caja${o.ancha ? " ancha" : ""}"><div class="cabeza"><div class="icono">${BANDERA}</div>
<div class="titulos"><p class="rotulo">${esc(o.rotulo)}</p><h1>${esc(o.titulo)}</h1></div></div>
<div class="cuerpo">${o.cuerpo}</div>${o.pie ? `<div class="pie">${o.pie}</div>` : ""}</section>`;
}

const PIE = "Acceso solo para personal autorizado. Cada decisión queda registrada con la cuenta que la tomó.";

export const respuestaHtml = (html: string, status = 200, headers?: HeadersInit) => {
  const h = new Headers(headers);
  h.set("content-type", "text/html; charset=utf-8");
  h.set("cache-control", "no-store");
  h.set("x-frame-options", "DENY");
  h.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self' https://accounts.google.com; frame-ancestors 'none'");
  h.set("referrer-policy", "no-referrer");
  return new Response(html, { status, headers: h });
};

/** Entrar: un botón que lleva a Google. `error` se muestra arriba. */
export function paginaEntrar(o: { accion: string; error?: string | null }): string {
  return marco({
    titulo: "Entrar",
    barraDerecha: `<span class="ocultable">Coordinación de seguridad · Región Metropolitana</span>`,
    cuerpo: caja({
      rotulo: "Plataforma de coordinación",
      titulo: "Entrar a Argos",
      cuerpo: `${o.error ? `<div class="aviso error">${esc(o.error)}</div>` : ""}
<p>Carabineros, PDI y las centrales municipales trabajando como una sola. Entra con tu cuenta de Google.</p>
<a class="boton" href="${esc(o.accion)}">${G}Entrar con Google</a>`,
      pie: PIE,
    }),
  });
}

/** La cuenta existe pero un admin todavía no la habilita. */
export function paginaPendiente(o: { correo: string; salir: string }): string {
  return marco({
    titulo: "Cuenta pendiente",
    barraDerecha: `<a href="${esc(o.salir)}">Salir</a>`,
    cuerpo: caja({
      rotulo: "Acceso",
      titulo: "Tu cuenta está pendiente",
      cuerpo: `<div class="aviso">Un administrador tiene que habilitarla antes de que puedas usar Argos.</div>
<div><div class="dato"><span>Cuenta</span><span>${esc(o.correo)}</span></div>
<div class="dato"><span>Estado</span><span class="estado no">Deshabilitada</span></div></div>
<a class="boton sec" href="${esc(o.salir)}">Entrar con otra cuenta</a>`,
      pie: "Avisa a quien administra Argos en tu central para que te habilite.",
    }),
  });
}

export function paginaError(o: { mensaje: string; volver?: string }): string {
  return marco({
    titulo: "No se pudo entrar",
    cuerpo: caja({
      rotulo: "Acceso",
      titulo: "No se pudo entrar",
      cuerpo: `<div class="aviso error">${esc(o.mensaje)}</div>${o.volver ? `<a class="boton sec" href="${esc(o.volver)}">Volver a intentar</a>` : ""}`,
    }),
  });
}

/** Conectar un cliente MCP (Claude, ChatGPT): consentimiento y, al aceptar, login con Google. */
export function paginaConectar(o: { cliente: string; dominio?: string; destino: string; local: boolean; handle: string }): string {
  return marco({
    titulo: "Conectar",
    cuerpo: caja({
      rotulo: "Conector MCP",
      titulo: `Conectar ${o.cliente} con Argos`,
      cuerpo: `<p><b style="color:#fff;font-weight:500">${esc(o.cliente)}</b> pide usar Argos con tu cuenta: leer datos y decidir propuestas a tu nombre.</p>
<div>${o.dominio ? `<div class="dato"><span>Cliente verificado</span><span>${esc(o.dominio)}</span></div>` : ""}
<div class="dato"><span>Devuelve el acceso a</span><span>${esc(o.destino)}</span></div></div>
${o.local ? `<div class="aviso">El acceso vuelve a un programa de este computador. Continúa solo si lo abriste tú.</div>` : ""}
<form method="post" action="/authorize" class="fila-botones">
<input type="hidden" name="handle" value="${esc(o.handle)}">
<button class="boton sec" name="decision" value="no">Cancelar</button>
<button class="boton" name="decision" value="si">${G}Entrar con Google</button></form>`,
      pie: PIE,
    }),
  });
}

/** Administración de cuentas: habilitar, rol y central. Formularios POST a `accion`. */
export function paginaAdmin(o: { yo: string; usuarios: Usuario[]; accion: string; volver: string; salir: string; aviso?: string | null }): string {
  const opciones = (valores: [string, string][], actual: string) =>
    valores.map(([v, t]) => `<option value="${esc(v)}"${v === actual ? " selected" : ""}>${esc(t)}</option>`).join("");
  const fecha = (t: string | null) => (t ? esc(t.slice(0, 16).replace("T", " ")) : "—");
  const filas = o.usuarios
    .map((u) => {
      const yo = u.correo === o.yo;
      return `<tr><td class="correo">${esc(u.correo)}${u.nombre ? `<br><span style="color:var(--tx3)">${esc(u.nombre)}</span>` : ""}</td>
<td><span class="estado ${u.habilitado ? "si" : "no"}">${u.habilitado ? "Habilitada" : "Pendiente"}</span></td>
<td>${fecha(u.ultimo_ingreso)}</td>
<td><form class="fila" method="post" action="${esc(o.accion)}"><input type="hidden" name="correo" value="${esc(u.correo)}">
<select name="rol" aria-label="Rol"${yo ? " disabled" : ""}>${opciones(ROLES.map((r) => [r, r === "admin" ? "Admin" : "Operador"]), u.rol)}</select>
<select name="central" aria-label="Central">${opciones([["", "Sin central"], ...Object.entries(CENTRALES)], u.central ?? "")}</select>
<select name="habilitado" aria-label="Estado"${yo ? " disabled" : ""}>${opciones([["1", "Habilitada"], ["0", "Deshabilitada"]], u.habilitado ? "1" : "0")}</select>
<button class="mini">Guardar</button></form></td></tr>`;
    })
    .join("");
  return marco({
    titulo: "Usuarios",
    barraDerecha: `<a href="${esc(o.volver)}">Volver a la plataforma</a><span class="ocultable">${esc(o.yo)}</span><a href="${esc(o.salir)}">Salir</a>`,
    cuerpo: caja({
      ancha: true,
      rotulo: "Administración",
      titulo: (() => {
        const n = o.usuarios.filter((u) => !u.habilitado).length;
        return n ? `Usuarios · ${n} ${n === 1 ? "pendiente" : "pendientes"}` : "Usuarios";
      })(),
      cuerpo: `${o.aviso ? `<div class="aviso">${esc(o.aviso)}</div>` : ""}
<p>Cada persona entra con Google y queda pendiente. Habilítala y asígnale su central: decide solo por esa central.</p>
<div class="tabla"><table><thead><tr><th>Cuenta</th><th>Estado</th><th>Último ingreso (UTC)</th><th>Rol · central · estado</th></tr></thead>
<tbody>${filas || `<tr><td colspan="4">Todavía no entra nadie.</td></tr>`}</tbody></table></div>`,
      pie: "Los correos de ADMIN_CORREOS (secreto de GitHub) son siempre admin y no se pueden deshabilitar desde aquí.",
    }),
  });
}
