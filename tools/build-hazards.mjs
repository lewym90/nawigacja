// Buduje pliki z fotoradarami i odcinkowymi pomiarami dla całej Polski:
//   data/hazards.osm.json  – z OpenStreetMap (jedno zapytanie Overpass o cały kraj)
//   data/hazards.gitd.json – z oficjalnych źródeł GITD/CANARD: mapa urządzeń CANARD (gdy da się ją odczytać),
//                            najnowszy wykaz z dane.gov.pl i załącznik XLSX z nomando.pl – najnowsze wygrywa
// Uruchamiane codziennie przez GitHub Actions (.github/workflows/hazards.yml), bo tylko tam jest dostęp do tych serwerów.
// Zasada bezpieczeństwa: nieudane źródło NIE nadpisuje poprzedniego pliku.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOverpass } from '../js/hazards.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = (n) => path.join(ROOT, 'data', n);
const UA = 'nawigacja-hazards-builder (github.com/lewym90/nawigacja)';

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const QUERY = `[out:json][timeout:300];
area["ISO3166-1"="PL"][admin_level=2]->.pl;
(
  node(area.pl)["highway"="speed_camera"];
  node(area.pl)["enforcement"~"maxspeed|average_speed|traffic_signals"];
  relation(area.pl)["type"="enforcement"]["enforcement"="average_speed"];
);
out body;>;out skel qt;`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inPoland = (lat, lng) => lat > 48.9 && lat < 55.0 && lng > 14.0 && lng < 24.3;

async function buildOsm() {
  let lastErr = null;
  for (let round = 0; round < 3; round++) {
    for (const url of OVERPASS) {
      try {
        console.log(`OSM: pytam ${url}`);
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA },
          body: new URLSearchParams({ data: QUERY }),
          signal: AbortSignal.timeout(330000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const parsed = parseOverpass(await res.json());
        const cameras = parsed.cameras.filter((c) => inPoland(c.lat, c.lng));
        console.log(`OSM: ${cameras.length} fotoradarów, ${parsed.sections.length} odcinków`);
        if (cameras.length + parsed.sections.length < 20) throw new Error('podejrzanie mało danych');
        try { await limitsFromRoads(url, cameras); } catch (e) { console.warn(`OSM: limity z dróg: ${e.message}`); }
        return { generated: new Date().toISOString(), cameras, sections: parsed.sections };
      } catch (e) {
        lastErr = e;
        console.warn(`OSM: ${url}: ${e.message}`);
      }
    }
    await sleep(20000 * (round + 1));
  }
  throw lastErr || new Error('OSM niedostępny');
}

/**
 * Fotoradary z OSM bez „maxspeed” dostają limit najbliższej drogi (do 30 m), żeby ostrzeżenie mogło powiedzieć
 * „ograniczenie do 70”. Jedno zapytanie Overpass na wszystkie takie punkty; błąd nie psuje reszty.
 */
async function limitsFromRoads(url, cameras) {
  const todo = cameras.filter((c) => c.type === 'camera' && c.limit == null);
  if (!todo.length) return;
  const ways = [];
  let failed = 0;
  for (let i = 0; i < todo.length; i += 25) {
    const part = todo.slice(i, i + 25);
    const q = `[out:json][timeout:90];(${part.map((c) => `way(around:30,${c.lat.toFixed(6)},${c.lng.toFixed(6)})["highway"]["maxspeed"];`).join('')});out tags geom;`;
    let ok = false;
    for (const u of [url, ...OVERPASS.filter((x) => x !== url)]) {
      try {
        const res = await fetch(u, {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA },
          body: new URLSearchParams({ data: q }), signal: AbortSignal.timeout(100000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const txt = await res.text();
        if (!txt.trim().startsWith('{')) throw new Error('nie JSON (serwer zajęty)');
        ways.push(...(JSON.parse(txt).elements || []).filter((w) => w.geometry && /^\d+$/.test(String(w.tags?.maxspeed || ''))));
        ok = true;
        break;
      } catch (e) { await sleep(3000); }
    }
    if (!ok) failed++;
    await sleep(1500);
  }
  if (failed) console.warn(`OSM: limity z dróg – ${failed} paczek się nie udało`);
  let n = 0;
  for (const c of todo) {
    let best = null, bd = 30;
    for (const w of ways) {
      for (let i = 1; i < w.geometry.length; i++) {
        const d = segDist(c, w.geometry[i - 1], w.geometry[i]);
        if (d < bd) { bd = d; best = w; }
      }
    }
    if (best) { const v = +best.tags.maxspeed; if (v >= 20 && v <= 140) { c.limit = v; c.limitFrom = 'road'; n++; } }
  }
  console.log(`OSM: limit z drogi dla ${n} z ${todo.length} fotoradarów bez limitu`);
}

/** Odległość (m) punktu {lat,lng} od odcinka a-b ({lat,lon}) w lokalnym rzucie. */
function segDist(p, a, b) {
  const k = Math.cos(p.lat * Math.PI / 180) * 111320, m = 110540;
  const ax = (a.lon - p.lng) * k, ay = (a.lat - p.lat) * m, bx = (b.lon - p.lng) * k, by = (b.lat - p.lat) * m;
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

// ---------- GITD ----------

const KNOWN_XLSX = 'https://nomando.pl/canard/gitd-zal-1-lokalizacje-2026-08-13.xlsx';
const INDEX_PAGE = 'https://nomando.pl/dane/canard';

async function findGitdUrl() {
  if (process.env.GITD_XLSX_URL) return process.env.GITD_XLSX_URL;
  try {
    const html = await (await fetch(INDEX_PAGE, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) })).text();
    const found = [...html.matchAll(/(?:https?:\/\/nomando\.pl)?\/?(canard\/gitd-zal-1-lokalizacje-[\d-]+\.xlsx)/g)].map((m) => m[1]).sort();
    if (found.length) return `https://nomando.pl/${found[found.length - 1]}`;
  } catch (e) {
    console.warn(`GITD: strona zbioru niedostępna (${e.message}), używam znanego adresu`);
  }
  return KNOWN_XLSX;
}

const norm = (v) => String(v ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');

/** Liczba z tekstu: „50,123” / „50.123”. */
function num(v) {
  if (typeof v === 'number') return v;
  const m = String(v ?? '').replace(',', '.').match(/-?\d+(?:\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

/** Współrzędna w stopniach dziesiętnych albo DMS („50°03'12.5\"N”). */
function degrees(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim().replace(',', '.');
  const dms = s.match(/(\d+)\D+(\d+)\D+(\d+(?:\.\d+)?)/);
  if (dms && /[°'’"]/.test(s)) return +dms[1] + +dms[2] / 60 + +dms[3] / 3600;
  return num(s);
}

/** Para „lat, lng” w jednej komórce (kolejność rozpoznajemy po zakresach). */
function pairCell(v) {
  const m = String(v ?? '').replace(/,/g, '.').match(/(-?\d{1,3}\.\d+)\D+(-?\d{1,3}\.\d+)/);
  if (!m) return null;
  const a = +m[1], b = +m[2];
  if (inPoland(a, b)) return { lat: a, lng: b };
  if (inPoland(b, a)) return { lat: b, lng: a };
  return null;
}

function findHeaderRow(rows) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cells = rows[i].map(norm).filter(Boolean);
    if (cells.length >= 3 && cells.some((c) => /rodzaj|typ|urzadz|lokalizacj|wspolrzedn|szerok|dlugosc/.test(c))) return i;
  }
  return 0;
}

export function parseGitdRows(rows, sheetName = '') {
  const h = findHeaderRow(rows);
  const head = rows[h].map(norm);
  const col = (re, skip = []) => head.findIndex((c, i) => !skip.includes(i) && re.test(c));
  const cType = col(/rodzaj|typ urzadz|typ$|urzadzen/);
  const cLimit = col(/limit|ograniczen|dopuszczaln|predkosc dop/);
  const cRoad = col(/^droga|nr drogi|numer drogi|ulica|^nazwa/);
  const cId = col(/^lokalizacj|kod|identyfik|^id$|^nr$|numer lok/);
  // współrzędne: osobne kolumny, jedna kolumna z parą albo (dla odcinków) początek i koniec
  const cLat = col(/szerok|^lat|wspolrzedna y|\by\b/);
  let cLng = col(/dlugosc geogr|^lon|^lng|wspolrzedna x|\bx\b/);
  if (cLng < 0) cLng = col(/dlugosc(?!.*odcink)/);
  const cLatE = col(/szerok.*(koniec|konc)/, [cLat]);
  const cLngE = col(/dlugosc geogr.*(koniec|konc)/, [cLng]);
  const cPair = col(/wspolrzedn|wsp\.|gps|polozenie/, [cLat, cLng]);
  const cStart = col(/pocz|start|wjazd/);
  const cEnd = col(/koniec|konc|wyjazd|meta/);

  const items = [];
  let skipped = 0;
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.some((x) => x !== '' && x != null)) continue;
    let pos = null;
    if (cLat >= 0 && cLng >= 0) {
      const a = degrees(r[cLat]), b = degrees(r[cLng]);
      if (a != null && b != null) pos = inPoland(a, b) ? { lat: a, lng: b } : inPoland(b, a) ? { lat: b, lng: a } : null;
    }
    if (!pos && cPair >= 0) pos = pairCell(r[cPair]);
    let endPos = null;
    if (!pos && cStart >= 0) pos = pairCell(r[cStart]);
    if (cLatE >= 0 && cLngE >= 0) {
      const a = degrees(r[cLatE]), b = degrees(r[cLngE]);
      if (a != null && b != null) endPos = inPoland(a, b) ? { lat: a, lng: b } : inPoland(b, a) ? { lat: b, lng: a } : null;
    }
    if (!endPos && cEnd >= 0 && cEnd !== cLatE && cEnd !== cLngE) endPos = pairCell(r[cEnd]);
    if (!pos) { skipped++; continue; }
    const t = norm(cType >= 0 ? r[cType] : '');
    const code0 = cId >= 0 ? String(r[cId] ?? '').trim() : '';
    // kody lokalizacji GITD: „XXX.C.001” = kamera na świetle, „XXX.O.1.2” = punkt odcinkowego pomiaru
    const kind = /\.O\.\d/i.test(code0) ? 'section' : /\.C\.\d/i.test(code0) ? 'redlight' : /odcink/.test(t) ? 'section' : /czerwon|redlight|swiatl|skrzyz|przejazd|kolej/.test(t) ? 'redlight' : /mobiln|przenosn/.test(t) ? 'skip' : 'camera';
    if (kind === 'skip') continue;
    const lim = cLimit >= 0 ? num(r[cLimit]) : null;
    items.push({
      kind,
      lat: pos.lat,
      lng: pos.lng,
      end: endPos,
      limit: lim && lim >= 20 && lim <= 140 ? Math.round(lim) : null,
      road: cRoad >= 0 ? String(r[cRoad] ?? '').trim() : '',
      code: cId >= 0 ? String(r[cId] ?? '').trim() : '',
      sheet: sheetName,
    });
  }
  return { items, skipped, header: rows[h] };
}

/** Wiersze -> format aplikacji. Odcinki parujemy: z kolumn początek/koniec albo kolejne wiersze tej samej drogi. */
export function toHazards(items) {
  const cameras = [];
  const sections = [];
  const pending = [];
  const hav = (a, b) => {
    const R = 6371000, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  };
  let n = 0;
  for (const it of items) {
    n++;
    if (it.kind === 'camera' || it.kind === 'redlight') {
      cameras.push({ id: `gitd:${it.code || n}:${n}`, type: it.kind, lng: it.lng, lat: it.lat, limit: it.limit, dir: null, source: 'gitd' });
    } else if (it.end) {
      sections.push({ id: `gitd:s${n}`, type: 'section', start: [it.lng, it.lat], end: [it.end.lng, it.end.lat], limit: it.limit, source: 'gitd' });
    } else {
      pending.push({ ...it, n });
    }
  }
  // punkty o kodach „XXX.O.n.1” i „XXX.O.n.2” to początek i koniec jednego odcinka
  const byCode = new Map();
  for (const p of pending) {
    const m = String(p.code).match(/^(.+\.O\.\d+)\.(\d+)$/i);
    if (m) { if (!byCode.has(m[1])) byCode.set(m[1], []); byCode.get(m[1]).push({ ...p, idx: +m[2] }); }
  }
  const codePaired = new Set();
  for (const [key, pts] of byCode) {
    if (pts.length !== 2) continue;
    pts.sort((x, y) => x.idx - y.idx);
    const [a, b] = pts;
    codePaired.add(a.n); codePaired.add(b.n);
    sections.push({ id: `gitd:${key}`, type: 'section', start: [a.lng, a.lat], end: [b.lng, b.lat], limit: a.limit ?? b.limit, bidir: true, source: 'gitd' });
  }
  for (let i = pending.length - 1; i >= 0; i--) if (codePaired.has(pending[i].n)) pending.splice(i, 1);

  // dwa punkty tej samej drogi i kodu bazowego, 300 m – 25 km od siebie, to początek i koniec odcinka
  const used = new Set();
  for (let i = 0; i < pending.length; i++) {
    if (used.has(i)) continue;
    const a = pending[i];
    let best = -1, bd = Infinity;
    for (let j = i + 1; j < pending.length; j++) {
      if (used.has(j)) continue;
      const b = pending[j];
      const d = hav(a, b);
      const sameKey = (a.road && a.road === b.road) || (a.code && b.code && a.code.split(/[.\s-]/).slice(0, 2).join() === b.code.split(/[.\s-]/).slice(0, 2).join());
      if (sameKey && d > 300 && d < 25000 && d < bd) { best = j; bd = d; }
    }
    if (best >= 0) {
      used.add(i); used.add(best);
      const b = pending[best];
      sections.push({ id: `gitd:s${a.n}`, type: 'section', start: [a.lng, a.lat], end: [b.lng, b.lat], limit: a.limit ?? b.limit, source: 'gitd' });
    }
  }
  // niesparowane punkty zostają jako ostrzeżenie punktowe „odcinkowy pomiar”
  pending.forEach((p, i) => {
    if (!used.has(i)) cameras.push({ id: `gitd:sp${p.n}`, type: 'section', lng: p.lng, lat: p.lat, limit: p.limit, dir: null, source: 'gitd' });
  });
  return { cameras, sections };
}

/** Wiersz CSV (cudzysłowy, separator ; albo ,). Liczby zostają tekstem – „49,97644” czyta potem degrees(). */
function splitCsv(line, sep) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** Arkusz XLSX/CSV z wykazem lokalizacji -> pozycje (wspólne dla wszystkich oficjalnych plików). */
async function sheetItems(url, report, label) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const all = [];
  if (/\.csv(\?|$)/i.test(url) || !(buf[0] === 0x50 && buf[1] === 0x4b)) {   // CSV (nie ZIP/XLSX)
    let txt = new TextDecoder('utf-8').decode(buf);
    if (txt.includes('\ufffd')) txt = new TextDecoder('windows-1250').decode(buf);
    const lines = txt.replace(/^\ufeff/, '').split(/\r?\n/).filter((l) => l.trim());
    const sep = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : ',';
    const rows = lines.map((l) => splitCsv(l, sep));
    const { items, skipped, header } = parseGitdRows(rows, 'csv');
    console.log(`${label}: CSV: ${rows.length} wierszy, ${items.length} z położeniem, ${skipped} bez`);
    report.push({ source: label, url, sheet: 'csv', rows: rows.length, parsed: items.length, skipped, header, sample: rows.slice(0, 3) });
    for (const it of items) it.src = label;
    all.push(...items);
    return all;
  }
  const XLSX = (await import('xlsx')).default || (await import('xlsx'));
  const wb = XLSX.read(buf, { type: 'buffer' });
  for (const name of wb.SheetNames) {
    if (/zdemont|nieaktyw|archiw/i.test(name)) { console.log(`${label}: pomijam arkusz „${name}”`); continue; }
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: true });
    const { items, skipped, header } = parseGitdRows(rows, name);
    console.log(`${label}: arkusz „${name}”: ${rows.length} wierszy, ${items.length} z położeniem, ${skipped} bez`);
    report.push({ source: label, url, sheet: name, rows: rows.length, parsed: items.length, skipped, header, sample: rows.slice(0, 4) });
    for (const it of items) it.src = label;
    all.push(...items);
  }
  return all;
}

/** Najnowszy plik z wykazem urządzeń GITD w otwartych danych (dane.gov.pl, zbiór 4364, publikowany co pół roku). */
async function daneGovUrl(report) {
  const api = 'https://api.dane.gov.pl/1.4/datasets/4364/resources?per_page=50&sort=-data_date';
  const res = await fetch(api, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`dane.gov.pl HTTP ${res.status}`);
  const list = ((await res.json()).data || []).map((r) => ({
    title: r.attributes?.title || '', date: r.attributes?.data_date || r.attributes?.created || '', format: r.attributes?.format || '',
    file: r.attributes?.file_url || r.attributes?.download_url || r.links?.self,
  })).filter((r) => /lokalizac/i.test(r.title) && /csv|xlsx?/i.test(r.format) && r.file);
  list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  report.push({ source: 'dane.gov.pl', candidates: list.slice(0, 5) });
  return list[0] || null;
}

/**
 * Mapa urządzeń CANARD (odświeżana co dobę). Adres danych mapy nie jest opisany, więc szukamy go na stronie mapy:
 * odnośniki do JSON/zasobów i wbudowane tablice z położeniem. Wynik i wszystko, co znaleziono, idzie do raportu.
 */
const CANARD_PAGES = [
  'https://canard.gitd.gov.pl/cms/o-nas/mapa-urzadzen',
  'https://canard.gitd.gov.pl/cms/web/guest/o-nas/mapa-urzadzen',
  'https://www.canard.gitd.gov.pl/cms/web/guest/o-nas/mapa-urzadzen',
  'https://canard.gitd.gov.pl/mapa',
];

/** Obiekty z położeniem w Polsce z dowolnego JSON-a (różne nazwy pól). */
export function devicesFromJson(j) {
  const out = [];
  const key = (o, re) => Object.keys(o).find((k) => re.test(k));
  const walk = (v, depth) => {
    if (depth > 8 || v == null) return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (typeof v !== 'object') return;
    const kLat = key(v, /^(lat|latitude|szerokosc|y)$/i), kLng = key(v, /^(lng|lon|long|longitude|dlugosc|x)$/i);
    let lat = kLat ? degrees(v[kLat]) : null, lng = kLng ? degrees(v[kLng]) : null;
    if ((lat == null || lng == null) && Array.isArray(v.coordinates) && v.coordinates.length === 2) { lng = +v.coordinates[0]; lat = +v.coordinates[1]; }
    if ((lat == null || lng == null) && v.geometry && Array.isArray(v.geometry.coordinates) && typeof v.geometry.coordinates[0] === 'number') { lng = +v.geometry.coordinates[0]; lat = +v.geometry.coordinates[1]; }
    if (lat != null && lng != null && inPoland(lat, lng)) {
      const p = v.properties && typeof v.properties === 'object' ? { ...v, ...v.properties } : v;
      const txt = norm(Object.values(p).filter((x) => typeof x === 'string' || typeof x === 'number').join(' | '));
      const kCode = key(p, /kod|code|lokalizac|^id$|symbol|nazwa/i);
      const kLim = key(p, /limit|ograniczen|predkosc|speed/i);
      const code = kCode ? String(p[kCode]) : '';
      const kind = /\.O\.\d/i.test(code) || /odcink|section|opp/.test(txt) ? 'section' : /\.C\.\d/i.test(code) || /czerwon|redlight|red light|swiatl|przejazd/.test(txt) ? 'redlight' : /mobil/.test(txt) ? 'skip' : 'camera';
      if (kind !== 'skip') { const lim = kLim ? num(p[kLim]) : null; out.push({ kind, lat, lng, end: null, limit: lim && lim >= 20 && lim <= 140 ? Math.round(lim) : null, road: '', code, sheet: 'canard' }); }
      return;
    }
    for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(j, 0);
  return out;
}

/** Skrypty aplikacji mapy (main + chunk-*.js) -> adresy, które wyglądają na API danych. */
async function canardScripts(pageUrl, html, probe) {
  const base = new URL(pageUrl);
  const queue = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map((m) => new URL(m[1], base).href);
  const seen = new Set();
  const found = new Set();
  const snippets = [];
  while (queue.length && seen.size < 40) {
    const u = queue.shift();
    if (seen.has(u)) continue;
    seen.add(u);
    let js = '';
    try { js = await (await fetch(u, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) })).text(); } catch { continue; }
    for (const m of js.matchAll(/["'`](\.?\/?chunk-[A-Za-z0-9_-]+\.js)["'`]/g)) queue.push(new URL(m[1], u).href);
    for (const key of ['/api/access/authtoken', '/api/access/authlogin', '/api/fotoradar/pp', '/api/punkt', '/api/layer/', 'basePath', 'Authorization']) {
      let i = js.indexOf(key), n = 0;
      while (i >= 0 && n < 2 && snippets.length < 30) { snippets.push({ file: u.split('/').pop(), key, code: js.slice(Math.max(0, i - 350), i + 450) }); i = js.indexOf(key, i + key.length); n++; }
    }
    for (const m of js.matchAll(/["'`]((?:https?:\/\/[^"'`\s]+)|(?:\/?(?:api|rest|services?|backend|data|assets)\/[^"'`\s]*))["'`]/gi)) {
      const v = m[1];
      if (/\.(css|png|jpe?g|svg|ico|woff2?|ttf)(\?|$)/i.test(v) || /w3\.org|angular\.io|github\.com|googleapis\.com\/css/i.test(v)) continue;
      found.add(v);
    }
  }
  probe.scripts = [...seen];
  probe.apiCandidates = [...found].slice(0, 120);
  probe.snippets = snippets;
  return [...found].map((v) => { try { return new URL(v, base).href; } catch { return null; } }).filter(Boolean);
}

async function canardItems(report) {
  const probe = { source: 'canard', pages: [] };
  report.push(probe);
  const tried = new Set();
  // 0. aplikacja mapy: skrypty -> adresy API -> dane z położeniem
  try {
    const mapUrl = 'https://canard.gitd.gov.pl/mapa';
    const html = await (await fetch(mapUrl, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) })).text();
    const cands = await canardScripts(mapUrl, html, probe);
    // anonimowy token (mapa pyta o niego przy starcie), potem warstwy urządzeń z tym tokenem
    const tok = { tried: [] };
    probe.token = tok;
    let token = null;
    for (const [method, body] of [['POST', '{}'], ['GET', null], ['POST', JSON.stringify({ login: 'anonymous' })]]) {
      try {
        const r = await fetch('https://canard.gitd.gov.pl/api/access/authtoken', { method, headers: { 'user-agent': UA, accept: 'application/json', 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(20000) });
        const t = await r.text();
        tok.tried.push({ method, status: r.status, type: r.headers.get('content-type'), head: t.slice(0, 300) });
        try { const j = JSON.parse(t); token = j.token || j.access_token || j.accessToken || j.jwt || (typeof j === 'string' ? j : null); } catch { if (/^[A-Za-z0-9._-]{20,}$/.test(t.trim())) token = t.trim(); }
        if (token) break;
      } catch (e) { tok.tried.push({ method, error: e.message }); }
    }
    for (const path of ['/api/fotoradar/pp', '/api/fotoradar/po', '/api/fotoradar/pc', '/api/punkt', '/api/find']) {
      for (const auth of token ? [`Bearer ${token}`, token] : [null]) {
        try {
          const h = { 'user-agent': UA, accept: 'application/json' };
          if (auth) h.authorization = auth;
          const r = await fetch('https://canard.gitd.gov.pl' + path, { headers: h, signal: AbortSignal.timeout(30000) });
          const t = await r.text();
          let found = [];
          try { found = devicesFromJson(JSON.parse(t)); } catch { /* nie JSON */ }
          (probe.fetched = probe.fetched || []).push({ url: path, auth: !!auth, status: r.status, type: r.headers.get('content-type'), length: t.length, devices: found.length, head: t.slice(0, 300) });
          if (found.length > 50) { probe.used = path; return found; }
        } catch (e) { (probe.fetched = probe.fetched || []).push({ url: path, error: e.message }); }
      }
    }
    for (const full of cands.filter((u) => /api|rest|service|data|urzadz|device|marker|map|lokaliz|json/i.test(u)).slice(0, 40)) {
      if (tried.has(full)) continue;
      tried.add(full);
      try {
        const r = await fetch(full, { headers: { 'user-agent': UA, accept: 'application/json,*/*' }, signal: AbortSignal.timeout(30000) });
        const t = await r.text();
        let found = [];
        try { found = devicesFromJson(JSON.parse(t)); } catch { /* nie JSON */ }
        (probe.fetched = probe.fetched || []).push({ url: full, status: r.status, type: r.headers.get('content-type'), length: t.length, devices: found.length, head: t.slice(0, 300) });
        if (found.length > 50) { probe.used = full; return found; }
      } catch (e) { (probe.fetched = probe.fetched || []).push({ url: full, error: e.message }); }
    }
  } catch (e) { probe.appError = e.message; }
  for (const page of CANARD_PAGES) {
    let html = '', status = 0, finalUrl = page;
    try {
      const r = await fetch(page, { headers: { 'user-agent': UA, accept: 'text/html,application/json' }, signal: AbortSignal.timeout(30000), redirect: 'follow' });
      status = r.status; finalUrl = r.url; html = await r.text();
    } catch (e) { probe.pages.push({ page, error: e.message }); continue; }
    const base = new URL(finalUrl);
    const urls = [...new Set([...html.matchAll(/(?:src|href|url|data-[a-z-]+)\s*[=:]\s*["']([^"'\s>]+)["']/gi)].map((m) => m[1])
      .concat([...html.matchAll(/["']((?:https?:)?\/[^"'\s]*(?:json|geojson|resource|p_p_resource_id|marker|kml|csv|xlsx|api|mapa|map)[^"'\s]*)["']/gi)].map((m) => m[1])))];
    const interesting = urls.filter((u) => /json|geojson|resource|marker|kml|csv|xlsx|api|mapa|map|devices|urzadz/i.test(u)).slice(0, 80);
    probe.pages.push({ page, status, finalUrl, length: html.length, interesting, title: (html.match(/<title>([^<]*)/i) || [])[1] || '' });
    // wbudowane dane
    for (const m of html.matchAll(/(\[\s*\{[^<]{200,}?\}\s*\])/g)) {
      try { const found = devicesFromJson(JSON.parse(m[1])); if (found.length > 50) { probe.inline = found.length; return found; } } catch { /* nie JSON */ }
    }
    for (const u of interesting) {
      let full;
      try { full = new URL(u.replace(/&amp;/g, '&'), base).href; } catch { continue; }
      if (tried.has(full) || /\.(css|png|jpe?g|svg|ico|woff2?)(\?|$)/i.test(full)) continue;
      tried.add(full);
      if (tried.size > 40) break;
      try {
        const r = await fetch(full, { headers: { 'user-agent': UA, accept: 'application/json,*/*' }, signal: AbortSignal.timeout(30000) });
        const t = await r.text();
        let found = [];
        try { found = devicesFromJson(JSON.parse(t)); } catch { /* nie JSON */ }
        (probe.fetched = probe.fetched || []).push({ url: full, status: r.status, type: r.headers.get('content-type'), length: t.length, devices: found.length, head: t.slice(0, 300) });
        if (found.length > 50) { probe.used = full; return found; }
      } catch (e) { (probe.fetched = probe.fetched || []).push({ url: full, error: e.message }); }
    }
  }
  return [];
}

/** Ta sama lokalizacja z kilku oficjalnych źródeł: zostaje wpis z najnowszego (po kodzie albo do 40 m, ten sam rodzaj). */
export function mergeOfficial(lists) {
  const out = [];
  const hav = (a, b) => { const R = 6371000, r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
  const base = (c) => String(c || '').trim().toUpperCase();
  lists.forEach((list, li) => {        // od najnowszego; w obrębie jednego źródła nic nie scalamy
    const prev = out.slice();
    for (const it of list) {
      const dup = prev.find((o) => (it.code && o.code && base(o.code) === base(it.code))
        || (it.kind !== 'section' && o.kind === it.kind && hav(o, it) < 40));
      if (dup) { if (dup.limit == null && it.limit != null) dup.limit = it.limit; if (!dup.end && it.end) dup.end = it.end; continue; }
      out.push(it);
    }
  });
  return out;
}

/**
 * Ten sam odcinek z dwóch oficjalnych plików (inaczej postawione końce, do 400 m) zostaje raz – z nowszego źródła;
 * samotny punkt odcinkowego obok końca odcinka (do 400 m) to ten sam pomiar, więc go nie dublujemy.
 */
export function tidyOfficial({ cameras, sections }) {
  const R = 6371000, r = Math.PI / 180;
  const d = (a, b) => { const x = Math.sin((b[1] - a[1]) * r / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
  const secs = [];
  for (const s of sections) {
    const dup = secs.find((o) => (d(o.start, s.start) <= 400 && d(o.end, s.end) <= 400) || (d(o.start, s.end) <= 400 && d(o.end, s.start) <= 400));
    if (dup) { if (dup.limit == null && s.limit != null) dup.limit = s.limit; continue; }
    secs.push(s);
  }
  const cams = cameras.filter((c) => c.type !== 'section' || !secs.some((s) => d([c.lng, c.lat], s.start) <= 400 || d([c.lng, c.lat], s.end) <= 400));
  return { cameras: cams, sections: secs };
}

async function buildGitd() {
  const report = [];
  const lists = [];   // kolejność: najnowsze najpierw
  const sources = [];
  // 1. mapa CANARD (bieżąca, co dobę)
  try { const c = await canardItems(report); if (c.length) { lists.push(c); sources.push('canard'); console.log(`CANARD: ${c.length} punktów z mapy`); } else console.log('CANARD: nie znalazłem danych mapy (szczegóły w raporcie)'); }
  catch (e) { console.warn(`CANARD: ${e.message}`); }
  // 2. oficjalne pliki: dane.gov.pl i załącznik GITD (nomando.pl) – nowszy pierwszy
  const files = [];
  try { const d = await daneGovUrl(report); if (d) files.push({ url: d.file, date: String(d.date).slice(0, 10), label: 'dane.gov.pl' }); } catch (e) { console.warn(`dane.gov.pl: ${e.message}`); report.push({ source: 'dane.gov.pl', error: e.message }); }
  const xurl = await findGitdUrl();
  files.push({ url: xurl, date: (xurl.match(/(\d{4}-\d{2}-\d{2})/) || [])[1] || '', label: 'gitd-xlsx' });
  files.sort((a, b) => b.date.localeCompare(a.date));
  for (const f of files) {
    try { const it = await sheetItems(f.url, report, `${f.label} ${f.date}`); if (it.length) { lists.push(it); sources.push(f.url); } }
    catch (e) { console.warn(`${f.label}: ${e.message}`); report.push({ source: f.label, url: f.url, error: e.message }); }
  }
  const raw = toHazards(mergeOfficial(lists));
  const { cameras, sections } = tidyOfficial(raw);
  report.push({ source: 'porządki', sectionsBefore: raw.sections.length, sectionsAfter: sections.length, pointsBefore: raw.cameras.length, pointsAfter: cameras.length });
  try { fs.writeFileSync(OUT('hazards.gitd.report.json'), JSON.stringify({ generated: new Date().toISOString(), sources, report }, null, 1)); } catch { /* raport pomocniczy */ }
  console.log(`GITD: ${cameras.length} punktów, ${sections.length} odcinków (źródła: ${sources.join(', ')})`);
  if (cameras.length + sections.length < 50) throw new Error('podejrzanie mało danych z GITD (zmieniły się nagłówki?)');
  return { generated: new Date().toISOString(), source: sources.join(' + '), cameras, sections };
}

async function main() {
  fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
  let ok = 0;
  for (const [name, fn] of [['hazards.osm.json', buildOsm], ['hazards.gitd.json', buildGitd]]) {
    try {
      const data = await fn();
      fs.writeFileSync(OUT(name), JSON.stringify(data));
      ok++;
    } catch (e) {
      console.error(`::warning::${name}: ${e.message} (zostaje poprzednia wersja pliku)`);
    }
  }
  if (!ok) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
