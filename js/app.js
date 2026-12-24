import { Places } from './places.js';
import { CONFIG, APP_VERSION, VOICES, loadSettings, saveSettings, STORAGE } from './config.js';
import { buildStyle, isNight } from './mapstyle.js';
import { ROUTE_PREFS, DEFAULT_PREF, mergeDistinct } from './valhalla.js';
import { getRoutes } from './provider.js';
import { FixStore, FIX_LABEL } from './fixes.js';
import { poblize } from './poblize.js';
import { katOpis } from './slowa.js';
import { warianty, uloz } from './odmiana.js';
import { wczytajDrogi, ulozPrzez, ulozOmin, Ulubione, opisWyboru, glowneDrogi } from './przez.js';
import { rozbierzTrase } from './trasa.js';
import { explainRoute } from './explain.js';
import { TripRecorder, TRIP, speedStops, revealStops, replayFrames, drawPoster, fmtTripTime } from './trip.js';
import { modeOf, DEFAULT_MODE, MODES } from './modes.js';
import { Bloom } from './bloom.js';
import { drivePath, parseAxes, pathAt, speedSigns } from './snap.js';
import { CAMERA_PROFILES, QUALITY_PROFILES, CLOSE_CAM, RIBBON_WIDE, cameraProfile, qualityProfile, lerp, zoomForDistance, closeUntil } from './profiles.js';
import { Compass } from './compass.js';
import { buildRoadItems, unpackRoadPoints, RoadWatch, describe as describeRoad } from './roadwise.js';
import {
  atmosphere, smoothLine, routeGradient, gradientExpr, ROUTE_PLAIN, maneuverArrow, wantsArrow, speedRing,
} from './cockpit.js';
import { fmtDist, fmtDuration, limitAt } from './routing.js';
import { Guidance } from './guidance.js';
import { SpeedFilter } from './speed.js';
import { loadRouteLimits } from './limits.js';
import {
  HazardWatch, SectionTracker, ReportStore, TYPES,
} from './hazards.js';
import { ChaseCam } from './camera.js';
import { lanesHtml, laneAdvice, junctionAhead } from './lanes.js';
import { routeLanes } from './valhalla.js';
import { routePoints, fetchTraffic, jamsOnLine, jamFeatures, worthSwitch, nextJam, departAt } from './traffic.js';
import { City3D, CityGround, toMerc, fromMerc } from './city3d.js';
import { addFacades, loadFacades } from './facades.js';
import { prefetchOrto } from './orto.js';
import { corridorBoxesRange, haversine, bearing, sliceLine, project, pointAt } from './geo.js';
import { createHazardData, WINDOW_M } from './hazard-data.js';
import { Voice } from './voice.js';
import { Simulator } from './sim.js';
import { icon, arrow, hazardPin } from './icons.js';

const $ = (id) => document.getElementById(id);
const settings = loadSettings();
// Słaby Android (mało pamięci, mało rdzeni albo starsza karta graficzna): od razu tryb „Lekka”, dopóki właściciel sam nie wybierze jakości.
function weakDevice() {
  const ua = navigator.userAgent;
  if (!/Android/i.test(ua)) return false;
  let gpu = '';
  try { const g = document.createElement('canvas').getContext('webgl'); const e = g && g.getExtension('WEBGL_debug_renderer_info'); gpu = e ? String(g.getParameter(e.UNMASKED_RENDERER_WEBGL)) : ''; } catch { /* brak informacji o karcie */ }
  return (navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4 || /Mali-(4|T[67])|Mali-G(31|51|52|57)|Adreno \(TM\) [345]\d\d|PowerVR/i.test(gpu);
}
if (!settings.qualityChosen && settings.quality !== 'lite' && weakDevice()) { settings.quality = 'lite'; settings.autoLite = true; }
// X5 System (radio w BMW X5): jakość „Radio”. Raz, przy pierwszym uruchomieniu 0.37; potem decyduje wybór w menu.
const X5_RADIO = !!window.X5 && !settings.x5stary;
if (X5_RADIO && !settings.radio037) { settings.radio037 = true; settings.quality = 'radio'; saveSettings(settings); }
if (!X5_RADIO && settings.quality === 'radio') settings.quality = 'lite';
const RADIO = qualityProfile(settings.quality).radio === true; // przy starcie strony: wygładzanie i teren da się zmienić tylko wczytaniem od nowa
const voice = new Voice();
voice.enabled = settings.voice;
voice.setVoice(settings.ttsEngine);
voice.cloudUrl = CONFIG.ttsUrl || '';
voice.prefName = settings.voiceName || '';
const reports = new ReportStore();
const fixStore = new FixStore({ url: CONFIG.fixesUrl });
const compass = new Compass();
const hd = createHazardData(CONFIG, reports);
const { loadHazards, itemsFor, applyHazards } = hd;

const S = {
  travel: modeOf(settings.travel).id, // auto | pedestrian | bicycle (modes.js)
  pref: ROUTE_PREFS[settings.routePref] ? settings.routePref : DEFAULT_PREF, // samochód: fast | balanced | short
  mode: 'idle', // idle | preview | nav
  pos: null,
  dest: null,
  wybor: null, wyborNastepny: null, wyborPo: [], wyborEx: [], wyborPref: null, wyborBrak: null, wyborZjazdy: [], // trasa po swojemu (przez miasto, drogą, omijając)
  routes: [],
  sel: 0,
  hazardsReady: false,
  nav: null,
  follow: true,
  sim: null,
  markers: new Map(),
  heading: 0,
  lastFix: null,
  wl: null,
};

const travel = () => modeOf(S.travel);

// ---------- Interfejs: ikony i drobiazgi ----------
$('search-ico').innerHTML = icon.search(22);
$('btn-menu').innerHTML = icon.menu(24);
$('btn-menu-x').innerHTML = icon.close(22);
$('btn-cancel').innerHTML = icon.close(22);
$('btn-report-x').innerHTML = icon.close(22);
$('btn-locate').innerHTML = icon.locate(24);
$('btn-report').innerHTML = icon.warn(24);
$('go-ico').innerHTML = icon.play(20);
$('resume-ico').innerHTML = icon.locate(22);

const REPORT_TYPES = ['police', 'accident', 'obstacle', 'jam', 'roadwork'];
$('report-grid').innerHTML = REPORT_TYPES.map(
  (t) => `<button data-t="${t}">${icon[t](30)}<span>${TYPES[t].label}</span></button>`
).join('') + ['avoid', 'okroad'].map((k) => `<button data-fix="${k === 'avoid' ? 'avoid' : 'ok'}" class="fixbtn">${icon[k](30)}<span>${FIX_LABEL[k === 'avoid' ? 'avoid' : 'ok']}</span></button>`).join('');

let toastTimer;
function toast(msg, ms = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

function show(id, on) { $(id).hidden = !on; }

// ---------- Mapa ----------
let night = isNight(settings.theme);
document.body.classList.toggle('day', !night);

// 0.36: jeden wygląd — wstęga, znacznik, groty i kamery 3D (dawny „Nowy wygląd”); stary płaski wygląd usunięty
const NEW = true;
if (new URLSearchParams(location.search).has('three')) { settings.engine3 = true; saveSettings(settings); }
// Silnik Three.js (próba): w jeździe całą scenę 3D rysuje nav3d.js, mapa daje tylko ziemię i kamerę
const ENGINE3 = NEW && !!settings.engine3;
CONFIG.newLook = NEW;
if (NEW) CONFIG.cityBase = CONFIG.cityBaseNew;
// moduł wczytany przed mapą: zdarzenie „load” mapy nie może przyjść, zanim aplikacja zacznie go słuchać
const Nav3DClass = ENGINE3 ? await import('./nav3d.js').then((m) => m.Nav3D).catch((e) => { console.warn('nav3d', e); return null; }) : null;
await loadFacades({ onlyGround: true }); // elewacje nie są już używane (budynki to gładkie bryły): czekamy tylko na trawę do nocnej mapy
const map = new maplibregl.Map({
  container: 'map',
  style: buildStyle(night ? 'night' : 'day', RADIO ? { ...CONFIG, noGround: true } : CONFIG, S.travel),
  center: CONFIG.center,
  zoom: CONFIG.zoom,
  maxPitch: 85,
  canvasContextAttributes: { antialias: NEW && !RADIO }, // bez tego krawędzie dróg i dachów są poszarpane; w radiu mapa i tak jest skalowana z 80%
  pixelRatio: Math.min(window.devicePixelRatio || 1, NEW ? qualityProfile(settings.quality).pixelRatio : 2), // ostrość telefonu kosztuje płynność: 2× wystarcza w aucie
  attributionControl: false,
  dragRotate: true,
  pitchWithRotate: false,
});
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
let nav3d = null;
if (Nav3DClass) { try { nav3d = new Nav3DClass(map, () => S.city, { quality: settings.quality }); window.__nav3d = nav3d; } catch (e) { console.warn('nav3d', e); nav3d = null; } }
{ const fold = () => document.querySelectorAll('.maplibregl-ctrl-attrib').forEach((el) => { el.classList.remove('maplibregl-compact-show'); el.removeAttribute('open'); });
  map.on('load', fold); map.on('resize', fold); setTimeout(fold, 300); }

// iOS potrafi zmienić wysokość okna po starcie (pasek adresu, obszar bezpieczny): dopasuj mapę.
const fitMap = () => map.resize();
window.addEventListener('resize', fitMap);
window.addEventListener('orientationchange', () => setTimeout(fitMap, 250));
if (window.visualViewport) window.visualViewport.addEventListener('resize', fitMap);
[300, 1200, 3000].forEach((ms) => setTimeout(fitMap, ms));

function installLayers() {
  if (!map.getSource('alt')) {
    map.addSource('alt', { type: 'geojson', data: emptyFC() });
    map.addSource('sel', { type: 'geojson', data: emptyFC(), lineMetrics: true }); // lineMetrics: gradient wzdłuż trasy
  }
  if (!map.getSource('orto') && CONFIG.ortoUrl) {
    map.addSource('orto', { type: 'raster', tiles: [CONFIG.ortoUrl], tileSize: 512, minzoom: 12, maxzoom: 17, attribution: 'Ortofotomapa: GUGiK' });
    const under = map.getLayer('minor-case') ? 'minor-case' : undefined;
    const vis = settings.ortho === false ? 'none' : 'visible';
    // podkład w kolorze zdjęcia: póki kafel się wczytuje, nie ma jasnej plamy
    map.addLayer({ id: 'orto-base', type: 'background', layout: { visibility: vis }, paint: { 'background-color': night ? '#0D1A2C' : '#7F8872', 'background-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 14, 1] } }, under);
    map.addLayer({ id: 'orto', type: 'raster', source: 'orto', minzoom: 12.5, layout: { visibility: vis }, paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 14, 1], 'raster-brightness-max': night ? 0.3 : 1, 'raster-saturation': night ? -0.5 : 0.08, 'raster-fade-duration': 250 } }, under);
  }
  if (!map.getSource('secs')) map.addSource('secs', { type: 'geojson', data: emptyFC() });
  const rib = (m, lo) => ['interpolate', ['exponential', 2], ['zoom'], 8, lo, 14, +(lo * 2.2).toFixed(1), 20, Math.round(m / 0.047)];
  // Trasa leży POD budynkami 3D, żeby bloki ją zasłaniały jak w rzeczywistości.
  const before = map.getLayer('building-3d') ? 'building-3d' : (map.getLayer('road-label') ? 'road-label' : undefined);
  addFacades(map, night);
  const route = '#00D9FF';
  const routeCase = '#74CFFF';
  const add = (def) => { if (!map.getLayer(def.id)) map.addLayer(def, before); };
  if (CONFIG.cityBase && !map.getLayer('city3d')) {
    S.city = new City3D(map, { base: CONFIG.cityBase, night, soft: NEW, quality: NEW ? qualityProfile(settings.quality) : null, onCover: (on) => { S.cityCover = on; buildingLayers(); roadLabels(); } });
    S.city.lite = true; // 0.34: bez własnego modelu miasta z BDOT; mapa i trasa z tych samych danych OSM, jak w Google Maps i Waze
    map.addLayer(S.city, map.getLayer('boundary') ? 'boundary' : undefined);
    if (NEW) map.addLayer(new CityGround(S.city), before);
    if (S.nav) { S.city.drive = true; cityRoute(); }
  }
  if (nav3d && !map.getLayer('nav3d-sync')) map.addLayer(nav3d.layer);
  if (!map.getSource('lanes')) map.addSource('lanes', { type: 'geojson', data: emptyFC() });
  add({ id: 'alt-line', type: 'line', source: 'alt', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': night ? '#8FA8C4' : '#5F7690', 'line-width': 7, 'line-opacity': 0.95 } });
  add({ id: 'alt-hit', type: 'line', source: 'alt', paint: { 'line-color': '#000', 'line-opacity': 0.01, 'line-width': 30 } });
  const grad = ['interpolate', ['linear'], ['line-progress'], 0, route, 1, route];
  if (NEW) { // smukła wstęga: delikatna poświata, półprzezroczysta powierzchnia, jasny rdzeń
    add({ id: 'sel-glow', type: 'line', source: 'sel', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-gradient': grad, 'line-width': rib(5.2, 7), 'line-blur': rib(3, 5), 'line-opacity': night ? 0.5 : 0.34 } });
    add({ id: 'sel-case', type: 'line', source: 'sel', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, routeCase, 1, routeCase], 'line-width': rib(2.5, 5), 'line-opacity': 0.9 } });
    add({ id: 'sel-line', type: 'line', source: 'sel', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-gradient': grad, 'line-width': rib(2.2, 4), 'line-opacity': 0.85 } });
    add({ id: 'sel-core', type: 'line', source: 'sel', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, '#E6FCFF', 1, '#E6FCFF'], 'line-width': rib(0.55, 1.4), 'line-opacity': 0.95 } });
  } else {
  add({ id: 'sel-glow', type: 'line', source: 'sel', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-gradient': grad, 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 8, 9, 14, 19.8, 20, 170], 'line-blur': ['interpolate', ['exponential', 2], ['zoom'], 8, 6, 14, 12, 20, 110], 'line-opacity': night ? 0.7 : 0.45 } });
  add({ id: 'sel-case', type: 'line', source: 'sel', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, routeCase, 1, routeCase], 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 8, 6.5, 14, 14.3, 20, 89] } });
  add({ id: 'sel-line', type: 'line', source: 'sel', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-gradient': grad, 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 8, 4.5, 14, 9.9, 20, 77], 'line-opacity': 0.92 } });
  }
  add({ id: 'sec-line', type: 'line', source: 'secs', layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': '#ffcf3a', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.5, 16, 6], 'line-dasharray': [2, 1.3] } });
  if (!map.getSource('jam')) map.addSource('jam', { type: 'geojson', data: emptyFC() });
  add({ id: 'jam-line', type: 'line', source: 'jam', layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'sev'], 1, '#FFB547', 2, '#FF5364', '#A3122A'], 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 8, 4.5, 14, 9.9, 20, 77] } });
  // szewrony na wstędze: stałe, leżą na jezdni i pokazują kierunek przed autem (bez animacji w czasie jazdy)
  if (!map.getSource('ahead')) map.addSource('ahead', { type: 'geojson', data: emptyFC() });
  if (!map.hasImage('chevron')) map.addImage('chevron', chevronImage());
  add({ id: 'sel-chevron', type: 'symbol', source: 'ahead', layout: { 'symbol-placement': 'line', 'symbol-spacing': NEW ? 110 : 64, 'icon-image': 'chevron', 'icon-size': ['interpolate', ['exponential', 2], ['zoom'], 14, NEW ? 0.012 : 0.018, 20, NEW ? 0.62 : 1.15], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-keep-upright': false }, paint: { 'icon-opacity': NEW ? 0.6 : 0.85 } });
  // strzałka skrętu „namalowana” na jezdni (leży na ziemi, więc w widoku 3D jest w perspektywie)
  if (!map.getSource('arrow')) map.addSource('arrow', { type: 'geojson', data: emptyFC() });
  const aw = ['interpolate', ['linear'], ['zoom'], 14, 3, 17, 9, 19, 24];
  add({ id: 'arrow-case', type: 'line', source: 'arrow', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': '#071426', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 6, 17, 13, 19, 28], 'line-opacity': 0.85 } });
  add({ id: 'arrow-line', type: 'line', source: 'arrow', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': '#F5FAFF', 'line-width': aw } });
  add({ id: 'arrow-head-case', type: 'line', source: 'arrow', filter: ['==', ['geometry-type'], 'Polygon'], layout: { 'line-join': 'round' }, paint: { 'line-color': '#071426', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 2, 19, 8], 'line-opacity': 0.85 } });
  add({ id: 'arrow-head', type: 'fill', source: 'arrow', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#F5FAFF' } });
  if (!map.getSource('trip')) map.addSource('trip', { type: 'geojson', data: emptyFC(), lineMetrics: true });
  const tripGrad = ['interpolate', ['linear'], ['line-progress'], 0, '#4cb8ff', 1, '#4cb8ff'];
  add({ id: 'trip-glow', type: 'line', source: 'trip', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-gradient': tripGrad, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 10, 16, 36], 'line-blur': 10, 'line-opacity': 0.55 } });
  add({ id: 'trip-line', type: 'line', source: 'trip', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-gradient': tripGrad, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 3.5, 16, 10] } });
  if (!map.getSource('fixes')) map.addSource('fixes', { type: 'geojson', data: emptyFC() });
  if (!map.getLayer('fixes-dot')) map.addLayer({ id: 'fixes-dot', type: 'circle', source: 'fixes', minzoom: 11, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 5, 17, 11], 'circle-color': ['match', ['get', 'kind'], 'avoid', '#ff5a4d', '#3ddc84'], 'circle-stroke-width': 2.5, 'circle-stroke-color': '#ffffff', 'circle-opacity': 0.95 } });
  roadLabels();
  drawRoutes();
  drawJams(S.nav ? S.nav.route : S.routes[S.sel], S.nav ? S.nav.jams : null);
  { const src = map.getSource('lanes'); if (src && S.nav && S.nav.laneF) src.setData({ type: 'FeatureCollection', features: S.nav.laneF }); }
  drawSections(S.routes[S.sel]);
  drawTrip();
  buildingLayers();
  applyAtmosphere();
  if (S.city && S.city.pendingRoute && S.city.gl) { S.city.setRoute(S.city.pendingRoute); S.city.pendingRoute = null; }
  if (S.nav) { S.nav.arrowIdx = null; S.nav.paintedAlong = null; S.nav.aheadAlong = null; }
}
function chevronImage() {
  const n = 128; const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d');
  g.strokeStyle = '#F5FAFF'; g.lineWidth = 24; g.lineCap = 'butt'; g.lineJoin = 'miter';
  g.beginPath(); g.moveTo(38, 14); g.lineTo(90, 64); g.lineTo(38, 114); g.stroke();
  return g.getImageData(0, 0, n, n);
}
const emptyFC = () => ({ type: 'FeatureCollection', features: [] });
map.on('style.load', installLayers);

// Kolor trasy: gradient wzdłuż linii wg limitu prędkości; przejechany fragment znika pod kołami.
function paintRoute(consumed = 0) {
  if (!map.getLayer('sel-line')) return;
  const r = S.nav ? S.nav.route : S.routes[S.sel];
  const plain = night ? ROUTE_PLAIN.night : ROUTE_PLAIN.day;
  const stops = r
    ? routeGradient(r, { plain, colorByLimit: settings.routeColor !== false, consumed: S.nav ? consumed : 0, shade: night ? 1 : 0.8 })
    : [[0, plain], [1, plain]];
  const expr = gradientExpr(stops);
  map.setPaintProperty('sel-line', 'line-gradient', expr);
  map.setPaintProperty('sel-glow', 'line-gradient', expr);
  if (map.getLayer('sel-core')) map.setPaintProperty('sel-core', 'line-gradient', gradientExpr(routeGradient(r || { distance: 1 }, { plain: '#E6FCFF', colorByLimit: false, consumed: r && S.nav ? consumed : 0 })));
  // obwódka też „znika” z przejechanym fragmentem
  const caseCol = '#74CFFF';
  map.setPaintProperty('sel-case', 'line-gradient', gradientExpr(routeGradient(r || { distance: 1 }, { plain: caseCol, colorByLimit: false, consumed: r && S.nav ? consumed : 0 })));
}

/** Które budynki z mapy widać: przy modelu miasta żadne, w trybie lekkim pastelowe bryły, poza tym zwykłe z elewacjami. */
function buildingLayers() {
  const lite = !!NEW; const own = false; // 0.34: zawsze spokojne bryły z obrysów OSM (pastele jak w Google Maps), bez tekstur elewacji
  for (const id of ['building', 'building-3d', 'building-roof']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', own || lite ? 'none' : 'visible');
  if (map.getLayer('building-lite')) map.setLayoutProperty('building-lite', 'visibility', lite && !own ? 'visible' : 'none');
}

// Światło i niebo zależne od pory dnia (dzień: ciepłe słońce z właściwej strony, noc: zimny księżyc).
function applyAtmosphere() {
  try {
    const at = S.pos || { lat: map.getCenter().lat, lng: map.getCenter().lng };
    const a = atmosphere(night, new Date(), at.lat, at.lng);
    // w trybie lekkim neutralne światło z boku: ściany od słońca jasne, z drugiej strony ciemniejsze, bez ciepłego zabarwienia
    map.setLight(NEW && !night ? { anchor: 'map', color: '#ffffff', intensity: 0.42, position: [1.2, 200, 35] } : a.light);
    if (map.setSky) map.setSky(a.sky);
  } catch { /* starsza przeglądarka bez nieba: mapa działa bez tego */ }
}
setInterval(applyAtmosphere, 300000);

function drawRoutes() {
  if (!map.getSource('sel')) return;
  const sel = S.routes[S.sel];
  map.getSource('sel').setData(sel ? { type: 'Feature', geometry: { type: 'LineString', coordinates: NEW ? smoothLine(sel.coords) : sel.coords } } : emptyFC());
  paintRoute();
  const alts = S.routes.map((r, i) => ({ r, i })).filter((x) => x.i !== S.sel);
  map.getSource('alt').setData(
    S.mode === 'preview' && alts.length
      ? { type: 'FeatureCollection', features: alts.map(({ r, i }) => ({ type: 'Feature', properties: { i }, geometry: { type: 'LineString', coordinates: r.coords } })) }
      : emptyFC()
  );
}

function applyTheme() {
  const n = isNight(settings.theme);
  if (n === night) return;
  night = n;
  document.body.classList.toggle('day', !night);
  
  map.setStyle(buildStyle(night ? 'night' : 'day', RADIO ? { ...CONFIG, noGround: true } : CONFIG, S.travel), { diff: false }); // pełna przebudowa: częściowe łatanie zostawiało silnik miasta i tekstury z poprzedniego motywu
}
setInterval(applyTheme, 60000);

// Styl mapy zależy też od sposobu poruszania się (pieszo: ścieżki i schody, rower: drogi rowerowe).
let styleTravel = S.travel;
function restyleForTravel() {
  const key = S.travel === 'auto' ? 'auto' : S.travel;
  if (key === styleTravel) return;
  styleTravel = key;
  map.setStyle(buildStyle(night ? 'night' : 'day', RADIO ? { ...CONFIG, noGround: true } : CONFIG, S.travel), { diff: false }); // pełna przebudowa: częściowe łatanie zostawiało silnik miasta i tekstury z poprzedniego motywu
}

// ---------- Pozycja ----------
let meMarker = null;
let destMarker = null;

function meEl() {
  const d = document.createElement('div');
  d.className = 'me-dot';
  return d;
}

const speedFilter = new SpeedFilter();
let geoId = null;
function startGeo() {
  if (!navigator.geolocation) { toast('Ta przeglądarka nie ma GPS'); return; }
  if (geoId != null) { try { navigator.geolocation.clearWatch(geoId); } catch { /* ignoruj */ } }
  geoId = navigator.geolocation.watchPosition(
    (p) => {
      if (S.sim) return; // w symulacji ignorujemy prawdziwy GPS
      const c = p.coords;
      const speed = speedFilter.update({ lng: c.longitude, lat: c.latitude, speed: c.speed, accuracy: c.accuracy, t: p.timestamp });
      onFix({ lng: c.longitude, lat: c.latitude, speed, accuracy: c.accuracy, heading: c.heading, t: p.timestamp });
    },
    (e) => toast(e.code === 1 ? 'Zezwól na lokalizację w ustawieniach' : 'Brak sygnału GPS', 4000),
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 }
  );
}

let firstFixDone = false;
function onFix(fix) {
  S.lastFix = fix;
  if (S.przez && haversine([fix.lng, fix.lat], [S.przez.lng, S.przez.lat]) < 150) S.przez = null; // postój zaliczony
  S.pos = fix;
  if (S.restore && S.mode === 'idle' && !S.sim) { const d = S.restore.dest; S.wyborNastepny = S.restore.wybor || null; S.restore = null; restoreNav(d); }
  if (S.mode !== 'nav') {
    if (!meMarker) meMarker = new maplibregl.Marker({ element: meEl() }).setLngLat([fix.lng, fix.lat]).addTo(map);
    else meMarker.setLngLat([fix.lng, fix.lat]);
    if (!firstFixDone) {
      firstFixDone = true;
      map.easeTo({ center: [fix.lng, fix.lat], zoom: 14.5, duration: 900 });
    }
  } else {
    navTick(fix);
  }
}

$('btn-locate').onclick = () => {
  S.follow = true;
  if (S.mode === 'nav') return;
  if (S.pos) map.easeTo({ center: [S.pos.lng, S.pos.lat], zoom: Math.max(map.getZoom(), 14.5), duration: 600 });
  else toast('Czekam na sygnał GPS…');
};

// ---------- Wyszukiwanie ----------
// Panel „W pobliżu” powstaje na końcu pliku; do tego czasu puste funkcje.
let POB = { mikro: false, zamknij() {}, pasek() {}, rozumiej: () => null, otworz() {} };
let searchCtrl = null;
let searchTimer;
const input = $('q');
const places = new Places((() => { try { return localStorage; } catch { return { getItem: () => null, setItem() {} }; } })());
S.assign = null;

/** Lista pod polem: moje adresy (dom, praca, inne) i 5 ostatnich celów. */
function showQuick() {
  const ul = $('results');
  const saved = places.saved();
  const rec = places.recents();
  const rows = [];
  const items = [];
  const push = (html, fn) => { rows.push(html); items.push(fn); };
  if (S.pickFrom) push(`<li class="row2"><button data-a="gps"><span class="r-ico">${icon.locate(22)}</span><span><div class="r-main">Moja lokalizacja</div></span></button></li>`, { gps: true });
  const home = saved.find((x) => x.kind === 'home');
  const work = saved.find((x) => x.kind === 'work');
  rows.push('<li class="sec">Moje adresy</li>'); items.push(null);
  for (const x of saved) {
    push(`<li class="row2"><button data-a="go"><span class="r-ico">${x.kind === 'home' ? icon.home(22) : x.kind === 'work' ? icon.work(22) : icon.pin(22)}</span><span><div class="r-main">${esc(x.label)}</div><div class="r-sub">${esc(x.kind === 'other' ? x.sub || x.main : x.main + (x.sub ? ', ' + x.sub : ''))}</div></span></button><button class="r-x" data-a="del" aria-label="Usuń">${icon.close(18)}</button></li>`, { x, saved: true });
  }
  if (!home) push(`<li class="r-add"><button data-a="add-home"><span class="r-ico">${icon.plus(22)}</span><span><div class="r-main">Dodaj dom</div></span></button></li>`, { add: 'home' });
  if (!work) push(`<li class="r-add"><button data-a="add-work"><span class="r-ico">${icon.plus(22)}</span><span><div class="r-main">Dodaj pracę</div></span></button></li>`, { add: 'work' });
  if (rec.length) {
    rows.push('<li class="sec">Ostatnie</li>'); items.push(null);
    rec.forEach((x, i) => push(`<li class="row2"><button data-a="go"><span class="r-ico">${icon.clock(22)}</span><span><div class="r-main">${esc(x.main)}</div><div class="r-sub">${esc(x.sub)}</div></span></button><button class="r-x" data-a="del" aria-label="Usuń">${icon.close(18)}</button></li>`, { x, rec: i }));
  }
  ul.innerHTML = rows.join('');
  ul.querySelectorAll('li').forEach((li, idx) => {
    const it = items[idx];
    if (!it) return;
    li.querySelectorAll('button').forEach((b) => (b.onclick = (ev) => {
      ev.preventDefault();
      if (it.gps) { endPick(); if (S.from) { S.from = null; planRoute(); } return; }
      if (it.add) { S.assign = { kind: it.add }; input.value = ''; input.placeholder = it.add === 'home' ? 'Wpisz adres domu' : 'Wpisz adres pracy'; show('results', false); input.focus(); return; }
      if (b.dataset.a === 'del') { if (it.saved) places.removeSaved(it.x.id); else places.removeRecent(it.rec); showQuick(); return; }
      S.assign = null;
      chooseDest({ main: it.x.main, sub: it.x.sub, lng: it.x.lng, lat: it.x.lat });
    }));
  });
  if (!S.assign && !S.pickFrom) pasekPobliza(ul);
  S.quickShown = true;
  show('results', true);
}
input.addEventListener('focus', () => {
  const q = input.value.trim();
  if (S.dest && q === S.dest.main) input.select(); // dotknięcie pola po wybraniu celu: nowe wpisanie zastępuje stare
  if (input.value.trim().length < 3 || S.dest) showQuick();
});

input.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = input.value.trim();
  if (q.length < 3) { if (document.activeElement === input) showQuick(); else show('results', false); return; }
  if (S.quickShown) { show('results', false); S.quickShown = false; } // nie zostawiamy starej listy pod wpisywanym tekstem
  searchTimer = setTimeout(() => runSearch(q), 300);
});
input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(searchTimer); const q = input.value.trim(); if (q.length >= 2) runSearch(q); input.blur(); } });

/** „51,2465, 22,5684” lub „51.2465 22.5684” -> współrzędne (do testów i dokładnych punktów). */
export function parseCoords(q) {
  const m = /^\s*(-?\d{1,2}[.,]\d+)\s*[,; ]\s*(-?\d{1,3}[.,]\d+)\s*$/.exec(q || '');
  if (!m) return null;
  const lat = parseFloat(m[1].replace(',', '.'));
  const lng = parseFloat(m[2].replace(',', '.'));
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 ? { lat, lng } : null;
}

/** Pasek „W pobliżu” na górze listy pod polem. */
function pasekPobliza(ul) {
  const li = document.createElement('li'); li.className = 'kat-li';
  li.innerHTML = '<div class="sec">W pobliżu</div><div class="kat"></div>';
  ul.prepend(li);
  POB.pasek(li.querySelector('.kat'), null, (k) => { input.blur(); POB.otworz(k, { podrodze: false }); });
}

/** Wpisane „orlen”, „bankomat”, „zjadłbym coś”: trzy najbliższe nad wynikami adresów. */
async function podpowiedzPunkty(r, q) {
  const op = POB.katOpis(r.kat);
  try {
    const { najblizsze } = await import('./punkty.js');
    const [la, lo] = POB.pozycja();
    const l = najblizsze(await POB.punkty.kat(r.kat), la, lo, { max: 3, marka: r.marka, calodobowe: r.calodobowe, lpg: r.lpg, darmowy: r.darmowy });
    if (input.value.trim() !== q || !l.length) return;
    const ul = $('results'); ul.querySelectorAll('.pkt').forEach((x) => x.remove());
    const w = document.createElement('div');
    w.innerHTML = l.map((x) => `<li class="pkt"><button><span class="r-kol" style="background:${op.kolor}"></span><span><div class="r-main">${esc(POB.nazwa(x, r.kat))}</div><div class="r-sub">${esc([fmtDist(x.m), x.a].filter(Boolean).join(', '))}</div></span></button></li>`).join('') + `<li class="pkt r-add"><button><span class="r-ico">${icon.search(22)}</span><span><div class="r-main">Pokaż więcej na mapie</div></span></button></li>`;
    const li = [...w.children];
    li.forEach((e, i) => { e.querySelector('button').onclick = () => (i < l.length ? chooseDest({ main: POB.nazwa(l[i], r.kat), sub: [op.jeden, l[i].a].filter(Boolean).join(', '), lng: l[i].lng, lat: l[i].lat }) : POB.otworz(r.kat, { marka: r.marka, calodobowe: r.calodobowe, lpg: r.lpg, darmowy: r.darmowy, podrodze: false })); });
    ul.prepend(...li);
    show('results', true);
  } catch { /* bez punktów zostają adresy */ }
}

/** Adres powiedziany albo wpisany zdaniem: pyta o mianownik i o oryginał, najlepszy wynik pierwszy. */
async function szukajAdresu(q) {
  const c = S.pos ? [S.pos.lng, S.pos.lat] : map.getCenter().toArray();
  const jedno = async (x) => {
    const res = await fetch(`${CONFIG.geocodeUrl}?${new URLSearchParams({ q: x, limit: '8', lang: 'default', lon: c[0].toFixed(4), lat: c[1].toFixed(4) })}`);
    if (!res.ok) throw new Error(String(res.status));
    return parsePhoton(await res.json());
  };
  const w = await Promise.allSettled(warianty(q).map(jedno));
  if (w.every((x) => x.status === 'rejected')) throw w[0].reason;
  return uloz(q, w.flatMap((x) => (x.status === 'fulfilled' ? x.value : [])), c[1], c[0]);
}

/** Wpisane „Kraków przez Rzeszów”: wyniki dla celu, a po stuknięciu trasa po swojemu. */
async function szukajZTrasa(q) {
  let t = rozbierzTrase(q); if (t && !t.cel && !t.dom && !t.praca) t = rozbierzTrase(`do ${q}`);
  if (!t || !t.cel || !(t.przez.length || t.drogi.length || t.omin.miasta.length || t.omin.drogi.length)) return false;
  if (searchCtrl) searchCtrl.abort();
  try {
    const [l, w] = await Promise.all([szukajAdresu(t.cel), wyborZ(t)]); if (input.value.trim() !== q) return true;
    if (w.nieznane) return false;
    renderResults(l.slice(0, 6).map((x) => ({ ...x, sub: [opisWyboru(w), x.sub].filter(Boolean).join(' · ') })), (i) => { S.wyborNastepny = w; chooseDest(l[i]); });
    return true;
  } catch { return false; }
}
async function runSearch(q) {
  if (!S.assign && !S.pickFrom && await szukajZTrasa(q)) return;
  const zdanie = POB.rozumiej(q);
  const zPunktami = zdanie && zdanie.typ === 'punkty' && !S.assign && !S.pickFrom ? zdanie : null;
  if (zdanie && zdanie.typ === 'cel') { // „jedź na Lipową 12 w Lublinie”
    if (searchCtrl) searchCtrl.abort();
    try { const l = await szukajAdresu(zdanie.tekst); if (input.value.trim() === q) renderResults(l.slice(0, 6)); } catch { $('results').innerHTML = '<li class="empty">Nie udało się wyszukać. Sprawdź połączenie.</li>'; show('results', true); }
    return;
  }
  const pt = parseCoords(q);
  if (pt) { renderResults([{ main: `Punkt ${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`, sub: 'Współrzędne', lng: pt.lng, lat: pt.lat }]); return; }
  if (searchCtrl) searchCtrl.abort();
  searchCtrl = new AbortController();
  const c = S.pos ? [S.pos.lng, S.pos.lat] : map.getCenter().toArray();
  const url = `${CONFIG.geocodeUrl}?${new URLSearchParams({ q, limit: '6', lang: 'default', lon: c[0].toFixed(4), lat: c[1].toFixed(4) })}`;
  try {
    const res = await fetch(url, { signal: searchCtrl.signal });
    if (!res.ok) throw new Error(String(res.status));
    renderResults(parsePhoton(await res.json()));
    if (zPunktami) podpowiedzPunkty(zPunktami, q);
  } catch (e) {
    if (e.name === 'AbortError') return;
    if (zPunktami) { $('results').innerHTML = ''; podpowiedzPunkty(zPunktami, q); return; } // punkty działają bez internetu
    $('results').innerHTML = '<li class="empty">Nie udało się wyszukać. Sprawdź połączenie.</li>';
    show('results', true);
  }
}

export function parsePhoton(json) {
  return ((json && json.features) || []).map((f) => {
    const p = f.properties || {};
    const street = [p.street, p.housenumber].filter(Boolean).join(' ');
    const main = p.name || street || p.city || 'Miejsce';
    const sub = [p.name && street ? street : null, [p.postcode, p.city || p.county].filter(Boolean).join(' '), p.state]
      .filter(Boolean).join(', ');
    return { main, sub, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], ...(p.osm_value ? { typ: p.osm_value } : {}) };
  });
}

function renderResults(list, wybierz = null) {
  S.quickShown = false;
  const ul = $('results');
  if (!list.length) ul.innerHTML = '<li class="empty">Brak wyników.</li>';
  else {
    ul.innerHTML = list.map((r, i) => `<li><button data-i="${i}"><span class="r-ico">${icon.pin(22)}</span><span><div class="r-main">${esc(r.main)}</div><div class="r-sub">${esc(r.sub)}</div></span></button></li>`).join('');
    ul.querySelectorAll('button').forEach((b) => (b.onclick = () => (wybierz ? wybierz(+b.dataset.i) : chooseDest(list[+b.dataset.i]))));
  }
  show('results', true);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Trasa: podgląd ----------
async function chooseDest(d) {
  show('results', false);
  if (S.assign) {
    const a = S.assign; S.assign = null;
    input.placeholder = 'Dokąd jedziemy?'; input.value = ''; input.blur();
    if (a.kind === 'other') { places.save('other', d, a.label); } else places.save(a.kind, d);
    toast(`Zapisano: ${a.kind === 'home' ? 'Dom' : a.kind === 'work' ? 'Praca' : a.label || d.main}`, 2500);
    return;
  }
  if (S.pickFrom) { // wybrane miejsce startu: cel zostaje, liczymy trasę od nowa
    endPick();
    S.from = d;
    planRoute();
    return;
  }
  S.wybor = S.wyborNastepny || null; S.wyborNastepny = null;
  input.value = d.main;
  places.addRecent(d);
  S.saveFrom = d;
  document.querySelectorAll('#save-row button').forEach((b) => b.classList.remove('done'));
  S.dest = d;
  try { localStorage.setItem(STORAGE.lastDest, JSON.stringify(d)); } catch { /* ignoruj */ }
  await planRoute();
}

function renderTravelSeg() {
  $('seg-travel').innerHTML = Object.values(MODES).map((m) => `<button data-v="${m.id}" role="tab" class="${m.id === S.travel ? 'on' : ''}">${m.label}</button>`).join('');
  $('seg-travel').querySelectorAll('button').forEach((b) => (b.onclick = async () => {
    if (b.dataset.v === S.travel) return;
    S.travel = b.dataset.v;
    settings.travel = S.travel;
    saveSettings(settings);
    renderTravelSeg();
    renderPrefSeg();
    restyleForTravel();
    if (S.dest) await planRoute();
  }));
}
function renderPrefSeg() {
  const el = $('seg-pref');
  el.hidden = S.travel !== 'auto';
  el.innerHTML = Object.entries(ROUTE_PREFS).map(([id, p]) => `<button data-v="${id}" role="tab" class="${id === S.pref ? 'on' : ''}">${p.label}</button>`).join('');
  el.querySelectorAll('button').forEach((b) => (b.onclick = async () => {
    if (b.dataset.v === S.pref) return;
    S.pref = b.dataset.v;
    settings.routePref = S.pref;
    saveSettings(settings);
    renderPrefSeg();
    if (S.dest) await planRoute();
  }));
}
renderTravelSeg();
renderPrefSeg();

// Skąd: domyślnie GPS, inny adres służy do sprawdzania trasy i czasu. Prowadzenie zawsze rusza z miejsca, w którym jest kierowca.
function syncFrom() {
  $('p-from-name').textContent = S.from ? S.from.main : 'Moja lokalizacja';
  $('go-txt').textContent = S.from ? 'Jedź z mojej lokalizacji' : 'Start';
  if (fromMarker) { fromMarker.remove(); fromMarker = null; }
  if (S.from) { const el = document.createElement('div'); el.className = 'from-pin'; fromMarker = new maplibregl.Marker({ element: el }).setLngLat([S.from.lng, S.from.lat]).addTo(map); }
}
let fromMarker = null;
function endPick() {
  S.pickFrom = false;
  input.placeholder = 'Dokąd jedziemy?';
  input.value = S.dest ? S.dest.main : '';
  input.blur();
  show('results', false);
}
$('p-from').onclick = () => {
  if (S.pickFrom) { endPick(); return; }
  S.pickFrom = true; S.assign = null;
  input.value = ''; input.placeholder = 'Skąd jedziemy?';
  input.focus();
  showQuick();
};
$('btn-swap').onclick = () => {
  const gps = S.pos ? { main: 'Moja lokalizacja', sub: '', lng: S.pos.lng, lat: S.pos.lat, gps: true } : null;
  const nowFrom = S.from || gps;
  if (!nowFrom) { toast('Brak sygnału GPS: najpierw wpisz miejsce startu', 3000); return; }
  const oldDest = S.dest;
  S.from = oldDest.gps ? null : oldDest;
  S.dest = nowFrom;
  input.value = S.dest.main;
  planRoute();
};

async function planRoute() {
  const d = S.dest;
  const from = S.from ? [S.from.lng, S.from.lat] : S.pos ? [S.pos.lng, S.pos.lat] : map.getCenter().toArray();
  syncFrom();
  toast('Wyznaczam trasę…', 8000);
  try {
    const doCelu = [d.lng, d.lat]; const auto = travel().costing === 'auto';
    if (auto && (!S.wybor || S.wybor.ulubiona)) { const u = ulubione.dla({ lng: from[0], lat: from[1] }, d); S.wybor = u ? { ...u, ulubiona: true } : null; }
    const fx = await fixEx(from, doCelu); zerujWybor();
    const [zwykle, moja] = await Promise.all([
      getRoutes(CONFIG, [from, doCelu], { costing: travel().costing, alternatives: travel().alternatives, pref: (S.wybor && S.wybor.pref) || S.pref, omijaj: S.omijaj, fixExclude: fx }),
      auto && jestWybor() ? mojaTrasa(from, doCelu, { fixExclude: fx }).catch(() => { S.wyborBrak = 'blad'; return null; }) : null,
    ]);
    if (S.dest !== d) return;
    S.routes = zwykle;
    if (moja) { // trasa po swojemu pierwsza, obok zwykłe do porównania
      moja.wybrana = jestWybor();
      const rozne = mergeDistinct([moja, ...zwykle].map((r) => ({ geometry: { coordinates: r.coords }, r })), 3).map((x) => x.r); if (rozne[0] !== moja) rozne[0] = moja;
      S.routes = rozne; S.routes.meta = zwykle.meta;
    }
  } catch (e) {
    toast('Nie udało się wyznaczyć trasy. Spróbuj ponownie.', 4000);
    return;
  }
  $('toast').hidden = true;
  S.sel = 0;
  S.mode = 'preview';
  S.hazardsReady = false;
  setMode('preview');
  $('p-dest').textContent = d.main;
  renderRouteCards();
  drawRoutes();
  fitRoutes();
  S.departMin = 0; syncDepart();
  loadTraffic(S.routes);
  if (destMarker) destMarker.remove();
  const pin = document.createElement('div');
  pin.className = 'dest-pin';
  pin.innerHTML = icon.pin(40);
  destMarker = new maplibregl.Marker({ element: pin, anchor: 'bottom' }).setLngLat([d.lng, d.lat]).addTo(map);
  hd.resetLive();
  const routesNow = S.routes;
  if (!travel().hazards) { S.hazardsReady = true; routesNow.forEach((r) => { r.hz = { cams: [], secs: [] }; }); renderRouteCards(); return; }
  loadHazards(routesNow).then(({ live }) => {
    if (S.mode !== 'preview' || S.routes !== routesNow) return;
    S.hazardsReady = true;
    applyHazards(routesNow);
    renderRouteCards();
    renderHazardMarkers(routesNow[S.sel]);
    // Overpass na żywo dopełnia dane po chwili.
    live.then(() => {
      if (S.routes !== routesNow) return;
      applyHazards(routesNow);
      if (S.mode === 'preview') { renderRouteCards(); renderHazardMarkers(routesNow[S.sel]); }
    });
  });
}

// Ruch w podglądzie: czasy z korkami dla każdej trasy i wybór najszybszej na wybraną godzinę.
async function loadTraffic(routes) {
  if (travel().costing !== 'auto') return;
  const depart = departAt(S.departMin || 0);
  const got = await Promise.all(routes.map((r) => fetchTraffic(routePoints(r.line), { depart, client: clientId() })));
  if (S.routes !== routes || S.mode !== 'preview') return;
  if (!got.some(Boolean)) { $('seg-depart').hidden = true; return; }
  $('seg-depart').hidden = false;
  routes.forEach((r, i) => { r.traffic = got[i]; });
  const best = routes.reduce((b, r, i) => ((r.traffic && r.traffic.time < (routes[b].traffic?.time ?? Infinity)) ? i : b), S.sel);
  const cur = routes[S.sel].traffic;
  if (best !== S.sel && !routes[S.sel].wybrana && cur && cur.time - routes[best].traffic.time >= 120) { S.sel = best; drawRoutes(); }
  renderRouteCards();
  drawJams(routes[S.sel]);
}
function clientId() {
  try { let c = localStorage.getItem('nav.client'); if (!c) { c = Math.random().toString(36).slice(2, 12); localStorage.setItem('nav.client', c); } return c; } catch { return 'app'; }
}
function syncDepart() {
  $('seg-depart').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.m === (S.departMin || 0)));
}
$('seg-depart').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  S.departMin = +b.dataset.m; syncDepart(); syncOpts();
  loadTraffic(S.routes);
};
// Pasy na trasie: linie podziału i szerokość jezdni z danych o liczbie pasów.
async function drawLanes(N) {
  const put = () => { const src = map.getSource('lanes'); if (src) src.setData({ type: 'FeatureCollection', features: (S.nav && S.nav.laneF) || [] }); };
  if (!N) { put(); return; }
  if (travel().costing !== 'auto' || N.route.distance > 120000) { N.laneF = []; put(); return; }
  const route = N.route;
  try { const r = await routeLanes(CONFIG.routingOwnUrl, route.line.coords);
    if (S.nav !== N || N.route !== route) return;
    N.laneF = r.features; put();
    let hint = null;
    N.junctions = r.junctions.map((j) => { const p = project(route.line, j.point, hint, 200); if (p.dist > 25) return null; hint = p.idx; return { at: p.along, lanes: j.lanes }; }).filter(Boolean).sort((a, b) => a.at - b.at);
  } catch { /* trasa zostaje bez linii pasów */ }
}

function drawJams(route, jams = null) {
  const src = map.getSource('jam'); if (!src) return;
  const list = jams || (route && route.traffic ? jamsOnLine(route.traffic, route.line) : []);
  const feats = route ? jamFeatures(list, route.line) : [];
  src.setData({ type: 'FeatureCollection', features: feats });
  if (S.city) S.city.jams = route ? list.map((j, i) => ({ from: j.from, to: j.to, sev: feats[i].properties.sev })) : [];
}

function fitRoutes() {
  const r = S.routes[S.sel]; if (!r) return;
  const b = r.coords.reduce((a, [x, y]) => [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)], [180, 90, -180, -90]);
  const side = sideW();
  if (side) { // X5 System: panel z lewej, trasa w prawej części ekranu
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 60, bottom: 60, left: side + 40, right: 100 }, pitch: 0, bearing: 0, duration: 700, maxZoom: 15 });
    return;
  }
  const panel = $('preview').offsetHeight || window.innerHeight * 0.4;
  const top = ($('search').getBoundingClientRect().bottom || 80) + 34;
  const bottom = panel + 30;
  if (window.innerHeight - top - bottom < 120) return; // otwarte opcje: za mało mapy, zostawiamy widok
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top, bottom, left: 44, right: 44 }, pitch: 0, bearing: 0, duration: 700, maxZoom: 15 });
}

function routeName(r, i) {
  if (r.wybrana) return `Twoja trasa · ${opisWyboru(S.wybor)}`;
  const via = r.via || r.summary;
  // z ruchem najszybsza to ta z najkrótszym czasem, a nie pierwsza z silnika tras
  const best = S.routes.reduce((b, x, k) => ((x.traffic ? x.traffic.time : x.duration) < (S.routes[b].traffic ? S.routes[b].traffic.time : S.routes[b].duration) ? k : b), 0);
  if (i === best) return `Najszybsza${via ? ` · przez ${via}` : ''}`;
  const shortest = S.routes.reduce((b2, x, k) => (x.distance < S.routes[b2].distance ? k : b2), 0);
  if (i === shortest && S.routes[i].distance < S.routes[best].distance - 300) return `Najkrótsza${via ? ` · przez ${via}` : ''}`;
  return via ? `Alternatywa · przez ${via}` : `Alternatywa ${i}`;
}

function renderRouteCards() {
  const box = $('routes');
  box.innerHTML = S.routes.map((r, i) => {
    let tags;
    if (!S.hazardsReady) tags = '<span class="tag load">sprawdzam ostrzeżenia…</span>';
    else {
      const cams = (r.hz.cams || []).filter((h) => h.type === 'camera' || h.type === 'redlight').length;
      const secs = (r.hz.secs || []).length;
      const other = (r.hz.cams || []).length - cams;
      tags = '';
      if (cams) tags += `<span class="tag cam">${cams} ${plural(cams, 'fotoradar', 'fotoradary', 'fotoradarów')}</span>`;
      if (secs) tags += `<span class="tag sec">${secs} ${plural(secs, 'odcinkowy', 'odcinkowe', 'odcinkowych')}</span>`;
      if (other) tags += `<span class="tag sec">${other} ${plural(other, 'zgłoszenie', 'zgłoszenia', 'zgłoszeń')}</span>`;
    }
    const tr = r.traffic;
    if (tr) {
      const d = Math.round(Math.max(0, tr.delay || 0) / 60); // opóźnienie względem zwykłego ruchu, nie względem pustych dróg
      tags = (d >= 2 ? `<span class="tag jam">korki +${d} min</span>` : '<span class="tag free">bez korków</span>') + tags;
      if (S.departMin) { const a = new Date(Date.now() + (S.departMin * 60 + tr.time) * 1000); tags = `<span class="tag ok">przyjazd ${String(a.getHours()).padStart(2, '0')}:${String(a.getMinutes()).padStart(2, '0')}</span>` + tags; }
    }
    return `<button class="route-card ${i === S.sel ? 'sel' : ''}" data-i="${i}">
      <div class="rc-top"><span class="rc-time">${fmtDuration(tr ? tr.time : r.duration)}</span><span class="rc-dist">${fmtDist(r.distance)}</span></div>
      <div class="rc-name">${esc(routeName(r, i))}</div><div class="rc-tags">${tags}</div></button>`;
  }).join('');
  renderWhy();
  box.querySelectorAll('.route-card').forEach((b) => (b.onclick = () => selectRoute(+b.dataset.i)));
  const on = box.querySelector('.route-card.sel');
  if (on) box.scrollTo({ left: on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2, behavior: 'smooth' });
  syncOpts();
}

// Wybór trasy kartą albo dotknięciem linii na mapie: mapa pokazuje wtedy całą wybraną trasę nad panelem.
function selectRoute(i) {
  if (i === S.sel || !S.routes[i]) { fitRoutes(); return; }
  S.sel = i;
  renderRouteCards();
  drawRoutes();
  drawJams(S.routes[i]);
  if (S.hazardsReady) renderHazardMarkers(S.routes[i]);
  fitRoutes();
}
map.on('click', 'alt-hit', (e) => { if (S.mode === 'preview' && e.features[0]) selectRoute(e.features[0].properties.i); });

function syncOpts() {
  const depart = { 0: 'Teraz', 30: 'Za 30 min', 60: 'Za 1 h', 120: 'Za 2 h' }[S.departMin || 0];
  const pref = travel().costing === 'auto' ? { fast: 'Najszybsza', balanced: 'Zrównoważona', short: 'Najkrótsza' }[S.pref] : '';
  $('opts-now').textContent = [travel().label, pref, travel().costing === 'auto' ? depart : ''].filter(Boolean).join(' · ');
}
$('opts').addEventListener('toggle', () => { if (S.mode === 'preview') setTimeout(fitRoutes, 60); });

function renderWhy() {
  const r = S.routes[S.sel];
  const meta = S.routes.meta || {};
  const cams = S.hazardsReady && r && r.hz ? (r.hz.cams || []).filter((h) => h.type === 'camera' || h.type === 'redlight').length + (r.hz.secs || []).length : null;
  const lines = explainRoute(S.routes, S.sel, { prefLabel: travel().id === 'auto' ? (ROUTE_PREFS[S.pref] || {}).label : null, avoid: S.sel === 0 ? meta.avoid : null, fixes: meta.fixes || 0, cams });
  $('why-list').innerHTML = lines.map((t) => `<li>${esc(t)}</li>`).join('');
  $('why').hidden = !lines.length;
}

function plural(n, one, few, many) {
  if (n === 1) return one;
  const t = n % 10, h = n % 100;
  return t >= 2 && t <= 4 && !(h >= 12 && h <= 14) ? few : many;
}

// ---------- Dane o zagrożeniach ----------
function rebuildWatch(N) {
  applyHazards([N.route]);
  const done = N.watch.done;
  N.watch = new HazardWatch(itemsFor(N.route));
  N.watch.done = done;
  const known = new Map(N.trackers.map((t) => [t.s.id, t]));
  N.trackers = N.route.hz.secs.map((s) => known.get(s.id) || { s, t: new SectionTracker(s, s.limit) });
  renderHazardMarkers(N.route);
}

// Na długich trasach dane wczytujemy partiami, z wyprzedzeniem 25 km.
function maybeExtendHazards(N, along) {
  const route = N.route;
  if (route.distance <= 80000 || N.loading || N.loadedTo >= route.distance) return;
  if (along < N.loadedTo - 25000) return;
  N.loading = true;
  const from = N.loadedTo;
  const to = Math.min(route.distance, from + WINDOW_M);
  loadHazards([route], { fromM: from, toM: to }).then(({ live }) => live).then(({ failed }) => {
    if (S.nav !== N) return;
    if (!failed) N.loadedTo = to;
    rebuildWatch(N);
  }).finally(() => { N.loading = false; });
}

// ---------- Znaczniki zagrożeń ----------
function clearMarkers() {
  for (const m of S.markers.values()) m.remove();
  S.markers.clear();
}

function drawSections(route) {
  const src = map.getSource('secs');
  if (!src) return;
  const feats = route && route.hz ? route.hz.secs.map((x) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: sliceLine(route.line, x.startAlong, x.endAlong) } })) : [];
  src.setData({ type: 'FeatureCollection', features: feats });
}

function pinEl(kind, label, { limit = null, tag = '' } = {}) {
  const el = document.createElement('div');
  el.className = `hz ${kind}`;
  el.innerHTML = `<div class="in">${hazardPin(kind, { limit })}</div>${tag ? `<span class="hz-tag ${kind === 'end' ? 'end' : ''}">${tag}</span>` : ''}`;
  el.title = label;
  return el;
}

function renderHazardMarkers(route) {
  clearMarkers();
  drawSections(route);
  if (!route || !route.hz) return;
  const put = (id, el, lng, lat, at) => { const m = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([lng, lat]).addTo(map); m.at = at; S.markers.set(id, m); };
  for (const h of route.hz.cams) {
    const label = TYPES[h.type] ? TYPES[h.type].label : 'Ostrzeżenie';
    if (h.type === 'camera') put(h.id, pinEl('camera', label, { limit: h.limit }), h.lng, h.lat, h.along);
    else if (h.type === 'redlight') put(h.id, pinEl('redlight', label), h.lng, h.lat, h.along);
    else if (h.type === 'section') put(h.id, pinEl('start', label, { limit: h.limit, tag: 'ODCINKOWY' }), h.lng, h.lat, h.along);
    else {
      const el = document.createElement('div');
      el.className = `hzr ${h.type}`;
      el.innerHTML = icon[h.type] ? icon[h.type](22) : icon.warn(22);
      el.title = label;
      const m = new maplibregl.Marker({ element: el }).setLngLat([h.lng, h.lat]).addTo(map); m.at = h.along; S.markers.set(h.id, m);
    }
  }
  for (const x of route.hz.secs) {
    put(`${x.id}:s`, pinEl('start', `${TYPES.section.label}: początek`, { limit: x.limit, tag: 'START' }), x.start[0], x.start[1], x.startAlong);
    put(`${x.id}:e`, pinEl('end', `${TYPES.section.label}: koniec`, { tag: 'KONIEC' }), x.end[0], x.end[1], x.endAlong);
  }
  S.markersAlong = null;
  markersNear();
}

/** W jeździe pokazujemy znacznik dopiero, gdy jest blisko przed autem (jak w Google Maps), a nie 20 km dalej na horyzoncie. */
const MARK_AHEAD = 1200;
function markersNear(along = S.nav ? S.nav.along || 0 : null) {
  const drive = S.mode === 'nav' && along != null;
  if (drive && S.markersAlong != null && Math.abs(along - S.markersAlong) < 25) return;
  S.markersAlong = drive ? along : null;
  for (const m of S.markers.values()) {
    const on = !drive || m.at == null || (m.at - along > -40 && m.at - along < MARK_AHEAD);
    const el = m.getElement(); if (el.hidden === on) el.hidden = !on;
  }
}

// ---------- Tryby ekranu ----------
// W jeździe po Lublinie rysuje własny silnik: drogi z BDOT10k i wstęga. Podgląd i reszta Polski zostają na mapie.
const OMT_ROADS = ['minor-case', 'minor', 'mid-case', 'mid', 'main-case', 'main', 'major-case', 'major', 'sidewalk', 'sidewalk-mid', 'sidewalk-main', 'road-edge-minor', 'road-edge-mid', 'road-edge-main', 'road-edge-major', 'asphalt-minor', 'asphalt-mid', 'asphalt-main', 'asphalt-major', 'lane-line', 'lane-div'];
function roadLabels() {
  if (!NEW) return;
  const drive = S.mode === 'nav';
  const own = drive && S.cityCover === true;
  if (S.city) { S.city.drive = own; S.city.navOn = drive && NEW; } // wstęga, groty i znacznik także poza Lublinem
  const vis = (ids, on) => { for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };
  vis(['road-label'], !drive);
  vis(OMT_ROADS, !own);
  vis(['sel-glow', 'sel-case', 'sel-line', 'sel-core', 'sel-chevron', 'jam-line'], !(own || (drive && NEW))); // trasę pokazuje wstęga 3D, korek też na niej
}
// Auto, kamera i wstęga jadą po tym samym torze, dopasowanym do jezdni własnej mapy.
function cityRoute(sFrom = S.pathWin && S.nav && S.pathWin.route === S.nav.route ? S.pathWin.s0 : 0) {
  if (!NEW || !S.city) return;
  const c = S.nav && S.nav.route.coords;
  if (!c) { S.pathWin = null; cam.path = null; S.city.setRoute(null); for (const m of crossMarkers.values()) m.remove(); crossMarkers.clear(); return; }
  // Tor, wstęgę i asfalt liczymy dla okna trasy: od miejsca auta przez cały odcinek w zasięgu danych miasta, a co najmniej 6 km.
  // Dalej okno przesuwa się w trakcie jazdy (camLoop). Liczenie od razu dla 400 km blokowało telefon na kilka minut.
  const line = S.nav.route.line; const cum = line.cum; const n = c.length;
  let i0 = 0; { let lo = 0; let hi = n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cum[m] <= sFrom) lo = m; else hi = m - 1; } i0 = lo; }
  let j = i0;
  if (S.cityTiles) {
    const { grid, set } = S.cityTiles;
    const inside = ([x, y]) => { const m = toMerc(x, y); const i = Math.floor(m[0] / grid); const k = Math.floor(m[1] / grid); for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (set.has(`${i + a}_${k + b}`)) return true; return false; };
    if (inside(c[i0])) while (j < n - 1 && inside(c[j + 1])) j++;
  }
  let i1 = j; while (i1 < n - 1 && cum[i1] < cum[i0] + 6000) i1++;
  i1 = Math.min(n - 1, i1 + 1);
  if (i1 - i0 < 1) { S.pathWin = null; cam.path = null; S.city.setRoute(null); S.nav.cross = []; return; }
  const s0 = cum[i0]; const endS = i1 >= n - 1 ? Infinity : cum[i1];
  S.pathWin = { route: S.nav.route, s0, s1: endS };
  const cc = c.slice(i0, i1 + 1);
  const K = 1 / Math.cos((cc[0][1] * Math.PI) / 180);
  const steps = S.nav.route.steps || [];
  const inWin = (st) => st.at >= s0 && st.at <= endS;
  const lefts = steps.filter((st) => st.type === 'turn' && /left/.test(st.modifier || '') && inWin(st)).map((st) => st.at);
  const turns = steps.filter((st) => wantsArrow(st) && st.at > 0 && inWin(st)).map((st) => st.at);
  const path = { ...drivePath(cc.map(([x, y]) => toMerc(x, y)), K, null), K }; // oś trasy OSM, ta sama co drogi na mapie
  if (s0) path.along = path.along.map((a) => a + s0);
  path.fill = [];
  // poza oknem kamera jedzie po zwykłej linii trasy
  cam.path = (s) => (s >= s0 && s <= endS ? pathAt(path, s, fromMerc) : pointAt(line, s));
  S.nav.cross = [];
  S.city.setRoute(path, turns);
  citySigns();
}
/** Znaki ograniczeń: po każdej nowej trasie i po dociągnięciu limitów. */
function citySigns() {
  if (!NEW || !S.city || !S.city.path || !S.nav) return;
  S.city.setSigns(speedSigns(S.city.path, S.nav.route.limits, null));
}
// osie jezdni BDOT (axes.bin) nie są już pobierane: tor biegnie po trasie
async function loadAxes() {
  try {
    const idx = await (await fetch(`${CONFIG.cityBase}index.json`)).json();
    const r = await fetch(`${CONFIG.cityBase}axes.bin`); if (!r.ok || !idx.axesOrg) return;
    S.cityTiles = { grid: idx.grid, set: new Set((idx.roads || []).map(([i, j]) => `${i}_${j}`)) };
    S.axes = parseAxes(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(), idx.axesOrg);
    if (S.nav) cityRoute();
  } catch { /* bez osi tor biegnie po trasie */ }
}
function setMode(m) {
  S.mode = m;
  S.markersAlong = null; markersNear();
  show('search', m !== 'nav');
  show('hint', m === 'idle' && !S.dest);
  show('preview', m === 'preview');
  show('nav-panel', m === 'nav');
  show('maneuver', m === 'nav');
  show('speedbox', m === 'nav' && travel().id !== 'pedestrian');
  show('btn-report', m === 'nav');
  show('btn-sound', m === 'nav');
  show('btn-quick', m === 'nav');
  show('btn-fuel', m === 'nav' && travel().id === 'auto');
  show('btn-mic-nav', m === 'nav' && POB.mikro);
  POB.zamknij();
  if (m !== 'nav') show('quick', false);
  show('btn-locate', m !== 'nav');
  show('puck', m === 'nav');
  show('btn-resume', false);
  if (m !== 'nav') { show('banner', false); show('section', false); document.body.classList.remove('has-section'); }
  const lift = m === 'preview' ? window.innerHeight * 0.5 : m === 'nav' ? 110 : 0;
  document.documentElement.style.setProperty('--attr-lift', `${Math.round(lift)}px`);
  $('fabs').style.bottom = m === 'preview' ? `calc(var(--safe-b) + ${Math.round(window.innerHeight * 0.5)}px)` : '';
}

$('btn-cancel').onclick = () => {
  if (S.pickFrom) endPick();
  S.from = null; syncFrom(); S.wybor = null; zerujWybor();
  S.routes = []; S.dest = null; clearMarkers(); drawRoutes();
  if (destMarker) { destMarker.remove(); destMarker = null; }
  input.value = '';
  setMode('idle');
};

// ---------- Nawigacja ----------
function startNav({ sim = false } = {}) {
  const route = S.routes[S.sel];
  if (!route) return;
  if (!sim && !S.pos) { toast('Brak sygnału GPS. Wyjdź na otwartą przestrzeń albo użyj symulacji.', 4000); return; }
  if (jestWybor() && !route.wybrana) { S.wybor = null; zerujWybor(); } // kierowca wybrał inną kartę
  S.wyborZjazdy = []; S.wyborStart = route.coords[0];
  voice.unlock();
  lockScreen();
  if (!sim) saveSession();
  voice.prefetch([travel().say.go, 'Przeliczam trasę', travel().say.arrive, 'Koniec odcinka', 'Skręć w lewo', 'Skręć w prawo',
    ...new Set((route.steps || []).map((st) => st.short || st.text).filter(Boolean))]);
  if (travel().limits && !route.limitsTried) {
    route.limitsTried = true;
    loadRouteLimits(CONFIG.limitsUrl, route).then((r) => { hd.status = { ...hd.status, limits: r.ok ? `ok (${Math.round(r.covered * 100)}% trasy ma znany limit)` : 'niedostępne' }; if (r.ok && S.nav && S.nav.route === route) citySigns(); if (r.ok && S.nav && S.nav.route === route) paintRoute(S.nav.paintedAlong || 0); }).catch(() => {});
  }
  if (!route.hz) applyHazards([route]);

  const items = itemsFor(route);

  S.nav = {
    route,
    guidance: new Guidance(route, { profile: travel().guide }),
    watch: new HazardWatch(items),
    loadedTo: route.distance > 80000 ? WINDOW_M : route.distance,
    loading: false,
    trackers: route.hz.secs.map((s) => ({ s, t: new SectionTracker(s, s.limit) })),
    lastReroute: 0,
    lastAdvice: 0,
    sectionHold: null,
    arrivedTimer: null,
    trip: new TripRecorder(),
  };
  setupRoad(S.nav);
  S.follow = true;
  S.heading = route.line.coords.length > 1 ? bearing(route.line.coords[0], route.line.coords[1]) : 0;
  setMode('nav');
  renderHazardMarkers(route);
  $('btn-sound').innerHTML = voice.enabled ? icon.sound(24) : icon.mute(24);
  if (meMarker) { meMarker.remove(); meMarker = null; }
  document.activeElement && document.activeElement.blur();
  $('results').hidden = true;
  const start = S.pos && !S.from ? [S.pos.lng, S.pos.lat] : route.coords[0];
  setFov(NAV_FOV);
  drawLanes(S.nav);
  document.body.classList.add('driving');
  S.closeK = 0; S.closeUntil = null;
  S.mode = 'nav'; roadLabels(); cityRoute(); drawRoutes(); // alternatywy znikają już przy starcie
  cam.s = null; cam.v = 0;
  cam.place({ center: start, bearing: S.heading, zoom: travel().zoom(0), pitch: camPitch() });
  map.easeTo({ center: start, zoom: travel().zoom(0), pitch: camPitch(), bearing: S.heading, duration: 900, padding: camPadding() });
  placePuck();
  // Pierwsza wypowiedź musi wyjść od razu z dotknięcia „Start”: tylko wtedy iPhone odblokuje mowę na całą jazdę.
  voice.say(travel().say.go, { prio: 3, ttl: 4000 });
}

// Szersze pole widzenia podczas jazdy: perspektywa drogi zamiast widoku z góry.
const NAV_FOV = 50; const MAP_FOV = 36.87;
const setFov = (d) => { try { if (map.setVerticalFieldOfView) map.setVerticalFieldOfView(d); } catch { /* starsza mapa: zwykła perspektywa */ } };
const cam = new ChaseCam();
const CLOSE_PITCH = 90 - (Math.atan2(CLOSE_CAM.height, CLOSE_CAM.back) * 180) / Math.PI;

/** Niska kamera: stała, gdy tak wybrano, a w innych widokach sama przed skrzyżowaniem i za budynkiem, z powrotem 100 m dalej. */
function closeTick(dt, p) {
  if (!NEW || !settings.tilt || travel().costing !== 'auto' || !S.nav) { S.closeK = 0; return; }
  const prof = cameraProfile(settings.cameraProfile); const along = cam.s || 0;
  let target = 1;
  if (!prof.close) {
    S.closeCheck = (S.closeCheck || 0) - dt;
    if (S.closeCheck <= 0) {
      S.closeCheck = 0.3;
      const g = S.nav.lastG; const nextAt = g && wantsArrow(g.next) ? g.next.at : null;
      S.closeUntil = closeUntil({ along, kmh: (cam.v || 0) * 3.6, nextAt, blocked: viewBlocked(p, along), until: S.closeUntil });
    }
    target = along < (S.closeUntil ?? -1) ? 1 : 0;
  }
  const k = S.closeK || 0; const nk = k + (target - k) * (1 - Math.exp(-dt / CLOSE_CAM.tau));
  S.closeK = Math.abs(nk - target) < 0.002 ? target : nk;
  // ściana za plecami: kamera dojeżdża do auta, zamiast wchodzić w budynek
  S.tightHold = Math.max(0, (S.tightHold || 0) - dt);
  if (S.closeK > 0.5 && sightFrom(p.center, p.bearing, closeDist(), CLOSE_PITCH)) S.tightHold = 1.5;
  S.tight = (S.tight || 0) + ((S.tightHold > 0 ? 1 : 0) - (S.tight || 0)) * (1 - Math.exp(-dt / 0.45));
  cam.bearingTau = lerp(prof.bearingTau, 0.5, S.closeK); // nisko kamera musi szybciej wchodzić w zakręt, inaczej ląduje w ścianie
  if (S.city) S.city.ribbonW = lerp(RIBBON_WIDE, CLOSE_CAM.ribbon, S.closeK);
}

const closeDist = () => lerp(Math.hypot(CLOSE_CAM.height, CLOSE_CAM.back), 13, S.tight || 0);

/** Czy budynek przecina linię wzroku z kamery stojącej `dist` metrów od auta pod danym kątem. */
function sightFrom(center, bearingDeg, dist, pitch, to = center) {
  if (!S.city || !S.city.sightBlocked) return false;
  const pr = (pitch * Math.PI) / 180; const back = dist * Math.sin(pr); const br = (bearingDeg * Math.PI) / 180;
  const from = [center[0] - (back * Math.sin(br)) / (111320 * Math.cos((center[1] * Math.PI) / 180)), center[1] - (back * Math.cos(br)) / 110540];
  return S.city.sightBlocked(from, dist * Math.cos(pr), to);
}

/** Czy z wysokiej kamery budynek zasłania auto albo drogę tuż przed nim. Liczone zawsze dla wysokiej, bo inaczej niska kamera sama by się odwoływała. */
function viewBlocked(p, along) {
  const line = S.nav.route.line; const f = window.innerHeight / 2 / Math.tan((NAV_FOV * Math.PI) / 360);
  const dist = (f / (512 * 2 ** p.zoom)) * 40075016.68 * Math.cos((p.center[1] * Math.PI) / 180);
  return sightFrom(p.center, p.bearing, dist, p.pitch) || sightFrom(p.center, p.bearing, dist, p.pitch, pointAt(line, Math.min(line.total, along + 40)).point);
}
const SKY_RATIO = 2048 / 683; // proporcje obrazów nieba
let camLast = 0; let skyX = null;
const X5_POD = document.documentElement.classList; // X5 System: „x5-pod” = mapa schowana pod Startem
const fpsWatch = { t0: 0, n: 0 };
function camLoop(now) {
  requestAnimationFrame(camLoop);
  // jeśli w jeździe obraz idzie poniżej ~18 klatek na sekundę, przełączamy na „Lekka” (chyba że jakość wybrano ręcznie)
  if (NEW && S.mode === 'nav' && !document.hidden && !settings.qualityChosen && !qualityProfile(settings.quality).lite) {
    if (!fpsWatch.t0 || now - fpsWatch.last > 500) { fpsWatch.t0 = now; fpsWatch.n = 0; }
    fpsWatch.n++; fpsWatch.last = now;
    if (now - fpsWatch.t0 > 12000) {
      if ((fpsWatch.n * 1000) / (now - fpsWatch.t0) < 18) { settings.quality = 'lite'; settings.autoLite = true; saveSettings(settings); applyProfiles(); toast('Włączyłem jakość „Lekka”, żeby obraz był płynny'); }
      fpsWatch.t0 = now; fpsWatch.n = 0;
    }
  }
  if (S.mode !== 'nav' || !S.nav || !S.follow || document.hidden || X5_POD.contains('x5-pod')) { camLast = now; return; }
  if (S.city && S.city.lite && qualityProfile(settings.quality).lite && now - camLast < 30) return; // ~33 kl./s tylko w „Lekkiej”; inaczej zgodnie z odświeżaniem ekranu
  const dt = Math.min(0.25, (now - camLast) / 1000) * (S.sim ? (S.simSpeedup || 1) : 1); camLast = now;
  if (map.isEasing()) { const c = map.getCenter(); cam.place({ center: [c.lng, c.lat], bearing: map.getBearing(), zoom: map.getZoom(), pitch: map.getPitch() }); return; }
  const p = cam.tick(dt);
  if (!p) return;
  if (S.city) S.city.along = cam.s - (cam.lag || 0) - 1;
  // okno toru i wstęgi przesuwa się przed autem
  if (S.mode === 'nav' && S.pathWin && S.pathWin.route === (S.nav && S.nav.route) && S.pathWin.s1 !== Infinity && cam.s > S.pathWin.s1 - 1500) cityRoute(Math.max(0, cam.s - 150));
  closeTick(dt, p);
  const k = S.closeK || 0;
  const zoom = k ? lerp(p.zoom, zoomForDistance(closeDist(), p.center[1], window.innerHeight, NAV_FOV), k) : p.zoom;
  const pitch = k ? lerp(p.pitch, CLOSE_PITCH, k) : p.pitch;
  map.jumpTo({ center: p.center, bearing: p.bearing, zoom, pitch, padding: camPadding() });
  if (k !== S.closeShown) { S.closeShown = k; placePuckY(); }
  const pv = document.getElementById('puck-svg');
  if (pv) pv.style.transform = `rotate(${p.carOffset.toFixed(1)}deg)`;
  if (S.city) { S.city.carHd = NEW && S.nav ? p.bearing + p.carOffset : null; $('puck').classList.toggle('solid', S.city.carHd != null); }
  S.nav.cam = { c: [...p.center], hd: p.bearing, zoom: p.zoom };
  fitSky();
  if (!skyH) skyH = $('sky').clientHeight; // wysokość nieba z pamięci: odczyt w każdej klatce wymuszał przeliczenie układu strony
  const x = (-p.bearing / 360) * (skyH * SKY_RATIO); // panorama przesuwa się razem z kierunkiem jazdy
  if (skyX == null || Math.abs(x - skyX) > 0.3) { skyX = x; $('sky').style.backgroundPositionX = `${x.toFixed(1)}px`; }
}
let skyH = 0; window.addEventListener('resize', () => { skyH = 0; });
requestAnimationFrame(camLoop);

// Niebo i mgiełka muszą kończyć się dokładnie na horyzoncie mapy, także po zmianie pochylenia.
function fitSky() {
  if (!NEW) return;
  const h = window.innerHeight; const pad = camPadding(); const cy = pad.top + (h - pad.top - pad.bottom) / 2;
  const pitch = map.getPitch() * Math.PI / 180; const f = (h / 2) / Math.tan((NAV_FOV * Math.PI / 180) / 2);
  const y = Math.round(Math.max(40, cy - f * Math.tan(Math.PI / 2 - pitch)));
  if (y !== fitSky.y) { fitSky.y = y; document.documentElement.style.setProperty('--horizon', `${y}px`); }
}
function camPitch() {
  if (!settings.tilt) return 0;
  if (NEW && travel().costing === 'auto') return cameraProfile(settings.cameraProfile).pitch;
  const t = travel();
  return t.camPitch && S.nav ? t.camPitch(S.nav.kmh || 0) : t.pitch;
}

/** X5 System (radio w aucie, ekran poziomy): panele stoją w lewej kolumnie, więc mapa i auto przesuwają się w prawo. */
let sideCache = null;
window.addEventListener('resize', () => { sideCache = null; });
function sideW() {
  if (sideCache != null) return sideCache;
  const html = document.documentElement;
  if (!html.classList.contains('x5') || window.innerWidth < 900) return (sideCache = 0);
  const cs = getComputedStyle(html);
  return (sideCache = Math.round((parseFloat(cs.getPropertyValue('--x5w')) || 548) + 2 * (parseFloat(cs.getPropertyValue('--x5g')) || 16)));
}

function camPadding() {
  const h = window.innerHeight;
  const k = S.closeK || 0; // niska kamera: auto niżej na ekranie, więcej widać przed nim
  return { top: Math.round(h * lerp(0.46, 2 * CLOSE_CAM.carY - 1, k)), bottom: Math.round(40 * (1 - k)), left: sideW(), right: 0 };
}

function placePuckY() {
  const h = window.innerHeight; const p = camPadding();
  $('puck').style.top = `${p.top + (h - p.top - p.bottom) / 2}px`;
  $('puck').style.left = p.left ? `${p.left + (window.innerWidth - p.left - p.right) / 2}px` : '';
}

function placePuck() {
  placePuckY();
  const puck = $('puck');
  puck.innerHTML = `<svg viewBox="0 0 64 64" id="puck-svg" aria-hidden="true"><path d="M32 8 L47 50 L32 42 L17 50Z" fill="#F5FAFF" stroke="#00D9FF" stroke-width="3" stroke-linejoin="round"/></svg>`;
}
window.addEventListener('resize', () => { if (S.mode === 'nav') placePuck(); });

let wlWanted = false;
async function lockScreen() {
  wlWanted = true;
  try { if (navigator.wakeLock) S.wl = await navigator.wakeLock.request('screen'); } catch { /* np. słaba bateria */ }
}
function unlockScreen() {
  wlWanted = false;
  try { S.wl && S.wl.release(); } catch { /* ignoruj */ }
  S.wl = null;
}
document.addEventListener('visibilitychange', () => { if (wlWanted && document.visibilityState === 'visible') lockScreen(); });

function smoothHeading(target) {
  const d = ((target - S.heading + 540) % 360) - 180;
  S.heading = (S.heading + d * 0.45 + 360) % 360;
  return S.heading;
}

function navTick(fix) {
  if (!S.sim && Date.now() - (S.sessT || 0) > 5000) saveSession();
  const N = S.nav;
  if (!N) return;
  const g = N.guidance.update(fix);
  const speedMs = fix.speed || 0;
  const kmh = Math.round(speedMs * 3.6);

  // Kierunek kamery: z GPS przy ruchu, inaczej wg trasy.
  let target = S.heading;
  const cmp = travel().compass ? compass.get() : null;
  if (fix.heading != null && isFinite(fix.heading) && speedMs > (cmp != null ? 1.1 : 1.5)) target = fix.heading;
  else if (cmp != null) target = cmp;
  else if (g.next && N.route.line) target = trackBearing(N.route, g.along);
  const hd = smoothHeading(target);

  // Prędkość i limit
  $('speed-v').textContent = String(kmh);
  const lim = limitAt(N.route, g.along);
  const limEl = $('limit');
  limEl.hidden = !lim;
  if (lim) { limEl.textContent = lim; }
  const over = lim ? kmh > lim + 2 : false;
  limEl.classList.toggle('over', over);
  const ring = speedRing(kmh, lim);
  const sp = $('speed');
  sp.style.setProperty('--p', ring.pct.toFixed(1));
  sp.dataset.state = ring.state;
  sp.dataset.notch = ring.notch ? '1' : '0';
  $('puck').dataset.state = ring.state;

  // Karta manewru
  const nx = g.next;
  if (N.arrowIcon !== nx.icon) { N.arrowIcon = nx.icon; $('m-arrow').innerHTML = arrow(nx.icon, 50); } // tylko przy zmianie manewru
  $('m-dist').textContent = nx.type === 'arrive' && g.distToNext < 30 ? 'Cel' : fmtDist(g.distToNext);
  $('m-text').textContent = nx.text.replace(/,? ?kierunek: [^.]+\.?$/, '');
  { // drogowskaz i pasy ruchu przed manewrem
    const sign = $('m-sign'); const near = g.distToNext < 1500;
    sign.hidden = !(nx.toward && near);
    if (!sign.hidden && sign.textContent !== nx.toward) sign.textContent = nx.toward;
    // Pasy: najpierw te dla manewru z dużej strzałki, a mijane skrzyżowanie tylko z podpisem, żeby nie przeczyło strzałce.
    const lanes = $('m-lanes'); const win = Math.max(250, speedMs * 12);
    const nearMan = !!nx.lanes && g.distToNext < win && g.distToNext > 8;
    const jn = nearMan ? null : junctionAhead(N.junctions, g.along, win);
    const pass = !!jn && Math.abs(jn.at - nx.at) > 40;
    const cur = nearMan ? nx.lanes : jn ? jn.lanes : null;
    N.pasyX5 = cur ? { l: cur, mij: pass } : null; // X5 System rysuje te same pasy na Starcie
    lanes.hidden = !cur;
    document.body.classList.toggle('has-lanes', !!cur);
    if (cur && N.lanesShown !== cur) { N.lanesShown = cur; lanes.innerHTML = (pass ? '<small>Na najbliższym skrzyżowaniu</small>' : '') + lanesHtml(cur); }
    if (nearMan && N.lanesIdx !== g.nextIdx) {
      N.lanesIdx = g.nextIdx;
      const say = laneAdvice(nx.lanes, nx.modifier);
      if (say && g.distToNext > 120) voice.say(say, { prio: 2 });
    }
  }
  { // postęp do manewru i wyróżnienie tuż przed skrętem
    const prevAt = g.nextIdx > 0 ? N.route.steps[g.nextIdx - 1].at : 0;
    const span = Math.max(150, Math.min(900, nx.at - prevAt));
    $('m-prog').style.width = `${Math.round(Math.max(0, Math.min(1, 1 - g.distToNext / span)) * 100)}%`;
    $('maneuver').classList.toggle('hot', wantsArrow(nx) && g.distToNext < 120);
  }
  $('n-prog').style.width = `${Math.round(Math.max(0, Math.min(1, g.along / (N.route.distance || 1))) * 1000) / 10}%`;

  // Czas i dystans
  if (N.trafficK) g.remTime *= N.trafficK; // czas z bieżącym ruchem
  trafficTick(N, g, fix);
  const arr = new Date((fix.t || Date.now()) + g.remTime * 1000);
  $('n-time').textContent = fmtDuration(g.remTime);
  $('n-dist').textContent = fmtDist(g.remaining);
  $('n-eta').textContent = `${String(arr.getHours()).padStart(2, '0')}:${String(arr.getMinutes()).padStart(2, '0')}`;

  // Ostrzeżenia
  N.along = g.along;
  minieteWybor(N, fix);
  markersNear(g.along);
  if (N.trip) N.trip.add(fix);
  const w = N.watch.update(g.along, speedMs, lim);
  showBanner(w, kmh, lim);
  if (settings.roadAlerts !== false && N.road) {
    const rw = N.road.update(g.along, speedMs, lim);
    if (settings.hazardsVoice) for (const t of rw.say) voice.say(t, { prio: 2 });
    if ($('banner').hidden && $('section').hidden && rw.ahead) showRoadBanner(rw.ahead, kmh);
  }
  if (settings.hazardsVoice) {
    for (const t of w.say) voice.say(t, { prio: w.level === 'final' ? 4 : 2 });
  }
  if (w.level === 'final' && w.say.length) voice.beep(1000, 160);
  for (const t of g.spoken) voice.say(t, { prio: /^Za /.test(t) ? 1 : 3 });

  // Odcinkowe pomiary
  updateSections(N, g, fix);

  // Chip z dalszym zdarzeniem (nie fotoradar)
  const far = N.route.hz.cams.find((h) => h.along > g.along + 1000 && !['camera', 'redlight'].includes(h.type) && h.along - g.along < 12000);
  const chip = $('n-chip');
  chip.hidden = !far;
  if (far) chip.innerHTML = `${icon.warn(16)}${TYPES[far.type].label} za ${fmtDist(far.along - g.along)}`;

  maybeExtendHazards(N, g.along);
  updateRoadArrow(N, g);
  N.lastG = g;
  if (N.paintedAlong == null || g.along - N.paintedAlong > 120) { N.paintedAlong = g.along; paintRoute(g.along); }
  if (N.aheadAlong == null || g.along - N.aheadAlong > 35 || g.along < N.aheadAlong) { N.aheadAlong = g.along; drawAhead(N, g.along); }
  if (settings.ortho !== false && CONFIG.ortoUrl && (N.ortoAlong == null || Math.abs(g.along - N.ortoAlong) > 300)) { N.ortoAlong = g.along; prefetchOrto(N.route.line, g.along); }

  // Kamera i znacznik pojazdu: tu tylko nowy odczyt, płynny ruch liczy camLoop w każdej klatce
  const onRoute = g.offDist < 25 && !!g.point;
  const c = onRoute ? g.point : [fix.lng, fix.lat];
  N.kmh = kmh;
  const baseZoom = travel().zoom(kmh);
  if (!cam.center) { const mc = map.getCenter(); cam.place({ center: [mc.lng, mc.lat], bearing: map.getBearing(), zoom: map.getZoom(), pitch: map.getPitch() }); }
  cam.fix({ along: g.along, line: N.route.line, onRoute, lng: fix.lng, lat: fix.lat, speed: speedMs, heading: fix.heading, zoom: (settings.tilt ? baseZoom : baseZoom - 1) + (NEW && travel().costing === 'auto' ? cameraProfile(settings.cameraProfile).zoom : 0), pitch: camPitch() });
  if (!S.follow && navMarker) { navMarker.setLngLat(c); navMarker.setRotation(hd); }

  // Zjechanie z trasy
  const now = Date.now();
  if (g.offRoute && now - N.lastReroute > 6000) {
    N.lastReroute = now;
    reroute(fix);
  }
  if (g.arrived && !N.arrivedTimer) {
    voice.say(travel().say.arrive, { prio: 3 });
    toast(travel().say.arrive, 5000);
    N.arrivedTimer = setTimeout(endNav, 6000);
  }
}

// Strzałka skrętu na jezdni: pokazujemy ją na ostatnich ~220 m przed skrętem (nie przy jeździe prosto).
// Szewrony tylko na odcinku przed autem, nie na przejechanym.
function drawAhead(N, along) {
  const src = map.getSource('ahead');
  if (!src) return;
  const coords = sliceLine(N.route.line, along + 45, Math.min(N.route.line.total, along + 1500));
  src.setData(coords && coords.length > 1 ? { type: 'Feature', geometry: { type: 'LineString', coordinates: coords } } : emptyFC());
}

// Nazwa ulicy stoi nad miejscem skrętu, żeby od razu było wiadomo, w którą przecznicę wjechać.
let chipMarker = null; let chipKey = null; const crossMarkers = new Map();
/** Nazwa na tabliczce przy skręcie: bez „Aleja/ulica/plac”, imion i tytułów, ale nigdy samo ostatnie słowo („Polskich”). */
const STREET_PREFIX = /^(aleja|al\.|ulica|ul\.|plac|pl\.|rondo|osiedle|os\.|most)\s+/i;
const TITLES = /^(księdza|ks\.|prezydenta|generała|gen\.|marszałka|świętego|św\.|biskupa|kardynała|profesora|prof\.|doktora|dr|majora|pułkownika|płk\.|kapitana|porucznika|hetmana|króla|królowej)\s+/i;
function shortStreet(n) {
  let t = String(n || '').trim(); if (/\d$/.test(t) && t.length < 12) return t;
  t = t.replace(STREET_PREFIX, '').replace(TITLES, '');
  const w = t.split(' ');
  // „Władysława Kunickiego” -> „Kunickiego”, „Gabriela Narutowicza” -> „Narutowicza”: imię (dopełniacz na -a/-ego) przed nazwiskiem
  if (w.length === 2 && /^[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+(a|ego)$/.test(w[0]) && !/(ych|ich)$/.test(w[1])) return w[1];
  if (w.length >= 3 && /^[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+(a|ego)$/.test(w[0]) && w.slice(1).every((x) => /^[A-ZĄĆĘŁŃÓŚŹŻ]/.test(x))) return w.slice(1).join(' ');
  return t;
}
function turnChip(N, nx, g) {
  cam.turnAt = nx && wantsArrow(nx) ? nx.at : null;
  const name = nx && wantsArrow(nx) && g.distToNext < 500 && g.distToNext > 8 ? nx.name || nx.ref : null;
  const key = name ? `${g.nextIdx}:${name}` : null;
  if (key === chipKey) return;
  chipKey = key;
  if (chipMarker) { chipMarker.remove(); chipMarker = null; }
  if (!name) return;
  const el = document.createElement('div'); el.className = 'turn-chip'; el.textContent = shortStreet(name);
  const at = cam.path ? cam.path(nx.at).point : pointAt(N.route.line, nx.at).point;
  chipMarker = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(at).addTo(map);
}

// Najbliższe przecznice: po jednej tabliczce na skrzyżowanie, tylko dwie naraz.
function crossChips(N, nx, g) {
  const turn = nx && nx.name ? shortStreet(nx.name) : null;
  const list = (N.cross || []).filter((c) => c.at > g.along + 15 && c.at < g.along + 350 && !(turn && (turn.endsWith(c.name) || Math.abs(c.at - nx.at) < 40))).slice(0, 2);
  const keep = new Set(list.map((c) => c.at + c.name));
  for (const [k, m] of crossMarkers) if (!keep.has(k)) { m.remove(); crossMarkers.delete(k); }
  for (const c of list) {
    const k = c.at + c.name; if (crossMarkers.has(k)) continue;
    const el = document.createElement('div'); el.className = 'cross-chip'; el.textContent = c.name;
    crossMarkers.set(k, new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(c.point).addTo(map));
  }
}

function updateRoadArrow(N, g) {
  const src = map.getSource('arrow');
  if (!src) return;
  const nx = g.next;
  if (NEW) turnChip(N, nx, g); // tabliczki przecznic na jezdni myliły (właściciel): zostaje tylko nazwa ulicy, w którą skręcamy
  const want = !NEW && wantsArrow(nx) && g.distToNext < 220 && g.distToNext > 6; // w nowym wyglądzie zakręt pokazuje sama wstęga
  const key = want ? g.nextIdx : null;
  if (key === N.arrowIdx) return;
  N.arrowIdx = key;
  if (!want) { src.setData(emptyFC()); return; }
  const arrowGeo = maneuverArrow(N.route.line, nx.at);
  if (!arrowGeo) { src.setData(emptyFC()); return; }
  src.setData({ type: 'FeatureCollection', features: [
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: arrowGeo.shaft } },
    { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [arrowGeo.head] } },
  ] });
}

function trackBearing(route, along) {
  const a = Math.min(route.line.total, along);
  let i = 0;
  while (i < route.line.cum.length - 2 && route.line.cum[i + 1] < a) i++;
  return bearing(route.line.coords[i], route.line.coords[i + 1]);
}

function showRoadBanner(it, kmh) {
  const d = describeRoad(it, it.dist);
  const b = $('banner');
  b.hidden = false;
  b.className = `glass ${it.tooFast ? 'alert' : 'info'}`;
  $('b-ico').innerHTML = (icon[it.kind === 'curve' ? 'curve' : it.kind] || icon.warn)(26);
  $('b-title').textContent = `${d.title} za ${fmtDist(it.dist)}`;
  $('b-sub').textContent = it.kind === 'curve' ? `${d.sub} · jedziesz ${kmh}` : d.sub;
}

function showBanner(w, kmh, lim) {
  const b = $('banner');
  const h = w.ahead[0];
  if (!h || w.level === 'none') { b.hidden = true; return; }
  b.hidden = false;
  b.className = `glass ${w.level === 'final' ? 'final' : w.level === 'alert' ? 'alert' : 'info'}`;
  $('b-ico').innerHTML = (icon[h.type] || icon.warn)(26);
  $('b-title').textContent = `${TYPES[h.type].label} za ${fmtDist(h.dist)}`;
  const hl = h.limit || lim;
  const parts = [];
  if (hl && (h.type === 'camera' || h.type === 'redlight' || h.type === 'section')) parts.push(`Limit ${hl} km/h`);
  parts.push(`jedziesz ${kmh}`);
  $('b-sub').textContent = parts.join(' · ');
}

function updateSections(N, g, fix) {
  const t = fix.t || Date.now();
  let active = null;
  for (const tr of N.trackers) {
    const st = tr.t.update(g.along, t);
    tr.st = st;
    if (st.phase === 'inside') active = tr;
    if (st.phase === 'done' && !tr.announced) {
      tr.announced = true;
      N.sectionHold = { tr, until: Date.now() + 9000 };
      voice.say(`Koniec odcinka. Średnia ${Math.round(st.avgKmh)}${st.over ? ', powyżej limitu' : ''}`);
    }
  }
  const hold = N.sectionHold && Date.now() < N.sectionHold.until ? N.sectionHold.tr : null;
  const tr = active || hold;
  const el = $('section');
  if (!tr) { el.hidden = true; document.body.classList.remove('has-section'); return; }
  const st = tr.st;
  el.hidden = false;
  document.body.classList.add('has-section');
  el.className = `glass ${st.phase === 'done' ? 'done' : ''}`;
  const lim = st.limit;
  if (st.phase === 'inside') {
    let advice = '';
    if (st.over && lim && st.allowedKmh != null) {
      // Gdy średnia jest już nie do odrobienia, podawanie „zwolnij do 3 km/h” byłoby absurdem.
      const lost = st.allowedKmh < lim * 0.35;
      advice = lost
        ? `<div class="s-advice">Średnia już powyżej limitu. Jedź zgodnie z ograniczeniem do końca odcinka</div>`
        : `<div class="s-advice">Zwolnij do ${Math.floor(st.allowedKmh)} km/h, żeby zmieścić się w limicie średniej</div>`;
      if (Date.now() - N.lastAdvice > 25000) {
        N.lastAdvice = Date.now();
        voice.say(lost ? `Średnia ${Math.round(st.avgKmh)}, powyżej limitu. Jedź zgodnie z ograniczeniem` : `Zwolnij do ${Math.floor(st.allowedKmh)}. Średnia ${Math.round(st.avgKmh)}, limit ${lim}`);
      }
    }
    el.innerHTML = `<div class="s-head"><span><i class="s-dot"></i>${TYPES.section.label}</span><span>${fmtDist(st.length)}</span></div>
      <div class="s-row"><div><div class="s-lbl">Twoja średnia na odcinku</div><div class="s-avg ${st.over ? 'over' : ''}">${Math.round(st.avgKmh)}<small>km/h</small></div></div>
      ${lim ? `<div><div class="s-lbl" style="text-align:right">Limit</div><div class="s-lim">${lim}</div></div>` : ''}</div>
      <div class="s-bar"><i style="width:${Math.round(st.progress * 100)}%"></i></div>
      <div class="s-rem"><span>Do końca odcinka</span><b>${fmtDist(st.remaining)}</b></div>${advice}`;
  } else {
    el.innerHTML = `<div class="s-head"><span><i class="s-dot"></i>Koniec odcinka</span><span>${fmtDist(st.length)}</span></div>
      <div class="s-row"><div><div class="s-lbl">Średnia na odcinku</div><div class="s-avg ${st.over ? 'over' : ''}">${Math.round(st.avgKmh)}<small>km/h</small></div></div>
      ${lim ? `<div><div class="s-lbl" style="text-align:right">Limit</div><div class="s-lim">${lim}</div></div>` : ''}</div>`;
  }
}

// Punkty drogowe (przejazdy kolejowe, progi, szkoły) z pliku budowanego przez bota; zakręty liczymy z geometrii trasy.
let roadPoints = null; let roadPointsP = null;
function loadRoadPoints() {
  if (!roadPointsP) {
    roadPointsP = fetch(CONFIG.roadPointsUrl).then((r) => (r.ok ? r.json() : null)).then((j) => { roadPoints = j ? unpackRoadPoints(j) : []; hd.status = { ...hd.status, roadPoints: roadPoints.length }; return roadPoints; }).catch(() => { roadPoints = []; return roadPoints; });
  }
  return roadPointsP;
}
function setupRoad(N) {
  N.road = new RoadWatch(buildRoadItems(N.route, roadPoints || []), N.road ? N.road.done : null);
  if (!roadPoints) loadRoadPoints().then(() => { if (S.nav === N) N.road = new RoadWatch(buildRoadItems(N.route, roadPoints), N.road.done); });
}

function applyNewRoute(N, route) {
  applyHazards([route]);
  const items = itemsFor(route);
  N.route = route;
  N.guidance.reset(route);
  N.loadedTo = 0;
  N.loading = false;
  N.watch = new HazardWatch(items);
  N.trackers = route.hz.secs.map((s) => ({ s, t: new SectionTracker(s, s.limit) }));
  S.routes = [route];
  S.sel = 0;
  setupRoad(N);
  N.trafficK = null; N.trafficT = 0; N.jams = []; drawJams(null);
  N.laneF = []; N.junctions = []; drawLanes(N); cityRoute();
  drawRoutes();
  renderHazardMarkers(route);
}

// Ruch w jeździe: co 3 minuty czas do celu z korkami, a gdy opóźnienie jest spore, sprawdzenie szybszej trasy.
const TRAFFIC_EVERY = 180000;
async function trafficTick(N, g, fix) {
  if (travel().costing !== 'auto' || N.trafficBusy || N.rerouting || g.remaining < 800) return;
  const now = Date.now();
  if (N.trafficT && now - N.trafficT < TRAFFIC_EVERY / (S.sim ? S.simSpeedup || 1 : 1)) return;
  N.trafficT = now; N.trafficBusy = true;
  const route = N.route; const along = g.along; const base = g.remTime / (N.trafficK || 1);
  try {
    const t = await fetchTraffic(routePoints(route.line, along), { client: clientId() });
    if (!t || S.nav !== N || N.route !== route) return;
    N.trafficK = base > 0 ? t.time / base : null;
    N.jams = jamsOnLine(t, route.line, along);
    drawJams(route, N.jams);
    const j = nextJam(N.jams, along);
    if (j && N.jamSaid !== Math.round(j.from / 200)) {
      N.jamSaid = Math.round(j.from / 200);
      const m = Math.max(1, Math.round((j.delay || 0) / 60));
      toast(`Korek za ${fmtDist(j.from - along)}: +${m} min`, 5000);
      if (settings.hazardsVoice) voice.say(`Korek za ${fmtDist(j.from - along)}, około ${m} minut opóźnienia`, { prio: 2 });
    }
    if ((t.delay || 0) >= 240 && !N.fasterShown) await checkFaster(N, t, fix);
  } finally { N.trafficBusy = false; }
}

async function checkFaster(N, cur, fix) {
  const dest = [S.dest.lng, S.dest.lat];
  let rs;
  try { // przy korku na trasie „po swojemu” proponujemy też zwykłą, ale z postojem i omijaniem, o które prosił kierowca
    const opt = { costing: 'auto', omijaj: S.omijaj, heading: (fix.speed || 0) > 1.5 ? fix.heading : null, avoidMinor: false, ...prefEx() }; const post = S.przez ? [[S.przez.lng, S.przez.lat]] : [];
    const po = punktyTrasy(fix, dest);
    const l = await Promise.all([getRoutes(CONFIG, [[fix.lng, fix.lat], ...post, dest], { ...opt, alternatives: !post.length }), po.length > post.length ? getRoutes(CONFIG, [[fix.lng, fix.lat], ...po, dest], { ...opt, alternatives: false }).then((x) => { x[0].wybrana = true; return x; }) : []]);
    rs = l.flat();
  } catch { return; }
  const ts = await Promise.all(rs.map((r) => fetchTraffic(routePoints(r.line), { client: clientId() })));
  let best = -1; let save = 0;
  ts.forEach((t, i) => { const w = t ? worthSwitch(cur.time, t.time) : 0; if (w > save) { save = w; best = i; } });
  if (best < 0 || S.nav !== N) return;
  N.fasterShown = true;
  const min = Math.round(save / 60);
  $('f-title').textContent = `Szybciej o ${min} min`;
  $('f-sub').textContent = `Dojazd za ${fmtDuration(ts[best].time)}`;
  show('faster', true);
  if (settings.hazardsVoice) voice.say(`Jest szybsza trasa, zysk ${min} minut`, { prio: 2 });
  const close = () => { show('faster', false); clearTimeout(timer); setTimeout(() => { if (S.nav === N) N.fasterShown = false; }, 600000); };
  const timer = setTimeout(close, 25000);
  $('f-no').onclick = close;
  $('f-yes').onclick = () => { close(); if (S.nav === N) { N.trafficK = null; N.trafficT = 0; if (!rs[best].wybrana) S.wyborPo = []; applyNewRoute(N, rs[best]); } };
}

// Zjechanie z trasy: najpierw jak najszybciej zwykła trasa od miejsca, w którym jesteśmy (jeden strzał do serwera,
// z kierunkiem jazdy, więc nie każe zawracać), a dopiero potem w tle wersja bez dróg gruntowych/serwisowych.
async function reroute(fix) {
  const N = S.nav;
  if (N.rerouting) return;
  N.rerouting = true;
  toast(travel().say.off, 4000);
  voice.say('Przeliczam trasę', { prio: 3 });
  const dest = [S.dest.lng, S.dest.lat];
  zjazdZWyboru(fix);
  const po = punktyTrasy(fix, dest);
  const head = (f) => ((f.speed || 0) > 1.5 ? f.heading : null);
  // poprawki z pamięci (pobrane przy liczeniu trasy do tego celu) — przeliczenie rusza od razu, bez czekania na sieć
  const fx = fixMemo.to && fixMemo.to[0] === dest[0] && fixMemo.to[1] === dest[1] ? fixMemo.list : await Promise.race([fixEx([fix.lng, fix.lat], dest), new Promise((r) => setTimeout(() => r([]), 600))]);
  fixEx([fix.lng, fix.lat], dest); // w tle odświeżamy pamięć
  try {
    const rs = await getRoutes(CONFIG, [[fix.lng, fix.lat], ...po, dest], { costing: travel().costing, alternatives: false, omijaj: S.omijaj, heading: head(fix), avoidMinor: false, ...prefEx(fx) });
    if (S.mode !== 'nav' || S.nav !== N) return;
    applyNewRoute(N, rs[0]);
  } catch {
    toast('Nie udało się przeliczyć trasy', 3500);
    return;
  } finally {
    N.rerouting = false;
  }
  if (travel().costing !== 'auto' || po.length) return;
  const quick = N.route;
  try { // dopracowanie w tle: podmieniamy tylko gdy jest lepsze i nadal jesteśmy na jej przebiegu
    const f2 = S.lastFix || fix;
    const rs2 = await getRoutes(CONFIG, [[f2.lng, f2.lat], dest], { costing: 'auto', alternatives: false, omijaj: S.omijaj, heading: head(f2), ...prefEx(fx) });
    if (S.mode !== 'nav' || S.nav !== N || N.route !== quick) return;
    if (!String(rs2.meta && rs2.meta.avoid).startsWith('poprawiona')) return;
    const now = S.lastFix || f2;
    if (project(rs2[0].line, [now.lng, now.lat]).dist > 25) return;
    applyNewRoute(N, rs2[0]);
  } catch { /* zostaje szybka trasa */ }
}

function endNav() {
  S.przez = null; S.omijaj = null; S.wybor = null; zerujWybor();
  const memento = S.nav && S.nav.trip && S.nav.trip.summary().meters >= TRIP.minDistM ? { ...S.nav.trip.toJSON(), title: S.dest ? S.dest.main : 'Podróż', date: Date.now() } : null;
  clearSession();
  compass.stop();
  voice.hold(false);
  clearTimeout(resumeTimer);
  if (navMarker) { navMarker.remove(); navMarker = null; }
  if (S.nav && S.nav.arrivedTimer) clearTimeout(S.nav.arrivedTimer);
  if (S.sim) { S.sim.stop(); S.sim = null; S.simSpeedup = 1; }
  S.nav = null;
  unlockScreen();
  clearMarkers();
  S.routes = []; S.dest = null; S.from = null; syncFrom();
  drawJams(null); show('faster', false); drawLanes(null);
  drawRoutes();
  if (destMarker) { destMarker.remove(); destMarker = null; }
  input.value = '';
  setMode('idle');
  setFov(MAP_FOV);
  document.body.classList.remove('driving');
  S.mode = 'idle'; roadLabels(); cityRoute();
  map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, zoom: 14, duration: 700 });
  if (S.pos) { meMarker = new maplibregl.Marker({ element: meEl() }).setLngLat([S.pos.lng, S.pos.lat]).addTo(map); }
  if (memento) { saveLastTrip(memento); setTimeout(() => showTrip(memento), 900); }
}

$('btn-start').onclick = async () => {
  if (travel().compass) compass.start();
  if (S.from) { // zaplanowana trasa była tylko do sprawdzenia: prowadzimy do celu od kierowcy
    if (S.dest.gps) { toast('Celem jest Twoja lokalizacja: wybierz inny cel', 3500); return; }
    if (!S.pos) { toast('Brak sygnału GPS', 3000); return; }
    S.from = null;
    await planRoute();
  }
  startNav();
};
$('btn-sim').onclick = () => {
  const route = S.routes[S.sel];
  if (!route) return;
  startNav({ sim: true });
  S.simSpeedup = 1; // tempo prawdziwej jazdy: to, co widać w symulacji, ma być tym, co widać w aucie
  S.sim = new Simulator(route, { speedKmh: travel().simKmh, speedup: S.simSpeedup, onFix: (f) => onFix(f) });
  S.sim.start();
  toast('Symulacja jazdy: dotknij prędkości, by ją zmienić', 4000);
};
$('btn-end').onclick = endNav;

// Dotknięcie prędkości w symulacji zmienia ją (30/50/90/130).
$('speed').onclick = () => {
  if (!S.sim) return;
  const seq = [30, 50, 90, 130];
  const cur = S.sim.fixed == null ? 0 : Math.round(S.sim.fixed * 3.6);
  const i = seq.findIndex((v) => v > cur + 1);
  if (i === -1) { S.sim.fixed = null; toast('Symulacja: jazda zgodnie z limitem', 1500); return; }
  S.sim.setSpeed(seq[i]);
  toast(`Symulacja: ${seq[i]} km/h`, 1500);
};

// Każdy gest użytkownika na mapie (przeciągnięcie, szczypanie, obrót) wstrzymuje podążanie.
// Wtedy zamiast stałej strzałki na ekranie pojawia się znacznik w prawdziwym miejscu na mapie.
let navMarker = null;
let resumeTimer = null;

function pauseFollow() {
  S.follow = false;
  show('btn-resume', true);
  show('puck', false);
  if (!navMarker && S.lastFix) {
    const el = document.createElement('div');
    el.className = 'nav-arrow';
    el.innerHTML = '<svg viewBox="0 0 64 64" width="46" height="46" aria-hidden="true"><path d="M32 8 L47 50 L32 42 L17 50Z" fill="#F5FAFF" stroke="#00D9FF" stroke-width="3" stroke-linejoin="round"/></svg>';
    const at = (S.nav && S.nav.cam && S.nav.cam.c) || [S.lastFix.lng, S.lastFix.lat];
    navMarker = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' })
      .setLngLat(at).setRotation(S.heading).addTo(map);
  }
  clearTimeout(resumeTimer);
  resumeTimer = setTimeout(resumeFollow, 15000); // po 15 s bez dotyku wracamy do jazdy
}

function resumeFollow() {
  clearTimeout(resumeTimer);
  S.follow = true;
  show('btn-resume', false);
  if (navMarker) { navMarker.remove(); navMarker = null; }
  if (S.mode !== 'nav') return;
  show('puck', true);
  // Od razu wracamy kamerą za pojazd, nie czekamy na kolejny odczyt GPS.
  const cam = S.nav && S.nav.cam;
  if (cam) map.easeTo({ center: cam.c, bearing: cam.hd, zoom: cam.zoom, pitch: camPitch(), duration: 600, padding: camPadding() });
}

map.on('movestart', (e) => { if (S.mode === 'nav' && e.originalEvent) pauseFollow(); });
$('btn-resume').onclick = resumeFollow;
/** „Pokaż całą trasę”: reszta drogi na ekranie, a po 15 s (albo „Wróć”) znów widok jazdy. */
function calaTrasa() {
  const N = S.nav; if (!N) { if (S.mode === 'preview') { fitRoutes(); return ''; } return 'Teraz nie prowadzę'; }
  pauseFollow();
  const l = sliceLine(N.route.line, N.along || 0, N.route.line.total); const c = Array.isArray(l) ? l : l.coords;
  const b = c.reduce((q, [x, y]) => [Math.min(q[0], x), Math.min(q[1], y), Math.max(q[2], x), Math.max(q[3], y)], [180, 90, -180, -90]);
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: Math.min(150, innerHeight * 0.2), bottom: Math.min(190, innerHeight * 0.2), left: 60, right: 90 }, pitch: 0, bearing: 0, duration: 900, maxZoom: 15 });
  return '';
}
$('btn-locate').addEventListener('click', () => { if (S.mode === 'nav') resumeFollow(); });

// ---------- Zgłoszenia ----------
$('btn-report').onclick = () => show('report', true);
$('btn-report-x').onclick = () => show('report', false);
$('report-grid').querySelectorAll('button[data-t]').forEach((b) => (b.onclick = () => {
  const t = b.dataset.t;
  if (!S.pos) { toast('Brak pozycji GPS'); return; }
  reports.add(t, S.pos.lng, S.pos.lat);
  show('report', false);
  toast(`Zgłoszono: ${TYPES[t].label}`);
  voice.say('Dziękuję za zgłoszenie');
  if (S.nav) {
    // dołącz do bieżącej trasy i odśwież znaczniki
    applyHazards([S.nav.route]);
    renderHazardMarkers(S.nav.route);
  }
}));


// ---------- Pamiątka z podróży ----------
const TRIP_KEY = 'nav.lastTrip';
function saveLastTrip(m) { try { localStorage.setItem(TRIP_KEY, JSON.stringify(m)); } catch { /* brak miejsca */ } }
function loadLastTrip() { try { return JSON.parse(localStorage.getItem(TRIP_KEY) || 'null'); } catch { return null; } }
let tripView = null; // { pts, stats, stops, title, date, frames }
function tripGeo() {
  return tripView ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: tripView.pts.map((p) => [p.lng, p.lat]) } }] } : emptyFC();
}
function setTripGradient(stops) {
  const expr = ['interpolate', ['linear'], ['line-progress'], ...stops.flat()];
  for (const id of ['trip-glow', 'trip-line']) if (map.getLayer(id)) map.setPaintProperty(id, 'line-gradient', expr);
}
function drawTrip() {
  const src = map.getSource('trip');
  if (!src) return;
  src.setData(tripGeo());
  if (tripView) setTripGradient(tripView.stops);
}
function showTrip(m) {
  if (!m || !m.pts || m.pts.length < 2) { toast('Brak zapisanej podróży'); return; }
  const rec = TripRecorder.fromJSON(m);
  const stats = rec.summary();
  tripView = { pts: rec.pts, stats, stops: speedStops(rec.pts), title: m.title || 'Podróż', date: m.date || Date.now(), maxV: rec.maxV, frames: null };
  show('menu', false); show('quick', false);
  $('trip-title').textContent = tripView.title;
  const km = (stats.meters / 1000).toFixed(stats.meters < 10000 ? 1 : 0).replace('.', ',');
  $('trip-stats').innerHTML = [
    [km, 'km przejechane'], [fmtTripTime(stats.totalMs), 'czas podróży'],
    [`${Math.round(stats.avgKmh)} km/h`, 'średnia w ruchu'], [`${stats.maxKmh} km/h`, 'maksymalna'],
    [stats.stops ? String(stats.stops) : '0', 'postoje (powyżej minuty)'], [fmtTripTime(stats.movingMs), 'czas w ruchu'],
  ].map(([b, s]) => `<div class="t"><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join('');
  $('trip-note').textContent = 'Kolor śladu pokazuje prędkość: chłodny = wolno, ciepły = szybko.';
  $('trip-video').hidden = !(typeof MediaRecorder !== 'undefined' && map.getCanvas().captureStream);
  show('trip', true);
  drawTrip();
  const b = rec.pts.reduce((a, p) => [Math.min(a[0], p.lng), Math.min(a[1], p.lat), Math.max(a[2], p.lng), Math.max(a[3], p.lat)], [180, 90, -180, -90]);
  const side = sideW();
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: side ? { top: 60, bottom: 60, left: side + 40, right: 60 } : { top: 90, bottom: Math.round(window.innerHeight * 0.5), left: 40, right: 40 }, pitch: 0, bearing: 0, duration: 1200, maxZoom: 15 });
}
function closeTrip() {
  stopReplay();
  show('trip', false);
  tripView = null;
  drawTrip();
}
const lerpAngle = (a, b, t) => (a + (((b - a + 540) % 360) - 180) * t + 360) % 360;
let replay = null;
function stopReplay(finishCb) {
  if (!replay) return;
  cancelAnimationFrame(replay.raf);
  const r = replay; replay = null;
  show('trip-stop', false);
  if (tripView) setTripGradient(tripView.stops);
  map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
  if (!tripView) return;
  show('trip', true);
  if (finishCb) finishCb(r);
}
/** Filmowy przelot po śladzie; onDone(true) po dojściu do końca, onDone(false) po przerwaniu. */
function startReplay(onFrame, onDone) {
  if (!tripView || replay) return;
  if (!tripView.frames) tripView.frames = replayFrames(tripView.pts, 320);
  const frames = tripView.frames;
  if (frames.length < 2) { toast('Ślad jest za krótki na przelot'); return; }
  show('trip', false); show('trip-stop', true);
  const km = tripView.stats.meters / 1000;
  const dur = Math.max(9000, Math.min(24000, 6000 + km * 250)); // 9-24 s
  const t0 = performance.now();
  map.jumpTo({ center: frames[0].center, bearing: frames[0].bearing, pitch: 64, zoom: 15.6 });
  replay = { raf: 0, done: onDone };
  const tick = (now) => {
    if (!replay) return;
    const k = Math.max(0, Math.min(1, (now - t0) / dur)); // znacznik klatki bywa wcześniejszy niż t0
    const f = k * (frames.length - 1); const i = Math.min(frames.length - 2, Math.floor(f)); const u = f - i;
    const a = frames[i]; const b = frames[i + 1];
    const zoomWave = 15.6 + Math.sin(k * Math.PI) * -0.5; // lekkie oddalenie w środku
    map.jumpTo({ center: [a.center[0] + (b.center[0] - a.center[0]) * u, a.center[1] + (b.center[1] - a.center[1]) * u], bearing: lerpAngle(a.bearing, b.bearing, u), pitch: 64, zoom: zoomWave });
    setTripGradient(revealStops(tripView.stops, a.progress + (b.progress - a.progress) * u));
    if (onFrame) onFrame(k);
    if (k >= 1) { const d = replay.done; stopReplay(); if (d) d(true); return; }
    replay.raf = requestAnimationFrame(tick);
  };
  replay.raf = requestAnimationFrame(tick);
}
$('btn-trip-x').innerHTML = icon.close(22);
$('btn-trip-x').onclick = closeTrip;
$('trip-stop').onclick = () => { const d = replay && replay.done; stopReplay(); if (d) d(false); };
$('trip-replay').onclick = () => startReplay();
function shareBlob(blob, name, text) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    return navigator.share({ files: [file], title: 'Moja podróż', text }).catch(() => {});
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Zapisano plik', 2500);
  return Promise.resolve();
}
$('trip-share').onclick = async () => {
  if (!tripView) return;
  const c = document.createElement('canvas'); c.width = 1080; c.height = 1350;
  drawPoster(c.getContext('2d'), c.width, c.height, { pts: tripView.pts, title: tripView.title, stats: tripView.stats, dateText: new Date(tripView.date).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' }) });
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (blob) await shareBlob(blob, 'podroz.png', `${tripView.title}: ${(tripView.stats.meters / 1000).toFixed(0)} km`);
};
$('trip-video').onclick = () => {
  if (!tripView) return;
  const canvas = map.getCanvas();
  const types = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'];
  const mime = types.find((t) => MediaRecorder.isTypeSupported(t));
  if (!mime) { toast('Ta przeglądarka nie nagrywa filmów'); return; }
  let rec;
  try { rec = new MediaRecorder(canvas.captureStream(30), { mimeType: mime, videoBitsPerSecond: 6e6 }); } catch { toast('Nie udało się rozpocząć nagrywania'); return; }
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    const blob = new Blob(chunks, { type: mime.split(';')[0] });
    if (blob.size < 2000) { toast('Film jest pusty, spróbuj jeszcze raz'); return; }
    shareBlob(blob, mime.startsWith('video/mp4') ? 'podroz.mp4' : 'podroz.webm', tripView ? tripView.title : '');
  };
  rec.start(250);
  toast('Nagrywam przelot…', 2500);
  startReplay(null, () => setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, 300));
};
$('btn-lasttrip').onclick = () => { const m = loadLastTrip(); if (m) showTrip(m); else toast('Nie ma jeszcze zapisanej podróży'); };
window.__trip = { show: showTrip, view: () => tripView };

// ---------- W pobliżu / po drodze (js/poblize.js) ----------
$('btn-fuel').innerHTML = icon.fuel(24);
$('btn-fuel').onclick = () => { if (!$('poi').hidden) POB.zamknij(); else POB.otworz('paliwo'); };
async function goViaStation(st) {
  const N = S.nav; const fix = S.lastFix;
  if (!N || !fix) return;
  toast('Wyznaczam trasę…', 5000);
  try {
    const cel = [S.dest.lng, S.dest.lat];
    const rs = await getRoutes(CONFIG, [[fix.lng, fix.lat], ...punktyTrasy(fix, cel, st), cel], { costing: 'auto', alternatives: false, omijaj: S.omijaj, avoidMinor: false, heading: (fix.speed || 0) > 1.5 ? fix.heading : null, ...prefEx() });
    if (S.nav !== N) return;
    S.przez = { lng: st.lng, lat: st.lat }; // przeliczenie po zjechaniu z trasy też prowadzi przez to miejsce
    applyNewRoute(N, rs[0]);
    toast(`Zajeżdżamy: ${st.brand}`, 3000);
    voice.say(`Po drodze zajeżdżamy: ${st.brand}`, { prio: 2 });
  } catch { toast('Nie udało się wyznaczyć trasy przez to miejsce', 3500); }
}

// ---------- Trasa po swojemu: „przez Rzeszów”, „trasą S19”, „omiń Radom”, ulubione (js/trasa.js rozumie, js/przez.js układa) ----------
function zerujWybor() { S.wyborPo = []; S.wyborEx = []; S.wyborPref = null; S.wyborBrak = null; }
function jestWybor(w = S.wybor) { return !!w && !!((w.przez || []).length || (w.naDrogach || []).length || (w.omin && ((w.omin.miasta || []).length || (w.omin.naDrogach || []).length))); }
const prefEx = (fx = fixMemo.list) => ({ pref: S.wyborPref || (S.wybor && S.wybor.pref) || S.pref, fixExclude: S.wyborEx.length ? [...fx.slice(0, 10), ...S.wyborEx] : fx });
/** Punkty między pozycją a celem: niezaliczony przebieg po swojemu i postój, w kolejności jazdy. */
function punktyTrasy(poz, cel, postoj = S.przez) {
  const a = [poz.lng, poz.lat]; const l = S.wyborPo.map((p) => p);
  if (postoj && haversine(a, [postoj.lng, postoj.lat]) > 150) {
    const p = [postoj.lng, postoj.lat]; const q = [a, ...l, cel]; let k = 0; let nd = Infinity;
    for (let i = 0; i < q.length - 1; i++) { const x = haversine(q[i], p) + haversine(p, q[i + 1]) - haversine(q[i], q[i + 1]); if (x < nd) { nd = x; k = i; } }
    l.splice(k, 0, p);
  }
  return l;
}
/** Układa przebieg (punkty przelotowe, zamknięcia) i liczy trasę. Zwraca trasę; S.wyborBrak = drogi, których nie da się użyć. */
async function mojaTrasa(from, cel, opt = {}) {
  await wczytajDrogi(CONFIG.drogiUrl);
  const w = S.wybor; const opcje = { auto: { use_distance: (ROUTE_PREFS[S.pref] || ROUTE_PREFS[DEFAULT_PREF]).useDistance, maneuver_penalty: 20 } };
  const { punkty, brak } = await ulozPrzez(CONFIG.routingOwnUrl, from, cel, { przez: w.przez || [], naDrogach: w.naDrogach || [], opcje });
  const om = w.omin && ((w.omin.miasta || []).length || (w.omin.naDrogach || []).length) ? await ulozOmin(CONFIG.routingOwnUrl, from, cel, punkty, w.omin, opcje) : null;
  if (S.wybor !== w) throw new Error('nieaktualne');
  S.wyborPo = punkty; S.wyborEx = om ? om.ex : []; S.wyborPref = om && om.szybka ? 'fast' : null; S.wyborBrak = { drogi: brak, omin: om ? !om.udalo : false };
  if (brak.length) S.wybor = { ...w, naDrogach: w.naDrogach.filter((d) => !brak.includes(d)) }; // drogi, której tam nie ma, już nie obiecujemy
  const fx = opt.fixExclude || fixMemo.list;
  const rs = await getRoutes(CONFIG, [from, ...punktyTrasy({ lng: from[0], lat: from[1] }, cel), cel], { costing: 'auto', alternatives: false, omijaj: S.omijaj, avoidMinor: false, ...opt, ...prefEx(fx) });
  return rs[0];
}
/** W jeździe: punkt przebiegu za nami już nie wraca do przeliczeń. */
function minieteWybor(N, fix) {
  if (!S.wyborPo.length) return;
  if (N.wyborR !== N.route) { N.wyborR = N.route; N.wyborAt = S.wyborPo.map((p) => { const x = project(N.route.line, p); return x.dist < 150 ? x.along : Infinity; }); }
  while (S.wyborPo.length && (N.along > N.wyborAt[0] - 30 || haversine([fix.lng, fix.lat], S.wyborPo[0]) < 200)) { S.wyborPo = S.wyborPo.slice(1); N.wyborAt.shift(); }
}
/** Zjechanie z trasy: miasto minięte inną drogą uznajemy za zaliczone, a gdy kierowca trzeci raz jedzie po swojemu – nie upieramy się. */
function zjazdZWyboru(fix) {
  if (!S.wyborPo.length || !S.dest) return;
  const a = [fix.lng, fix.lat]; const c = [S.dest.lng, S.dest.lat];
  // punkt za plecami: jazda przez niego jest dużo dłuższa niż prosto do celu i gorsza niż na starcie
  const nad = (x, p) => (haversine(x, p) + haversine(p, c)) / Math.max(1, haversine(x, c)); const zaNami = (p) => nad(a, p) > 1.35 && nad(a, p) > 1.1 * nad(S.wyborStart || a, p);
  while (S.wyborPo.length && (haversine(a, S.wyborPo[0]) < 4000 || zaNami(S.wyborPo[0]))) S.wyborPo = S.wyborPo.slice(1);
  const t = Date.now(); S.wyborZjazdy = [...(S.wyborZjazdy || []).filter((x) => t - x < 360000), t];
  if (S.wyborPo.length && S.wyborZjazdy.length >= 3) { S.wyborPo = []; toast('Jadę dalej najszybszą trasą', 4000); }
}
const ulubione = new Ulubione((() => { try { return window.localStorage; } catch { return { getItem: () => null, setItem() {} }; } })());

/** Nazwy ze zdania -> miejsca. Punkt z X5 System przychodzi już ze współrzędnymi. */
async function wyborZ(o) {
  let nieznane = '';
  const m = async (x) => { if (typeof x !== 'string') return x; const l = await szukajAdresu(x); if (l.length && l[0].zg >= 0.5) return { nazwa: l[0].main, lng: l[0].lng, lat: l[0].lat }; nieznane = nieznane || x; return null; };
  const [przez, miasta] = await Promise.all([Promise.all((o.przez || []).map(m)), Promise.all(((o.omin && o.omin.miasta) || []).map(m))]);
  return { przez: przez.filter(Boolean), naDrogach: o.drogi || [], omin: { miasta: miasta.filter(Boolean), naDrogach: (o.omin && o.omin.drogi) || [] }, ...(nieznane ? { nieznane } : {}) };
}
function uwagiWyboru() {
  const b = S.wyborBrak; if (!b) return ''; if (b === 'blad') return ' Nie udało się ułożyć trasy po twojemu, prowadzę najszybszą.';
  return `${b.drogi.length ? ` ${b.drogi.length > 1 ? 'Drogi' : 'Droga'} ${b.drogi.join(' i ')} nie ${b.drogi.length > 1 ? 'prowadzą' : 'prowadzi'} w tę stronę.` : ''}${b.omin ? ' Całkiem ominąć się nie da.' : ''}`;
}
/** Wykonuje zdanie o przebiegu trasy (rozbierzTrase albo JSON z X5 System) i mówi, co zrobił. */
async function trasaWg(o) {
  let cel = null; let w;
  try {
    const dom = o.dom ? 'home' : o.praca ? 'work' : null;
    if (dom) { cel = places.saved().find((x) => x.kind === dom); if (!cel) return dom === 'home' ? 'Nie mam zapisanego domu. Dodaj go w polu wyszukiwania' : 'Nie mam zapisanej pracy. Dodaj ją w polu wyszukiwania'; cel = { main: cel.main, sub: cel.sub, lng: cel.lng, lat: cel.lat }; }
    const [c, x] = await Promise.all([!cel && typeof o.cel === 'string' && o.cel ? szukajAdresu(o.cel) : null, wyborZ(o)]); w = x;
    if (c) { if (!c.length || c[0].zg < 0.5) return `Nie znalazłem: ${o.cel}`; cel = c[0]; } else if (!cel && o.cel) cel = o.cel;
  } catch { return 'Nie udało się połączyć z wyszukiwarką adresów'; }
  if (w.nieznane) return `Nie znalazłem miejsca: ${w.nieznane}`;
  const teraz = S.dest && (S.nav || S.mode === 'preview') ? S.dest : null; const skad = S.from || S.pos;
  if (o.zapomnij) {
    const d = cel || teraz; if (!d) { const n = ulubione.lista().length; ulubione.zapisz([]); return n ? 'Zapomniałem wszystkie zapamiętane trasy' : 'Nie mam zapamiętanych tras'; }
    return skad && ulubione.usun(skad, d) ? `Zapomniałem trasę: ${d.main}` : 'Tej trasy nie mam zapamiętanej';
  }
  if (o.omin && (o.omin.platne || o.omin.autostrady)) S.omijaj = { ...S.omijaj, ...(o.omin.platne ? { platne: true } : {}), ...(o.omin.autostrady ? { autostrady: true } : {}) };
  if (o.zapamietaj) {
    const d = cel || teraz; if (!d) return 'Powiedz, dokąd ma prowadzić ta trasa, na przykład: zawsze jedź do Krakowa przez Rzeszów';
    if (!skad) return 'Czekam na sygnał GPS';
    let z = w;
    if (!jestWybor(z)) { // „zapamiętaj tę trasę”: to, o co poproszono, albo główne drogi trasy na ekranie
      const r = S.nav ? S.nav.route : S.routes[S.sel]; if (!teraz || !r) return 'Najpierw ustaw trasę, którą mam zapamiętać';
      if (jestWybor() && (S.nav || r.wybrana)) z = { przez: S.wybor.przez || [], naDrogach: S.wybor.naDrogach || [], omin: S.wybor.omin || {} };
      else { try { await wczytajDrogi(CONFIG.drogiUrl); } catch { /* bez internetu */ } z = { przez: [], naDrogach: glowneDrogi(r.coords), omin: {} }; }
      if (!jestWybor(z)) return 'Ta trasa jest za krótka na numery dróg. Powiedz, przez jakie miasto ma prowadzić';
    }
    ulubione.dodaj(S.nav && S.nav.route ? { lng: S.nav.route.coords[0][0], lat: S.nav.route.coords[0][1] } : skad, d, z);
    if (!cel || S.nav || !o.jedz) return `Zapamiętałem. ${d.main}: ${opisWyboru(z)}`;
  }
  if (!cel && !teraz) return 'Najpierw powiedz, dokąd jedziemy';
  const pref = o.pref || (o.szybko ? 'fast' : null); // tylko na tę jazdę, ustawienie zostaje
  const nowy = cel && !(S.nav && haversine([cel.lng, cel.lat], [S.dest.lng, S.dest.lat]) < 3000);
  if (nowy) {
    if (!S.pos) return 'Czekam na sygnał GPS';
    const omijaj = S.omijaj; if (S.nav) endNav(); S.omijaj = omijaj;
    S.wyborNastepny = jestWybor(w) ? { ...w, ...(pref ? { pref } : {}) } : pref ? { przez: [], naDrogach: [], omin: {}, pref } : null; // „najszybszą trasą” wygrywa z zapamiętaną
    const t = await jedzDo(cel, ''); if (t) return t;
  } else {
    const p = S.wybor || {}; const kier = w.przez.length || w.naDrogach.length; const po = (l, m, k) => [...(l || []), ...m.filter((x) => !(l || []).some((y) => k(x) === k(y)))];
    S.wybor = { przez: kier ? w.przez : p.przez || [], naDrogach: kier ? w.naDrogach : p.naDrogach || [], omin: { miasta: po(p.omin && p.omin.miasta, w.omin.miasta, (x) => x.nazwa), naDrogach: po(p.omin && p.omin.naDrogach, w.omin.naDrogach, (x) => x) }, ...(pref || p.pref ? { pref: pref || p.pref } : {}) };
    const N = S.nav; const fix = S.lastFix;
    if (N && fix) {
      toast('Układam trasę…', 6000);
      if (!jestWybor()) { zerujWybor(); if (!(await policzOdNowa())) return 'Nie udało się przeliczyć trasy'; } else {
        try {
          const r = await mojaTrasa([fix.lng, fix.lat], [S.dest.lng, S.dest.lat], { heading: (fix.speed || 0) > 1.5 ? fix.heading : null }); if (S.nav !== N) return '';
          r.wybrana = jestWybor(); S.wyborZjazdy = []; S.wyborStart = [fix.lng, fix.lat]; applyNewRoute(N, r); saveSession();
        } catch { S.wybor = p.przez ? p : null; return 'Nie udało się ułożyć takiej trasy, prowadzę dalej jak dotąd'; }
      }
    } else await planRoute();
  }
  const r = S.nav ? S.nav.route : S.routes[S.sel]; const jak = opisWyboru(S.wybor);
  return `${nowy ? `Jedziemy: ${S.dest.main}` : 'Dobrze'}${jak ? `, ${jak}` : ''}. ${r ? `${fmtDist(r.distance)}, ${fmtDuration(r.duration)}.` : ''}${uwagiWyboru()}`;
}

// ---------- Poprawki tras od kierowców ----------
const fixMode = () => travel().costing || 'auto';
const fixMemo = { to: null, list: [] };
async function fixEx(from, to) {
  try { const list = await fixStore.exclusionsFor(from, to, fixMode()); fixMemo.to = to; fixMemo.list = list; return list; } catch { return []; }
}
function fixesGeoJson(list) {
  return { type: 'FeatureCollection', features: list.map((f) => ({ type: 'Feature', properties: { kind: f.kind, own: f.own ? 1 : 0 }, geometry: { type: 'Point', coordinates: [f.lng, f.lat] } })) };
}
async function refreshFixMarkers() {
  const src = map.getSource('fixes');
  if (!src) return;
  const b = map.getBounds();
  const list = await fixStore.markersIn([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], fixMode()).catch(() => []);
  src.setData(fixesGeoJson(list));
}
function applyFix(kind, lat, lng) {
  fixStore.add(kind, fixMode(), lat, lng);
  refreshFixMarkers();
  show('report', false); show('fixsheet', false);
  voice.say(kind === 'avoid' ? 'Zapamiętane, będę omijać to miejsce' : 'Dziękuję, zapamiętane', { prio: 1 });
  if (kind === 'avoid' && S.mode === 'preview' && S.dest) { toast('Zapamiętane. Liczę trasę z pominięciem tej drogi…', 3000); planRoute(); return; }
  toast(kind === 'avoid' ? 'Zapamiętane: tę drogę będę omijać przy następnych trasach' : 'Zapamiętane: tu można jechać', 3200);
}
document.querySelectorAll('#report-grid [data-fix]').forEach((b) => (b.onclick = () => {
  if (!S.pos) { toast('Brak pozycji GPS'); return; }
  applyFix(b.dataset.fix, S.pos.lat, S.pos.lng);
}));
// długie przytrzymanie palca na mapie (planowanie trasy): zaznacz drogę do ominięcia
let lp = null;
const lpClear = () => { clearTimeout(lp); lp = null; };
map.on('touchstart', (e) => { if (S.mode === 'nav' || e.points.length !== 1) return; lpClear(); lp = setTimeout(() => openFixSheet(e.lngLat), 650); });
['touchend', 'touchmove', 'touchcancel', 'dragstart', 'zoomstart'].forEach((ev) => map.on(ev, lpClear));
map.on('contextmenu', (e) => { if (S.mode !== 'nav') openFixSheet(e.lngLat); });
function openFixSheet(ll) {
  lpClear();
  S.fixPt = { lat: ll.lat, lng: ll.lng };
  show('fixsheet', true);
}
$('btn-fixsheet-x').innerHTML = icon.close(22);
$('fix-avoid').onclick = () => applyFix('avoid', S.fixPt.lat, S.fixPt.lng);
$('fix-ok').onclick = () => applyFix('ok', S.fixPt.lat, S.fixPt.lng);
$('btn-fixsheet-x').onclick = () => show('fixsheet', false);
// „Moje poprawki” w menu
function renderMyFixes() {
  const list = fixStore.own().slice().reverse();
  $('fix-list').innerHTML = list.length ? list.map((f) => `<div class="m-row"><span>${FIX_LABEL[f.kind]} <small style="opacity:.6">${f.lat.toFixed(4)}, ${f.lng.toFixed(4)}</small></span><button class="btn-ghost" data-del="${f.lid}" style="padding:8px 12px;font-size:13px">Usuń</button></div>`).join('') : '<p class="fine">Brak. Przytrzymaj palec na mapie albo użyj przycisku „Zgłoś” w trakcie jazdy.</p>';
  $('fix-list').querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => { fixStore.remove(b.dataset.del); renderMyFixes(); refreshFixMarkers(); }));
}
$('btn-myfixes').onclick = () => { const h = $('fix-list').hidden; $('fix-list').hidden = !h; if (h) renderMyFixes(); };
map.on('moveend', () => { if (map.getZoom() >= 11) refreshFixMarkers(); });

// ---------- Głos i menu ----------
$('btn-sound').onclick = () => {
  voice.enabled = !voice.enabled;
  settings.voice = voice.enabled;
  saveSettings(settings);
  syncSoundIcon();
  syncMenu();
  toast(voice.enabled ? 'Głos włączony' : 'Głos wyłączony', 1500);
};

// Ustawienia: jedne przełączniki dla menu i panelu „Szybkie ustawienia” (działają od razu, także w trakcie jazdy).
const SWITCHES = {
  voice: (v) => { settings.voice = v; voice.enabled = v; syncSoundIcon(); },
  hazardsVoice: (v) => { settings.hazardsVoice = v; },
  tilt: (v) => { settings.tilt = v; },
  roadAlerts: (v) => { settings.roadAlerts = v; if (!v) $('banner').hidden = true; },
  engine3: (v) => { settings.engine3 = v; saveSettings(settings); setTimeout(() => location.replace(location.pathname), 150); },
  newLook: (v) => { settings.newLook = v; saveSettings(settings); setTimeout(() => location.replace(location.pathname), 150); },
  ortho: (v) => { settings.ortho = v; for (const id of ['orto', 'orto-base']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v ? 'visible' : 'none'); },
  routeColor: (v) => { settings.routeColor = v; paintRoute(S.nav ? S.nav.paintedAlong || 0 : 0); },
};
function syncSoundIcon() { $('btn-sound').innerHTML = voice.enabled ? icon.sound(24) : icon.mute(24); }
function syncMenu() {
  document.querySelectorAll('[data-sw]').forEach((el) => {
    const on = settings[el.dataset.sw] !== false && !!settings[el.dataset.sw];
    el.classList.toggle('on', on); el.setAttribute('aria-checked', String(on));
  });
  document.querySelectorAll('[data-seg=theme] button').forEach((b) => b.classList.toggle('on', b.dataset.v === settings.theme));
  document.querySelectorAll('[data-seg=cameraProfile] button').forEach((b) => b.classList.toggle('on', b.dataset.v === settings.cameraProfile));
  document.querySelectorAll('[data-seg=quality] button').forEach((b) => b.classList.toggle('on', b.dataset.v === settings.quality));
  document.querySelectorAll('[data-seg=engine] button').forEach((b) => b.classList.toggle('on', b.dataset.v === settings.ttsEngine));
}
document.querySelectorAll('[data-seg=engine]').forEach((el) => {
  el.innerHTML = VOICES.map((v) => `<button data-v="${v.id}"${v.enabled ? '' : ' disabled title="Niedostępna"'}>${v.label}</button>`).join('');
});
// Kamera i jakość mają sens tylko w nowym wyglądzie.
let bloom = null;
function applyProfiles() {
  if (settings.cameraProfile === 'cinematic') settings.cameraProfile = 'close';
  S.closeUntil = null;
  cam.bearingTau = NEW ? cameraProfile(settings.cameraProfile).bearingTau : 0;
  if (!NEW) return;
  const q = qualityProfile(settings.quality);
  map.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
  if (S.city) S.city.setQuality(q);
  buildingLayers(); applyAtmosphere();
  if (nav3d) nav3d.setQuality(settings.quality);
  if (NEW && !nav3d) { if (!bloom && settings.quality === 'ultra') bloom = new Bloom(map); if (bloom) bloom.enable(settings.quality === 'ultra'); } // poświata tylko na Ultra
}
for (const [seg, list] of [['cameraProfile', CAMERA_PROFILES], ['quality', QUALITY_PROFILES]]) {
  document.querySelectorAll(`[data-seg=${seg}]`).forEach((el) => {
    el.closest('.m-row').hidden = !NEW;
    el.innerHTML = Object.entries(list).filter(([, p]) => X5_RADIO || !p.radio).map(([id, p]) => `<button data-v="${id}">${p.label}</button>`).join('');
    el.querySelectorAll('button').forEach((b) => (b.onclick = () => { settings[seg] = b.dataset.v; if (seg === 'quality') settings.qualityChosen = true; saveSettings(settings); syncMenu(); applyProfiles(); }));
  });
}
applyProfiles();
document.querySelectorAll('[data-new]').forEach((el) => (el.hidden = !NEW));
$('btn-menu').onclick = () => { syncMenu(); show('menu', true); };
$('btn-menu-x').onclick = () => show('menu', false);
$('btn-quick').innerHTML = icon.tune(24);
$('btn-quick').onclick = () => { syncMenu(); show('quick', $('quick').hidden); };
$('btn-quick-x').onclick = () => show('quick', false);
map.on('click', () => { show('quick', false); if (S.pickFrom) endPick(); });
document.querySelectorAll('[data-sw]').forEach((el) => (el.onclick = () => {
  const key = el.dataset.sw;
  SWITCHES[key](!settings[key]);
  saveSettings(settings); syncMenu();
}));
document.querySelectorAll('[data-seg=theme] button').forEach((b) => (b.onclick = () => {
  settings.theme = b.dataset.v; saveSettings(settings); syncMenu(); applyTheme();
}));
document.querySelectorAll('[data-seg=engine] button').forEach((b) => (b.onclick = () => {
  if (b.disabled) return;
  settings.ttsEngine = b.dataset.v; voice.setVoice(b.dataset.v); saveSettings(settings); syncMenu();
  voice.unlock();
  const who = (VOICES.find((v) => v.id === b.dataset.v) || {}).name || 'głos telefonu';
  const me = b.dataset.v === 'system' ? 'Mówi głos telefonu, działa bez internetu.' : `Cześć, jestem ${who}.`;
  voice.say(S.mode === 'nav' ? (b.dataset.v === 'system' ? me : `Teraz mówi ${who}.`) : `${me} Za trzysta metrów skręć w prawo.`, { urgent: true });
}));

$('btn-voice-log').onclick = () => {
  const el = $('voice-log');
  el.hidden = !el.hidden;
  const hz = hd.status || {};
  el.textContent = `Wersja ${APP_VERSION}, silnik: ${voice.engine}, głos: ${voice.voice ? voice.voice.name : 'brak'}, mowa włączona: ${voice.enabled}\nDane: plik OSM ${hz.osmFile ?? '?'} pkt, GITD ${hz.gitd ?? '?'} pkt, Overpass ${hz.live || '…'}, limity prędkości ${hz.limits || '…'}, punkty drogowe ${hz.roadPoints ?? '?'}, zakręty na trasie ${S.nav ? S.nav.road.items.filter((i) => i.kind === 'curve').length : '–'}\n` + (S.routes.meta ? `Trasa: ${S.routes.meta.engine}/${S.routes.meta.costing} ${S.routes.meta.from[1].toFixed(5)}, ${S.routes.meta.from[0].toFixed(5)} → ${S.routes.meta.to[1].toFixed(5)}, ${S.routes.meta.to[0].toFixed(5)}\n` + (S.routes.meta.avoid ? `Drogi gruntowe/serwisowe w trasie: ${S.routes.meta.avoid}\n` : '') : '') + (S.pos ? `Pozycja: ${S.pos.lat.toFixed(5)}, ${S.pos.lng.toFixed(5)}\n` : '') + (voice.events.length ? voice.events.join('\n') : 'Brak zdarzeń. Uruchom symulację i wróć tutaj.');
};

// ---------- Start ----------
setMode('idle');
startGeo();
$('app-ver').textContent = APP_VERSION;
let voiceErrShown = false;
voice.onError = (e) => { if (voiceErrShown) return; voiceErrShown = true; toast(`Głos: błąd (${e}). Sprawdź menu, Sprawdź głos`, 4500); };
$('btn-voice-test').onclick = () => {
  voice.unlock();
  const i = voice.test();
  const msg = !i.supported ? 'Ta przeglądarka nie ma syntezatora mowy'
    : i.cloud ? 'Głos z serwera. Pierwsze zdanie może potrwać kilka sekund. Gdy serwer albo internet zawiedzie, mówi głos telefonu.'
    : i.pl ? `Głos polski: ${i.pl}. Teraz bez sygnału, sama mowa. Słychać Zosię?`
    : `Brak polskiego głosu (głosów: ${i.voices}). Dodaj go: Ustawienia, Dostępność, Treści czytane, Głosy.`;
  toast(msg, 9000);
};
$('btn-refresh').onclick = async () => {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations()) || [];
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = (await window.caches?.keys()) || [];
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch { /* przeładujemy mimo błędu */ }
  location.reload();
};
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  // Gdy nowa wersja przejmie stronę, przeładuj raz (nie w trakcie jazdy).
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    if (S.mode === 'nav') { toast('Nowa wersja gotowa: zamknij i otwórz aplikację po jeździe', 6000); return; }
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register('./sw.js').then((reg) => reg.update().catch(() => {})).catch(() => {});
}

// Haki do testów i diagnostyki (nie zmieniają działania aplikacji).
window.__city = () => map.getLayer('city3d');
POB = poblize({
  map, maplibregl, S, CONFIG, places, show, toast, voice, fmtDist, icon, chooseDest, startNav, endNav, sideW,
  noc: () => night, przez: goViaStation,
  ustaw: (co, v) => {
    if (co === 'pref') { S.pref = v; settings.routePref = v; renderPrefSeg(); }
    if (co === 'voice') { settings.voice = v; voice.enabled = v; syncSoundIcon(); }
    if (co === 'theme') { settings.theme = v; }
    saveSettings(settings); syncMenu(); applyTheme();
  },
  jedzDo, trasa: trasaWg, calaTrasa,
  szukajIJedz: async (q) => {
    let l; try { l = await szukajAdresu(q); } catch { return 'Nie udało się połączyć z wyszukiwarką adresów'; }
    return l.length && l[0].zg >= 0.5 ? jedzDo(l[0], `Jedziemy: ${l[0].main}`) : `Nie znalazłem: ${q}`;
  },
  szybsza: async () => { const N = S.nav; if (!N || !S.lastFix) return false; const t = await fetchTraffic(routePoints(N.route.line, N.along || 0), { client: clientId() }); if (!t || S.nav !== N) return false; N.fasterShown = false; await checkFaster(N, t, S.lastFix); return !!N.fasterShown; },
  policzOdNowa,
});
POB.katOpis = katOpis;
/** Trasa jeszcze raz od miejsca, w którym jesteśmy: po zmianie omijania albo rodzaju trasy. */
async function policzOdNowa() {
  const N = S.nav; const fix = S.lastFix;
  if (N && fix) {
    const cel = [S.dest.lng, S.dest.lat];
    try { const rs = await getRoutes(CONFIG, [[fix.lng, fix.lat], ...punktyTrasy(fix, cel), cel], { costing: travel().costing, alternatives: false, omijaj: S.omijaj, avoidMinor: false, heading: (fix.speed || 0) > 1.5 ? fix.heading : null, ...prefEx() }); if (S.nav === N) applyNewRoute(N, rs[0]); return true; } catch { return false; }
  }
  if (S.dest && S.mode === 'preview') { await planRoute(); return true; }
  return false;
}
/** Cel z głosu: od razu prowadzi (w trakcie jazdy zamienia dotychczasowy cel). */
async function jedzDo(d, tekst) {
  if (!S.pos) return 'Czekam na sygnał GPS';
  if (S.nav) endNav();
  $('trip').hidden = true;
  S.assign = null;
  await chooseDest(d);
  if (!S.routes.length) return 'Nie udało się wyznaczyć trasy';
  startNav();
  return tekst && S.wybor && S.wybor.ulubiona && jestWybor() ? `${tekst}, tak jak lubisz: ${opisWyboru(S.wybor)}` : tekst;
}
show('btn-mic-nav', S.mode === 'nav' && POB.mikro);
window.__nav = { wykonaj: POB.wykonaj, trasa: trasaWg, ulubione, przez: goViaStation, poblize: POB, cam, roadLabels, S, CONFIG, map, voice, settings, onFix, chooseDest, startNav, endNav, parsePhoton, reports };

// Zapis aktualnego celu jako dom / praca / inne
document.querySelectorAll('#save-row button').forEach((b) => (b.onclick = () => {
  const d = S.dest;
  if (!d) return;
  let label = '';
  if (b.dataset.k === 'other') {
    label = (window.prompt('Nazwa miejsca (np. Rodzice)', d.main) || '').trim();
    if (!label) return;
  }
  places.save(b.dataset.k, d, label);
  b.classList.add('done');
  toast(`Zapisano: ${b.dataset.k === 'home' ? 'Dom' : b.dataset.k === 'work' ? 'Praca' : label}`, 2000);
}));

// ---------- Powrót do nawigacji po przełączeniu aplikacji ----------
const SESSION_KEY = 'nav.session';
const SESSION_MAX_AGE = 45 * 60 * 1000;
function saveSession() {
  S.sessT = Date.now();
  if (!S.dest) return;
  try { localStorage.setItem(SESSION_KEY, JSON.stringify({ dest: S.dest, t: S.sessT, ...(S.wybor ? { wybor: S.wybor } : {}) })); } catch { /* ignoruj */ }
}
function clearSession() { S.sessT = 0; try { localStorage.removeItem(SESSION_KEY); } catch { /* ignoruj */ } }
function loadSession() {
  try {
    const v = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    return v && v.dest && Date.now() - v.t < SESSION_MAX_AGE ? v : null;
  } catch { return null; }
}

async function restoreNav(d) {
  toast(`Wracam do nawigacji: ${d.main}`, 4000);
  await chooseDest(d);
  if (S.routes.length && S.pos) startNav();
}

/** Aplikacja wróciła na wierzch: ponów GPS, ekran i widok jazdy, żeby nie trzeba było nic klikać. */
function resumeNav() {
  if (S.mode !== 'nav' || S.sim) return;
  startGeo();
  lockScreen();
  S.follow = true;
  try { voice.queue = []; if (voice.ok) speechSynthesis.cancel(); voice._finish(); } catch { /* ignoruj */ }
  try { map.resize(); } catch { /* ignoruj */ }
  if (!S.lastFix || Date.now() - (S.lastFix.t || 0) > 4000) toast('Wznawiam GPS…', 2500);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resumeNav(); });
window.addEventListener('pageshow', (e) => { if (e.persisted) resumeNav(); });

// Po ponownym uruchomieniu (system zamknął stronę w tle) odtwarzamy trwającą nawigację po pierwszym odczycie GPS.
S.restore = loadSession();
if (S.restore) setTimeout(() => { if (S.restore) { S.restore = null; clearSession(); } }, 20000);
// Pierwsza mowa na iPhonie musi wyjść z dotknięcia: „rozgrzewamy” syntezator przy pierwszym dotyku.
window.addEventListener('pointerdown', () => voice.prime(), { once: true, passive: true });
