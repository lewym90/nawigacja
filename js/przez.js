// „Jedź do Krakowa przez Rzeszów”, „trasą S19”, „siódemką”, „omijając Radom” – i zapamiętane ulubione trasy.
// Miasto na trasie to nie jego rynek: szukamy najszybszego przejazdu, który o miasto zahacza (zwykle obwodnicą).
// Droga na trasie: jedziemy nią możliwie długo, ale bez bezsensownego nadkładania. Punkty dróg: data/drogi.json (tools/build-drogi.py).
import { decodePolyline, distM, pickCandidates } from './valhalla.js';

let drogi = null;
export function ustawDrogi(j) { drogi = {}; for (const [k, v] of Object.entries(j.drogi)) { const p = []; for (let i = 0; i + 1 < v.length; i += 2) p.push([v[i + 1], v[i]]); drogi[k] = p; } return drogi; }
export async function wczytajDrogi(url) { if (!drogi) ustawDrogi(await (await fetch(url)).json()); return drogi; }

/** „19” (dziewiętnastka) to także S19, a „S19” tylko ekspresówka. */
export function numery(d) { const n = String(d).toUpperCase().replace(/\s/g, ''); return (/^\d+$/.test(n) ? [`A${n}`, `S${n}`, n] : [n]).filter((x) => drogi && drogi[x]); }
export function punktyDrogi(d) { return numery(d).flatMap((n) => drogi[n]); }

const P = (p) => [p[0], p[1], 1]; // 1 = punkt przelotowy (valhallaRequest): bez postoju i bez zawracania

/** Miejsca, którymi można minąć miasto: punkty najlepszych dróg wokół (co najmniej 2 km od siebie) i samo centrum. */
export function przyMiescie(m, km = 11) {
  const c = [m.lng, m.lat]; const w = [];
  for (const [klasa, R, ile, co] of [[/^[AS]/, km, 10, 2500], [/^\d/, 6, 14, 3000]]) {
    const l = Object.entries(drogi || {}).filter(([n]) => klasa.test(n)).flatMap(([, x]) => x).map((p) => ({ p, d: distM(c, p) })).filter((x) => x.d < R * 1000).sort((x, y) => x.d - y.d);
    for (const { p } of l) if (w.length < ile && w.every((q) => distM(p, q) > co)) w.push(p);
  }
  return [...w, c];
}

/** Równo rozłożone punkty drogi, które leżą w sensownym korytarzu między startem i celem. */
export function wKorytarzu(l, a, b, maks = 12) {
  const ab = distM(a, b); const ok = l.filter((p) => distM(a, p) + distM(p, b) <= ab * 1.45 + 40000);
  if (!ok.length) return [];
  const w = [ok.reduce((x, y) => (distM(a, y) < distM(a, x) ? y : x))];
  while (w.length < Math.min(maks, ok.length)) { let n = null; let nd = 0; for (const p of ok) { const d = Math.min(...w.map((q) => distM(p, q))); if (d > nd) { nd = d; n = p; } } if (!n || nd < 4000) break; w.push(n); }
  return w;
}

/** Czas, długość i przebieg trasy przez punkty przelotowe – bez opisów manewrów, żeby było szybko. */
async function proba(base, punkty, costing_options, ex = []) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), 9000);
  try {
    const locations = punkty.map((p, i) => ({ lat: p[1], lon: p[0], radius: i && i < punkty.length - 1 ? 0 : 10, type: i && i < punkty.length - 1 ? 'through' : 'break' }));
    const r = await fetch(`${base.replace(/\/$/, '')}/route`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: c.signal, body: JSON.stringify({ locations, costing: 'auto', costing_options, ...(ex.length ? { exclude_locations: ex.map(([lon, lat]) => ({ lat, lon })) } : {}), directions_options: { directions_type: 'none' } }) });
    if (!r.ok) return null;
    const { trip } = await r.json();
    return { t: trip.summary.time, m: trip.summary.length * 1000, coords: trip.legs.flatMap((l) => decodePolyline(l.shape)) };
  } catch { return null; } finally { clearTimeout(t); }
}
/** Każdy punkt na obu jezdniach: silnik bierze najbliższą, a gdyby była to jezdnia w drugą stronę, kazałby zawracać na następnym węźle. */
async function jezdnie(base, l) {
  if (!l.length) return l;
  try {
    const c = new AbortController(); const t = setTimeout(() => c.abort(), 6000);
    let j; try { const r = await fetch(`${base.replace(/\/$/, '')}/locate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: c.signal, body: JSON.stringify({ locations: l.map((p) => ({ lat: p[1], lon: p[0], radius: 70 })), costing: 'auto' }) }); if (!r.ok) return l; j = await r.json(); } finally { clearTimeout(t); }
    return l.flatMap((p, i) => { const k = pickCandidates([j[i]], p, 4).filter((x) => x.d < 90); return k.length ? k.map((x) => [+x.pt[0].toFixed(6), +x.pt[1].toFixed(6)]) : [p]; });
  } catch { return l; }
}
async function poKilka(l, f, ile = 8) { const w = new Array(l.length); let i = 0; await Promise.all(Array.from({ length: Math.min(ile, l.length) }, async () => { while (i < l.length) { const k = i++; w[k] = await f(l[k]); } })); return w; }

const oczko = (p) => `${Math.round(p[0] / 0.03)}_${Math.round(p[1] / 0.02)}`;
/** Ile metrów przebiegu leży na drogach z listy (punkty dróg są co ok. 2–3 km). */
export function naDrodze(coords, d) {
  const s = new Set(); for (const p of punktyDrogi(d)) for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) s.add(oczko([p[0] + x * 0.03, p[1] + y * 0.02]));
  let m = 0; for (let i = 1; i < coords.length; i++) if (s.has(oczko(coords[i]))) m += distM(coords[i - 1], coords[i]);
  return m;
}

/**
 * Układa punkty przelotowe. przez: [{lng, lat, nazwa}] w kolejności; naDrogach: ['S19', '7'].
 * Każdą możliwość liczy prawdziwą trasą i bierze najszybszą; przy drodze 12 s na każdy jej kilometr przemawia za nią.
 * -> { punkty: [[lng, lat, 1]…], brak: ['S19'] } (brak = droga nie leży w tę stronę).
 */
export async function ulozPrzez(base, a, b, { przez = [], naDrogach = [], opcje = { auto: { use_distance: 0.6, maneuver_penalty: 20 } } } = {}) {
  let punkty = []; const brak = [];
  const najlepszy = async (mozliwe, ocena) => { // mozliwe: listy punktów
    const w = await poKilka(mozliwe, (l) => proba(base, [a, ...l, b], opcje)); let n = null;
    w.forEach((r, i) => { if (!r) return; const o = ocena(r); if (!n || o < n.o) n = { o, r, l: mozliwe[i] }; });
    if (!n) throw new Error('nieosiągalne'); return n;
  };
  for (const m of przez) { const n = await najlepszy((await jezdnie(base, przyMiescie(m))).map((p) => [...punkty, P(p)]), (r) => r.t); punkty = n.l; }
  for (const d of naDrogach) {
    const l = wKorytarzu(punktyDrogi(d), a, b, 9); if (!l.length) { brak.push(d); continue; }
    // punkt drogi w każde miejsce kolejki, w które pasuje najlepiej (najmniej nadkładania w linii prostej)
    const wstaw = (p) => { const q = [a, ...punkty, b]; let k = 0; let nd = Infinity; for (let i = 0; i < q.length - 1; i++) { const x = distM(q[i], p) + distM(p, q[i + 1]) - distM(q[i], q[i + 1]); if (x < nd) { nd = x; k = i; } } return [...punkty.slice(0, k), P(p), ...punkty.slice(k)]; };
    const n = await najlepszy([...(punkty.length ? [punkty] : []), ...(await jezdnie(base, l)).map(wstaw)], (r) => r.t - naDrodze(r.coords, d) * 0.012);
    if (naDrodze(n.r.coords, d) < 5000) { brak.push(d); continue; }
    punkty = n.l;
  }
  return { punkty, brak };
}

// duże miasta omija się szerzej: ich obwodnice też stoją
const DUZE = { Warszawa: 13, Kraków: 10, Łódź: 10, Wrocław: 10, Poznań: 10, Gdańsk: 9, Katowice: 9 };
/** Punkty do zamknięcia tam, gdzie trasa wchodzi w omijane miasto (promień km) albo na omijaną drogę; metry = true: tylko ile tego jest. */
export function doZamkniecia(coords, { miasta = [], naDrogach = [] }, km = 7, metry = false, szeroko = true) {
  const w = []; let m = 0;
  const zbierz = (test, blisko) => { // osobno każdy ciągły odcinek: wjazd, środek i wyjazd
    let l = []; const kon = () => { if (l.length > 1) { let d = 0; for (let i = 1; i < l.length; i++) d += distM(l[i - 1], l[i]); if (d > 300) { m += d; for (const f of blisko ? [0.2, 0.5, 0.8] : d > 60000 ? [0.08, 0.3, 0.5, 0.7, 0.92] : [0.15, 0.5, 0.85]) w.push(l[Math.min(l.length - 1, Math.floor(f * l.length))]); } } l = []; };
    for (const p of coords) if (test(p)) l.push(p); else kon(); kon();
  };
  for (const x of miasta) zbierz((p) => distM(p, [x.lng, x.lat]) < (DUZE[x.nazwa] ? (szeroko ? DUZE[x.nazwa] : 7) : szeroko ? km : 3) * 1000, true);
  for (const d of naDrogach) {
    const s = new Set(); for (const p of punktyDrogi(d)) for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) s.add(oczko([p[0] + x * 0.03, p[1] + y * 0.02]));
    zbierz((p) => s.has(oczko(p)), false);
  }
  return metry ? m : w;
}

/**
 * Trasa bez omijanych miast i dróg: liczymy, zamykamy miejsca, w których jeszcze na nie wchodzi, i tak do skutku (najwyżej 7 razy).
 * -> { ex: [[lng, lat]…], udalo, szybka } (szybka: licz trasę z ustawieniem „Najszybsza”); zostaje najlepsza znaleziona wersja, gdy całkiem się nie da (cel w omijanym mieście, jedyna droga).
 */
export async function ulozOmin(base, a, b, punkty, omin, opcje = { auto: { use_distance: 0.6, maneuver_penalty: 20 } }) {
  // miasto startu albo celu: nie da się go ominąć, więc zostaje bez zamykania
  const o = { miasta: (omin.miasta || []).filter((m) => distM(a, [m.lng, m.lat]) > 9000 && distM(b, [m.lng, m.lat]) > 9000), naDrogach: omin.naDrogach || [] };
  const szukaj = async (szeroko, op) => {
    let ex = []; let best = null; let ost = Infinity; let bylo = 0; let t0 = 0;
    for (let i = 0; i < 7; i++) {
      const r = await proba(base, [a, ...punkty, b], op, ex); if (!r) break;
      const m = Math.max(0, doZamkniecia(r.coords, o, 7, true, szeroko) - (o.miasta.length ? 0 : r.m * 0.04)); if (!i) { bylo = m; t0 = r.t; } if (m < ost) { ost = m; best = { ex, t: r.t }; }
      if (m < 1500 || ex.length >= 40) break;
      ex = [...ex, ...doZamkniecia(r.coords, o, 7, false, szeroko)].slice(0, 44);
    }
    return best ? { ex: best.ex, t: best.t, udalo: ost < Math.max(1500, bylo * 0.1), drogo: best.t > t0 * 1.15 } : { ex: [], t: Infinity, udalo: false };
  };
  // najpierw szerokim łukiem; gdy to dużo dłużej – obwodnicą, byle nie przez środek („omiń Tarnów” nie zamyka A4 pod Tarnowem)
  const calosc = async (op) => { let w = await szukaj(true, op); if (o.miasta.length && (w.drogo || !w.udalo)) { const v = await szukaj(false, op); if (v.udalo || !w.udalo) w = v; } return w; };
  // zrównoważona trasa po zamknięciach potrafi utknąć na bocznych drogach (Kraków bez Radomia: 250 zamiast 207 min)
  const [z, s] = await Promise.all([calosc(opcje), calosc({ auto: { ...opcje.auto, use_distance: 0 } })]);
  const szybka = (s.udalo && !z.udalo) || (s.udalo === z.udalo && s.t < z.t * 0.94); const w = szybka ? s : z;
  return { ex: w.ex, udalo: w.udalo, szybka };
}

// ---------- Ulubione trasy: „do Krakowa zawsze przez Rzeszów” ----------
const UL = 'nav.ulubione';
export class Ulubione {
  constructor(st) { this.st = st; }
  lista() { try { const v = JSON.parse(this.st.getItem(UL) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
  zapisz(l) { try { this.st.setItem(UL, JSON.stringify(l.slice(0, 40))); } catch { /* tryb prywatny */ } }
  /** od, cel: {lng, lat, main}; w: {przez, naDrogach, omin}. */
  dodaj(od, cel, w) { this.zapisz([{ od: { lng: od.lng, lat: od.lat }, cel: { lng: cel.lng, lat: cel.lat, main: cel.main || '' }, w }, ...this.lista().filter((x) => !this.pasuje(x, od, cel))]); }
  usun(od, cel) { const l = this.lista(); const n = l.filter((x) => !this.pasuje(x, od, cel)); this.zapisz(n); return n.length < l.length; }
  /** Ten sam cel (do 15 km, dla całego miasta) i podobny początek (do 40 km). */
  pasuje(x, od, cel) { return distM([x.cel.lng, x.cel.lat], [cel.lng, cel.lat]) < 15000 && distM([x.od.lng, x.od.lat], [od.lng, od.lat]) < 40000; }
  /** Z powrotem tą samą drogą: miasta i drogi w odwrotnej kolejności. */
  dla(od, cel) {
    const l = this.lista(); const x = l.find((y) => this.pasuje(y, od, cel)); if (x) return x.w;
    const p = l.find((y) => this.pasuje(y, cel, od)); return p ? { ...p.w, przez: [...(p.w.przez || [])].reverse(), naDrogach: [...(p.w.naDrogach || [])].reverse() } : null;
  }
}

/** Główne drogi przebiegu (co najmniej 15% długości) w kolejności jazdy: żeby zapamiętać trasę wybraną kartą, a nie słowami. */
export function glowneDrogi(coords) {
  let m = 0; for (let i = 1; i < coords.length; i++) m += distM(coords[i - 1], coords[i]);
  const l = Object.keys(drogi || {}).map((d) => ({ d, m: naDrodze(coords, d) })).filter((x) => x.m > m * 0.15 && x.m > 8000).sort((x, y) => /^\d/.test(x.d) - /^\d/.test(y.d));
  const w = l.filter((x) => !(/^\d/.test(x.d) && l.some((y) => /^[AS]/.test(y.d) && y.m >= x.m * 0.7)));
  const gdzie = (d) => { const s = punktyDrogi(d); return coords.findIndex((c, i) => i % 5 === 0 && s.some((p) => distM(p, c) < 2500)); };
  return w.map((x) => ({ ...x, k: gdzie(x.d) })).sort((x, y) => x.k - y.k).map((x) => x.d).slice(0, 3);
}

/** „przez Rzeszów i Tarnów, trasą S19, omijając Radom”. */
export function opisWyboru(w) {
  if (!w) return '';
  const nr = (d) => (/^A/.test(d) ? `autostradą ${d}` : /^S/.test(d) ? `trasą ${d}` : `drogą ${d}`); const i = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} i ${l.at(-1)}`);
  const cz = [];
  if (w.przez && w.przez.length) cz.push(`przez ${i(w.przez.map((x) => x.nazwa))}`);
  if (w.naDrogach && w.naDrogach.length) cz.push(i(w.naDrogach.map(nr)));
  if (w.omin && ((w.omin.miasta || []).length || (w.omin.naDrogach || []).length)) cz.push(`omijając ${i([...(w.omin.miasta || []).map((x) => x.nazwa), ...(w.omin.naDrogach || [])])}`);
  return cz.join(', ');
}
