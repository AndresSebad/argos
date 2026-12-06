/*
 * Motor de la sala común (mock).
 *
 * Next monta el marco HTML (marco.js) y este motor maneja el DOM, el mapa de Mapbox y la
 * línea de tiempo. El estado del caso se deriva del instante t y de las decisiones (S.dec).
 * Los datos vienen de datos.js (simulados) y de geo/ (reales).
 *
 * Parámetros de URL para demos: ?t=560&aud=pr&rt=vin&ct=pend&dr=ag&dec=P-4:alt:500#caso
 */
/* eslint-disable */
import mapboxgl from "mapbox-gl";
import comunas from "./geo/comunas-gs.json";
import casoGeo from "./geo/caso-geo.json";
import {AGENTES,ALERTAS,AVIST,CAMPOS,CEN,COL,EV,FEED0,FEEDQ,INC,MSJ,P,PROP,RUTAS,SENALES,SERIE,SEV,UN} from "./datos";

/** Inicia la sala sobre el marco ya montado. Devuelve la función que la desmonta. */
export function iniciarSala({token}){
let vivo=true;const limpiar=[];
const intervalo=(f,ms)=>{const id=setInterval(f,ms);limpiar.push(()=>clearInterval(id))};
const escuchar=(el,ev,f)=>{el.addEventListener(ev,f);limpiar.push(()=>el.removeEventListener(ev,f))};
const $=id=>document.getElementById(id);
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const H=s=>`21:${String(Math.floor(s/60)).padStart(2,'0')}:${String(Math.floor(s%60)).padStart(2,'0')}`;
const HM=s=>H(s).slice(0,5);
let seed=7;const rnd=()=>(seed=seed*16807%2147483647)/2147483647;
const secs=m=>{if(!m)return 1e9;const s=m.startsWith('−')||m.startsWith('-')?-1:1,[a,b]=m.replace(/^[+−-]/,'').split(':');return s*(+a*60+ +b)};
let feed=FEED0.map(f=>({h:f[0],o:f[1],t:f[2]}));
/* ================= Estado ================= */
const S={w:'ciudad',t:490,play:false,vel:4,aud:'gen',rt:'aip',ct:'inc',dr:'capas',dec:{},sel:'INC-2041',d3:true,agAb:{},
 capas:{inc:1,uni:1,heat:1,coro:1,ser:1,alert:1,zona:1,rutas:1,urut:1,int:1,av:1,tramo:1}};
const T_AHORA=490;
/* decisión vigente en el instante t: la del operador (S.dec) o la del guion (p.d) */
const decision=(p,t=S.t)=>{const u=S.dec[p.id];if(u)return t>=u.s?u:null;if(t>=p.d)return{r:'ok',s:p.d};return null};
const pendientes=()=>PROP.filter(p=>T_AHORA>=p.s&&!decision(p,T_AHORA));
/* qué hace una unidad en el instante t, derivado de propuestas y decisiones */
function asignacion(uid,t=S.t){for(const p of PROP){if(t<p.s)continue;const d=decision(p,t);if(d&&d.r==='no')continue;const alt=!!(d&&d.u);if((alt?d.u:p.u)!==uid)continue;return{p,d,alt,r:alt?p.altR:p.r,dur:alt?p.altDur:p.dur}}return null}
/* ¿qué unidad ve el auto a las 21:12? Solo si la central confirmó P-4 a tiempo */
function obs(){const p=PROP.find(x=>x.id==='P-4'),d=decision(p,T1);return d&&d.r==='ok'&&d.s<=700?(d.u||p.u):null}
function enPosicion(){const p=PROP.find(x=>x.id==='P-3'),d=decision(p,T1);if(!d||d.r!=='ok')return null;return{u:d.u||p.u,s:d.s+(d.u?p.altDur:p.dur)}}
function eventos(){
 const L=EV.filter(e=>e[1]!=='decision.tomada'&&e[1]!=='unidad.actualizada'&&e[0]!==730);
 PROP.forEach(p=>{const d=S.dec[p.id]||{r:'ok',s:p.d};L.push([d.s,'decision.tomada','Operador · '+CEN[p.cen].n,d.r==='no'?`Rechaza ${p.u}`:d.u?`Cambia ${p.u} por ${d.u}`:`Confirma ${p.u}`])});
 const z=enPosicion();if(z)L.push([z.s,'unidad.actualizada',z.u,'En posición en Tobalaba con Andrés Bello']);
 const o=obs();L.push([730,'senal.recibida',o?o+' · terreno':'Ingesta',o?'Vehículo a la vista en Tobalaba con Providencia':'Post en X: camioneta gris por Tobalaba con Providencia']);
 return L.sort((a,b)=>a[0]-b[0])}
function senales(){const o=obs();return SENALES.map(s=>s.s!==730?s:o?{...s,f:'Terreno · '+o}:{s:730,ic:'X',f:'X · post público',txt:'«Pasó una camioneta gris rajada por Tobalaba con Providencia, al norte»',conf:.6,u:'Unida: sobre R1 · vehículo coincide · Jev mismo hecho 0,84'})}
function msj(aud){const L=MSJ[aud]||[];if(aud!=='gen')return L;const o=obs(),z=enPosicion();const zt=!z?'Nadie cubre la salida a Costanera.':z.s<=730?`${z.u} está en el punto de intercepción.`:`${z.u} va al punto de intercepción.`;return L.map(m=>m[0]!==730?m:[730,`${o?o+' tiene el vehículo a la vista':'Un post en X ubica el vehículo'} en Tobalaba con Providencia. ${zt} Ruta R1: 93 %.`])}
const avTxt=()=>{const o=obs();return `21:12 ${o?o+' en terreno':'post en X'} · Tobalaba con Providencia`};
const EVID=()=>[['Llamada 21:03',220],['Ruta R1',280],['Post X 21:06',400],['Matriz de tiempos',440],[obs()?'Terreno 21:12':'Post X 21:12',730]];
let GEO=null,COM=null,map=null,mapOK=false;

/* ================= Utilidades geo ================= */
const R2=Math.PI/180;
const dist=(a,b)=>{const x=(b[0]-a[0])*Math.cos((a[1]+b[1])/2*R2),y=b[1]-a[1];return Math.hypot(x,y)*111320};
function along(c,f){if(!c||!c.length)return null;let L=0;const seg=[];for(let i=1;i<c.length;i++){const l=dist(c[i-1],c[i]);seg.push(l);L+=l}let d=Math.max(0,Math.min(1,f))*L;for(let i=0;i<seg.length;i++){if(d<=seg[i]){const g=seg[i]?d/seg[i]:0;return[c[i][0]+(c[i+1][0]-c[i][0])*g,c[i][1]+(c[i+1][1]-c[i][1])*g]}d-=seg[i]}return c[c.length-1]}
const ruta=k=>GEO&&GEO.rutas[k]?GEO.rutas[k].c:[];
const FC=f=>({type:'FeatureCollection',features:f});
const LN=(c,p)=>({type:'Feature',properties:p||{},geometry:{type:'LineString',coordinates:c}});

/* ================= Derivados del caso ================= */
function rutasEn(t){if(t<280)return[];const v=t>=745?'v2':t>=430?'v1':'v0';return RUTAS[v].map(([id,p,k])=>({id,p,c:ruta(k)}))}
function avistEn(t){return AVIST.filter(a=>t>=a.ver).pop()}
function unitPos(u){const a=asignacion(u.id);if(!a||!a.d||!a.r)return u.ll;return along(ruta(a.r),(S.t-a.d.s)/a.dur)||u.ll}
function tramoActivo(){const p=PROP.find(x=>x.id==='P-4'),d=decision(p);return S.t>=460&&!(d&&d.r==='ok')}

/* ================= Mapa ================= */
const VISTA_CIUDAD={bounds:[[-70.80,-33.63],[-70.48,-33.34]],pitch:38,bearing:-12};
const VISTA_CASO={center:[-70.5945,-33.4385],zoom:13.95,pitch:55,bearing:-18};
const CASO_BB=[[-70.6135,-33.4660],[-70.5800,-33.4150]],CASO_BB_N=[[-70.6200,-33.4400],[-70.5760,-33.4060]];
const bbFase=t=>t>=745?CASO_BB_N:CASO_BB;let vistaBB=null;
const mkr={};
function el(cls,html){const d=document.createElement('div');d.className=cls;d.innerHTML=html||'';return d}
function initMap(){
 if(!(token||'').startsWith('pk.')){document.querySelector('.map').insertAdjacentHTML('beforeend','<div class="nomap">Falta el token de Mapbox: define NEXT_PUBLIC_MAPBOX_TOKEN en frontend/web/.env.local.</div>');return}
 mapboxgl.accessToken=token;
 map=new mapboxgl.Map({container:'map',style:'mapbox://styles/mapbox/standard',config:{basemap:{lightPreset:'night',theme:'monochrome',showPointOfInterestLabels:false,showPlaceLabels:false,showTransitLabels:false,showPedestrianRoads:false,show3dObjects:true}},bounds:VISTA_CIUDAD.bounds,fitBoundsOptions:{padding:30},pitch:VISTA_CIUDAD.pitch,bearing:VISTA_CIUDAD.bearing,antialias:true,attributionControl:false,language:'es',
  locale:{'NavigationControl.ZoomIn':'Acercar','NavigationControl.ZoomOut':'Alejar','NavigationControl.ResetBearing':'Restablecer orientación','AttributionControl.ToggleAttribution':'Ver atribución','ScrollZoomBlocker.CtrlMessage':'Usa Ctrl + rueda para acercar','ScrollZoomBlocker.CmdMessage':'Usa ⌘ + rueda para acercar'}});
 map.addControl(new mapboxgl.NavigationControl({visualizePitch:true}),'top-right');
 map.addControl(new mapboxgl.AttributionControl({compact:true}),'bottom-right');
 map.on('style.load',()=>{addLayers();mapOK=true;crearMarcadores();aplicarVista(true);render()});
 map.on('error',e=>console.warn('mapbox',e&&e.error&&e.error.message));
}
function addLayers(){
 const E={'line-emissive-strength':1};
 map.addSource('com',{type:'geojson',data:COM});
 map.addLayer({id:'com-fill',type:'fill',source:'com',slot:'bottom',paint:{'fill-color':['interpolate',['linear'],['get','sen'],5,'#18263a',40,'#1f4f8f',80,'#2d72d2',120,'#7fb2ff'],'fill-opacity':.5,'fill-emissive-strength':1}});
 map.addLayer({id:'com-line',type:'line',source:'com',slot:'middle',paint:{'line-color':'#5b6b80','line-width':1,'line-opacity':.8,...E}});
 map.addLayer({id:'com-hi',type:'line',source:'com',slot:'middle',filter:['in',['get','nombre'],['literal',['Ñuñoa','Providencia']]],paint:{'line-color':['match',['get','nombre'],'Ñuñoa','#3fc7bc','#a08cf6'],'line-width':2.5,'line-opacity':0,...E}});
 // señales (calor)
 const pts=[];seed=11;COM.features.forEach(f=>{const n=f.properties.sen,b=bbox(f);for(let i=0;i<n/2;i++){const p=[b[0]+rnd()*(b[2]-b[0]),b[1]+rnd()*(b[3]-b[1])];pts.push({type:'Feature',properties:{},geometry:{type:'Point',coordinates:p}})}});
 map.addSource('heat',{type:'geojson',data:FC(pts)});
 map.addLayer({id:'heat',type:'heatmap',source:'heat',slot:'middle',maxzoom:13,paint:{'heatmap-radius':['interpolate',['linear'],['zoom'],9,10,13,26],'heatmap-intensity':.7,'heatmap-opacity':.55,'heatmap-color':['interpolate',['linear'],['heatmap-density'],0,'rgba(0,0,0,0)',.3,'rgba(45,114,210,.5)',.6,'rgba(236,154,60,.7)',1,'rgba(231,106,110,.9)']}});
 // unidades de la ciudad
 const uc=[];seed=5;COM.features.forEach(f=>{const b=bbox(f),c=[(b[0]+b[2])/2,(b[1]+b[3])/2],n=3+Math.floor(rnd()*4);for(let i=0;i<n;i++)uc.push({type:'Feature',properties:{f:'muni'},geometry:{type:'Point',coordinates:[c[0]+(rnd()-.5)*(b[2]-b[0])*.6,c[1]+(rnd()-.5)*(b[3]-b[1])*.6]}})});
 for(let i=0;i<56;i++){const f=COM.features[Math.floor(rnd()*COM.features.length)],b=bbox(f);uc.push({type:'Feature',properties:{f:'cara'},geometry:{type:'Point',coordinates:[b[0]+(b[2]-b[0])*(.25+rnd()*.5),b[1]+(b[3]-b[1])*(.25+rnd()*.5)]}})}
 map.addSource('uc',{type:'geojson',data:FC(uc)});
 map.addLayer({id:'uc',type:'circle',source:'uc',slot:'top',paint:{'circle-radius':['interpolate',['linear'],['zoom'],9,2.2,13,5],'circle-color':['match',['get','f'],'cara','#32a467','#3fc7bc'],'circle-stroke-color':'#0b0d10','circle-stroke-width':.8,'circle-emissive-strength':1}});
 map.addSource('serie',{type:'geojson',data:FC([LN([...SERIE.pts,SERIE.pts[0]])])});
 map.addLayer({id:'serie',type:'line',source:'serie',slot:'top',paint:{'line-color':'#c5a8ff','line-width':1.6,'line-dasharray':[2,2],...E}});
 // caso
 ['zona','rutas','urut','tramo'].forEach(s=>map.addSource(s,{type:'geojson',data:FC([])}));
 map.addLayer({id:'zona-fill',type:'fill',source:'zona',slot:'middle',paint:{'fill-color':'#ec9a3c','fill-opacity':['get','o'],'fill-emissive-strength':1}});
 map.addLayer({id:'zona-line',type:'line',source:'zona',slot:'top',paint:{'line-color':'#ffb366','line-width':['get','w'],'line-opacity':['get','lo'],'line-dasharray':[2,1.5],...E}});
 map.addLayer({id:'urut',type:'line',source:'urut',slot:'top',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':['get','c'],'line-width':2.5,'line-dasharray':[1.2,1.2],'line-opacity':['get','o'],...E}});
 map.addLayer({id:'rutas-glow',type:'line',source:'rutas',slot:'top',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#e76a6e','line-width':['+',6,['*',['get','p'],16]],'line-blur':8,'line-opacity':['+',.15,['*',['get','p'],.6]],...E}});
 map.addLayer({id:'rutas',type:'line',source:'rutas',slot:'top',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#ff5a5f','line-width':['+',2.5,['*',['get','p'],8]],'line-opacity':['+',.55,['*',['get','p'],.45]],...E}});
 map.addLayer({id:'rutas-flow',type:'line',source:'rutas',slot:'top',filter:['==',['get','top'],1],layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#ffe1e2','line-width':2.2,'line-dasharray':[0,4,3],...E}});
  map.addLayer({id:'tramo',type:'line',source:'tramo',slot:'top',layout:{'line-cap':'round'},paint:{'line-color':'#ff4d55','line-width':12,'line-opacity':.55,'line-dasharray':[.6,.6],...E}});
 animarFlujo();
}
function bbox(f){let b=[180,90,-180,-90];const g=f.geometry,P2=g.type==='Polygon'?[g.coordinates]:g.coordinates;P2.forEach(p=>p[0].forEach(([x,y])=>{b[0]=Math.min(b[0],x);b[1]=Math.min(b[1],y);b[2]=Math.max(b[2],x);b[3]=Math.max(b[3],y)}));return b}
const DASH=[[0,4,3],[.5,4,2.5],[1,4,2],[1.5,4,1.5],[2,4,1],[2.5,4,.5],[3,4,0],[0,.5,3,3.5],[0,1,3,3],[0,1.5,3,2.5],[0,2,3,2],[0,2.5,3,1.5],[0,3,3,1],[0,3.5,3,.5]];
let di=0;function animarFlujo(){if(!matchMedia('(prefers-reduced-motion:reduce)').matches){intervalo(()=>{if(mapOK&&S.w==='caso'&&map.getLayer('rutas-flow')){di=(di+1)%DASH.length;map.setPaintProperty('rutas-flow','line-dasharray',DASH[di])}},70)}}

function crearMarcadores(){
 INC.forEach(i=>{const d=el(`mk-inc ${i.g==='crit'?'crit':''}`,`<i></i><span class="mk-lab">${i.id}</span>`);d.style.setProperty('--c',COL[i.g]);d.dataset.inc=i.id;d.title=`${i.id} · ${i.t} · ${i.c}`;d.onclick=e=>{e.stopPropagation();elegirInc(i.id,true)};mkr['i'+i.id]=new mapboxgl.Marker({element:d}).setLngLat(i.ll).addTo(map)});
 ALERTAS.forEach((a,k)=>{const d=el('mk-al','!');d.title=`Vigía ${a.c}: ${a.t}`;d.onclick=e=>{e.stopPropagation();abrirDrawer('vig');toast(`Vigía ${a.c} · ${a.t}`)};mkr['a'+k]=new mapboxgl.Marker({element:d,offset:[14,-14]}).setLngLat(a.ll).addTo(map)});
 mkr.serie=new mapboxgl.Marker({element:el('mk-rt','Serie S-12 · 0,72'),anchor:'left',offset:[10,0]}).setLngLat(SERIE.pts[1]).addTo(map);mkr.serie.getElement().style.borderColor='#c5a8ff';mkr.serie.getElement().style.color='#e2d4ff';
 UN.forEach(u=>{const c=CEN[u.f].c,d=el(`mk-u ${u.f==='ca'?'cara':'muni'}`,`<span class="l"></span><span class="b"></span>`);d.style.setProperty('--c',c);d.onclick=e=>{e.stopPropagation();verUnidad(u.id)};mkr['u'+u.id]=new mapboxgl.Marker({element:d,anchor:'bottom',offset:[0,7]}).setLngLat(u.ll).addTo(map)});
 [[P.TEY,'P1','Tobalaba con Eliodoro Yáñez','+0:50'],[P.AB,'P2','Tobalaba con Andrés Bello','+1:40']].forEach(([ll,id,n,m],k)=>{const d=el(`mk-ip ${k===0?'izq':''}`,`<div class="d"></div><div class="l">${id} <b>${m}</b></div>`);d.title=`Punto de intercepción ${id}: ${n} · margen ${m}`;mkr['ip'+k]=new mapboxgl.Marker({element:d}).setLngLat(ll).addTo(map)});
 AVIST.forEach((a,k)=>{mkr['av'+k]=new mapboxgl.Marker({element:el('mk-av',`<div class="d"></div><div class="l">${a.txt}</div>`)}).setLngLat(a.ll).addTo(map)});
 [['Ñuñoa',[-70.6150,-33.4590],'#3fc7bc'],['Providencia',[-70.6265,-33.4330],'#a08cf6'],['La Reina',[-70.5655,-33.449],'#8a96a6'],['Las Condes',[-70.5690,-33.4190],'#8a96a6']].forEach(([n,ll,c],k)=>{const d=el('mk-com',n);d.style.color=c;mkr['c'+k]=new mapboxgl.Marker({element:d}).setLngLat(ll).addTo(map)});
 for(let k=0;k<3;k++)mkr['rt'+k]=new mapboxgl.Marker({element:el('mk-rt',''),anchor:'bottom',offset:[0,-12]}).setLngLat(P.O).addTo(map);
 mkr.z=new mapboxgl.Marker({element:el('mk-z','')}).setLngLat(P.O).addTo(map);
 mkr.tr=new mapboxgl.Marker({element:el('mk-tr','Tramo sin cobertura'),anchor:'left',offset:[14,0]}).setLngLat(along(ruta('tramo'),.62)||P.BT).addTo(map);
}
const show=(m,v)=>{if(m)m.getElement().style.display=v?'':'none'};
function updMap(){
 if(!mapOK)return;const caso=S.w==='caso',t=S.t,C=S.capas;
 map.setLayoutProperty('heat','visibility',!caso&&C.heat?'visible':'none');
 map.setLayoutProperty('uc','visibility',!caso&&C.uni?'visible':'none');
 map.setLayoutProperty('serie','visibility',!caso&&C.ser?'visible':'none');
 map.setPaintProperty('com-fill','fill-opacity',caso?['match',['get','nombre'],'Ñuñoa',.16,'Providencia',.16,0]:C.coro?.5:0);
 map.setPaintProperty('com-fill','fill-color',caso?['match',['get','nombre'],'Ñuñoa','#3fc7bc','#a08cf6']:['interpolate',['linear'],['get','sen'],5,'#18263a',40,'#1f4f8f',80,'#2d72d2',120,'#7fb2ff']);
 map.setPaintProperty('com-hi','line-opacity',caso?.9:0);
 INC.forEach(i=>{show(mkr['i'+i.id],!caso&&C.inc);mkr['i'+i.id].getElement().classList.toggle('on',S.sel===i.id)});
 ALERTAS.forEach((a,k)=>show(mkr['a'+k],!caso&&C.alert));show(mkr.serie,!caso&&C.ser);
 for(let k=0;k<4;k++)show(mkr['c'+k],caso);
 // caso
 const av=avistEn(t);let zona=[];
 if(caso&&C.zona&&av&&t>=250&&GEO.iso[av.k]){const e=(t-av.s)/60+.25,iso=GEO.iso[av.k];[1,2,3,4].forEach(m=>{if(!iso[m])return;const on=e>=m-1;if(!on)return;const front=e<m;zona.push({type:'Feature',properties:{o:front?.12+.14*(e-(m-1)):.11,w:front?2.4:1,lo:front?.95:.4},geometry:{type:'Polygon',coordinates:[iso[m]]}})});
  show(mkr.z,false);const zp=$('zonaPill');if(zp){zp.hidden=false;zp.innerHTML=`<span style="color:#ffb366">▢</span> <b>Zona de búsqueda</b><span class="sep">·</span>${e>=4?'4 min o más':e.toFixed(1).replace('.',',')+' min'} desde ${esc((av.k==='avT'?avTxt():av.txt).slice(0,5))}<span class="sep">·</span>${av.k==='origen'?'llamada':av.k==='avX'?'post en X':obs()?'terreno':'post en X'}`}}else{show(mkr.z,false);const zp=$('zonaPill');if(zp)zp.hidden=true}
 map.getSource('zona').setData(FC(zona));
 const R=caso&&C.rutas?rutasEn(t):[];
 map.getSource('rutas').setData(FC(R.map((r,i)=>LN(r.c,{p:r.p,top:i===0?1:0}))));
 for(let k=0;k<3;k++){const r=R[k],m=mkr['rt'+k];if(r&&r.c.length&&(k===0||r.p>=.1)){m.setLngLat(r.c[r.c.length-1]);m.getElement().textContent=`${r.id} ${Math.round(r.p*100)} %`;show(m,true)}else show(m,false)}
 const ur=[];if(caso&&C.urut)PROP.forEach(p=>{if(t<p.s)return;const d=decision(p);if(d&&d.r==='no')return;const alt=!!(d&&d.u),k=alt?p.altR:p.r;if(!k)return;const u=UN.find(x=>x.id===(alt?d.u:p.u)),mine=S.aud==='gen'||S.aud===u.f;ur.push(LN(ruta(k),{c:CEN[u.f].c,o:(d?.45:.95)*(mine?1:.35)}))});
 map.getSource('urut').setData(FC(ur));
 const tr=caso&&C.tramo&&tramoActivo();map.getSource('tramo').setData(FC(tr?[LN(ruta('tramo'))]:[]));show(mkr.tr,tr);
 UN.forEach(u=>{const m=mkr['u'+u.id],e=m.getElement();show(m,caso&&C.uni);if(!caso)return;m.setLngLat(unitPos(u));const a=asignacion(u.id),rol=a?a.p.rol.split(' ')[0].toLowerCase():'';e.classList.toggle('prop',!!a&&!a.d);e.classList.toggle('idle',!a);e.style.zIndex=a?3:1;e.querySelector('.l').innerHTML=`${u.id}${rol?` <em>${rol}</em>`:''}`;e.classList.toggle('dim',!(S.aud==='gen'||S.aud===u.f))});
 [0,1].forEach(k=>show(mkr['ip'+k],caso&&C.int&&t>=440));
 const vis=AVIST.filter(a=>t>=a.s);AVIST.forEach((a,k)=>{const e=mkr['av'+k].getElement();show(mkr['av'+k],caso&&C.av&&t>=a.s);const ult=a===vis[vis.length-1];e.classList.toggle('last',ult);const tx=a.k==='avT'?avTxt():a.txt;e.querySelector('.l').textContent=ult?tx:tx.slice(0,5);e.title=tx});
}
function aplicarVista(inst){if(!mapOK)return;const o={duration:inst?0:2400,essential:true,curve:1.5};if(S.w==='caso'){const pt=S.d3?VISTA_CASO.pitch:0,c=map.cameraForBounds(vistaBB=bbFase(S.t),{padding:{top:40,bottom:20,left:10,right:10},bearing:VISTA_CASO.bearing,pitch:pt})||VISTA_CASO;map.flyTo({center:c.center,zoom:c.zoom,bearing:VISTA_CASO.bearing,pitch:pt,...o})}else{const c=map.cameraForBounds(VISTA_CIUDAD.bounds,{padding:30});map.flyTo({...c,pitch:S.d3?VISTA_CIUDAD.pitch:0,bearing:VISTA_CIUDAD.bearing,...o})}}

/* ================= Barra superior ================= */
function renderTop(){
 $('wtabs').innerHTML=`<button class="wtab" role="tab" data-w="ciudad" aria-selected="${S.w==='ciudad'}"><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#4c90f0" stroke-width="1.4"><path d="M1 12.5h12M2.5 12.5V5l3-2v9.5M5.5 12.5V7h3v5.5M8.5 12.5V4l3 1.5v7"/></svg><span>Sala de situación</span></button><button class="wtab" role="tab" data-w="caso" aria-selected="${S.w==='caso'}"><span class="dot" style="background:${COL.crit}"></span>INC-2041 · Portonazo<span class="x" data-w="ciudad" title="Cerrar el caso y volver a la ciudad">×</span></button>`;
 $('reloj').textContent=S.w==='caso'?H(S.t):'21:08:10';
}

/* ================= Cajón izquierdo ================= */
const EYE_ON='<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8z"/><circle cx="8" cy="8" r="2"/></svg>';
const EYE_OFF='<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 2l12 12M6.5 4C7 3.7 7.5 3.5 8 3.5c4.5 0 7 4.5 7 4.5s-.8 1.4-2.2 2.6M4 5.5C2 6.7 1 8 1 8s2.5 4.5 7 4.5c1 0 1.9-.2 2.7-.6"/></svg>';
function renderDrawer(){
 document.querySelectorAll('.rail [data-dr]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.dr===S.dr));
 const caso=S.w==='caso',d=$('drawer');let h='';
 if(S.dr==='capas'){
  const L=caso?[['g','Caso INC-2041'],['zona','Zona de búsqueda (isócronas)','#ec9a3c'],['rutas','Rutas probables de huida','#e76a6e'],['urut','Rutas ideales de unidades','#3fc7bc'],['tramo','Tramo sin cobertura','#ff4d55'],['uni','Unidades con GPS','#a08cf6',8],['int','Puntos de intercepción','#ffffff',2],['av','Avistamientos','#ec9a3c',3]]
   :[['g','Operación'],['inc','Incidentes activos','#e76a6e',10],['uni','Unidades con GPS','#3fc7bc',214],['ser','Series entre comunas','#c5a8ff',1],['g','Vigías'],['coro','Señales por comuna','#2d72d2',34],['heat','Densidad de señales','#ec9a3c'],['alert','Alertas de vigías','#f0b726',3]];
  h=`<div class="hd">Capas<span class="m">${caso?'Vista del caso':'Gran Santiago'}</span></div><div class="dbody">${L.map(l=>l[0]==='g'?`<div class="grp">${l[1]}</div>`:`<div class="lay ${S.capas[l[0]]?'':'off'}" data-capa="${l[0]}"><span class="eye">${S.capas[l[0]]?EYE_ON:EYE_OFF}</span><span class="sw" style="background:${l[2]}"></span>${l[1]}${l[3]?`<span class="n">${l[3]}</span>`:''}</div>${l[0]==='coro'?'<div class="leg"><span>0</span><span class="ramp"></span><span>120/h</span></div>':''}`).join('')}
  <div class="grp">Fuerzas</div>
  <div class="lay"><span class="eye"></span><span class="sw" style="background:#3fc7bc;border-radius:50%"></span>Seguridad municipal${caso?' Ñuñoa':''}<span class="n">${caso?3:158}</span></div>
  ${caso?'<div class="lay"><span class="eye"></span><span class="sw" style="background:#a08cf6;border-radius:50%"></span>Seguridad municipal Providencia<span class="n">3</span></div>':''}
  <div class="lay"><span class="eye"></span><span class="sw" style="background:#32a467;transform:rotate(45deg) scale(.8)"></span>Carabineros<span class="n">${caso?2:56}</span></div>
  <div class="grp">Quién decide cada acción</div>
  <div class="leg" style="padding-left:12px;align-items:flex-start"><span class="dot" style="background:var(--blue);margin-top:5px"></span><span><b style="color:var(--tx);font-weight:500">Solo:</b> investigar, unir señales, actualizar el caso</span></div>
  <div class="leg" style="padding-left:12px;align-items:flex-start"><span class="dot" style="background:var(--gold);margin-top:5px"></span><span><b style="color:var(--tx);font-weight:500">Solo, no confirmado:</b> sumar una central, avisar a Carabineros</span></div>
  <div class="leg" style="padding-left:12px;align-items:flex-start"><span class="dot" style="background:var(--red);margin-top:5px"></span><span><b style="color:var(--tx);font-weight:500">Una persona:</b> mover una unidad, cortar una ruta, cerrar el caso</span></div></div>`;
 } else if(S.dr==='obj'){
  h=`<div class="hd">Objetos<span class="m">ontología común</span></div><div class="dbody"><div class="grp">Incidentes · 10</div>${INC.map(i=>`<div class="obj ${S.sel===i.id?'on':''}" data-inc="${i.id}"><span class="ico" style="background:${COL[i.g]}">IN</span><div><div class="t">${i.t}</div><div class="s">${i.id} · ${i.c}</div></div></div>`).join('')}
  <div class="grp">Series · 1</div><div class="obj"><span class="ico" style="background:#c5a8ff">SE</span><div><div class="t">${SERIE.n}</div><div class="s">${SERIE.id} · ${SERIE.com.join(', ')}</div></div></div>
  <div class="grp">Centrales · 36</div>${['Central Ñuñoa','Central Providencia','Carabineros · Prefectura Oriente','Central Santiago','Central Puente Alto'].map((n,k)=>`<div class="obj"><span class="ico" style="background:${['#3fc7bc','#a08cf6','#32a467','#3fc7bc','#3fc7bc'][k]}">CE</span><div><div class="t">${n}</div><div class="s">${[3,3,12,9,7][k]} unidades en turno</div></div></div>`).join('')}<div class="leg" style="padding-left:12px">y 31 centrales más</div></div>`;
 } else if(S.dr==='ag'){
  const L=[['Orquestador','jefe de turno de Santiago','var(--blue)','1 instancia'],['Ingesta','ronda de ciudad cada 5 min','var(--blue)','412 posts'],['Vigías','uno por comuna, sin LLM','var(--gold)','34 activos'],...INC.map(i=>[i.id,`${i.ag} agentes · ${i.t.toLowerCase()}`,i.caso?'var(--red)':'var(--blue)',i.caso?'1 bloqueo':i.e])];
  h=`<div class="hd">Agentes<span class="m">47 trabajando</span></div><div class="dbody">${L.map(a=>`<div class="agl ${a[0].startsWith('INC')?'obj':''}" ${a[0].startsWith('INC')?`data-inc="${a[0]}" data-rt="ag" style="cursor:pointer"`:''}><span class="dot" style="background:${a[2]}"></span><div><div style="font-weight:500">${a[0]}</div><div class="s">${a[1]}</div></div><span class="s" style="font-size:12px;color:var(--tx3)">${a[3]}</span></div>`).join('')}</div>`;
 } else {
  const L=COM?COM.features.map(f=>[f.properties.nombre,f.properties.sen]).sort((a,b)=>b[1]-a[1]):[];const mx=L.length?L[0][1]:1;
  h=`<div class="hd">Vigías<span class="m">34 comunas</span></div><div class="dbody"><div class="grp">Alertas activas · 3</div>${ALERTAS.map(a=>`<div class="card" style="margin:4px 12px 8px"><div class="ch"><span class="mk-al" style="width:18px;height:18px;font-size:11px">!</span><b>Vigía ${a.c}</b></div><div class="cb">${a.t}</div></div>`).join('')}<div class="grp">Señales en la última hora</div>${L.map(([n,v])=>`<div class="agl" style="grid-template-columns:minmax(0,1fr) 80px 30px"><span>${n}</span><span class="conf" style="margin:0"><span class="bar"><i style="width:${v/mx*100}%"></i></span></span><span class="mono" style="text-align:right">${v}</span></div>`).join('')}</div>`;
 }
 d.innerHTML=h;
}

/* ================= Panel derecho ================= */
const SPARK='<svg class="spark" viewBox="0 0 16 16"><path d="M8 1l1.6 4.4L14 7l-4.4 1.6L8 13l-1.6-4.4L2 7l4.4-1.6z" fill="#4c90f0"/></svg>';
function renderSide(){S.w==='caso'?renderCaso():renderCiudad()}
function renderCiudad(){
 const i=INC.find(x=>x.id===S.sel);
 const PEND=[...pendientes().map(p=>({inc:'INC-2041',cen:CEN[p.cen].n,txt:`${p.u} · ${p.rol.toLowerCase()} en ${p.dest}`,mar:p.mar})),{inc:'INC-2026',cen:'Central Independencia',txt:'IN-04 · ir al local en Av. Independencia'},{inc:'INC-2039',cen:'Carabineros',txt:'Patrulla · cubrir la salida Lo Ovalle'}];
 $('oh').innerHTML=`<div class="oh"><div class="big" style="background:rgba(76,144,240,.15)"><svg width="22" height="22" viewBox="0 0 14 14" fill="none" stroke="#4c90f0" stroke-width="1.2"><path d="M1 12.5h12M2.5 12.5V5l3-2v9.5M5.5 12.5V7h3v5.5M8.5 12.5V4l3 1.5v7"/></svg></div><div><div class="ty">Ciudad · imagen operativa común</div><h2>Gran Santiago, ahora</h2><div class="chips"><span class="tag">34 comunas</span><span class="tag">36 centrales</span><span class="tag">Ronda de ciudad cada 5 min</span></div></div></div>
 <div class="kpi"><div><span>Incidentes</span><b>10</b></div><div><span>Críticos</span><b style="color:#ffb2b4">2</b></div><div><span>Pendientes</span><b>${PEND.length}</b></div><div><span>Señales/h</span><b class="mono" id="kSen">1.284</b></div></div>`;
 $('tabs').innerHTML=[['inc','Incidentes'],['feed','Lo último'],['pend','Por confirmar',PEND.length]].map(([k,n,c])=>`<button role="tab" data-ct="${k}" aria-selected="${S.ct===k}">${n}${c?`<span class="c">${c}</span>`:''}</button>`).join('');
 const sb=$('sb');
 if(S.ct==='inc'){
  sb.innerHTML=`<table class="tbl"><colgroup><col style="width:22px"><col><col style="width:112px"><col style="width:54px"></colgroup><thead><tr><th></th><th>Incidente</th><th>Comuna</th><th style="text-align:right">Abierto</th></tr></thead><tbody>${INC.map(x=>`<tr class="${S.sel===x.id?'on':''}" data-inc="${x.id}"><td><span class="dot" style="background:${COL[x.g]};width:9px;height:9px;margin-top:4px"></span></td><td><div style="font-weight:500">${x.t}</div><div class="mut" style="font-size:12px">${x.id} · ${x.e}</div></td><td>${x.c}</td><td class="mono" style="text-align:right;color:var(--tx2)">${x.ab}</td></tr>`).join('')}</tbody></table>`+
  (i?`<div class="card" style="margin-top:12px"><div class="ch"><span class="ico" style="background:${COL[i.g]}">IN</span><b>${i.id}</b><span class="tag ${i.g}">${SEV[i.g]}</span><span class="r">${i.ag} agentes · ${i.cen} centrales</span></div><div class="cb"><p>${i.t} · ${i.c}</p><p class="mut">${i.e}</p>${i.caso?`<div class="acts"><button class="bp" data-abrir="1">Abrir el caso</button><button class="bs" data-fly="${i.id}">Centrar en el mapa</button></div>`:`<div class="acts"><button class="bs" data-fly="${i.id}">Centrar en el mapa</button><span class="st">En este mock, solo INC-2041 tiene el expediente completo.</span></div>`}</div></div>`:'');
 } else if(S.ct==='feed'){
  sb.innerHTML=`<div class="feed">${feed.map(f=>`<div class="it ${f.n?'new':''}"><span class="mono mut">${f.h}</span><div><b style="font-weight:500">${esc(f.o)}</b><div class="mut" style="color:var(--tx2)">${esc(f.t)}</div></div></div>`).join('')}</div>`;feed.forEach(f=>f.n=0);
 } else {
  sb.innerHTML=`<div class="mut" style="font-size:12px;margin-bottom:8px">La vista general ve lo pendiente de toda la ciudad. Cada central confirma lo suyo.</div>`+PEND.map(p=>`<div class="card prop pend" ${p.inc==='INC-2041'?'data-abrir="1" style="cursor:pointer"':''}><div class="ch">${SPARK}<b>${p.txt}</b>${p.mar?`<span class="r mono pos">${p.mar}</span>`:''}</div><div class="cb"><p class="mut" style="margin:0">${p.inc} · decide ${p.cen}</p></div></div>`).join('');
 }
}
/* una central sumada por el orquestador queda «no confirmada» hasta que decide su primera propuesta */
const noConf=k=>CEN[k].nc&&!PROP.some(p=>p.cen===k&&decision(p));
function centralesChips(){return Object.entries(CEN).filter(([k,c])=>S.t>=c.s).map(([k,c])=>{const nc=noConf(k);return `<span class="tag ${nc?'nc':''}" title="${esc(c.m)}${nc?' · sumada sola, sin confirmar todavía':''}"><span class="dot" style="background:${c.c}"></span>${c.n}</span>`}).join('')}
function renderCaso(){
 const t=S.t,aud=S.aud,pend=PROP.filter(p=>t>=p.s&&!decision(p)&&(aud==='gen'||p.cen===aud)).length,conf=PROP.filter(p=>{const d=decision(p);return d&&d.r==='ok'}).length;
 const R=rutasEn(t),SEN=senales(),EVS=eventos();
 $('oh').innerHTML=`<div class="oh"><div class="big" style="background:rgba(205,66,70,.2)"><svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="#e76a6e" stroke-width="1.6"><path d="M3 15l2-6h12l2 6v3H3z"/><circle cx="7" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/><path d="M11 3v3"/></svg></div><div><div class="ty">Incidente · playbook robo de auto / portonazo</div><h2>Portonazo con posible arma</h2><div class="chips"><span class="tag crit">Crítica</span><span class="tag mono">INC-2041</span>${centralesChips()}</div></div></div>
 <div class="props"><div><span>Estado</span><b>${t<235?'Sin abrir':t>=730&&obs()?'Vehículo a la vista':'Huida en curso'}</b></div><div><span>Comuna actual</span><b>${t>=375?'Providencia (estimado)':t>=235?'Ñuñoa':'—'}</b></div><div><span>Ruta más probable</span><b>${R[0]?`${R[0].id} · ${Math.round(R[0].p*100)} %`:'—'}</b></div><div><span>Unidades confirmadas</span><b>${conf} de ${PROP.filter(p=>t>=p.s).length}</b></div></div>`;
 $('tabs').innerHTML=[['aip','Propuestas',pend],['prop','Propiedades'],['vin','Vínculos'],['ag','Agentes'],['bit','Bitácora']].map(([k,n,c])=>`<button role="tab" data-rt="${k}" aria-selected="${S.rt===k}">${n}${c?`<span class="c">${c}</span>`:''}</button>`).join('');
 const sb=$('sb');
 if(t<220){sb.innerHTML='<div class="mut" style="padding:30px 6px;text-align:center">A las 21:03:40 entra una llamada a la Central Ñuñoa.<br>Usa ▶ o arrastra la línea de tiempo.</div>';return}
 if(S.rt==='aip'){
  const m=msj(aud).filter(x=>x[0]<=t).pop();
  // pendientes primero; entre ellas, la de menor margen (la más urgente)
  const L=PROP.filter(p=>t>=p.s&&(aud==='gen'||p.cen===aud)).sort((a,b)=>(!!decision(a))-(!!decision(b))||secs(a.mar)-secs(b.mar)||b.s-a.s);
  let h='';
  if(aud!=='gen'&&t<CEN[aud].s)h+=`<div class="card" style="background:none;border-style:dashed"><div class="cb"><b style="font-weight:600">${CEN[aud].n} todavía no está en este caso.</b><p class="mut" style="margin:6px 0 0">El orquestador la suma cuando la huida puede entrar a su territorio o cuando el caso lo requiere. Hasta entonces, esta central no recibe avisos ni propuestas de INC-2041.</p></div></div>`;
  if(m)h+=`<div class="card aip"><div class="ch">${SPARK}<b>Resumen para ${aud==='gen'?'la vista general':CEN[aud].n}</b><span class="r mono">${H(m[0])}</span></div><div class="cb"><p style="margin:0;font-size:13.5px;line-height:1.55">${m[1]}</p><div class="evid">${EVID().filter(e=>e[1]<=m[0]).map(e=>`<span>${e[0]}</span>`).join('')}</div></div></div>`;
  if(aud==='gen')h+=`<div class="card" style="background:none;border-style:dashed"><div class="cb mut">La vista general ve y coordina todo, pero no confirma. Cada central decide sobre sus propias unidades: cambia «Ver como» arriba a la derecha.</div></div>`;
  h+=L.map(p=>{const d=decision(p),c=CEN[p.cen],alt=!!(d&&d.u),u=alt?d.u:p.u,un=UN.find(x=>x.id===u),puede=!d&&aud===p.cen;const est=d?(d.r==='ok'?(alt?'Cambiada ':'Confirmada ')+HM(d.s):'Rechazada '+HM(d.s)):'Pendiente';
   const eta=alt?p.altEta:p.eta,mar=alt?p.altMar:p.mar,ap=p.alt&&asignacion(p.alt),altUsada=!!(ap&&ap.p!==p);
   return `<div class="card prop ${d?(d.r==='ok'?'ok':'no'):'pend'}" data-pu="${u}"><div class="ch">${SPARK}<b>${u} · ${p.rol}</b><span class="r ${d&&d.r==='ok'?'pos':''}">${est}</span></div><div class="cb">
   <div class="diff"><span>Unidad</span><div><span class="dot" style="background:${c.c}"></span> ${u} · ${c.n}</div><span>Estado</span><div>${d&&d.r==='no'?`Disponible`:`<s>Disponible</s> <span class="mas">${p.rol}</span>`}</div><span>Destino</span><div>${d&&d.r==='no'?esc(un.est):`<s>${esc(un.est)}</s> <span class="mas">${p.dest}</span>`}</div></div>
   <div class="mets"><div><span>Llega en</span><b class="mono">${eta}</b></div><div><span>Margen</span><b class="mono ${mar?(secs(mar)<0?'neg':'pos'):''}">${mar||'—'}</b></div><div><span>Decide</span><b style="font-size:12.5px">${c.n.replace('Central ','')}</b></div></div>
   ${p.alt&&!d?`<div class="altl">Alternativa: <b>${p.alt}</b> · llega en ${p.altEta} · margen <span class="${p.altMar&&secs(p.altMar)<0?'neg':''}">${p.altMar||'—'}</span>${altUsada?' · ya asignada a otra propuesta':''}</div>`:''}
   <p class="mut" style="color:var(--tx2)">${p.mot}</p><div class="evid">${p.evi.map(e=>`<span>${e}</span>`).join('')}</div>
   ${puede?`<div class="acts"><button class="bp" data-ok="${p.id}">Confirmar</button>${p.alt&&!altUsada?`<button class="bs" data-alt="${p.id}">Cambiar a ${p.alt}</button>`:''}<button class="bd" data-no="${p.id}">Rechazar</button></div>`:(!d?`<div class="acts"><span class="st">Espera la decisión de ${c.n}</span></div>`:'')}</div></div>`}).join('');
  if(t>=470&&(aud==='gen'||aud==='pr'))h+=`<div class="card blk"><div class="ch"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="6" fill="none" stroke="#e76a6e" stroke-width="1.5"/><path d="M3 11L11 3" stroke="#e76a6e" stroke-width="1.5"/></svg><b>Acción bloqueada por el supervisor</b><span class="r mono">${H(470)}</span></div><div class="cb">El especialista Intercepción intentó <span class="mono" style="color:#8abbff">unidad.despachar(PR-02)</span>. Mover una unidad lo decide una persona de la Central Providencia, así que quedó como propuesta. La regla está en código, no en el prompt.</div></div>`;
  [[262,'ca','Aviso automático a Carabineros: posible arma.'],[390,'pr','Central Providencia sumada: la ruta R1 entra a la comuna.']].filter(a=>t>=a[0]&&(aud==='gen'||aud===a[1])).forEach(a=>h+=`<div class="card"><div class="ch"><span class="tag nc">Solo · no confirmado</span><span class="r mono">${H(a[0])}</span></div><div class="cb">${a[2]} Avisar es informar, no ordenar.</div></div>`);
  sb.innerHTML=h;
 } else if(S.rt==='prop'){
  sb.innerHTML=`<table class="ptab">${CAMPOS.filter(c=>c[2].some(p=>p[1]<=t)).map(c=>{const nv=c[3]&&t>=c[3];const v=nv?c[4]:c[1],pr=nv?c[5]:c[2];return `<tr><td>${c[0]}</td><td>${v}<div class="prov">${pr.filter(p=>p[1]<=t).map(p=>`<span>← ${p[0]}</span>`).join('')}</div></td></tr>`}).join('')}</table>
  <div class="grp" style="padding:16px 0 4px">Señales del caso · ${SEN.filter(s=>s.s<=t).length}</div>${SEN.filter(s=>s.s<=t).map(s=>`<div class="sen"><div class="ic">${s.ic}</div><div><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><b style="font-weight:500">${s.f}</b><span class="mono mut">${H(s.s)}</span><span class="simtag">simulada</span></div><div style="margin-top:3px;color:var(--tx2)">${s.txt}</div>${s.u?`<div class="mut" style="margin-top:3px;font-size:12px">${s.u}</div>`:''}<div class="conf">Confianza<span class="bar"><i style="width:${s.conf*100}%"></i></span>${Math.round(s.conf*100)} %</div></div></div>`).join('')}`;
 } else if(S.rt==='vin'){
  sb.innerHTML=`<div class="graph" id="graph"><svg id="gsvg"></svg></div><div class="mut" style="margin-top:8px;font-size:12px">Los objetos que tocan este incidente. Toca una unidad para verla en el mapa. «Buscar alrededor» abre la serie S-12.</div><div class="acts"><button class="bs" id="bSA">${S.sa?'Ocultar la serie':'Buscar alrededor: serie S-12'}</button></div>`;
  dibujarGrafo();
 } else if(S.rt==='ag'){
  sb.innerHTML=AGENTES.filter(a=>a.pasos[0][0]<=t).map((a,i)=>{const ps=a.pasos.filter(p=>p[0]<=t),bl=ps.some(p=>p[3]),done=a.fin&&t>=a.fin,ab=a.n in S.agAb?S.agAb[a.n]:(bl||i===1);return `<details class="ag" data-n="${esc(a.n)}" ${ab?'open':''}><summary><span class="dot" style="background:${bl?'var(--red)':done?'var(--tx3)':'var(--blue)'}"></span><div><b>${a.n}</b><div class="mut" style="font-size:12px">${a.d}</div></div><span class="st">${bl?'1 acción bloqueada':done?'Terminó':'Trabajando · '+ps.length}</span></summary><div class="hilo">${ps.map(p=>`<div class="paso"><span class="mono mut">${H(p[0])}</span><div><code>${esc(p[1])}</code><div class="r ${p[3]?'x':''}">→ ${esc(p[2])}</div></div></div>`).join('')}</div></details>`}).join('');
 } else {
  sb.innerHTML=`<div class="mut" style="font-size:12px;margin-bottom:4px">Cada evento queda con su actor. La misma bitácora sirve para rebobinar y auditar.</div>`+EVS.filter(e=>e[0]<=t).reverse().map(e=>`<div class="bit"><span class="mono mut">${H(e[0])}</span><div><div class="k">${e[1]}</div><div>${e[3]}</div><div class="a">${e[2]}</div></div></div>`).join('');
 }
}
function dibujarGrafo(){
 const g=$('gsvg');if(!g)return;const W=g.clientWidth,Hh=g.clientHeight,t=S.t;if(!W)return;
 // columnas: de dónde viene (señales) → qué es (incidente) → quién participa (centrales) → con qué (unidades)
 const CX=[.12,.39,.65,.88].map(f=>f*W),top=44,bot=Hh-48,cols=[[],[],[],[]];
 senales().filter(s=>s.s<=t).forEach(s=>cols[0].push({id:'s'+s.s,l:s.ic==='TEL'?'Llamada':s.ic==='GPS'?'Terreno':s.conf<.3?'Repost':'Post X',s:HM(s.s),c:'#ec9a3c',r:11,k:'SE',to:['inc'],w:s.conf}));
 if(S.sa&&t>=296)['La Reina · 27 nov','Macul · 2 dic'].forEach(o=>cols[0].push({id:'h'+o,l:o.split(' · ')[0],s:o.split(' · ')[1],c:'#c5a8ff',r:10,k:'HE',to:['ser'],dash:['veh']}));
 cols[1].push({id:'veh',l:'SUV gris',s:'vehículo',c:'#abb3bf',r:12,k:'VE',to:['inc'],fy:.2});
 cols[1].push({id:'inc',l:'INC-2041',s:'portonazo',c:'#e76a6e',r:20,k:'IN',fy:.5});
 if(t>=296)cols[1].push({id:'ser',l:'Serie S-12',s:'0,72',c:'#c5a8ff',r:12,k:'SR',to:['inc'],fy:.8});
 Object.entries(CEN).filter(([k,c])=>t>=c.s).forEach(([k,c])=>cols[2].push({id:'c'+k,l:c.n.replace('Central ',''),s:noConf(k)?'sin confirmar':'central',c:c.c,r:13,k:'CE',to:['inc'],nc:noConf(k)}));
 UN.forEach(u=>{const a=asignacion(u.id);if(a)cols[3].push({id:'u'+u.id,l:u.id,s:a.p.rol.split(' ')[0].toLowerCase(),c:CEN[u.f].c,r:10,k:'UN',to:['c'+u.f],unit:u.id,nc:!a.d})});
 cols[3].sort((a,b)=>a.to[0].localeCompare(b.to[0]));
 const N=[];cols.forEach((L,ci)=>L.forEach((n,i)=>{n.x=CX[ci];n.y=n.fy!=null?top+(bot-top)*n.fy:top+(bot-top)*(L.length===1?.5:i/(L.length-1));N.push(n)}));
 const by=Object.fromEntries(N.map(n=>[n.id,n])),o=[];
 ['Señales','Incidente','Centrales','Unidades'].forEach((h,i)=>o.push(`<text x="${CX[i]}" y="18" class="gh" fill="#738091" text-anchor="middle" font-family="Inter" font-size="10.5" font-weight="600" letter-spacing=".06em">${h.toUpperCase()}</text>`));
 const curva=(a,b)=>{if(Math.abs(a.x-b.x)<2)return `M${a.x} ${a.y}L${b.x} ${b.y}`;const m=(a.x+b.x)/2;return `M${a.x} ${a.y}C${m} ${a.y},${m} ${b.y},${b.x} ${b.y}`};
 N.forEach(n=>{(n.to||[]).forEach(id=>{const b=by[id];if(b)o.push(`<path d="${curva(n,b)}" fill="none" stroke="${n.unit?n.c:'#3a414b'}" stroke-opacity="${n.unit?.55:1}" stroke-width="${n.w!=null?1+n.w*1.6:1.3}" ${n.nc?'stroke-dasharray="4 3"':''}/>`)});(n.dash||[]).forEach(id=>{const b=by[id];if(b)o.push(`<path d="${curva(n,b)}" fill="none" stroke="#c5a8ff" stroke-opacity=".5" stroke-dasharray="3 3"/>`)})});
 N.forEach(n=>o.push(`<g class="gn" ${n.unit?`data-unit="${n.unit}" data-pu="${n.unit}"`:''}><circle cx="${n.x}" cy="${n.y}" r="${n.r}" fill="#161a1f" stroke="${n.c}" stroke-width="2" ${n.nc?'stroke-dasharray="3 2"':''}/><text x="${n.x}" y="${n.y+3.5}" font-size="${n.r>15?11:9}" font-weight="700" fill="${n.c}" text-anchor="middle" font-family="Inter">${n.k}</text><text x="${n.x}" y="${n.y+n.r+13}" font-size="12" fill="#f6f7f9" text-anchor="middle" font-family="Inter" font-weight="500">${esc(n.l)}</text><text x="${n.x}" y="${n.y+n.r+25}" font-size="10.5" fill="#738091" text-anchor="middle" font-family="Inter">${esc(n.s)}</text></g>`));
 g.innerHTML=o.join('');
}

/* ================= Línea de tiempo ================= */
const T0=120,T1=960;
function renderTL(){
 const s=$('tls'),W=s.clientWidth,Hh=s.clientHeight;if(!W)return;const o=[];const caso=S.w==='caso';
 $('tlnota').textContent=caso?'Rebobina el caso':'Última hora en Santiago';
 ['bPlay','bVel','bUlt'].forEach(id=>$(id).style.visibility=caso?'visible':'hidden');$('rango').disabled=!caso;
 if(caso){
  const X=t=>70+(W-84)*(t-T0)/(T1-T0),cat=e=>e[2].startsWith('Operador')?0:e[1]==='senal.recibida'?2:1;
  const rows=[['Personas','#f6f7f9'],['Agentes','#4c90f0'],['Señales','#ec9a3c']],y0=12,rh=19;
  rows.forEach(([n,c],i)=>{o.push(`<text x="10" y="${y0+i*rh+12}" font-size="11.5" fill="#738091" font-family="Inter">${n}</text><line x1="70" x2="${W-14}" y1="${y0+i*rh+rh-1}" y2="${y0+i*rh+rh-1}" stroke="#252a31"/>`)});
  o.push(`<rect x="70" y="${y0}" width="${Math.max(0,X(S.t)-70)}" height="${rh*3}" fill="rgba(76,144,240,.06)"/>`);
  eventos().forEach(e=>{const r=cat(e),x=X(e[0]),on=e[0]<=S.t,c=rows[r][1];o.push(`<rect x="${x-2.5}" y="${y0+r*rh+4}" width="5" height="11" rx="1" fill="${c}" opacity="${on?1:.22}"><title>${H(e[0])} · ${e[1]} · ${esc(e[3])}</title></rect>`)});
  const ya=y0+rh*3+10;o.push(`<line x1="70" x2="${W-14}" y1="${ya}" y2="${ya}" stroke="#3a414b"/>`);
  const xp=X(S.t),xl=Math.max(99,Math.min(W-30,xp));
  for(let m=2;m<=16;m++){const x=X(m*60);o.push(`<line x1="${x}" x2="${x}" y1="${ya}" y2="${ya+4}" stroke="#3a414b"/>`);if((W>700||m%2===0)&&Math.abs((m===16?x-20:x)-xl)>50)o.push(`<text x="${x}" y="${ya+16}" font-size="11" fill="#738091" text-anchor="${m===16?'end':'middle'}" font-family="JetBrains Mono">21:${String(m).padStart(2,'0')}</text>`)}
  o.push(`<line x1="${xp}" x2="${xp}" y1="4" y2="${ya}" stroke="#4c90f0" stroke-width="1.5"/><rect x="${xl-29}" y="${ya-9}" width="58" height="18" rx="3" fill="#2d72d2"/><text x="${xl}" y="${ya+4}" font-size="11" fill="#fff" text-anchor="middle" font-family="JetBrains Mono">${H(S.t)}</text>`);
 } else {
  const n=60,bw=(W-84)/n,base=Hh-30;seed=99;
  for(let i=0;i<n;i++){const v=12+rnd()*16+(i>48?10:0)+(i%17===3?14:0),h=v/50*(base-26);o.push(`<rect x="${70+i*bw+1}" y="${base-h}" width="${Math.max(1,bw-2)}" height="${h}" fill="#2d72d2" opacity="${i===n-1?1:.5}"/>`)}
  o.push(`<text x="10" y="${base-4}" font-size="11.5" fill="#738091" font-family="Inter">Señales</text><text x="10" y="18" font-size="11.5" fill="#738091" font-family="Inter">Incidentes</text>`);
  [[55,'crit'],[50,'crit'],[53,'alta'],[57,'alta'],[47,'alta'],[38,'media']].forEach(([i,g])=>o.push(`<circle cx="${70+i*bw+bw/2}" cy="14" r="4" fill="${COL[g]}"/>`));
  o.push(`<line x1="70" x2="${W-14}" y1="${base}" y2="${base}" stroke="#3a414b"/>`);
  [0,15,30,45,59].forEach(i=>o.push(`<text x="${70+i*bw+bw/2}" y="${base+16}" font-size="11" fill="#738091" text-anchor="${i===59?'end':'middle'}" font-family="JetBrains Mono">${i===59?'ahora · 21:08':'20:'+String(8+i).padStart(2,'0')}</text>`));
 }
 s.innerHTML=o.join('');
 $('hora').textContent=caso?H(S.t):'21:08:10';$('rango').value=S.t;
}

/* ================= HUD ================= */
function renderHud(){
 const caso=S.w==='caso';
 $('hudtl').innerHTML=caso?`<span class="pill"><b>Gran Santiago</b><span class="sep">›</span>Ñuñoa · Providencia<span class="sep">›</span><b>INC-2041</b></span><span class="pill" id="zonaPill" hidden></span>`:`<span class="pill"><b>Gran Santiago</b><span class="sep">·</span>34 comunas<span class="sep">·</span>34 vigías activos</span>`;
 $('leyenda').innerHTML=caso?`<span style="color:#ff7b7f">━</span> ruta probable (grosor = probabilidad) <span class="sep">·</span> <span style="color:#ffb366">▢</span> isócrona 1–4 min <span class="sep">·</span> ◇ intercepción <span class="sep">·</span> <span style="color:#ff4d55">┅</span> tramo sin cobertura`:`<span style="color:#3fc7bc">●</span> municipal <span class="sep">·</span> <span style="color:#32a467">◆</span> Carabineros <span class="sep">·</span> color de comuna = señales por hora`;
 $('b3d').textContent=S.d3?'2D':'3D';$('bVolver').hidden=!caso;
}

/* ================= Ciclo ================= */
function render(){renderTop();renderDrawer();renderSide();renderTL();renderHud();updMap()}
function ir(w){if(S.w===w)return;S.w=w;S.play=false;setPlay();try{history.replaceState(null,'',w==='caso'?'#caso':location.pathname)}catch(e){}render();aplicarVista(false);if(w==='caso')toast('Rebobina con la línea de tiempo. Cambia «Ver como» para decidir como una central.')}
function elegirInc(id,desdeMapa){const i=INC.find(x=>x.id===id);if(S.w==='ciudad'&&S.sel===id&&i.caso&&desdeMapa){ir('caso');return}S.sel=id;if(S.w!=='ciudad'){ir('ciudad')}S.ct='inc';render();if(mapOK&&!desdeMapa)map.flyTo({center:i.ll,zoom:13,pitch:S.d3?50:0,duration:1600})}
function verUnidad(id){const u=UN.find(x=>x.id===id);if(mapOK)map.flyTo({center:unitPos(u),zoom:15.6,pitch:S.d3?62:0,duration:1400});const a=asignacion(id);if(a){S.rt='aip';renderSide();hlU(id)}toast(`${id} · ${CEN[u.f].n} · ${a?`${a.p.rol.toLowerCase()} en ${a.p.dest}${a.d?'':' (propuesta)'}`:'disponible · '+u.est.toLowerCase()}`)}
function hlU(id){UN.forEach(u=>{const m=mkr['u'+u.id];if(!m)return;const on=u.id===id,e=m.getElement();e.classList.toggle('hl',on);e.style.zIndex=on?5:e.classList.contains('idle')?1:3})}
function abrirDrawer(k){const a=$('app');S.dr=k;a.classList.remove('sin-drawer');a.classList.add('drawer-on');renderDrawer();setTimeout(()=>{map&&map.resize();renderTL()},20)}
let tt;function toast(m){const e=$('toast');e.textContent=m;e.hidden=false;e.style.opacity=1;clearTimeout(tt);tt=setTimeout(()=>{e.style.opacity=0;setTimeout(()=>e.hidden=true,300)},3800)}
let last=0,lastMap=0;
function tick(n){if(!S.play||!vivo)return;const dt=last?(n-last)/1000:0;last=n;const prev=S.t;S.t=Math.min(T1,S.t+dt*S.vel);
 const hit=eventos().find(e=>e[0]>prev&&e[0]<=S.t);if(hit&&['limite.cruzado','central.sumada','senal.unida','aprobacion.bloqueada','tramo.sin_cobertura','decision.tomada'].includes(hit[1]))toast(`${H(hit[0])} · ${hit[3]}`);
 if(prev<745&&S.t>=745)aplicarVista(false);
 if(S.t>=T1){S.play=false;setPlay()}
 renderTL();$('reloj').textContent=H(S.t);if(n-lastMap>90){updMap();lastMap=n}if(Math.floor(prev/4)!==Math.floor(S.t/4)||hit)renderSide();
 requestAnimationFrame(tick)}
function setPlay(){$('icPlay').innerHTML=S.play?'<path d="M2.5 1h2.5v10H2.5zM7 1h2.5v10H7z" fill="#f6f7f9"/>':'<path d="M2.5 1v10l8-5z" fill="#f6f7f9"/>';$('bPlay').setAttribute('aria-label',S.play?'Pausar':'Reproducir')}

/* ================= Buscador ================= */
function buscar(q){const n=s=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();q=n(q.trim());const r=[];if(!q)return r;
 INC.forEach(i=>{if(n(`${i.id} ${i.t} ${i.c}`).includes(q))r.push({g:'Incidentes',l:`${i.id} · ${i.t}`,m:i.c,c:COL[i.g],go:()=>{S.sel=i.id;i.caso?ir('caso'):elegirInc(i.id)}})});
 UN.forEach(u=>{if(n(`${u.id} ${CEN[u.f].n}`).includes(q))r.push({g:'Unidades',l:u.id,m:CEN[u.f].n,c:CEN[u.f].c,go:()=>{ir('caso');setTimeout(()=>verUnidad(u.id),S.w==='caso'?0:2500)}})});
 (COM?COM.features:[]).forEach(f=>{if(n(f.properties.nombre).includes(q))r.push({g:'Comunas',l:f.properties.nombre,m:`vigía · ${f.properties.sen} señales/h`,c:'#2d72d2',go:()=>{if(S.w!=='ciudad')ir('ciudad');setTimeout(()=>map&&map.fitBounds(bbox(f),{padding:60,pitch:S.d3?45:0,duration:1500}),S.w==='ciudad'?50:2500)}})});
 if(n('serie s-12 suv gris').includes(q)||q.includes('serie'))r.push({g:'Series',l:'S-12 · '+SERIE.n,m:SERIE.com.join(', '),c:'#c5a8ff',go:()=>{ir('caso');S.rt='vin';S.sa=true;renderSide()}});
 return r.slice(0,12)}
let resL=[],resI=0;
function pintarRes(){const box=$('res');if(!resL.length){box.hidden=true;return}let g='';box.innerHTML=resL.map((r,i)=>{const h=r.g!==g?`<div class="g">${r.g}</div>`:'';g=r.g;return h+`<button data-i="${i}" class="${i===resI?'on':''}"><span class="dot" style="background:${r.c}"></span>${esc(r.l)}<span class="m">${esc(r.m)}</span></button>`}).join('');box.hidden=false}
$('q').addEventListener('input',e=>{resL=buscar(e.target.value);resI=0;pintarRes()});
$('q').addEventListener('keydown',e=>{if(e.key==='ArrowDown'){resI=Math.min(resL.length-1,resI+1);pintarRes();e.preventDefault()}if(e.key==='ArrowUp'){resI=Math.max(0,resI-1);pintarRes();e.preventDefault()}if(e.key==='Enter'&&resL[resI]){resL[resI].go();$('q').value='';resL=[];pintarRes();$('q').blur()}if(e.key==='Escape'){resL=[];pintarRes();$('q').blur()}});
$('res').addEventListener('mousedown',e=>{const b=e.target.closest('[data-i]');if(!b)return;e.preventDefault();resL[+b.dataset.i].go();$('q').value='';resL=[];pintarRes();$('q').blur()});
$('q').addEventListener('blur',()=>setTimeout(()=>{resL=[];pintarRes()},150));
const enCampo=()=>['INPUT','SELECT','BUTTON','TEXTAREA','SUMMARY'].includes(document.activeElement.tagName);
escuchar(document,'keydown',e=>{if(e.key==='/'&&document.activeElement.tagName!=='INPUT'){e.preventDefault();$('q').focus()}if(e.key===' '&&S.w==='caso'&&!enCampo()){e.preventDefault();$('bPlay').click()}});

/* ================= Eventos ================= */
escuchar(document,'click',e=>{const b=e.target.closest('[data-w]');if(b){ir(b.dataset.w)}});
document.querySelectorAll('.rail [data-dr]').forEach(b=>b.onclick=()=>{const a=$('app'),visible=getComputedStyle($('drawer')).display!=='none';if(S.dr===b.dataset.dr&&visible){a.classList.add('sin-drawer');a.classList.remove('drawer-on');renderDrawer();setTimeout(()=>{map&&map.resize();renderTL()},20)}else abrirDrawer(b.dataset.dr)});
$('drawer').addEventListener('click',e=>{const l=e.target.closest('[data-capa]');if(l){const k=l.dataset.capa;S.capas[k]=S.capas[k]?0:1;renderDrawer();updMap();return}const o=e.target.closest('[data-inc]');if(o){const id=o.dataset.inc;if(o.dataset.rt&&INC.find(i=>i.id===id).caso){S.rt='ag';ir('caso');renderSide();return}elegirInc(id)}});
$('sb').addEventListener('mouseover',e=>{const c=e.target.closest('[data-pu]');hlU(c?c.dataset.pu:null)});
$('sb').addEventListener('mouseleave',()=>hlU(null));
$('sb').addEventListener('toggle',e=>{const d=e.target;if(d.matches&&d.matches('details.ag'))S.agAb[d.dataset.n]=d.open},true);
$('side').addEventListener('click',e=>{const b=e.target.closest('button,[data-inc],[data-unit],[data-abrir]');if(!b)return;const d=b.dataset;
 if(d.rt){S.rt=d.rt;renderSide();return}if(d.ct){S.ct=d.ct;renderSide();return}if(d.abrir){ir('caso');return}
 if(d.fly){const i=INC.find(x=>x.id===d.fly);map&&map.flyTo({center:i.ll,zoom:13.5,pitch:S.d3?50:0,duration:1600});return}
 if(d.unit){verUnidad(d.unit);return}
 if(b.id==='bSA'){S.sa=!S.sa;renderSide();return}
 if(d.inc){elegirInc(d.inc);return}
 const p=PROP.find(x=>x.id===(d.ok||d.alt||d.no));if(!p)return;
 S.dec[p.id]=d.no?{r:'no',s:S.t}:d.alt?{r:'ok',s:S.t,u:p.alt}:{r:'ok',s:S.t};
 toast(`${HM(S.t)} · ${CEN[p.cen].n} ${d.no?'rechazó':'confirmó'} ${d.alt?p.alt:p.u}. Queda en la bitácora con la versión del plan.`);render()});
$('aud').onchange=e=>{S.aud=e.target.value;if(S.w==='caso'){S.rt='aip'}render()};
$('bPlay').onclick=()=>{S.play=!S.play;if(S.t>=T1)S.t=T0;last=0;setPlay();if(S.play)requestAnimationFrame(tick)};
$('bVel').onclick=()=>{S.vel=S.vel===1?4:S.vel===4?12:1;$('bVel').textContent='×'+S.vel};
$('bUlt').onclick=()=>{S.t=T1;S.play=false;setPlay();render()};
$('rango').oninput=e=>{S.t=+e.target.value;renderTL();updMap();renderSide();renderTop()};
$('rango').onchange=()=>{if(S.w==='caso'&&bbFase(S.t)!==vistaBB)aplicarVista(false)};
$('b3d').onclick=()=>{S.d3=!S.d3;renderHud();map&&map.easeTo({pitch:S.d3?(S.w==='caso'?62:38):0,duration:900})};
$('bRe').onclick=()=>aplicarVista(false);
const ro=new ResizeObserver(()=>{renderTL();if(S.w==='caso'&&S.rt==='vin')dibujarGrafo()});ro.observe($('tls'));ro.observe($('side'));limpiar.push(()=>ro.disconnect());
let fq=0;intervalo(()=>{if(S.w!=='ciudad'||fq>=FEEDQ.length)return;const f=FEEDQ[fq++];feed.unshift({h:'21:08',o:f[0],t:f[1],n:1});feed=feed.slice(0,14);const k=$('kSen');if(k)k.textContent=(1284+fq*7).toLocaleString('es-CL');if(S.ct==='feed')renderSide()},6000);

/* ================= Inicio ================= */
if(location.hash==='#caso')S.w='caso';
{const q=new URLSearchParams(location.search);if(q.get('t'))S.t=Math.max(120,Math.min(960,+q.get('t')));if(q.get('aud')){S.aud=q.get('aud');$('aud').value=S.aud}if(q.get('rt'))S.rt=q.get('rt');if(q.get('ct'))S.ct=q.get('ct');if(q.get('dr'))S.dr=q.get('dr');(q.get('dec')||'').split(',').filter(Boolean).forEach(v=>{const[id,r,t]=v.split(':'),p=PROP.find(z=>z.id===id);if(p)S.dec[id]=r==='no'?{r:'no',s:+t}:r==='alt'?{r:'ok',s:+t,u:p.alt}:{r:'ok',s:+t}})}
render();setPlay();
COM=comunas;GEO=casoGeo;renderDrawer();initMap();
return ()=>{vivo=false;S.play=false;limpiar.forEach(f=>f());clearTimeout(tt);if(map){map.remove();map=null}mapOK=false};
}
