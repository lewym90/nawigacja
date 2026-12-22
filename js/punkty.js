// Przydatne punkty z OpenStreetMap (data/punkty/*.json, automat punkty.yml): najbliższe, na trasie, godziny otwarcia.
// Każda kategoria to osobny mały plik, pobierany dopiero, gdy jest potrzebny; potem działa bez internetu (service worker).

export const F = { DOBA: 1, LPG: 2, PLATNY: 4, DARMOWY: 8, SOR: 16, AUTEM: 32 };

/** Kolumny z pliku -> lista { la, lo, n, a, h, f }. */
export function rozpakuj(j) {
  if (!j || !Array.isArray(j.la)) return [];
  let la = 0; let lo = 0;
  return j.la.map((d, i) => { la += d; lo += j.lo[i]; return { lat: la / 1e5, lng: lo / 1e5, n: j.n[j.ni[i]] || '', a: j.a[j.ai[i]] || '', h: j.h[j.hi[i]] || '', f: j.f[i] || 0 }; });
}

const RAD = Math.PI / 180;
export function metry(la1, lo1, la2, lo2) {
  const x = (lo2 - lo1) * RAD * Math.cos((la1 + la2) / 2 * RAD); const y = (la2 - la1) * RAD;
  return Math.hypot(x, y) * 6371008;
}

const prosto = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

export function pasuje(p, { marka = '', calodobowe = false, lpg = false, darmowy = false } = {}) {
  if (marka && !prosto(p.n).includes(prosto(marka))) return false;
  if (calodobowe && !(p.f & F.DOBA)) return false;
  if (lpg && !(p.f & F.LPG)) return false;
  if (darmowy && !(p.f & F.DARMOWY)) return false;
  return true;
}

/** Najbliższe punkty (w linii prostej), najwyżej `max` i nie dalej niż `promien` m. */
export function najblizsze(lista, lat, lng, { max = 12, promien = 40000, ...filtr } = {}) {
  const dLat = promien / 111000; const dLng = dLat / Math.cos(lat * RAD);
  const out = [];
  for (const p of lista) {
    if (Math.abs(p.lat - lat) > dLat || Math.abs(p.lng - lng) > dLng || !pasuje(p, filtr)) continue;
    const m = metry(lat, lng, p.lat, p.lng);
    if (m <= promien) out.push({ ...p, m });
  }
  return out.sort((a, b) => a.m - b.m).slice(0, max);
}

/** Punkty przy trasie przed nami: do maxOff m od linii, posortowane po drodze (najbliższy trasie na każde 2 km). */
export function naTrasie(lista, line, along, { maxOff = 1200, maxAhead = 150000, max = 12, ...filtr } = {}) {
  const c = line.coords; const KOM = 0.02; const kl = (x, y) => `${Math.floor(x / KOM)}:${Math.floor(y / KOM)}`;
  const siatka = new Map();
  for (let i = 0; i < c.length - 1; i++) {
    if (line.cum[i + 1] < along || line.cum[i] > along + maxAhead) continue;
    const n = Math.max(1, Math.ceil(metry(c[i][1], c[i][0], c[i + 1][1], c[i + 1][0]) / 800));
    for (let j = 0; j <= n; j++) { const k = kl(c[i][0] + ((c[i + 1][0] - c[i][0]) * j) / n, c[i][1] + ((c[i + 1][1] - c[i][1]) * j) / n); const a = siatka.get(k); if (!a) siatka.set(k, new Set([i])); else a.add(i); }
  }
  const km = new Map();
  for (const p of lista) {
    const kx = Math.floor(p.lng / KOM); const ky = Math.floor(p.lat / KOM);
    const mLat = 111195; const mLng = mLat * Math.cos(p.lat * RAD); let naj = null;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const i of siatka.get(`${kx + dx}:${ky + dy}`) || []) {
      const ax = (c[i][0] - p.lng) * mLng; const ay = (c[i][1] - p.lat) * mLat; const ux = (c[i + 1][0] - c[i][0]) * mLng; const uy = (c[i + 1][1] - c[i][1]) * mLat;
      const l2 = ux * ux + uy * uy; const t = l2 ? Math.max(0, Math.min(1, -(ax * ux + ay * uy) / l2)) : 0; const d = Math.hypot(ax + ux * t, ay + uy * t);
      if (!naj || d < naj.off) naj = { off: d, along: line.cum[i] + t * (line.cum[i + 1] - line.cum[i]) };
    }
    if (!naj || naj.off > maxOff || naj.along < along + 100 || naj.along > along + maxAhead || !pasuje(p, filtr)) continue;
    const k = Math.floor(naj.along / 2000); const b = km.get(k);
    if (!b || naj.off < b.off) km.set(k, { ...p, ...naj, m: naj.along - along });
  }
  return [...km.values()].sort((a, b) => a.along - b.along).slice(0, max);
}

const DNI = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
/** Prosty odczyt opening_hours: true otwarte, false zamknięte, null = nie wiadomo (złożony zapis). */
export function otwarte(h, d = new Date()) {
  if (!h) return null;
  if (/^24\/7$/.test(h.trim())) return true;
  const dzis = (d.getDay() + 6) % 7; const wczoraj = (dzis + 6) % 7; const teraz = d.getHours() * 60 + d.getMinutes();
  const plan = Array(7).fill(null);
  for (const cz of h.split(';').map((x) => x.trim()).filter(Boolean)) {
    if (/^PH/.test(cz)) continue; // święta: nie rozstrzygamy
    const m = /^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?,?\s*)*(?:PH)?,?)\s*(off|closed|(?:\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}\+?,?\s*)+)$/.exec(cz);
    if (!m) return null;
    const dni = new Set();
    for (const x of m[1].split(',').map((y) => y.trim()).filter((y) => y && y !== 'PH')) {
      const [a, b] = x.split('-'); let i = DNI.indexOf(a); const k = DNI.indexOf(b || a);
      if (i < 0 || k < 0) return null;
      for (;; i = (i + 1) % 7) { dni.add(i); if (i === k) break; }
    }
    if (!dni.size) for (let i = 0; i < 7; i++) dni.add(i);
    const g = /off|closed/.test(m[2]) ? [] : [...m[2].matchAll(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g)].map((x) => [+x[1] * 60 + +x[2], +x[3] * 60 + +x[4]]);
    for (const i of dni) plan[i] = g;
  }
  const po = (g, t, nast) => (g || []).some(([a, b]) => (b > a ? !nast && t >= a && t < b : nast ? t < b : t >= a));
  if (plan.every((x) => x === null)) return null;
  return po(plan[dzis], teraz, false) || po(plan[wczoraj], teraz, true);
}

/** Krótki opis pod nazwą: adres, całą dobę / otwarte / zamknięte, LPG, płatny. */
export function opis(p, d = new Date()) {
  const o = p.f & F.DOBA ? 'całą dobę' : { true: 'otwarte', false: 'zamknięte' }[otwarte(p.h, d)];
  return [p.a, o, p.f & F.LPG && 'LPG', p.f & F.PLATNY && 'płatny', p.f & F.DARMOWY && 'darmowy', p.f & F.SOR && 'SOR', p.f & F.AUTEM && 'okienko dla aut'].filter(Boolean).join(', ');
}

/** Wczytywanie z pamięcią: jedna kategoria = jeden plik. */
export class Punkty {
  constructor(base = './data/punkty/', pobierz = (u) => fetch(u)) { this.base = base; this.pobierz = pobierz; this.mam = new Map(); }

  kat(id) {
    if (!this.mam.has(id)) {
      const p = this.pobierz(`${this.base}${id}.json`).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }).then(rozpakuj);
      p.catch(() => this.mam.delete(id)); // następnym razem spróbuje znowu
      this.mam.set(id, p);
    }
    return this.mam.get(id);
  }
}
