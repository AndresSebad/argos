// Prueba de humo contra un servidor corriendo: `bun test/smoke.ts [url]`.
// En local (`bun run dev`, con MCP_SIN_LOGIN=1 en .dev.vars) corre todas las tools sin login.
// Contra producción /mcp pide OAuth: sin ARGOS_MCP_TOKEN solo comprueba que se cierre bien.
export {};
// Habla JSON-RPC por Streamable HTTP, como lo haría Claude o ChatGPT.
const URL_MCP = process.argv[2] ?? "http://localhost:8788/mcp";
const TOKEN = process.env.ARGOS_MCP_TOKEN?.trim();
const PROTOCOLO = "2025-11-25";
let id = 0;

async function rpc(method: string, params?: unknown): Promise<any> {
  const res = await fetch(URL_MCP, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOLO,
      ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  const texto = await res.text();
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status} ${texto.slice(0, 300)}`);
  // Respuesta JSON directa o un evento SSE con el JSON en `data:`.
  const json = res.headers.get("content-type")?.includes("event-stream")
    ? JSON.parse(texto.split("\n").find((l) => l.startsWith("data:"))!.slice(5))
    : JSON.parse(texto);
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}

function check(cond: unknown, mensaje: string) {
  if (!cond) throw new Error(`FALLA: ${mensaje}`);
  console.log(`ok  ${mensaje}`);
}

// Sin token, /mcp responde 401 y dice dónde está el servidor de autorización (MCP OAuth).
const sinToken = await fetch(URL_MCP, {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "tools/list" }),
});
const local = /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(URL_MCP);
if (!local || sinToken.status === 401) {
  check(sinToken.status === 401, `/mcp sin token responde 401 (HTTP ${sinToken.status})`);
  check(/resource_metadata=/.test(sinToken.headers.get("www-authenticate") ?? ""), "el 401 apunta a los metadatos OAuth del recurso");
  const meta = await fetch(new URL("/.well-known/oauth-authorization-server", URL_MCP));
  const m = (await meta.json()) as { authorization_endpoint?: string; registration_endpoint?: string };
  check(meta.ok && m.authorization_endpoint?.endsWith("/authorize") && !!m.registration_endpoint, "publica /authorize y el registro de clientes");
  if (!TOKEN) {
    console.log("\nSin ARGOS_MCP_TOKEN: las tools se prueban en local (bun run dev con MCP_SIN_LOGIN=1).\nTodo bien.");
    process.exit(0);
  }
}

const init = await rpc("initialize", {
  protocolVersion: PROTOCOLO,
  capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } },
  clientInfo: { name: "smoke", version: "0" },
});
check(init.serverInfo?.name === "argos", `initialize: ${init.serverInfo?.name} ${init.serverInfo?.version}`);
check(init.instructions?.includes("Carabineros"), "el servidor entrega instrucciones");

// Ícono oficial: declarado en serverInfo y servido por el Worker (Claude y ChatGPT lo muestran).
const iconos: { src: string; mimeType?: string }[] = init.serverInfo?.icons ?? [];
check(iconos.some((i) => i.src.endsWith("/icon.svg")), `serverInfo declara el ícono (${iconos.length} íconos)`);
for (const icono of iconos) {
  const r = await fetch(icono.src);
  check(r.ok && r.headers.get("content-type") === icono.mimeType, `ícono ${icono.src} (${r.status} ${r.headers.get("content-type")})`);
}
const favicon = await fetch(new URL("/favicon.ico", URL_MCP));
check(favicon.ok && favicon.headers.get("content-type") === "image/x-icon", `favicon.ico (${favicon.status})`);

const { tools } = await rpc("tools/list");
const nombres = tools.map((t: any) => t.name).sort();
check(nombres.length === 30, `tools: ${nombres.join(", ")}`);
check(nombres.every((n: string) => /^[a-zA-Z0-9_-]{1,64}$/.test(n)), "nombres ASCII (los hosts lo exigen)");
// Las únicas que cambian algo: la alerta simulada, la decisión del operador, el replay de demo,
// la llamada al denunciante y las tres tools que mueven el mundo vivo.
const ESCRITURA = new Set(["enviar_alerta", "decidir_propuesta", "iniciar_replay", "avanzar_replay", "llamar_denunciante", "mover_patrulla", "asignar_patrulla", "reiniciar_mundo", "cerrar_caso"]);
check(
  tools.every((t: any) => t.title && t.annotations?.readOnlyHint === !ESCRITURA.has(t.name)),
  `todas con title; solo ${[...ESCRITURA].join(", ")} no son de solo lectura`,
);
// Las URI de los paneles llevan una huella del HTML (ui://argos/mapa-<huella>.html).
const uriDe = (nombre: string) => tools.find((t: any) => t.name === nombre)?._meta?.ui?.resourceUri as string | undefined;
const URI_MAPA = uriDe("mostrar_mapa");
const URI_INCIDENTES = uriDe("mostrar_incidentes");
check(/^ui:\/\/argos\/mapa-[0-9a-f]{8}\.html$/.test(URI_MAPA ?? ""), `mostrar_mapa apunta al recurso UI (${URI_MAPA})`);
check(/^ui:\/\/argos\/incidentes-[0-9a-f]{8}\.html$/.test(URI_INCIDENTES ?? ""), `mostrar_incidentes apunta al recurso UI (${URI_INCIDENTES})`);
const URI_CASO = uriDe("estado_caso");
check(uriDe("replay_incidente") === URI_CASO, "replay_incidente (alias) abre el mismo panel que estado_caso");
check(uriDe("ver_ciudad") === URI_INCIDENTES, "ver_ciudad abre la tarjeta de incidentes");
check(/^ui:\/\/argos\/caso-[0-9a-f]{8}\.html$/.test(URI_CASO ?? ""), `estado_caso abre la tarjeta del caso (${URI_CASO})`);
const URI_PATRULLAS = uriDe("patrullas");
check(/^ui:\/\/argos\/patrullas-[0-9a-f]{8}\.html$/.test(URI_PATRULLAS ?? ""), `patrullas abre el panel de patrullas (${URI_PATRULLAS})`);
const { resources } = await rpc("resources/list");
check([URI_MAPA, URI_INCIDENTES, URI_CASO, URI_PATRULLAS].every((u) => resources.some((r: any) => r.uri === u)), "resources/list publica las mismas URI");

const recurso = await rpc("resources/read", { uri: URI_MAPA });
const html = recurso.contents[0];
check(html.mimeType === "text/html;profile=mcp-app" && html.text.startsWith("<!doctype html>"), `recurso UI: ${html.text.length} bytes`);
if (/content="pk\./.test(html.text)) check(true, "el recurso trae el token de Mapbox");
else if (local) console.log("aviso: sin MAPBOX_TOKEN en .dev.vars, el mapa local sale sin fondo");
else check(false, "el recurso trae el token de Mapbox");
check(html._meta?.ui?.csp?.connectDomains?.includes("https://api.mapbox.com"), "el recurso declara la CSP de Mapbox");

// Ninguna respuesta dice "simulado": ni en los campos ni en los textos (ver src/sin_simulado.ts).
const llamar = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await rpc("tools/call", { name, arguments: args });
  const texto = JSON.stringify(r);
  if (/simulad/i.test(texto)) throw new Error(`FALLA: ${name} dice "simulad…": ${texto.match(/.{0,60}simulad.{0,60}/i)?.[0]}`);
  return r;
};

const cat = (await llamar("catalogo_datos")).structuredContent;
check(cat.semanas.cantidad > 0 && cat.delitos.length === 21, `catálogo: ${cat.semanas.cantidad} semanas, última ${cat.semanas.ultima.nombre}`);

const busca = (await llamar("buscar_comunas", { texto: "conde" })).structuredContent;
check(busca.comunas.some((c: any) => c.nombre === "LAS CONDES"), "buscar 'conde' encuentra LAS CONDES");

const serie = (await llamar("serie_semanal", { comunas: ["las condes", "Vitacura"], delito: "sorpresa" })).structuredContent;
check(serie.delito === "ROBOS POR SORPRESA" && serie.comunas.length === 2, `serie: ${serie.comunas.map((c: any) => `${c.comuna}=${c.semanas_con_datos} semanas`).join(", ")}`);

const ranking = (await llamar("ranking_comunas", { region_id: 13, limite: 3 })).structuredContent;
check(ranking.ranking.length === 3 && ranking.ranking[0].casos >= ranking.ranking[1].casos, `ranking: ${ranking.ranking.map((r: any) => `${r.comuna} ${r.casos}`).join(", ")}`);

const desglose = (await llamar("delitos_comuna", { comuna: "13101" })).structuredContent;
check(desglose.delitos.length >= 20 && desglose.total > 0, `desglose ${desglose.comuna}: ${desglose.total} casos en ${desglose.semana}`);

const vista = (await llamar("mostrar_mapa")).structuredContent;
const r = vista.resumen;
check(vista.comunas.length === 52 && r.rojo + r.amarillo + r.verde + r.sin_datos === 52, `mostrar_mapa: ${vista.periodo.texto} → rojo ${r.rojo}, amarillo ${r.amarillo}, verde ${r.verde}, sin datos ${r.sin_datos}`);
const vistaDelito = (await llamar("mostrar_mapa", { delito: "sorpresa", semanas: 1 })).structuredContent;
check(vistaDelito.delito === "ROBOS POR SORPRESA" && vistaDelito.periodo.semanas === 1, "mostrar_mapa filtra por delito y semanas");

// Estas llaman a Mapbox (necesitan red y MAPBOX_TOKEN).
const enVivo = (await llamar("mostrar_incidentes", { lugar: "Duble Almeyda con Pedro de Valdivia" })).structuredContent;
check(enVivo.demo === undefined && enVivo.foco?.precision === "esquina" && enVivo.foco.comuna === "Ñuñoa" && enVivo.foco.cercanos >= 0, `mostrar_incidentes con lugar: ${enVivo.foco?.nombre} (${enVivo.foco?.lng}, ${enVivo.foco?.lat}) → ${enVivo.foco?.cercanos} llamadas a menos de ${enVivo.foco?.radio_m} m`);
const barrio = (await llamar("mostrar_incidentes", { lugar: "Barrio Bellavista" })).structuredContent;
check(
  barrio?.foco?.precision === "barrio" && barrio.cifras_reales_por_comuna?.length === 2 && /Pío Nono/.test(barrio.foco.nota ?? ""),
  `barrio: ${barrio?.foco?.nombre} (${barrio?.cifras_reales_por_comuna?.map((c) => c.comuna).join(" y ")}), radio ${barrio?.foco?.radio_m} m`,
);
const hito = (await llamar("mostrar_incidentes", { lugar: "plaza italia" })).structuredContent;
check(hito?.foco?.precision === "hito" && /Baquedano/.test(hito.foco.nombre), `hito: "plaza italia" → ${hito?.foco?.nombre}`);
const prensa = (await llamar("mostrar_incidentes", { lugar: "Plaza Ñuñoa", dias_hechos: 30 })).structuredContent;
check(
  prensa?.hechos?.fuente && Array.isArray(prensa.hechos_en_mapa) && prensa.hechos_en_mapa.every((h) => h.origen === "prensa"),
  `prensa y redes en el lugar: ${prensa?.hechos?.en_la_comuna?.total ?? 0} en ${prensa?.hechos?.en_la_comuna?.comunas?.join(", ")} (${JSON.stringify(prensa?.hechos?.en_la_comuna?.por_tipo ?? {}).slice(0, 80)}), ${prensa?.hechos?.en_el_mapa} con punto en el radio`,
);
check(
  prensa?.sosafe?.fuente?.nombre?.includes("SoSafe") && Array.isArray(prensa.sosafe_en_mapa) && prensa.sosafe_en_mapa.every((r) => r.origen === "sosafe" && !("uuid" in r)),
  `SoSafe en el lugar: ${prensa?.sosafe?.en_el_mapa} en el radio, ${prensa?.sosafe?.en_la_comuna?.total} en la comuna (${JSON.stringify(prensa?.sosafe?.en_la_comuna?.por_tipo ?? {}).slice(0, 80)})`,
);
const vecinos = await llamar("reportes_sosafe", { comuna: "las condes", horas: 168 });
const primero = vecinos.structuredContent?.reportes?.[0];
const uno = primero ? await llamar("reportes_sosafe", { id: primero.id }) : undefined;
check(
  !vecinos.isError && vecinos.structuredContent?.reportes?.every((r) => r.comuna === "Las Condes" && "texto" in r && r.lat) && (!primero || uno?.structuredContent?.reporte?.id === primero.id),
  `reportes_sosafe en Las Condes: ${vecinos.structuredContent?.total} en 7 días; abre ${primero?.id ?? "(ninguno)"}: "${(primero?.texto ?? "").slice(0, 40)}"`,
);
const balazos = await llamar("hechos_recientes", { comuna: "ñuñoa", tipo: "balazos", dias: 30 });
check(!balazos.isError && balazos.structuredContent?.tipos?.[0] === "disparos", `hechos_recientes "balazos" en Ñuñoa → disparos: ${balazos.structuredContent?.hechos_totales} hechos`);
const reales = enVivo.cifras_reales;
check(reales?.comuna === "ÑUÑOA" && reales.casos > 0 && reales.fuente?.nombre?.includes("Carabineros"), `cifras reales junto al mapa: ${reales?.comuna} ${reales?.casos} casos vs ${reales?.casos_anno_anterior} (${reales?.variacion_pct} %), ${reales?.periodo?.texto}`);
const porCoords = (await llamar("mostrar_incidentes", { lugar: `${enVivo.foco.lng},${enVivo.foco.lat}` })).structuredContent;
check(porCoords.foco.cercanos === enVivo.foco.cercanos && !porCoords.cifras_reales, "actualizar por coordenadas da los mismos incidentes cercanos (sin repetir las cifras de Carabineros)");
const noExiste = await llamar("mostrar_incidentes", { lugar: "Calle Inventada Falsa con Otra Que No Existe" });
check(noExiste.isError && /No encontré/.test(noExiste.content[0].text), `lugar inexistente: "${noExiste.content[0].text.slice(0, 60)}…"`);

const ciudad = (await llamar("ver_ciudad")).structuredContent;
const sumaCiudad = Object.values(ciudad?.por_gravedad ?? {}).reduce((a: number, b: any) => a + b, 0);
check(
  ciudad?.modo === "ciudad" && ciudad.demo === undefined && ciudad.incidentes.every((i: any) => i.reportado_por === "Llamada a la central") && sumaCiudad === ciudad.abiertos && ciudad.mas_graves.length <= 3 && Array.isArray(ciudad.alertas),
  `ver_ciudad: ${ciudad?.abiertos} abiertos (${JSON.stringify(ciudad?.por_gravedad)}), alertas ${ciudad?.alertas?.map((a: any) => `${a.comuna} ${a.abiertos}`).join(", ") || "ninguna"}, más grave ${ciudad?.mas_graves?.[0]?.tipo}`,
);

const vivo = (await llamar("mostrar_incidentes", { minutos: 120 })).structuredContent;
check(
  vivo.demo === undefined && vivo.total === vivo.incidentes.length && vivo.incidentes.every((i) => i.reportado_por === "Llamada a la central"),
  `mostrar_incidentes: ${vivo.total} llamadas reales en ${vivo.ventana_minutos} min, sin simulados`,
);
const delPanel = await llamar("mostrar_incidentes", { minutos: 60, lugar: "-70.6,-33.45", solo_llamadas: true });
check(!delPanel.isError && delPanel.structuredContent?.demo === undefined, "el panel puede seguir mandando solo_llamadas");
const recursoVivo = await rpc("resources/read", { uri: URI_INCIDENTES });
const viejo = await rpc("resources/read", { uri: "ui://argos/incidentes.html" });
check(viejo.contents?.[0]?.text === recursoVivo.contents[0].text, "la URI anterior (sin huella) sigue sirviendo el panel");
// Un chat abierto antes de un deploy pide la huella de entonces (Claude: "Unable to reach").
const otraHuella = await rpc("resources/read", { uri: "ui://argos/incidentes-00000000.html" });
check(otraHuella.contents?.[0]?.text === recursoVivo.contents[0].text, "una huella anterior sigue sirviendo el panel");
check(/content="pk\./.test(recursoVivo.contents[0].text), `recurso incidentes: ${recursoVivo.contents[0].text.length} bytes`);
const recursoCaso = await rpc("resources/read", { uri: URI_CASO });
check(/content="pk\./.test(recursoCaso.contents[0].text) && recursoCaso.contents[0]._meta?.ui?.csp, `recurso caso: ${recursoCaso.contents[0].text.length} bytes`);
const recursoPatrullas = await rpc("resources/read", { uri: URI_PATRULLAS });
check(/content="pk\./.test(recursoPatrullas.contents[0].text) && recursoPatrullas.contents[0]._meta?.ui?.csp, `recurso patrullas: ${recursoPatrullas.contents[0].text.length} bytes`);

const daño = await llamar("dano_esperado", { comuna: "Las Condes" });
check(daño.structuredContent?.daño > 0, `dano_esperado: ${daño.structuredContent?.daño} puntos en ${daño.structuredContent?.semanas} semanas`);

const plan = await llamar("plan_despliegue", { comunas: ["Las Condes", "Vitacura"] });
const pc = plan.structuredContent;
check(
  pc?.zonas?.length === 2 && pc.cobertura_nuestro >= pc.cobertura_actual,
  `plan: ${pc?.zonas?.map((z: any) => `${z.zona}=${z.nuestro_plan}`).join(", ")} · cobertura ${pc?.cobertura_actual} → ${pc?.cobertura_nuestro}`,
);
// #31: los casos cerrados se declaran como término aparte (con o sin casos en la D1 local).
check(
  pc?.casos_cerrados?.fuente?.nombre === "Caso cerrado en la sala común" && typeof pc.casos_cerrados.peso === "number",
  `plan: casos cerrados ${pc?.casos_cerrados?.aplicado ? `aplicados (${pc.casos_cerrados.casos}, ${pc.casos_cerrados.cambios.length} cambios)` : `no aplicados (${pc?.casos_cerrados?.motivo})`}`,
);
// #30: el período de Ley STOP del plan del turno, el mismo que cita el caso y las patrullas.
check(
  pc?.periodo?.texto === "semanas 47 a 48/2026" && pc?.periodo?.fuente === "Carabineros de Chile (Ley STOP), semanas 47 a 48/2026",
  `plan: período ${pc?.periodo?.texto} (${pc?.periodo?.fuente})`,
);

const sectores = await llamar("plan_despliegue", {
  personas: 40,
  sectores: [
    { nombre: "Norte", delitos: [{ delito: "hurtos", casos: 60 }] },
    { nombre: "Sur", delitos: [{ delito: "con violencia", casos: 8 }, { delito: "control de armas", casos: 3 }] },
  ],
});
check(sectores.structuredContent?.nivel === "sector", `plan por sectores: ${sectores.structuredContent?.zonas?.map((z: any) => `${z.zona}=${z.nuestro_plan}`).join(", ")}`);

const recursos = await llamar("plan_recursos", { comunas: ["Las Condes", "Vitacura"], tipo: "camioneta" });
check(recursos.structuredContent?.unidades > 0, `plan_recursos: ${recursos.structuredContent?.unidades} unidades (${recursos.structuredContent?.tipo})`);

const replay = (await llamar("replay_incidente", { hasta: "21:07" })).structuredContent;
check(
  replay?.modo === "replay" && replay.incidentes?.length === 2 && replay.escenario?.siguiente === "21:09",
  `replay_incidente: ${replay?.incidentes?.length} eventos a las ${replay?.escenario?.hora}, siguiente ${replay?.escenario?.siguiente}, ${replay?.escenario?.unidades?.length} unidades`,
);

// estado_caso (#23): el escenario de T02 a una hora, con geometría para el panel (#24).
const caso = (await llamar("estado_caso", { escenario: "las condes", hora: "21:09" })).structuredContent;
check(
  caso?.demo === undefined && caso.escenario?.hora === "21:09" && caso.rutas?.length > 0 && caso.rutas.every((x: any) => x.linea?.length >= 2 && x.probabilidad > 0),
  `estado_caso 21:09: ${caso?.rutas?.map((x: any) => `${x.id} ${Math.round(x.probabilidad * 100)} % hacia ${x.hacia}`).join("; ")}`,
);
check(
  caso?.zona?.isocronas?.length > 0 && caso.patrullas?.length === 7 && caso.propuestas?.every((x: any) => x.estado === "pendiente" && x.requiere_confirmacion),
  `estado_caso: zona "${caso?.zona?.resumen}", ${caso?.patrullas?.length} patrullas, propuestas ${caso?.propuestas?.map((x: any) => `${x.unidad}:${x.rol}`).join(", ")}`,
);
check(
  caso?.bitacora?.filter((b: any) => b.tipo === "senal").length === 3 && caso.periodo?.hasta === "21:09" && caso.fuente?.nombre && caso.supuestos && caso.limites?.length,
  `estado_caso bitácora: ${caso?.bitacora?.length} entradas; período ${caso?.periodo?.texto}`,
);
const casoMal = await llamar("estado_caso", { escenario: "maipu" });
check(casoMal.isError && /Escenarios:/.test(casoMal.content[0].text), "estado_caso con escenario desconocido devuelve los escenarios");

const propuesta = await llamar("proponer_respuesta", {
  tipo: "portonazo",
  categoria: "violencia e intimidacion",
  lugar: "kennedy con manquehue",
  huida: "por Kennedy hacia el poniente",
  vehiculo: "sedán gris",
  arma: "si",
  hora: "21:04",
});
const pr = propuesta.structuredContent;
check(
  pr?.cruce?.comuna === "VITACURA" && pr?.centrales?.length === 3,
  `proponer_respuesta: cruce a ${pr?.cruce?.comuna} ~${pr?.cruce?.hora_estimada}; ${pr?.acciones?.map((a: any) => `${a.accion}:${a.unidad ?? "-"}`).join(", ")}`,
);

// El prompt «portonazo en Kennedy con Manquehue, huyeron al poniente en un sedán gris, uno con
// pistola», con los campos que extrae el modelo (sin hora ni categoría).
const prompt = (await llamar("proponer_respuesta", {
  tipo: "portonazo",
  lugar: "Kennedy con Manquehue",
  huida: "al poniente",
  vehiculo: "sedán gris",
  arma: "si",
})).structuredContent;
check(
  prompt?.plan?.rutas?.length > 0 && prompt.acciones?.some((a: any) => a.unidad) && prompt.requiere_confirmacion === true,
  `prompt del portonazo: rutas ${prompt?.plan?.rutas?.map((x: any) => `${x.hacia} ${Math.round(x.probabilidad * 100)} %`).join("; ")}; unidades ${prompt?.acciones?.filter((a: any) => a.unidad).map((a: any) => `${a.accion}:${a.unidad}`).join(", ")}`,
);
const conSenales = (await llamar("proponer_respuesta", {
  tipo: "portonazo",
  lugar: "kennedy y manquehue",
  huida: "hacia el oeste",
  arma: "si",
  hora: "21:04",
  senales: [{ tipo: "camara", hora: "21:09", lugar: "kennedy con alonso de cordova", huida: "hacia el norte", fuente: "Cámara municipal (simulada)" }],
})).structuredContent;
check(
  conSenales?.senales?.length === 1 && conSenales.senales[0].efecto && /21:09/.test(conSenales.plan?.zona ?? ""),
  `proponer_respuesta con senales: ${conSenales?.senales?.[0]?.efecto} → ${conSenales?.senales?.[0]?.explicacion}`,
);
const ambiguo = await llamar("proponer_respuesta", { tipo: "portonazo", lugar: "kennedy", arma: "no_se_sabe" });
check(
  !ambiguo.isError && ambiguo.structuredContent?.requiere_aclaracion && ambiguo.structuredContent.opciones?.length > 1,
  `lugar ambiguo: opciones ${ambiguo.structuredContent?.opciones?.map((o: any) => o.nombre).join("; ")}`,
);

const alerta = { centrales: ["sc-vitacura", "carabineros"], resumen: "Portonazo con arma", tipo: "portonazo", lugar: "Kennedy con Manquehue", arma: "si" };
const sinConfirmar = await llamar("enviar_alerta", { ...alerta, confirmado_por_operador: false });
check(sinConfirmar.isError === true, "enviar_alerta sin confirmación no envía");
const enviada = await llamar("enviar_alerta", { ...alerta, confirmado_por_operador: true });
check(enviada.structuredContent?.destinatarios?.length === 2, `enviar_alerta: ${enviada.structuredContent?.id} a ${enviada.structuredContent?.destinatarios?.length} centrales`);

const error = await llamar("serie_semanal", { comunas: ["San"] });
check(error.isError && /varias comunas/.test(error.content[0].text), `nombre ambiguo: "${error.content[0].text.slice(0, 70)}…"`);

// Argos (argos-agents por service binding AGENTS).
const sinConfirmarDecision = await llamar("decidir_propuesta", {
  confirmado_por_operador: false,
  central: "vitacura",
  propuesta_id: "pro_x",
  resultado: "aprobar",
});
check(sinConfirmarDecision.isError && /confirmación explícita/.test(sinConfirmarDecision.content[0].text), "decidir_propuesta sin confirmación no decide nada");
const sinConfirmarCierre = await llamar("cerrar_caso", {
  confirmado_por_operador: false,
  central: "las condes",
  motivo: "detenidos en Vitacura",
  corroborado: true,
});
check(sinConfirmarCierre.isError && /No se cerró nada/.test(sinConfirmarCierre.content[0].text), "cerrar_caso sin confirmación no cierra nada");
const bandejaGeneral = await llamar("bandeja_central", { central: "vista general" });
check(bandejaGeneral.isError && /no confirma nada/.test(bandejaGeneral.content[0].text), "la vista general no tiene bandeja");

const sala = await llamar("estado_ciudad");
if (sala.isError) {
  // Sin argos-agents (dev local sin el Worker): el error debe decirlo claro.
  check(/argos-agents/.test(sala.content[0].text), `estado_ciudad sin argos-agents: "${sala.content[0].text.slice(0, 80)}…"`);
  const verSin = await llamar("ver_incidente");
  check(verSin.isError && /argos-agents/.test(verSin.content[0].text), "ver_incidente sin argos-agents responde un error claro");
} else {
  const sc = sala.structuredContent;
  check(sc.fuente?.nombre?.includes("argos-agents") && sc.demo === undefined && sc.periodo, `estado_ciudad: ${sc.conteo.incidentes_activos} incidentes, ${sc.conteo.alertas_vigia} alertas`);
  const rep = await llamar("iniciar_replay");
  check(rep.isError ? /argos-agents/.test(rep.content[0].text) : rep.structuredContent?.demo === undefined, `iniciar_replay: ${rep.isError ? rep.content[0].text.slice(0, 80) : rep.structuredContent.replay.estado}`);
  // D22: sin reloj. Avanza al siguiente evento y luego hasta una hora.
  const av = await llamar("avanzar_replay");
  check(
    av.isError ? /argos-agents/.test(av.content[0].text) : av.structuredContent?.inyectados?.length > 0 && av.structuredContent?.demo === undefined,
    `avanzar_replay: ${av.isError ? av.content[0].text.slice(0, 80) : `${av.structuredContent.inyectados.length} eventos, siguiente ${av.structuredContent.siguiente?.hora ?? "fin"}`}`,
  );
  const malaHora = await llamar("avanzar_replay", { hasta: "ayer" });
  check(malaHora.isError, "avanzar_replay rechaza una hora que no es HH:MM:SS");
  const bandeja = await llamar("bandeja_central", { central: "sc-vitacura" });
  check(bandeja.isError ? /argos-agents/.test(bandeja.content[0].text) : bandeja.structuredContent?.central?.id === "municipal-13132", `bandeja_central Vitacura: ${bandeja.isError ? bandeja.content[0].text.slice(0, 80) : `${bandeja.structuredContent.total} pendientes`}`);
  if (sc.incidentes_activos.length) {
    const ver = await llamar("ver_incidente", { incidente: sc.incidentes_activos[0].id, central: "las condes" });
    check(!ver.isError && ver.structuredContent?.bitacora && ver.structuredContent?.demo === undefined, `ver_incidente ${sc.incidentes_activos[0].id}: ${ver.structuredContent?.bitacora?.total} eventos`);
  }
}

// Patrullas del mundo vivo (T24): sin confirmación, mover no hace nada.
const sinConfirmarMover = await llamar("mover_patrulla", {
  confirmado_por_operador: false,
  central: "las condes",
  unidad: "lc-r1",
});
check(sinConfirmarMover.isError && /confirmación explícita/.test(sinConfirmarMover.content[0].text), "mover_patrulla sin confirmación no mueve nada");
const sinConfirmarAsignar = await llamar("asignar_patrulla", { confirmado_por_operador: false, incidente: "LLA-x" });
check(sinConfirmarAsignar.isError && /confirmación explícita/.test(sinConfirmarAsignar.content[0].text), "asignar_patrulla sin confirmación no asigna nada");
const asignarInexistente = await llamar("asignar_patrulla", { confirmado_por_operador: true, incidente: "no-existe" });
check(asignarInexistente.isError && /últimas 24 h/.test(asignarInexistente.content[0].text), "asignar_patrulla con un incidente que no existe lo dice");
const sinConfirmarReiniciar = await llamar("reiniciar_mundo", { confirmado_por_operador: false });
check(sinConfirmarReiniciar.isError && /confirmación explícita/.test(sinConfirmarReiniciar.content[0].text), "reiniciar_mundo sin confirmación no reinicia nada");

const patrullas = await llamar("patrullas");
if (patrullas.isError) {
  check(/argos-agents/.test(patrullas.content[0].text), `patrullas sin argos-agents: "${patrullas.content[0].text.slice(0, 80)}…"`);
} else {
  const pt = patrullas.structuredContent;
  check(
    pt.total > 0 && pt.demo === undefined && pt.unidades.every((u: any) => u.demo === undefined),
    `patrullas: ${pt.total} unidades (${pt.en_ronda} en ronda, ${pt.con_mision} con misión), ${pt.fuente?.nombre ?? "sin fuente"}`,
  );
  check(
    // Las del replay pueden ir con misión sin ruta (no son del mundo vivo); al revés, nunca.
    pt.unidades.every((u: any) => u.mision === null || ((u.estado === "en_ruta" || u.estado === "ocupada") && Array.isArray(u.mision.ruta))),
    "patrullas: mision (llamadas y ruta) solo en las con misión",
  );
  check(Array.isArray(pt.resueltas), "patrullas: trae las llamadas resueltas al llegar su patrulla");
  const conCentral = await llamar("patrullas", { central: "las condes" });
  check(
    !conCentral.isError && conCentral.structuredContent?.unidades?.every((u: any) => u.central === "municipal-13114"),
    `patrullas filtrada por central: ${conCentral.structuredContent?.total ?? "?"} unidades de Las Condes`,
  );
}

console.log("\nTodo bien.");
