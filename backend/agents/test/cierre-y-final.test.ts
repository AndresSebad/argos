import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { IncidenteAgent } from "../src/agentes/incidente";
import { MundoAgent } from "../src/agentes/mundo";
import { CONFIG } from "../src/config";
import type { EventoCualquiera, Expediente, Unidad } from "../src/contrato";
import type { Env } from "../src/env";
import { crearEvento, type DatosEventoCualquiera } from "../src/eventos";
import { aplicarEvento, EXPEDIENTE_VACIO } from "../src/incidente/reducir";
import { manejarFetch } from "../src/rutas";
import { incidente as incidenteStub } from "../src/stubs";
import { decision, INC, INICIO, incidente, propuesta, T } from "./ayudas-mundo";

vi.mock("agents", () => ({ Agent: class {}, callable: () => () => undefined }));
vi.mock("agents/workflows", () => ({ AgentWorkflow: class {} }));
vi.mock("../src/stubs", () => ({
  central: vi.fn(), incidente: vi.fn(async () => ({ agregarHallazgo: vi.fn() })), orquestador: vi.fn(), especialista: vi.fn(),
}));

afterEach(() => vi.useRealTimers());

it("el cierre HTTP de un caso sin centrales sumadas exige confirmación del operador", async () => {
  const estado: Expediente = {
    ...EXPEDIENTE_VACIO,
    incidente: incidente({ tipo: "otro", comuna_actual: null, centrales: [] }),
  };
  const eventos: EventoCualquiera[] = [];
  const agente: IncidenteAgent = Object.assign(Object.create(IncidenteAgent.prototype), {
    name: INC,
    state: estado,
    env: { MODO: "replay" },
    anotar(datos: DatosEventoCualquiera) {
      const evento = crearEvento(datos, this.state.ultimo_seq + 1) as EventoCualquiera;
      eventos.push(evento);
      this.state = aplicarEvento(this.state, evento);
      return evento;
    },
    notificarOrquestador: vi.fn(),
  });
  const stub = { cerrar: agente.cerrar.bind(agente) };
  vi.mocked(incidenteStub).mockResolvedValueOnce(stub as Awaited<ReturnType<typeof incidenteStub>>);

  const cerrar = (confirmado: boolean) => manejarFetch(new Request(`https://agents.test/api/incidentes/${INC}/cerrar`, {
    method: "POST",
    body: JSON.stringify({ central: "carabineros", operador: "op-1", motivo: "falsa alarma", corroborado: false, confirmado_por_operador: confirmado }),
  }), {} as Env, {} as ExecutionContext);

  expect((await cerrar(false)).status).toBe(400);
  expect(agente.state.incidente?.estado).toBe("abierto");
  expect(eventos).toEqual([]);

  const respuesta = await cerrar(true);
  const cuerpo = await respuesta.json();
  expect(respuesta.status, JSON.stringify(cuerpo)).toBe(200);
  expect(cuerpo).toMatchObject({ estado: "cerrado", centrales: [] });
  expect(eventos).toMatchObject([{ tipo: "incidente.cerrado", actor: { central: "carabineros", tipo: "humano" } }]);
});

it("cerrar un segundo antes del vencimiento cancela la propuesta sin mover la unidad", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(T + 14_000);
  const pendiente = propuesta("lc-r1", { estado: "pendiente", autonomia: "veto", vence_en: new Date(T + 15_000).toISOString() });
  const confirmada = propuesta("lc-r2");
  const estado: Expediente = { ...EXPEDIENTE_VACIO, incidente: incidente(), propuestas: [pendiente, confirmada] };
  const despacharMovil = vi.fn();
  const recibirPropuesta = vi.fn();
  const agente = Object.assign(Object.create(IncidenteAgent.prototype), {
    name: INC,
    state: estado,
    anotar(datos: DatosEventoCualquiera) {
      const e = crearEvento(datos, this.state.ultimo_seq + 1) as EventoCualquiera;
      this.state = aplicarEvento(this.state, e);
      return e;
    },
    notificarOrquestador: vi.fn(),
    llamarCentral: async (_id: string, llamar: (c: { despacharMovil: typeof despacharMovil; recibirPropuesta: typeof recibirPropuesta }) => Promise<unknown>) =>
      llamar({ despacharMovil, recibirPropuesta }),
  }) as IncidenteAgent;

  const cierre = await agente.cerrar({ central: pendiente.central, operador: "op-1", motivo: "resuelto", corroborado: false, t: new Date().toISOString() });
  await vi.advanceTimersByTimeAsync(1000);
  await agente.cerrarVentana({ propuesta_id: pendiente.id });
  await agente.ejecutarAutomatico(pendiente);

  expect(agente.state.decisiones).toEqual([]);
  expect(despacharMovil).not.toHaveBeenCalled();
  expect(agente.state.propuestas.map((p) => p.estado)).toEqual(["vencida", "confirmada"]);
  expect(recibirPropuesta).toHaveBeenCalledWith({ ...pendiente, estado: "vencida" });

  // Un expediente guardado antes del arreglo puede seguir teniendo una propuesta pendiente.
  Object.assign(agente, { state: { ...estado, incidente: cierre } });
  await agente.cerrarVentana({ propuesta_id: pendiente.id });
  await agente.ejecutarAutomatico(pendiente);
  expect(agente.state.decisiones).toEqual([]);
  expect(despacharMovil).not.toHaveBeenCalled();

  Object.assign(agente, { state: estado });
  await agente.cerrarVentana({ propuesta_id: pendiente.id });
  expect(despacharMovil).toHaveBeenCalledExactlyOnceWith(pendiente.unidad, {
    lat: pendiente.destino.lat, lon: pendiente.destino.lon,
  }, INC, pendiente.id, true);
});

it.each(["confirmada", "cambiada"] as const)("la misión %s cuenta para captura y regreso", async (resultado) => {
  // Aquí importa qué misiones cuentan, no el azar del intento ni la unidad de contacto
  // (detencion.test.ts, eventos.test.ts y contacto.test.ts): la captura en el punto es segura.
  const antes = { detencion: CONFIG.criminal.detencion.activo, contacto: CONFIG.criminal.contacto.activo, eventos: CONFIG.criminal.eventos.activo };
  Object.assign(CONFIG.criminal.detencion, { activo: false });
  Object.assign(CONFIG.criminal.contacto, { activo: false });
  Object.assign(CONFIG.criminal.eventos, { activo: false });
  onTestFinished(() => {
    Object.assign(CONFIG.criminal.detencion, { activo: antes.detencion });
    Object.assign(CONFIG.criminal.contacto, { activo: antes.contacto });
    Object.assign(CONFIG.criminal.eventos, { activo: antes.eventos });
  });
  vi.useFakeTimers();
  vi.setSystemTime(T + 60_000);
  const unidad = resultado === "confirmada" ? "lc-r1" : "lc-r2";
  const captura = propuesta("lc-r1", { estado: resultado });
  const apoyo = propuesta("vi-r1", { rol: "seguir", estado: resultado });
  const destino = { lon: -70.570, lat: -33.4, nombre: null };
  const decidir = (p: typeof captura, alternativa: string) => ({
    ...decision(p, resultado),
    ...(resultado === "cambiada" ? {
      cambio_a: { unidad: alternativa, punto: "pi", destino, eta_unidad_s: 2, eta_auto_s: 8, margen_s: 6, eta_fuente: "matriz" as const, calculado_en: INICIO },
    } : {}),
  });
  const expediente: Expediente = {
    ...EXPEDIENTE_VACIO,
    incidente: incidente(),
    propuestas: [captura, apoyo],
    decisiones: [decidir(captura, "lc-r2"), decidir(apoyo, "vi-r2")],
  };
  const movil: Unidad = {
    id: unidad, central: captura.central, comuna: "13114", fuerza: "seguridad_municipal",
    ...destino, estado: "ocupada", actualizada_en: INICIO, simulada: true,
    mision: { fase: "atencion", incidente_id: INC, destino, ruta: [], llega_en: INICIO },
  };
  const registro = {
    crimen: { id: "LLA-prueba", lugar: destino },
    criminal: { huida: { linea: [[-70.571, -33.4], [-70.55, -33.4]] }, inicio_ms: T },
    incidente_id: INC, cerca: [unidad], final: null, senales: [],
  };
  const cerrarMisiones = vi.fn();
  const mundo = Object.assign(Object.create(MundoAgent.prototype), {
    ctx: { storage: { put: vi.fn(), get: vi.fn(() => [registro.crimen.id]) } },
    leer: vi.fn(() => registro), escribir: vi.fn(), agendar: vi.fn(),
    expediente: vi.fn(() => expediente), unidades: vi.fn(() => [movil]), cerrarMisiones,
  }) as MundoAgent;

  await mundo.revisarMundo();

  expect(registro.final).toMatchObject({ resultado: "atrapado", unidad, en_escena: [unidad] });
  expect(cerrarMisiones).toHaveBeenCalledWith(registro.crimen.id, INC, "atrapado", {
    en_escena: [{ unidad, central: captura.central }],
    vuelven: [{ unidad: resultado === "confirmada" ? "vi-r1" : "vi-r2", central: apoyo.central }],
    incluye_escena: false,
  }, [], new Date().toISOString());
});
