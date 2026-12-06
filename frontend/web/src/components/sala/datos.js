/*
 * Datos simulados de la sala común.
 *
 * Todo lo de este archivo es de ejemplo: incidentes, unidades, llamadas, posts, propuestas,
 * mensajes y la bitácora del caso INC-2041. Los límites comunales (DPA), las calles, las rutas
 * y las isócronas de geo/ son reales (Mapbox). Para conectar el backend, reemplaza estas
 * constantes por llamadas a /api sin cambiar su forma.
 *
 * Tiempos del caso: segundos desde las 21:00:00 (t=490 es 21:08:10, «ahora»).
 */
/* ================= Datos: ciudad ================= */
export const COL={crit:'#e76a6e',alta:'#ec9a3c',media:'#d1b44a',baja:'#738091'};
export const SEV={crit:'Crítica',alta:'Alta',media:'Media',baja:'Baja'};
export const INC=[
 {id:'INC-2041',t:'Portonazo con posible arma',c:'Ñuñoa → Providencia',g:'crit',ll:[-70.59828,-33.46461],e:'Huida en curso',cen:3,ag:6,ab:'21:03',caso:1},
 {id:'INC-2035',t:'Disparos',c:'La Pintana',g:'crit',ll:[-70.634,-33.585],e:'Carabineros en camino',cen:2,ag:3,ab:'20:58'},
 {id:'INC-2039',t:'Encerrona en autopista',c:'San Miguel',g:'alta',ll:[-70.6555,-33.493],e:'Investigando · 2 fuentes',cen:2,ag:4,ab:'21:01'},
 {id:'INC-2030',t:'Niño perdido en mall',c:'La Florida',g:'alta',ll:[-70.6097,-33.5100],e:'Búsqueda 4 de 6 sectores',cen:1,ag:2,ab:'20:49'},
 {id:'INC-2028',t:'Robo de auto',c:'Puente Alto',g:'alta',ll:[-70.576,-33.61],e:'Alerta de patente activa',cen:2,ag:4,ab:'20:55'},
 {id:'INC-2026',t:'Turbazo en local',c:'Independencia',g:'alta',ll:[-70.662,-33.416],e:'Propuesta pendiente',cen:1,ag:3,ab:'21:05'},
 {id:'INC-2037',t:'Robo de teléfono',c:'Santiago',g:'media',ll:[-70.653,-33.444],e:'Ubicación compartida',cen:1,ag:2,ab:'21:00'},
 {id:'INC-2031',t:'Motochorro',c:'Las Condes',g:'media',ll:[-70.579,-33.415],e:'Unido a 2 señales',cen:1,ag:2,ab:'20:57'},
 {id:'INC-2033',t:'Robo en local comercial',c:'Maipú',g:'media',ll:[-70.757,-33.51],e:'Espera segunda fuente',cen:1,ag:1,ab:'21:04'},
 {id:'INC-2024',t:'Robo en vivienda',c:'Peñalolén',g:'baja',ll:[-70.54,-33.485],e:'Reventa: revisión humana',cen:1,ag:1,ab:'20:31'}
];
export const SERIE={id:'S-12',n:'SUV gris · 3 portonazos en 9 días',p:.72,pts:[[-70.59828,-33.46461],[-70.548,-33.447],[-70.603,-33.497]],com:['Ñuñoa','La Reina','Macul']};
export const ALERTAS=[{c:'Santiago',ll:[-70.6555,-33.452],t:'Concentración: 3 robos en el sector Meiggs en 1 h'},{c:'Puente Alto',ll:[-70.585,-33.585],t:'Fuera de lo normal: robos de vehículo +180 % sobre lo habitual'},{c:'Estación Central',ll:[-70.695,-33.455],t:'Señal sin incidente hace 22 min: revisar'}];
export const FEED0=[['21:08','INC-2041','Señal unida: post en X, Bilbao con Tobalaba (Jev 0,88)'],['21:07','INC-2026','Propuesta a Central Independencia: IN-04 al local'],['21:07','Vigía Puente Alto','Robos de vehículo +180 % sobre lo habitual'],['21:06','INC-2041','Central Providencia sumada (no confirmado)'],['21:06','INC-2035','Aviso automático a Carabineros y SAMU'],['21:05','Vigía Santiago','3 robos en el sector Meiggs en 1 h'],['21:04','INC-2041','Coincide con la serie S-12 (0,72)'],['21:03','INC-2041','Llamada a Central Ñuñoa: portonazo en Grecia con J. P. Alessandri'],['21:02','INC-2030','Sector 4 del mall revisado: sin hallazgos'],['21:01','Ingesta','Ronda de ciudad: 412 posts nuevos, 9 pasan el filtro de Jev']];
export const FEEDQ=[['INC-2039','Segunda fuente: Transporte Informa reporta pista cerrada'],['Ingesta','Ronda de ciudad: 388 posts nuevos, 7 pasan el filtro de Jev'],['INC-2028','Lector de patentes (simulado): lectura en Av. Concha y Toro'],['INC-2031','Señal descartada: eco del mismo relato'],['Vigía Maipú','Señal sin incidente hace 18 min'],['INC-2037','El teléfono está ahora en Estación Central'],['INC-2030','Niño encontrado en sector 5: verificar al adulto']];

/* ================= Datos: caso INC-2041 ================= */
export const P={O:[-70.59828,-33.46461],BT:[-70.58476,-33.4318],TEY:[-70.59114,-33.42631],TP:[-70.6015,-33.41821],AB:[-70.60379,-33.41627]};
export const CEN={nu:{n:'Central Ñuñoa',c:'#3fc7bc',s:235,m:'Origen: recibió la llamada'},ca:{n:'Carabineros',c:'#32a467',s:260,m:'Sumado por posible arma',nc:1},pr:{n:'Central Providencia',c:'#a08cf6',s:390,m:'La ruta R1 entra a la comuna',nc:1}};
export const UN=[
 {id:'SM-03',f:'nu',ll:[-70.60621,-33.46227],est:'Patrullaje sector 2'},
 {id:'SM-07',f:'nu',ll:[-70.60493,-33.45415],est:'Patrullaje sector 3'},
 {id:'SM-11',f:'nu',ll:[-70.5855,-33.4565],est:'Patrullaje sector 5'},
 {id:'PR-02',f:'pr',ll:[-70.61244,-33.42359],est:'Punto fijo Pedro de Valdivia'},
 {id:'PR-05',f:'pr',ll:[-70.6180,-33.4300],est:'Patrullaje Manuel Montt'},
 {id:'PR-07',f:'pr',ll:[-70.6235,-33.4262],est:'Patrullaje Providencia oeste'},
 {id:'Z-4',f:'ca',ll:[-70.6150,-33.4150],est:'Patrullaje Costanera'},
 {id:'Z-2',f:'ca',ll:[-70.6200,-33.4560],est:'Patrullaje Irarrázaval'}
];
/* r/dur: ruta ideal de la unidad propuesta; altR/altDur: ruta si la central cambia a la alternativa */
export const PROP=[
 {id:'P-1',u:'SM-03',cen:'nu',rol:'Seguir a distancia',dest:'J. P. Alessandri al norte, hasta el límite',eta:'0:40',mar:null,s:330,d:360,r:'u_SM03',dur:300,mot:'Unidad más cercana a la ruta R1. Posible arma: seguir, observar y reportar. No intervenir.',evi:['Llamada 21:03','Jev arma 0,81','Matriz de tiempos']},
 {id:'P-2',u:'SM-07',cen:'nu',rol:'Cubrir sector 4',dest:'Irarrázaval con Pedro de Valdivia',eta:'—',mar:null,s:330,d:365,mot:'Mantiene la cobertura mínima del turno mientras SM-03 sigue el caso.',evi:['Plan del turno']},
 {id:'P-4',u:'PR-02',cen:'pr',rol:'Observar',dest:'Tobalaba con Eliodoro Yáñez',eta:'2:10',mar:'+0:50',s:460,d:580,r:'u_PR02',dur:150,mot:'Cubre el tramo sin unidad. Llega 50 s antes que el auto. Posible arma: solo observar y reportar.',evi:['Post X 21:06','Jev mismo hecho 0,88','Tramo sin cobertura'],alt:'PR-07',altR:'u_PR07_P4',altDur:200,altEta:'3:20',altMar:'−0:20'},
 {id:'P-3',u:'Z-4',cen:'ca',rol:'Interceptar',dest:'Tobalaba con Andrés Bello',eta:'2:40',mar:'+1:40',s:480,d:510,r:'u_Z4',dur:160,mot:'El mejor margen de todas las unidades en la salida a Costanera. Carabineros no tiene límite comunal.',evi:['Ruta R1 79 %','Matriz de tiempos','Posible arma'],alt:'Z-2',altR:'u_Z2_P3',altDur:190,altEta:'3:10',altMar:'+1:10'},
 {id:'P-5',u:'PR-05',cen:'pr',rol:'Cubrir',dest:'Providencia con Pedro de Valdivia',eta:'1:30',mar:null,s:480,d:600,r:'u_PR05',dur:90,mot:'Cubre la ruta alternativa y deja unidades en el eje principal de la comuna.',evi:['Ruta R5 7 %','Plan del turno'],alt:'PR-07',altR:'u_PR07_P5',altDur:110,altEta:'1:50',altMar:null}
];
export const AVIST=[{s:200,ver:250,k:'origen',ll:P.O,txt:'21:03 llamada · Grecia con J. P. Alessandri'},{s:400,ver:430,k:'avX',ll:P.BT,txt:'21:06 post en X · Bilbao con Tobalaba'},{s:730,ver:745,k:'avT',ll:P.TP,txt:'21:12 PR-02 en terreno · Tobalaba con Providencia'}];
export const RUTAS={v0:[['R1',.48,'v0_R1'],['R2',.31,'v0_R2'],['R3',.21,'v0_R3']],v1:[['R1',.79,'v1_R1'],['R4',.14,'v1_R4'],['R2',.07,'v1_R2']],v2:[['R1',.93,'v2_R1'],['R5',.07,'v2_R5']]};
export const SENALES=[
 {s:220,ic:'TEL',f:'Llamada · Central Ñuñoa',txt:'«Me quitaron el auto en Grecia con Alessandri. Una camioneta gris, dos tipos, uno con algo como pistola. Se fueron hacia el norte.»',conf:.9},
 {s:400,ic:'X',f:'X · post público',txt:'«Camioneta gris a toda velocidad por Bilbao llegando a Tobalaba, casi choca»',conf:.62,u:'Unida: 3 min 40 s y 2,6 km sobre R1 · vehículo coincide · Jev mismo hecho 0,88'},
 {s:525,ic:'X',f:'X · repost',txt:'«Ojo vecinos, camioneta gris arrancando por Tobalaba» (copia del post de 21:06)',conf:.2,u:'Eco de fuente: cuenta como la misma fuente'},
 {s:730,ic:'GPS',f:'Terreno · PR-02',txt:'Vehículo a la vista en Tobalaba con Providencia. Va al norte.',conf:.95}
];
export const MSJ={
 gen:[[235,'Portonazo con posible arma en Grecia con J. P. Alessandri. Central Ñuñoa a cargo. Investigando.'],[480,'Auto gris, 2 ocupantes, huye por Tobalaba al norte (79 %). Ñuñoa sigue a distancia con SM-03. Carabineros puede interceptar en Tobalaba con Andrés Bello con 1:40 de margen. El tramo Bilbao–Eliodoro Yáñez no tiene unidad: propuesto a Providencia.'],[730,'PR-02 tiene el vehículo a la vista en Tobalaba con Providencia. Z-4 está en el punto de intercepción. Ruta R1: 93 %.']],
 nu:[[235,'Abriste INC-2041: portonazo con posible arma en Grecia con J. P. Alessandri. Los especialistas ya buscan la ruta de huida. Las propuestas para tus unidades llegan aquí.'],[330,'SM-03 sigue a distancia por J. P. Alessandri al norte. No intervenir: posible arma. SM-07 cubre el sector 4.'],[480,'El auto ya salió de la comuna por Bilbao. SM-03 sigue hasta el límite. Providencia y Carabineros ven el caso completo.']],
 pr:[[390,'Un portonazo de Ñuñoa puede entrar a tu comuna por Bilbao y Tobalaba en ~3 min. No confirmado.'],[460,'Un post en Bilbao con Tobalaba confirma la ruta norte (79 %). El tramo de Tobalaba entre Bilbao y Eliodoro Yáñez no tiene unidad. Propuesta: PR-02 observa en Tobalaba con Eliodoro Yáñez. Posible arma: solo observar y reportar.']],
 ca:[[260,'Aviso: portonazo con posible arma en Ñuñoa, Grecia con J. P. Alessandri. No confirmado.'],[480,'Punto de intercepción: Tobalaba con Andrés Bello. Z-4 llega en 2:40; el auto, en 4:20. Margen +1:40.']]
};
export const AGENTES=[
 {n:'Copiloto de voz',d:'Central Ñuñoa · llamada',fin:240,pasos:[[205,'transcribir(audio)','ElevenLabs, en vivo'],[214,'extraer(transcripción)','tipo, lugar, vehículo, arma, dirección'],[218,'sugerir_pregunta()','«¿Hacia dónde se fueron?»'],[220,'emitir_señal(puerta: llamada)','SEN-88104']]},
 {n:'Orquestador',d:'Jefe de turno · Santiago',pasos:[[222,'eco_de_fuente(SEN-88104)','fuente nueva'],[226,'regla_de_union(SEN-88104)','sin incidente abierto compatible'],[230,'jev.choice(tipo)','portonazo 0,94'],[232,'jev.score(gravedad)','4 de 5'],[235,'abrir_incidente()','INC-2041 · playbook robo de auto / portonazo'],[402,'regla_de_union(SEN-88131)','tiempo ✓ distancia ✓ tipo ✓ vehículo ✓'],[404,'jev.noul(mismo hecho)','0,88 → unir'],[527,'eco_de_fuente(SEN-88140)','copia de SEN-88131 → misma fuente']]},
 {n:'Especialista Huida',d:'Rutas probables y zona de búsqueda',pasos:[[250,'isocronas(origen, 1–4 min)','4 polígonos'],[280,'predecir_rutas()','R1 48 % · R2 31 % · R3 21 %'],[420,'jev.noul(señal respalda R1)','0,91'],[430,'predecir_rutas()','R1 79 % · R4 14 % · R2 7 %'],[740,'predecir_rutas()','R1 93 %']]},
 {n:'Especialista Patente',d:'Vehículo y alertas',pasos:[[255,'busqueda_dirigida(X, "camioneta gris" OR hitos de Ñuñoa, desde 21:03)','2 posts nuevos'],[300,'lectores_patente(simulado)','sin lectura todavía'],[620,'lectores_patente(simulado)','sin lectura en Costanera']]},
 {n:'Especialista Intercepción',d:'Plan táctico',pasos:[[440,'puntos_intercepcion(R1)','2 puntos con margen positivo'],[470,'unidad.despachar(PR-02)','BLOQUEADO por el supervisor',1],[480,'proponer(Z-4, PR-02, PR-05)','3 propuestas a 2 centrales']]},
 {n:'Especialista Serie',d:'Casos parecidos',fin:300,pasos:[[270,'buscar_hechos(SUV gris, portonazo, 30 días)','5 candidatos'],[296,'jev.noul(mismo grupo)','S-12 · 0,72 · La Reina y Macul']]},
 {n:'Contradictor',d:'Busca evidencia contra el plan',pasos:[[460,'buscar_contraevidencia(R1)','post en Macul 21:06: «auto gris al sur»'],[640,'jev.noul(mismo hecho)','0,12 → otro hecho; el plan no cambia']]}
];
export const EV=[
 [220,'senal.recibida','Copiloto · Central Ñuñoa','Llamada: portonazo en Grecia con J. P. Alessandri'],
 [235,'incidente.abierto','Orquestador','INC-2041 · portonazo 0,94 · gravedad 4/5'],
 [245,'especialista.lanzado','Playbook','Huida, Patente, Intercepción, Serie y Contradictor'],
 [260,'central.sumada','Orquestador · solo','Carabineros, por posible arma (no confirmado)'],
 [262,'aviso.enviado','Orquestador · solo','Aviso a Carabineros (no confirmado)'],
 [280,'prediccion.actualizada','Especialista Huida','R1 48 % · R2 31 % · R3 21 %'],
 [296,'serie.detectada','Especialista Serie','S-12: SUV gris, 3 casos en 9 días (0,72)'],
 [330,'propuesta.creada','Investigador','SM-03 seguir · SM-07 cubrir (Central Ñuñoa)'],
 [360,'decision.tomada','Operador · Central Ñuñoa','Confirma SM-03'],
 [365,'decision.tomada','Operador · Central Ñuñoa','Confirma SM-07'],
 [375,'limite.cruzado','Especialista Huida','Ñuñoa → Providencia (estimado)'],
 [390,'central.sumada','Orquestador · solo','Central Providencia: R1 entra a la comuna (no confirmado)'],
 [400,'senal.recibida','Ingesta','Post en X: camioneta gris por Bilbao con Tobalaba'],
 [404,'senal.unida','Orquestador','Regla de unión + Jev 0,88'],
 [430,'zona.actualizada','Especialista Huida','Zona recentrada en Bilbao con Tobalaba · R1 79 %'],
 [460,'tramo.sin_cobertura','Investigador','Tobalaba entre Bilbao y Eliodoro Yáñez → Central Providencia'],
 [470,'aprobacion.bloqueada','Supervisor','Especialista Intercepción intentó despachar PR-02'],
 [480,'plan_tactico.propuesto','Investigador','Z-4 interceptar · PR-02 observar · PR-05 cubrir'],
 [510,'decision.tomada','Operador · Carabineros','Confirma Z-4'],
 [527,'senal.unida','Orquestador','Repost: eco de fuente, no sube la confianza'],
 [580,'decision.tomada','Operador · Central Providencia','Confirma PR-02'],
 [600,'decision.tomada','Operador · Central Providencia','Confirma PR-05'],
 [640,'hallazgo.agregado','Contradictor','El post de Macul es otro hecho (0,12)'],
 [730,'senal.recibida','PR-02 · terreno','Vehículo a la vista en Tobalaba con Providencia'],
 [745,'prediccion.actualizada','Especialista Huida','R1 93 % · zona recentrada'],
 [830,'unidad.actualizada','Z-4','En posición en Tobalaba con Andrés Bello']
];
export const CAMPOS=[
 ['Tipo','Portonazo',[['Jev Choice 0,94',230]]],
 ['Gravedad','4 de 5 · crítica por arma',[['Jev Score',232]]],
 ['Vehículo','SUV gris',[['Llamada 21:03',220],['Post X 21:06',400]]],
 ['Patente','Parcial, reservada al caso',[['Llamada 21:03',220]]],
 ['Arma','Posible',[['Llamada 21:03',220],['Jev Noul 0,81',232]]],
 ['Ocupantes','2',[['Llamada 21:03',220]]],
 ['Huida','Norte por J. P. Alessandri',[['Llamada 21:03',220]],430,'Bilbao y Tobalaba al norte, a Costanera',[['Post X 21:06',400],['Jev 0,91',420]]],
 ['Serie','S-12 · La Reina, Macul',[['Jev Noul 0,72',296]]]
];
