// Mapbox GL configurado para correr dentro de los iframes de Claude y ChatGPT.
//
// Mapbox dibuja con un Web Worker que crea desde una URL blob:. Los hosts de MCP Apps arman la
// CSP del iframe y algunos no permiten workers blob: (sin `worker-src blob:` ni `blob:` en
// script-src), así que el worker no arranca y el mapa queda en blanco. Si pasa eso, corremos el
// mismo código del worker en la página, con un `self` falso que conversa por mensajes.
// Probar con `bun run host` y ?csp=estricta&worker=no.
import mapboxgl from "mapbox-gl";

type Oyente = (e: { data: unknown }) => void;

/** Entrega un mensaje como lo haría un worker real: después, y copiado (structured clone). */
function entregar(oyentes: Set<Oyente>, data: unknown, transfer?: unknown) {
  // Mapbox pasa la lista de transferibles como arreglo o como { transfer }.
  const lista = (Array.isArray(transfer) ? transfer : ((transfer as { transfer?: unknown[] })?.transfer ?? [])) as Transferable[];
  let copia: unknown;
  try {
    copia = structuredClone(data, { transfer: [...new Set(lista)] });
  } catch {
    copia = structuredClone(data);
  }
  setTimeout(() => {
    for (const o of oyentes) o({ data: copia });
  }, 0);
}

let fuente: Promise<string> | null = null;
let contador = 0;

/** Un "worker" que corre en la página. Cumple la interfaz que usa Mapbox (postMessage + listeners). */
class WorkerEnPagina {
  private oyentes = new Set<Oyente>();
  private alWorker = new Set<Oyente>();
  private pendientes: [unknown, Transferable[] | undefined][] = [];
  private listo = false;
  onmessage: Oyente | null = null;

  constructor() {
    const id = `__mbw${contador++}`;
    const yo = this;
    const alWorker = this.alWorker;
    // Lo que el código del worker ve como `self`.
    class AlcanceWorker {}
    const propio: Record<string | symbol, unknown> = {
      postMessage: (data: unknown, transfer?: Transferable[]) => {
        const lista = new Set(yo.oyentes);
        if (yo.onmessage) lista.add(yo.onmessage);
        entregar(lista, data, transfer);
      },
      addEventListener: (tipo: string, f: Oyente) => tipo === "message" && alWorker.add(f),
      removeEventListener: (tipo: string, f: Oyente) => tipo === "message" && alWorker.delete(f),
      importScripts: () => {
        throw new Error("importScripts no está disponible en el worker en página");
      },
      close: () => alWorker.clear(),
    };
    const ventana = window as unknown as Record<string | symbol, unknown>;
    const falso: Record<string | symbol, unknown> = new Proxy(propio, {
      get: (t, k) => {
        if (k in t) return t[k];
        if (k === "onmessage") return undefined;
        const v = ventana[k];
        return typeof v === "function" && !/^[A-Z]/.test(String(k)) ? (v as Function).bind(window) : v;
      },
      set: (t, k, v) => {
        if (k === "onmessage") {
          if (typeof v === "function") alWorker.add(v as Oyente);
        } else t[k] = v;
        return true;
      },
      has: (t, k) => k in t || k in window,
      getPrototypeOf: () => AlcanceWorker.prototype,
    });
    ventana[id] = { self: falso, WorkerGlobalScope: AlcanceWorker };

    const codigoWorker = (window as unknown as { __mapboxWorker?: Blob }).__mapboxWorker;
    fuente ??= codigoWorker ? codigoWorker.text() : Promise.reject(new Error("Mapbox no generó su worker"));
    void fuente.then((codigo) => {
      // Un <script> en línea (lo permite 'unsafe-inline'); eval/new Function no, por la CSP.
      // `window`/`document` quedan indefinidos como en un worker real.
      const script = document.createElement("script");
      script.textContent =
        `(function(self, WorkerGlobalScope, globalThis, importScripts, postMessage, addEventListener, removeEventListener, window, document){\n` +
        `${codigo}\n})(${id}.self, ${id}.WorkerGlobalScope, ${id}.self, ${id}.self.importScripts, ${id}.self.postMessage, ${id}.self.addEventListener, ${id}.self.removeEventListener, undefined, undefined);`;
      document.head.appendChild(script);
      script.remove();
      delete ventana[id];
      this.listo = true;
      for (const [data, transfer] of this.pendientes) entregar(this.alWorker, data, transfer);
      this.pendientes = [];
    });
  }

  postMessage(data: unknown, transfer?: Transferable[]) {
    if (!this.listo) this.pendientes.push([data, transfer]);
    else entregar(this.alWorker, data, transfer);
  }
  addEventListener(tipo: string, f: Oyente) {
    if (tipo === "message") this.oyentes.add(f);
  }
  removeEventListener(tipo: string, f: Oyente) {
    this.oyentes.delete(f);
  }
  terminate() {
    this.alWorker.clear();
    this.oyentes.clear();
  }
}

/**
 * ¿El host deja crear workers blob:? La violación de CSP no lanza al construir el Worker: llega
 * como evento `error`. Probamos con un worker mínimo que responde.
 */
function workersPermitidos(): Promise<boolean> {
  return new Promise((resolver) => {
    let url = "";
    try {
      url = URL.createObjectURL(new Blob(["postMessage(1)"], { type: "application/javascript" }));
      const w = new Worker(url);
      const fin = (ok: boolean) => {
        clearTimeout(reloj);
        w.terminate();
        URL.revokeObjectURL(url);
        resolver(ok);
      };
      const reloj = setTimeout(() => fin(false), 1500);
      w.onmessage = () => fin(true);
      w.onerror = () => fin(false);
    } catch {
      resolver(false);
    }
  });
}

let preparado: Promise<typeof mapboxgl> | null = null;

/** Mapbox GL listo para usar en este host. Llamar (y esperar) antes de crear un mapa. */
export function prepararMapbox(): Promise<typeof mapboxgl> {
  preparado ??= workersPermitidos().then((ok) => {
    if (!ok) {
      console.info("mapbox: el host no permite workers blob:, se dibuja sin worker");
      mapboxgl.workerClass = WorkerEnPagina as unknown as typeof mapboxgl.workerClass;
      mapboxgl.workerCount = 1;
    }
    return mapboxgl;
  });
  return preparado;
}

export default mapboxgl;
