// Rozumienie dowolnych słów: „złapałem gumę”, „zjadłbym coś”, „orlen po drodze”, „omiń korki”, „jedź na Lipową 12”.
// Słownik (data/slowa.json) jest wspólny z X5 System w radiu; ten sam algorytm jest tam w Slowa.java – zmiany robić w obu.

export function bezOgonkow(s) {
  return String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

let wzory = null;
export function wczytajSlowa(j) {
  const R = (w) => new RegExp(w);
  wzory = { kolej: j.kolej, kat: j.kat.map((k) => ({ ...k, r: k.w.map(R) })), marki: j.marki.map((m) => ({ ...m, r: R(m.w) })), pol: j.polecenia.map((p) => ({ id: p.id, r: p.w.map(R) })) };
  for (const n of ['podrodze', 'calodobowe', 'otwarte', 'lpg', 'darmowy', 'prowadz', 'gdzie']) wzory[n] = R(j[n]);
  return wzory;
}
export const slowa = () => wzory;
export const katOpis = (id) => (wzory ? wzory.kat.find((k) => k.id === id) : null);

/**
 * Tekst -> { typ: 'polecenie', id } | { typ: 'punkty', kat, marka, podrodze, calodobowe, lpg, darmowy } | { typ: 'cel', tekst } | null.
 * wpisane = true: tekst z pola wyszukiwania (zwykły adres ma zostać adresem, więc sama nazwa ulicy nie jest kategorią).
 */
export function rozumiej(tekst, { wpisane = false } = {}) {
  if (!wzory) return null;
  const t = bezOgonkow(tekst);
  if (!t) return null;
  const jest = (l) => l.some((r) => r.test(t));
  const pol = wzory.pol.find((p) => jest(p.r));
  const adres = wzory.prowadz.test(t) && /\b(ulic|ul|aleja|alej|al|plac|osiedl|os|rondo)\w*\b/.test(t);
  const marka = wzory.marki.find((m) => m.r.test(t));
  const kat = marka ? wzory.kat.find((k) => k.id === marka.k) : wzory.kat.find((k) => jest(k.r));
  if (pol && !(kat && (pol.id === 'korki' || pol.id === 'ile'))) return { typ: 'polecenie', id: pol.id };
  if (kat && !adres) {
    // wpisany adres typu „Pocztowa 5”, „Hotelowa 3 Lublin”: słowo z numerem to ulica, nie kategoria
    if (wpisane && !marka && /\b\w+(owa|owej|na|nej|ska|skiej|cka|ckiej) \d+/.test(t)) return null;
    return { typ: 'punkty', kat: kat.id, marka: marka ? marka.n : '', podrodze: wzory.podrodze.test(t), calodobowe: wzory.calodobowe.test(t), lpg: kat.id === 'paliwo' && wzory.lpg.test(t), darmowy: wzory.darmowy.test(t) };
  }
  if (pol) return { typ: 'polecenie', id: pol.id };
  const cel = celZTekstu(tekst);
  return cel ? { typ: 'cel', tekst: cel } : null;
}

/** „Zawieź mnie na Lipową 12 w Lublinie” -> „Lipową 12 w Lublinie”. Bez słów o jeździe: null. */
export function celZTekstu(tekst) {
  const slowaT = String(tekst).trim().split(/\s+/);
  const proste = slowaT.map((s) => bezOgonkow(s)).join(' ');
  const m = wzory.prowadz.exec(proste);
  if (!m) return null;
  const ile = proste.slice(0, m.index + m[0].length).trim().split(' ').length;
  const r = slowaT.slice(ile).join(' ').replace(/^(na|do|pod|w|przed|ulicę|ulice|ulicy|adres)\s+/i, '').replace(/^(ulicę|ulice|ulicy|adres)\s+/i, '').replace(/[.!?]+$/, '').trim();
  return r.length >= 3 ? r : null;
}
