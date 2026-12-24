// Most do X5 System – własnego systemu właściciela na radiu w BMW X5 (aplikacja Androida z tą stroną w środku).
// Działa TYLKO wtedy, gdy strona jest otwarta w X5 System (Android wstawia wtedy obiekt window.X5).
// W Safari, na iPhonie i w zwykłej przeglądarce ten plik nic nie robi.
//
// Co daje:
// 1. GPS z radia: pozycje podaje X5 System (działa też, gdy na ekranie jest Start albo inna aplikacja).
// 2. Głos telefonu przez syntezator Androida (WebView nie ma własnego speechSynthesis).
// 3. Manewr, odległość, czas dojazdu i linia trasy wysyłane do X5 System (kafelek mapy na ekranie Start).
// 4. „Do domu” z przycisku X5 System.
// 5. Nagrania głosów Marek i Zofia gra Android (X5.graj), nie WebView: <audio> w WebView zabierał fokus audio
//    na stałe i radio albo muzyka z Bluetooth po komunikacie już nie wracały.
import { arrow } from './icons.js';

const X5 = window.X5;

function start() {
  document.documentElement.classList.add('x5');
  geolokalizacja();
  mowa();
  window.__x5 = Object.assign(window.__x5 || {}, { fix, ttsEv, home, jedz, zajedz, szukaj, polecenie, trasa: trasaPo, stan: () => wyslany, grajEv, pod });
  if (typeof X5.graj === 'function') Object.assign(window.__x5, { graj, ucisz: uciszGranie }); // starsze X5 System: zostaje <audio>
  obserwuj();
  pomiarKlatek();
  cele(); setInterval(cele, 10000);
  try { X5.gotowe('1'); } catch { /* starsze X5 System */ }
}

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- 1. GPS z radia
const watchers = new Map();
let nextId = 1;
let ostatnia = null;

function geolokalizacja() {
  const geo = {
    watchPosition(ok, err) {
      const id = nextId++;
      watchers.set(id, { ok, err });
      if (ostatnia) setTimeout(() => { const w = watchers.get(id); if (w) w.ok(ostatnia); }, 0);
      return id;
    },
    clearWatch(id) { watchers.delete(id); },
    getCurrentPosition(ok, err) {
      if (ostatnia) { setTimeout(() => ok(ostatnia), 0); return; }
      const id = geo.watchPosition((p) => { geo.clearWatch(id); ok(p); }, err);
    },
  };
  try { Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true }); } catch { /* zostaje GPS przeglądarki */ }
}

/** Wywołuje X5 System przy każdej pozycji z GPS radia (prędkość w m/s, kurs w stopniach, -1 = brak). */
function fix(lat, lon, acc, speed, heading, alt, t) {
  const coords = {
    latitude: lat, longitude: lon, accuracy: acc > 0 ? acc : 20,
    speed: speed >= 0 ? speed : null, heading: heading >= 0 ? heading : null,
    altitude: Number.isFinite(alt) ? alt : null, altitudeAccuracy: null,
  };
  ostatnia = { coords, timestamp: t || Date.now() };
  for (const w of [...watchers.values()]) { try { w.ok(ostatnia); } catch (e) { console.error(e); } }
  raport();
}

// ---------------------------------------------------------------- 2. Głos telefonu (syntezator Androida)
const GLOS = { name: 'Android (X5 System)', lang: 'pl-PL', voiceURI: 'x5-android', default: true, localService: true };
const wypowiedzi = new Map();
const kolejka = [];
let biezaca = null, biezacaId = '', nr = 0;

function zdarzenie(u, typ, dodatki) {
  const e = new Event(typ);
  Object.assign(e, { utterance: u, charIndex: 0, elapsedTime: 0 }, dodatki || {});
  try { if (typeof u['on' + typ] === 'function') u['on' + typ](e); } catch (x) { console.error(x); }
  try { u.dispatchEvent(e); } catch { /* ignoruj */ }
}

function mowa() {
  class Wypowiedz extends EventTarget {
    constructor(text) {
      super();
      this.text = text == null ? '' : String(text);
      this.lang = 'pl-PL'; this.voice = null; this.volume = 1; this.rate = 1; this.pitch = 1;
      this.onstart = this.onend = this.onerror = this.onboundary = this.onpause = this.onresume = this.onmark = null;
    }
  }
  class Syntezator extends EventTarget {
    constructor() { super(); this.onvoiceschanged = null; }
    get speaking() { return !!biezaca; }
    get pending() { return kolejka.length > 0; }
    get paused() { return false; }
    getVoices() { return [GLOS]; }
    speak(u) { kolejka.push(u); dalej(); }
    cancel() {
      const c = biezaca;
      kolejka.length = 0;
      if (biezacaId) wypowiedzi.delete(biezacaId);
      biezaca = null; biezacaId = '';
      try { X5.ucisz(); } catch { /* ignoruj */ }
      if (c) zdarzenie(c, 'error', { error: 'interrupted' });
    }
    pause() {}
    resume() {}
  }
  const s = new Syntezator();
  try { Object.defineProperty(window, 'speechSynthesis', { value: s, configurable: true, writable: true }); } catch { return; }
  window.SpeechSynthesisUtterance = Wypowiedz;
}

function dalej() {
  if (biezaca || !kolejka.length) return;
  biezaca = kolejka.shift();
  biezacaId = String(++nr);
  wypowiedzi.set(biezacaId, biezaca);
  const u = biezaca;
  try { X5.mow(biezacaId, u.text, +u.rate || 1, +u.pitch || 1, u.volume == null ? 1 : +u.volume); } catch { ttsEv(biezacaId, 'error'); }
}

/** X5 System zgłasza: 'start', 'end' albo 'error' dla wypowiedzi o danym numerze. */
function ttsEv(id, typ) {
  const u = wypowiedzi.get(String(id));
  if (!u) return;
  if (typ === 'start') { zdarzenie(u, 'start'); return; }
  wypowiedzi.delete(String(id));
  if (u === biezaca) { biezaca = null; biezacaId = ''; }
  if (typ === 'end') zdarzenie(u, 'end'); else zdarzenie(u, 'error', { error: 'synthesis-failed' });
  dalej();
}

// ---------------------------------------------------------------- 2b. Nagrania (Marek, Zofia) i sygnały grane przez Androida
const granie = new Map();
let nrGrania = 0;

/** Wysyła nagranie (adres blob: albo data:) do X5 System. Obietnica kończy się 'end' albo 'error'. */
function graj(url) {
  return new Promise((resolve) => {
    const id = 'g' + (++nrGrania);
    const wyslij = (dane) => {
      granie.set(id, resolve);
      setTimeout(() => { if (granie.get(id) === resolve) { granie.delete(id); resolve('error'); } }, 30000); // gdyby Android nie odpowiedział
      try { X5.graj(id, dane); } catch { granie.delete(id); resolve('error'); }
    };
    if (String(url).startsWith('data:')) { wyslij(String(url)); return; }
    fetch(url).then((r) => r.blob()).then((b) => new Promise((ok, err) => {
      const fr = new FileReader();
      fr.onload = () => ok(fr.result);
      fr.onerror = () => err(fr.error);
      fr.readAsDataURL(b);
    })).then(wyslij, () => resolve('error'));
  });
}

/** X5 System zgłasza 'start', 'end' albo 'error' dla nagrania o danym numerze. */
function grajEv(id, typ) {
  if (typ === 'start') return;
  const r = granie.get(String(id));
  if (!r) return;
  granie.delete(String(id));
  r(typ === 'end' ? 'end' : 'error');
}

function uciszGranie() {
  try { X5.ucisz(); } catch { /* ignoruj */ }
  for (const r of granie.values()) r('error');
  granie.clear();
}

// ---------------------------------------------------------------- 3. Manewr i trasa dla kafelka na Starcie
const NAZWY = ['straight', 'right', 'left', 'slight-right', 'slight-left', 'sharp-right', 'sharp-left', 'uturn', 'roundabout', 'merge', 'arrive'];
let wzory = null;
const bezRozmiaru = (s) => s.replace(/ (width|height)="[^"]*"/g, '');

function ikona() {
  const el = $('m-arrow');
  if (!el || !el.innerHTML) return '';
  if (!wzory) {
    wzory = new Map();
    const t = document.createElement('div');
    for (const n of NAZWY) { t.innerHTML = arrow(n, 50); wzory.set(bezRozmiaru(t.innerHTML), n); }
  }
  return wzory.get(bezRozmiaru(el.innerHTML)) || '';
}

/** Pasy ruchu jak na karcie manewru: [[aktywny 0/1, kąty strzałek…], …]; mij = 1, gdy to mijane skrzyżowanie, nie manewr. */
function pasy(nav) {
  const p = nav && nav.pasyX5;
  if (!p || !Array.isArray(p.l) || !p.l.length) return {};
  return { pasy: p.l.map((l) => [l.on ? 1 : 0, ...l.angles]), pasyMij: p.mij ? 1 : 0 };
}

const tekst = (id) => { const e = $(id); return e ? e.textContent.trim() : ''; };
const widac = (id) => { const e = $(id); return !!e && !e.hidden; };
let wyslany = '';
let trasaWyslana = null;

function raport() {
  const N = window.__nav;
  const on = widac('maneuver') && !!(N && N.S && N.S.nav);
  const st = on
    ? { on: true, ikona: ikona(), dyst: tekst('m-dist'), tekst: tekst('m-text'), znak: widac('m-sign') ? tekst('m-sign') : '',
      eta: tekst('n-eta'), zostalo: tekst('n-dist'), czas: tekst('n-time'), sym: !!N.S.sim, lim: widac('limit') ? tekst('limit') : '', ...pasy(N.S.nav) }
    : { on: false };
  const s = JSON.stringify(st);
  if (s !== wyslany) { wyslany = s; try { X5.manewr(s); } catch { /* ignoruj */ } }
  trasa(on ? N.S.nav.route : null);
}

/** Linia trasy (uproszczona: punkty co ~10 m, najwyżej 5000) – X5 System rysuje ją na mapie w kafelku. */
function trasa(r) {
  if (r === trasaWyslana) return;
  trasaWyslana = r;
  const c = r && r.coords;
  if (!c || c.length < 2) { try { X5.trasa(''); } catch { /* ignoruj */ } return; }
  let krok = 10;
  let pts;
  for (;;) {
    pts = [c[0]];
    let [px, py] = c[0];
    for (let i = 1; i < c.length - 1; i++) {
      const [x, y] = c[i];
      const dx = (x - px) * 111320 * Math.cos(y * Math.PI / 180), dy = (y - py) * 110540;
      if (dx * dx + dy * dy >= krok * krok) { pts.push(c[i]); px = x; py = y; }
    }
    pts.push(c[c.length - 1]);
    if (pts.length <= 5000) break;
    krok *= 2;
  }
  const flat = [];
  for (const [x, y] of pts) flat.push(Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5);
  try { X5.trasa(JSON.stringify(flat)); } catch { /* ignoruj */ }
}

function obserwuj() {
  const mo = new MutationObserver(raport);
  for (const id of ['maneuver', 'm-arrow', 'm-dist', 'm-text', 'm-sign', 'nav-panel', 'n-eta', 'n-dist', 'n-time']) {
    const el = $(id);
    if (el) mo.observe(el, { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true });
  }
}

/** X5 System: mapa jest schowana pod Startem albo inną aplikacją (true) lub znowu na wierzchu (false).
 *  Schowana mapa nie przesuwa kamery co klatkę – prowadzenie, głos i kafelek na Starcie działają dalej z GPS. */
function pod(v) { document.documentElement.classList.toggle('x5-pod', !!v); }

// ---------------------------------------------------------------- 3b. Moje adresy i ostatnie cele dla Startu X5 System
let celeWyslane = '';
function cele() {
  let lista = [];
  try {
    const zap = JSON.parse(localStorage.getItem('nav.saved') || '[]');
    const ost = JSON.parse(localStorage.getItem('nav.recents') || '[]');
    for (const x of zap) lista.push({ main: x.label || x.main, sub: x.kind === 'other' ? (x.sub || x.main) : x.main, lat: +x.lat, lng: +x.lng, kind: x.kind || 'other' });
    for (const x of ost) lista.push({ main: x.main, sub: x.sub || '', lat: +x.lat, lng: +x.lng, kind: 'recent' });
  } catch { lista = []; }
  lista = lista.filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng)).slice(0, 8);
  const s = JSON.stringify(lista);
  if (s === celeWyslane) return;
  celeWyslane = s;
  try { X5.cele(s); } catch { /* starsze X5 System */ }
}

/** Prowadź do miejsca podanego przez X5 System (stuknięcie ostatniego celu na Starcie). */
async function jedz(lat, lon, main, sub) {
  const N = window.__nav;
  if (!N || !N.S) return 'brak';
  if (N.S.nav) return 'prowadzi';
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return 'brak-celu';
  if (!N.S.pos) return 'brak-gps';
  N.S.assign = null;
  await N.chooseDest({ main: main || 'Cel', sub: sub || '', lng: lon, lat });
  if (!N.S.routes || !N.S.routes.length) return 'brak-trasy';
  N.startNav();
  return N.S.nav ? 'ok' : 'brak-trasy';
}

/** Punkt z ekranu „W pobliżu” X5 System: w prowadzeniu postój po drodze (cel zostaje), bez prowadzenia zwykły cel. */
async function zajedz(lat, lon, main, sub) {
  const N = window.__nav;
  if (!N || !N.S || !N.S.nav) return jedz(lat, lon, main, sub);
  await N.przez({ lat, lng: lon, brand: main || 'Postój' });
  return N.S.przez && Math.abs(N.S.przez.lat - lat) < 1e-6 ? 'postoj' : 'brak-trasy';
}

/** Otwiera wyszukiwanie z wpisanym tekstem (adres z Kalendarza) albo puste („Dokąd jedziemy?”). */
function szukaj(tekst) {
  const N = window.__nav;
  if (N && N.S && N.S.nav) return 'prowadzi';
  const q = $('q');
  if (!q) return 'brak';
  q.focus();
  q.value = tekst || '';
  q.dispatchEvent(new Event('input', { bubbles: true }));
  return 'ok';
}

/** Zdanie powiedziane do asystenta X5 System („zjadłbym coś po drodze”, „omiń korki”). Odpowiedź do powiedzenia: X5.odpowiedz(id, tekst), pusty = nic, null = nie zrozumiałem. */
async function polecenie(id, tekst) {
  let o = null;
  try { const N = window.__nav; if (N && N.wykonaj) o = await N.wykonaj(String(tekst || '')); } catch (e) { console.error(e); }
  try { X5.odpowiedz(String(id), o === null ? 'null' : JSON.stringify(o)); } catch { /* starsze X5 System */ }
}

/** Trasa po swojemu z asystenta: JSON { cel, przez, drogi, omin, dom, praca, zapamietaj, zapomnij, jedz }; miejsca ze współrzędnymi albo słowami. */
async function trasaPo(id, json) {
  let o = null;
  try { const N = window.__nav; if (N && N.trasa) o = await N.trasa(JSON.parse(json)); } catch (e) { console.error(e); }
  try { X5.odpowiedz(String(id), o === null ? 'null' : JSON.stringify(o)); } catch { /* starsze X5 System */ }
}

// ---------------------------------------------------------------- 4. „Do domu” z przycisku X5 System
/** Prowadzi do domu zapisanego w nawigacji („Moje adresy” → Dom), a gdy go nie ma – do domu z X5 System (lat, lon). */
async function home(lat, lon) {
  const N = window.__nav;
  if (!N || !N.S) return 'brak';
  if (N.S.nav) return 'prowadzi';
  let d = null;
  try {
    const dom = JSON.parse(localStorage.getItem('nav.saved') || '[]').find((x) => x.kind === 'home');
    if (dom) d = { main: dom.main, sub: dom.sub || '', lng: +dom.lng, lat: +dom.lat };
  } catch { /* ignoruj */ }
  if (!d && Number.isFinite(lat) && Number.isFinite(lon)) d = { main: 'Dom', sub: '', lng: lon, lat };
  if (!d) return 'brak-domu';
  if (!N.S.pos) return 'brak-gps';
  N.S.assign = null;
  await N.chooseDest(d);
  if (!N.S.routes || !N.S.routes.length) return 'brak-trasy';
  N.startNav();
  return N.S.nav ? 'ok' : 'brak-trasy';
}

// ---------------------------------------------------------------- pomiar płynności (do raportu z auta)
// Co 30 s, tylko podczas prowadzenia: przez 4 s liczymy klatki rysowania mapy.
// Gdy mapa jest schowana pod Startem, przeglądarka może w ogóle nie rysować – wtedy po 6 s zgłaszamy, ile zdążyło (zwykle 0).
let mierzy = false;
function pomiarKlatek() {
  setInterval(() => {
    const N = window.__nav;
    if (mierzy || !N || !N.S || !N.S.nav) return;
    mierzy = true;
    let n = 0, maks = 0, prev = 0, koniec = false;
    const t0 = performance.now();
    const zglos = (t) => {
      if (koniec) return;
      koniec = true; mierzy = false;
      try { X5.klatki(Math.round(n / Math.max(0.001, (t - t0) / 1000)), Math.round(maks), document.hidden); } catch { /* ignoruj */ }
    };
    const krok = (t) => {
      if (koniec) return;
      if (prev) maks = Math.max(maks, t - prev);
      prev = t; n++;
      if (t - t0 < 4000) requestAnimationFrame(krok); else zglos(t);
    };
    requestAnimationFrame(krok);
    setTimeout(() => zglos(performance.now()), 6000);
  }, 30000);
}

// na końcu pliku: wszystkie stałe wyżej są już gotowe
if (X5) start();
