// Una ronda de la ingesta, de punta a punta. Dueño: ingesta.
// Diseño: docs/architecture/orquestador.md, flujo 2.
//
// La lógica no conoce Workflows: recibe los `Puertos` (hack-api, D1, Jev, Queue) y un `Paso`
// que en el workflow es step.do() y en las pruebas corre la función tal cual. Cada efecto
// (llamar, leer D1, Jev, guardar, encolar) va dentro de un paso: si el workflow se reintenta,
// los pasos hechos devuelven su resultado guardado y no se repiten.

import type { RespuestaBusquedaSocial, SalidaFuente, SolicitudBusquedaSocial } from "../clientes/hackapi";
import { CONFIG } from "../config";
import type { ClasificacionJev, CodigoComuna, OrigenRespuesta, ResultadoIngesta, Senal } from "../contrato";
import type { Reconocedor } from "../perfiles/reconocer";
import type { PerfilZona } from "../perfiles/tipos";
import { esHechoDelictual } from "./clasificar";
import { claveItem } from "./claves";
import { consultasDeRonda, type Consulta, type PedidoRonda } from "./consultas";
import type { FilaVista } from "./d1";
import { hastaSiguiente, pedirOtraPagina } from "./paginas";
import { armarSenal } from "./senal";

export interface ConOrigen<T> {
  valor: T;
  origen: OrigenRespuesta;
}

/** Lo que la ronda necesita del mundo. En el workflow salen de src/ingesta/puertos.ts. */
export interface Puertos {
  buscarX(solicitud: SolicitudBusquedaSocial): Promise<ConOrigen<RespuestaBusquedaSocial>>;
  buscarFuente(fuente: "fiscalia" | "transporte", entrada: { since?: string | null; limit?: number }): Promise<ConOrigen<SalidaFuente[]>>;
  /** Devuelve las claves que ya están en urls_vistas. */
  vistas(claves: string[]): Promise<string[]>;
  clasificar(item: SalidaFuente, t: string): Promise<ClasificacionJev>;
  guardar(senales: Senal[], vistas: FilaVista[], t: string): Promise<void>;
  encolar(senales: Senal[]): Promise<void>;
}

/** Corre `fn` como un paso durable con ese nombre. El resultado debe ser serializable. */
export type Paso = <T>(nombre: string, fn: () => Promise<T>) => Promise<T>;

/** Paso sin durabilidad: para pruebas y scripts. */
export const pasoDirecto: Paso = (_nombre, fn) => fn();

export interface ContextoRonda {
  /** Hora de la ronda (ISO). */
  t: string;
  perfiles: readonly PerfilZona[];
  reconocedor: Reconocedor;
}

/** Un ítem nuevo con su clave y de qué consulta vino. */
export interface ItemNuevo {
  item: SalidaFuente;
  clave: string;
  consulta: string;
  comuna: CodigoComuna | null;
  oficial: boolean;
}

interface PaginaLeida {
  nuevos: ItemNuevo[];
  recibidos: number;
  origen: OrigenRespuesta;
  hasta: string | null;
}

/** Ítems que Jev clasifica en un mismo paso. */
export const ITEMS_POR_PASO_JEV = CONFIG.ingesta.items_por_paso_jev;

export async function correrRonda(pedido: PedidoRonda, ctx: ContextoRonda, puertos: Puertos, paso: Paso): Promise<ResultadoIngesta> {
  const consultas = consultasDeRonda(pedido, ctx.perfiles, ctx.t);
  const origenes: OrigenRespuesta[] = [];
  let llamadas = 0;
  let items = 0;
  const nuevos: ItemNuevo[] = [];
  const claves = new Set<string>();

  // 1 y 2. Llamar a hack-api y descartar lo visto, página por página.
  for (const consulta of consultas) {
    let hasta: string | null = null;
    for (let pagina = 1; ; pagina++) {
      const leida: PaginaLeida = await paso(`buscar:${consulta.id}:p${pagina}`, () => leerPagina(consulta, hasta, puertos));
      llamadas += 1;
      items += leida.recibidos;
      origenes.push(leida.origen);
      // Dos consultas de la misma ronda pueden traer el mismo post.
      const propios = leida.nuevos.filter((n) => !claves.has(n.clave));
      for (const n of propios) claves.add(n.clave);
      nuevos.push(...propios);
      if (consulta.tipo !== "x" || !leida.hasta) break;
      if (!pedirOtraPagina(pagina, leida.recibidos, leida.nuevos.length)) break;
      hasta = leida.hasta;
    }
  }

  // 3. Jev filtra lo nuevo, en lotes.
  const clasificaciones: ClasificacionJev[] = [];
  for (let i = 0; i < nuevos.length; i += ITEMS_POR_PASO_JEV) {
    const lote = nuevos.slice(i, i + ITEMS_POR_PASO_JEV);
    const r = await paso(`jev:${i / ITEMS_POR_PASO_JEV + 1}`, () =>
      Promise.all(lote.map((n) => puertos.clasificar(n.item, ctx.t))),
    );
    clasificaciones.push(...r);
  }

  // 4. Comuna con los perfiles de zona y armado de la Señal (puro y determinista).
  const oficiales = new Set(ctx.perfiles.flatMap((p) => p.cuentas.map((c) => c.usuario.toLowerCase())));
  const senales: Senal[] = [];
  const vistas: FilaVista[] = [];
  for (const [k, n] of nuevos.entries()) {
    const clasificacion = clasificaciones[k];
    let senalId: string | null = null;
    if (clasificacion && esHechoDelictual(clasificacion)) {
      const reconocimiento = ctx.reconocedor.reconocer(`${n.item.title}. ${n.item.content} ${n.item.address ?? ""}`, {
        lat: n.item.latitude,
        lon: n.item.longitude,
        comuna_fuente: n.item.commune,
      });
      // Una cuenta oficial habla de su comuna: si el texto no decide, decide la cuenta.
      if (!reconocimiento.comuna && n.oficial && n.comuna) {
        const posibles = reconocimiento.comunas_posibles;
        if (!posibles.length || posibles.includes(n.comuna)) {
          reconocimiento.comuna = n.comuna;
          reconocimiento.comunas_posibles = [];
        }
      }
      const senal = await armarSenal({ item: n.item, clave: n.clave, clasificacion, reconocimiento, t: ctx.t, oficial: n.oficial, oficiales });
      senales.push(senal);
      senalId = senal.id;
    }
    vistas.push({ clave: n.clave, fuente: n.item.source, senal_id: senalId });
  }

  // 5. Guardar en D1 y poner en la Queue con puerta "monitoreo".
  if (vistas.length) await paso("guardar", () => puertos.guardar(senales, vistas, ctx.t).then(() => true));
  if (senales.length) await paso("encolar", () => puertos.encolar(senales).then(() => senales.length));

  return {
    ronda: pedido.ronda,
    llamadas,
    items,
    nuevos: nuevos.length,
    senales: senales.map((s) => s.id),
    origen: origenGeneral(origenes),
  };
}

/** Una página de una consulta: llama, calcula claves y deja solo lo no visto. */
export async function leerPagina(consulta: Consulta, hasta: string | null, puertos: Puertos): Promise<PaginaLeida> {
  let lista: SalidaFuente[];
  let origen: OrigenRespuesta;
  if (consulta.tipo === "x") {
    const solicitud = hasta ? { ...consulta.solicitud, until: hasta } : consulta.solicitud;
    const r = await puertos.buscarX(solicitud);
    lista = r.valor.results ?? [];
    origen = r.origen;
  } else {
    const r = await puertos.buscarFuente(consulta.fuente, consulta.entrada);
    lista = r.valor ?? [];
    origen = r.origen;
  }
  const conClave = await Promise.all(lista.map(async (item) => ({ item, clave: await claveItem(item) })));
  const vistas = new Set(conClave.length ? await puertos.vistas(conClave.map((c) => c.clave)) : []);
  const vistasEnPagina = new Set<string>();
  const nuevos: ItemNuevo[] = [];
  for (const c of conClave) {
    if (vistas.has(c.clave) || vistasEnPagina.has(c.clave)) continue;
    vistasEnPagina.add(c.clave);
    nuevos.push({
      item: c.item,
      clave: c.clave,
      consulta: consulta.id,
      comuna: consulta.tipo === "x" ? consulta.comuna : null,
      oficial: consulta.tipo === "x" ? consulta.oficial : false,
    });
  }
  return { nuevos, recibidos: lista.length, origen, hasta: consulta.tipo === "x" ? hastaSiguiente(lista) : null };
}

/** "red" si algo vino de la red; si no, "cache" si algo vino de la caché; si no, "fallback". */
export function origenGeneral(origenes: readonly OrigenRespuesta[]): OrigenRespuesta {
  if (origenes.includes("red")) return "red";
  if (origenes.includes("cache")) return "cache";
  return "fallback";
}
