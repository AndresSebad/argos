/* Marco HTML de la sala. El contenido de cada zona lo pinta motor.js. */
export const MARCO = `
<div class="app" id="app">
  <header class="top">
    <div class="logo"><svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="11" r="9.5" fill="none" stroke="#4c90f0" stroke-width="1.6"/><path d="M11 1.5v4M11 16.5v4M1.5 11h4M16.5 11h4" stroke="#4c90f0" stroke-width="1.6"/><circle cx="11" cy="11" r="2.4" fill="#f6f7f9"/></svg></div>
    <div class="app-n">Sala común <span>&nbsp;Santiago</span></div>
    <div class="wtabs" role="tablist" id="wtabs"></div>
    <div class="omni">
      <svg width="14" height="14" viewBox="0 0 14 14"><circle cx="6" cy="6" r="4.5" fill="none" stroke="#738091" stroke-width="1.5"/><path d="M9.5 9.5L13 13" stroke="#738091" stroke-width="1.5"/></svg>
      <input id="q" placeholder="Buscar objetos: incidentes, unidades, comunas, series…" autocomplete="off" aria-label="Buscar objetos">
      <kbd>/</kbd>
      <div class="res" id="res" hidden></div>
    </div>
    <div class="tr">
      <span class="vivo"><i></i>En vivo</span>
      <span class="reloj mono" id="reloj">21:08:10</span>
      <label class="mut" for="aud">Ver como</label>
      <select class="sel" id="aud"><option value="gen">Vista general</option><option value="nu">Central Ñuñoa</option><option value="pr">Central Providencia</option><option value="ca">Carabineros</option></select>
      <span class="simtag" title="Unidades, llamadas, posts y posiciones son de ejemplo. Límites comunales (DPA), calles, rutas e isócronas son reales (Mapbox).">Datos simulados</span>
    </div>
  </header>

  <nav class="rail" aria-label="Herramientas">
    <button data-dr="capas" title="Capas" aria-pressed="true"><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 2l7 4-7 4-7-4z"/><path d="M2 9.5l7 4 7-4"/><path d="M2 13l7 4 7-4"/></svg></button>
    <button data-dr="obj" title="Objetos"><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2" width="6" height="6" rx="1"/><rect x="10" y="2" width="6" height="6" rx="1"/><rect x="2" y="10" width="6" height="6" rx="1"/><circle cx="13" cy="13" r="3"/></svg></button>
    <button data-dr="ag" title="Agentes"><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="9" cy="6" r="3"/><path d="M3 16c.8-3 3.2-4.5 6-4.5s5.2 1.5 6 4.5"/><path d="M14.5 2.5l1 1M3.5 2.5l-1 1"/></svg></button>
    <button data-dr="vig" title="Vigías"><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M1.5 9S4.5 3.5 9 3.5 16.5 9 16.5 9 13.5 14.5 9 14.5 1.5 9 1.5 9z"/><circle cx="9" cy="9" r="2.5"/></svg><span class="b">3</span></button>
  </nav>

  <aside class="drawer" id="drawer"></aside>

  <main class="map">
    <div id="map"></div>
    <div class="hud hl" id="hudtl"></div>
    <div class="hud tr2"><button class="pill btn" data-w="ciudad" id="bVolver" hidden>← Toda la ciudad</button><button class="pill btn" id="b3d">3D</button><button class="pill btn" id="bRe">Encuadrar</button></div>
    <div class="hud bl"><span class="pill" id="leyenda"></span></div>
    <div class="toast" id="toast" hidden></div>
  </main>

  <section class="tl" aria-label="Línea de tiempo">
    <div class="tlc">
      <div class="h mono" id="hora">21:08:10</div>
      <div class="row"><button class="ib" id="bPlay" aria-label="Reproducir"><svg id="icPlay" width="12" height="12" viewBox="0 0 12 12"><path d="M2.5 1v10l8-5z" fill="#f6f7f9"/></svg></button><button class="ib txt" id="bVel">×4</button><button class="ib txt" id="bUlt">Ahora</button></div>
      <div class="mut" id="tlnota" style="font-size:12px">Rebobina el caso</div>
    </div>
    <div class="tlp"><svg id="tls"></svg><input type="range" id="rango" min="120" max="960" step="1" value="490" aria-label="Línea de tiempo"></div>
  </section>

  <aside class="side" id="side">
    <div id="oh"></div>
    <div class="tabs" id="tabs" role="tablist"></div>
    <div class="sb" id="sb"></div>
  </aside>
</div>
`;
