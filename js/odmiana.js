// Mówimy „do Zamościa”, „na Lipową 12 w Lublinie”, a wyszukiwarka zna „Zamość” i „Lipowa 12, Lublin”.
// Zamieniamy odmienione nazwy na mianownik (możliwe wersje), pytamy o każdą i wybieramy wynik najbardziej podobny do tego, co padło.
import { bezOgonkow } from './slowa.js';

const REGULY = [
  [/^(.+)skiego$/i, '$1ski'], [/^(.+)ckiego$/i, '$1cki'], [/^(.+)nego$/i, '$1ny'], [/^(.+)ego$/i, '$1y'],
  [/^(.+)ową$/i, '$1owa'], [/^(.+)owej$/i, '$1owa'], [/^(.+)ą$/i, '$1a'], [/^(.+)ę$/i, '$1a'], [/^(.+)(sk|ck)iej$/i, '$1$2a'], [/^(.+)ej$/i, '$1a'],
  [/^(.+)owie$/i, '$1ów'], [/^(.+)owa$/i, '$1ów'], [/^(.+)awie$/i, '$1awa'], [/^(.+)awy$/i, '$1awa'],
  [/^(.+)ści[au]$/i, '$1ść'], [/^(.+)rz[au]$/i, '$1rz'], [/^(.+)cach$/i, '$1ce'], [/^(.+)ic$/i, '$1ice'], [/^(.+)awach$/i, '$1awy'], [/^(.+[^aeiouy])aw$/i, '$1awy'],
  [/^(.+)ni[au]$/i, '$1ń'], [/^(.+)yni$/i, '$1ynia'], [/^(.+)dzi$/i, '$1dź'], [/^(.+)sk[au]$/i, '$1sk'], [/^(.+)inie$/i, '$1in'], [/^(.+[^aeiouy])ina$/i, '$1in'], [/^(.+)omia$/i, '$1om'], [/^(.+)omiu$/i, '$1om'],
  [/^(.+)szczy$/i, '$1szcz'], [/^(.+)yczy$/i, '$1ycz'], [/^(.+)ku$/i, '$1k'], [/^(.+)unia$/i, '$1uń'],
];
const PUSTE = /^(w|we|na|przy|do|od|koło|obok|ulica|ulicy|ulicę|ul|miasta|miasto|miejscowości|miejscowość)$/i;

function mianownik(s) { if (/\d/.test(s) || s.length < 4) return s; for (const [r, z] of REGULY) if (r.test(s)) return s.replace(r, z); return s; }

/** „Lipową 12 w Lublinie” -> ['Lipowa 12 Lublin', 'Lipową 12 Lublinie']. */
export function warianty(q) {
  const t = String(q).trim().split(/\s+/).filter((x) => !PUSTE.test(x));
  if (!t.length) return [String(q)];
  const a = t.map(mianownik).join(' '); const b = t.join(' ');
  return a === b ? [a] : [a, b];
}

/** Ile z powiedzianych słów jest w wyniku (początki słów, bez końcówek), 0…1. */
export function zgodnosc(q, tekst) {
  const w = bezOgonkow(tekst).split(' '); const t = bezOgonkow(warianty(q)[0]).split(' '); const o = bezOgonkow(warianty(q).at(-1)).split(' ');
  let s = 0;
  t.forEach((x, i) => {
    const pasuje = (y, z) => (/\d/.test(z) ? y === z : y === z ? true : z.length >= 4 && y.slice(0, z.length - 2) === z.slice(0, -2) && Math.abs(y.length - z.length) <= 2 ? 0.85 : false);
    s += Math.max(0, ...w.map((y) => Math.max(+pasuje(y, x) || 0, +pasuje(y, o[i] || x) || 0)));
  });
  return s / t.length;
}

/** Wyniki (main, sub, lng, lat, typ) od najlepszego: zgodność słów, miasto przed wioską o tej samej nazwie, potem bliżej. */
export function uloz(q, lista, lat, lng) {
  const WAGA = { city: 0.35, town: 0.25, administrative: 0.12, village: 0.1 };
  const km = (x) => Math.hypot((x.lat - lat) * 111, (x.lng - lng) * 111 * Math.cos((lat * Math.PI) / 180));
  const cyfra = /\d/.test(q); const slow = bezOgonkow(warianty(q)[0]).split(' ').length;
  const oc = (x) => {
    const nad = Math.max(0, bezOgonkow(x.main).split(' ').length - slow);
    return zgodnosc(q, `${x.main} ${x.sub}`) * 2 + zgodnosc(q, x.main) * 0.6 + (cyfra ? 0 : WAGA[x.typ] || 0) - Math.min(0.3, km(x) / 1000) - Math.min(0.2, nad * 0.05);
  };
  return lista.map((x) => ({ ...x, oc: oc(x), zg: zgodnosc(q, `${x.main} ${x.sub}`) })).sort((a, b) => b.oc - a.oc);
}
