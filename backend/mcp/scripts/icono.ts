// Genera src/icono.ts desde icono/argos.svg: el ícono oficial de Argos en SVG, PNG (192 y 512)
// y favicon.ico (32 y 48). El Worker lo sirve en /icon.svg, /icon-*.png y /favicon.ico, y el
// servidor MCP lo declara en serverInfo.icons.
//
// Uso: bun run icono  (necesita macOS: rasteriza con `sips`).
import { $ } from "bun";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const raiz = join(import.meta.dir, "..");
const svgRuta = join(raiz, "icono/argos.svg");
const tmp = await mkdtemp(join(tmpdir(), "argos-icono-"));

async function png(lado: number): Promise<Uint8Array> {
  const salida = join(tmp, `argos-${lado}.png`);
  await $`sips -s format png -z ${lado} ${lado} ${svgRuta} --out ${salida}`.quiet();
  return new Uint8Array(await Bun.file(salida).arrayBuffer());
}

/** Empaqueta PNGs en un .ico con entradas PNG (las aceptan los navegadores y Windows Vista+). */
function ico(pngs: Uint8Array[]): Uint8Array {
  const cabecera = 6 + 16 * pngs.length;
  const buf = new Uint8Array(cabecera + pngs.reduce((s, p) => s + p.length, 0));
  const dv = new DataView(buf.buffer);
  dv.setUint16(2, 1, true); // tipo: ícono
  dv.setUint16(4, pngs.length, true);
  let offset = cabecera;
  pngs.forEach((p, i) => {
    const lado = new DataView(p.buffer, p.byteOffset).getUint32(16); // ancho en la cabecera IHDR
    const e = 6 + 16 * i;
    buf[e] = buf[e + 1] = lado >= 256 ? 0 : lado;
    dv.setUint16(e + 4, 1, true); // planos
    dv.setUint16(e + 6, 32, true); // bits por pixel
    dv.setUint32(e + 8, p.length, true);
    dv.setUint32(e + 12, offset, true);
    buf.set(p, offset);
    offset += p.length;
  });
  return buf;
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const svg = (await Bun.file(svgRuta).text()).trim();
const [p192, p512, p32, p48] = await Promise.all([png(192), png(512), png(32), png(48)]);

await Bun.write(
  join(raiz, "src/icono.ts"),
  `// GENERADO por scripts/icono.ts desde icono/argos.svg. No editar a mano: bun run icono.
// Ícono oficial de Argos.

export const ICONO_SVG = ${JSON.stringify(svg)};

export const ICONO_PNG_192 = ${JSON.stringify(b64(p192))};

export const ICONO_PNG_512 = ${JSON.stringify(b64(p512))};

export const FAVICON_ICO = ${JSON.stringify(b64(ico([p32, p48])))};
`,
);
console.log("src/icono.ts generado");
