// Zdania o przebiegu trasy: „jedź do Krakowa przez Rzeszów”, „trasą S19”, „na Rzeszów i Kraków”, „siódemką do Gdańska, omijając Warszawę”,
// „zawsze jeźdź do Krakowa przez Rzeszów”. Zdanie dzielimy na kawałki słowami, które coś znaczą (do, na, przez, trasą, omijając…),
// więc kolejność i sposób mówienia nie mają znaczenia. Wynik: nazwy tak, jak padły – na miejsca zamienia je dopiero wyszukiwarka.
import { bezOgonkow, rozumiej } from './slowa.js';

const JEDN = { zero: 0, jeden: 1, jedynka: 1, dwa: 2, trzy: 3, cztery: 4, piec: 5, szesc: 6, siedem: 7, osiem: 8, dziewiec: 9 };
const NASCIE = { dziesiec: 10, jedenascie: 11, dwanascie: 12, trzynascie: 13, czternascie: 14, pietnascie: 15, szesnascie: 16, siedemnascie: 17, osiemnascie: 18, dziewietnascie: 19 };
const DZIES = { dwadziescia: 20, trzydziesci: 30, czterdziesci: 40, piecdziesiat: 50, szescdziesiat: 60, siedemdziesiat: 70, osiemdziesiat: 80, dziewiecdziesiat: 90 };
// „siódemką”, „dziewiętnastkę”, „es siódemki”: rzeczownik od numeru w dowolnym przypadku
const RZECZ = [['jedynk', 1], ['dwojk', 2], ['trojk', 3], ['czwork', 4], ['piatk', 5], ['szostk', 6], ['siodemk', 7], ['osemk', 8], ['dziewiatk', 9], ['dziesiatk', 10], ['jedenastk', 11], ['dwunastk', 12], ['trzynastk', 13], ['czternastk', 14], ['pietnastk', 15], ['szesnastk', 16], ['siedemnastk', 17], ['osiemnastk', 18], ['dziewietnastk', 19], ['dwudziestk', 20], ['piecdziesiatk', 50]];
const rzecz = (w) => { const x = RZECZ.find(([r]) => w.startsWith(r) && w.length <= r.length + 2); return x ? x[1] : null; };
const NAZWANE = [[/^via ?carpati/, 'S19'], [/^zakopiank/, '47'], [/^gierkowk/, 'A1'], [/^berlink/, '22'], [/^bursztynow/, 'A1']];
const POTEM = new Set(['i', 'oraz', 'a', 'potem', 'pozniej', 'dalej', 'nastepnie', 'plus', 'tez', 'takze']);
const DROGA = /^(tras|drog|autostrad|ekspresow|krajow|krajowk|szos|es$|eska$|esk[aei]|dk$|numer|nr|czyli)/;
const PYL = new Set(['prosze', 'mnie', 'nas', 'tam', 'teraz', 'sobie', 'juz', 'miasto', 'miasta', 'miejscowosc', 'miejscowosci', 'raczej', 'najlepiej', 'tylko', 'koniecznie', 'troche', 'chce', 'chcialbym', 'wole', 'moze', 'byle', 'zeby', 'ale', 'to', 'tym', 'razem', 'tak', 'jadac', 'jechac', 'jazda', 'pojechac', 'jedz', 'jezdz', 'jedziemy', 'jade', 'pojedz', 'pojedzmy', 'jezdzic', 'jezdzimy', 'jezdze', 'lubie', 'jezdzij', 'jedzmy', 'jedzcie', 'lecimy', 'lec', 'ruszamy', 'ruszaj', 'trasa', 'droga', 'pasuje', 'mam', 'musze', 'prowadz', 'poprowadz', 'mi', 'dzisiaj', 'dzis', 'zawsze', 'od', 'by', 'centrum', 'okolice', 'okolic', 'kierunek', 'kierunku', 'strone', 'od', 'teraz', 'sie', 'bardzo', 'no', 'i', 'wjedz', 'zajedz']);

/** Numer drogi od miejsca i: [numer albo null, ile słów]. */
function numerOd(w, i) {
  const s = [];
  let k = i; let lit = '';
  const m0 = /^(a|s|dk|dw)(\d{1,3})$/.exec(w[k] || ''); if (m0) return [`${/^[as]$/.test(m0[1]) ? m0[1].toUpperCase() : ''}${+m0[2]}`, 1];
  if (/^(s|es|eska|eske|esko|eski|esce)$/.test(w[k])) { lit = 'S'; k++; } else if (/^(a|autostrad\w*)$/.test(w[k])) { lit = 'A'; k++; } else if (/^ekspresow\w*$/.test(w[k])) { lit = 'S'; k++; } else if (/^(dk|krajow\w*|de)$/.test(w[k])) { k++; if (w[k] === 'ka') k++; }
  while (k < w.length && /^(tras\w*|drog\w*|numer\w*|nr|a|es|s|krajow\w*)$/.test(w[k]) && k < i + 5) { if (w[k] === 'a') lit = 'A'; if (w[k] === 'es' || w[k] === 's') lit = 'S'; k++; }
  const m1 = /^(a|s|dk|dw)?(\d{1,3})$/.exec(w[k] || '');
  if (m1) { if (m1[1] === 'a' || m1[1] === 's') lit = m1[1].toUpperCase(); return [lit + +m1[2], k + 1 - i]; }
  const r = rzecz(w[k] || ''); if (r) return [lit + r, k + 1 - i];
  let n = null;
  if (w[k] in NASCIE) n = NASCIE[w[k++]]; else if (w[k] in DZIES) { n = DZIES[w[k++]]; if (w[k] in JEDN) n += JEDN[w[k++]]; } else if (w[k] in JEDN) { n = JEDN[w[k++]]; }
  void s;
  return n ? [lit + n, k - i] : [null, 0];
}

const ULICZNE = /\b(ulic|ul|alej|al|plac|osiedl|os|rond|skwer|lotnisk|dworzec|dworca|stacj|parking)\w*\b/;

/**
 * -> { cel, dom, praca, przez: ['Rzeszów'], drogi: ['S19'], omin: { miasta: [], drogi: [], platne, autostrady }, szybko, zapamietaj, zapomnij } albo null,
 * gdy w zdaniu nie ma nic o przebiegu trasy (wtedy działa zwykłe rozumienie słów).
 */
export function rozbierzTrase(tekst) {
  let pref = null; let ulub = false;
  const bez = String(tekst || '').replace(/[,;.!?]+/g, ' ')
    .replace(/(jak )?(naj|moż)?(szybszą|najszybszą|szybciej)( (możliwą|możliwie))?( (trasą|drogą))?/gi, (x) => (/najszybsz|jak najszybciej/i.test(x) ? ((pref = 'fast'), ' ') : x))
    .replace(/(jak )?najkrótszą( (możliwą|możliwie))?( (trasą|drogą))?/gi, () => ((pref = 'short'), ' '))
    .replace(/(^|\s)(moją|ulubioną|swoją|zwykłą|naszą|stałą|tą co zawsze|tą samą co zawsze)( (ulubioną|zwykłą|stałą))? (trasą|drogą)|(^|\s)(tak )?(jak|tam gdzie) (zwykle|zawsze|lubię|zazwyczaj|ostatnio)/gi, () => ((ulub = true), ' '));
  const org = bez.trim().split(/\s+/).filter(Boolean);
  const w = org.map((x) => bezOgonkow(x).replace(/ /g, '')); const n = w.length; if (!n) return null;
  const o = { ...(pref ? { pref } : {}), ...(ulub ? { ulubiona: true } : {}), cel: null, przez: [], drogi: [], omin: { miasta: [], drogi: [] } };
  const cale = w.join(' ');
  if (/\b(zapomnij|usun|skasuj|kasuj|wyczysc|nie pamietaj) (\w+ ){0,3}(tras|droge|drogi)/.test(cale)) o.zapomnij = true;
  if (/\b(zapamietaj|zapisz|zachowaj|ustaw) (\w+ ){0,4}(tras|droge|ulubion)/.test(cale) || /\bzapamietaj\b/.test(cale) || /\b(zawsze|od teraz|na stale|za kazdym razem|domyslnie)\b/.test(cale)) o.zapamietaj = true;
  if (/\b(ta|te|obecna|dzisiejsza) (sama )?(tras|drog)\w* (na stale|jako ulubion)|\btak chce jezdzic\b/.test(cale)) o.zapamietaj = true;

  let rola = null; let buf = []; const cele = []; // cele: [{ t, przy }]
  const koniec = () => {
    const l = buf; buf = []; if (!l.length || !rola) return;
    const cz = [[]]; for (const x of l) { if (POTEM.has(x.n)) cz.push([]); else cz.at(-1).push(x); }
    for (const c of cz) {
      while (c.length && PYL.has(c[0].n)) c.shift(); while (c.length && PYL.has(c.at(-1).n) && !(c.length > 1 && c.at(-1).n === 'wole' && /ą$/i.test(c.at(-2).o))) c.pop(); // „Stalową Wolę” to miasto, „przez Rzeszów wolę” – nie
      const t = c.map((x) => x.o).join(' '); if (t.length < 2) continue;
      if (rola === 'przez') o.przez.push(t); else if (rola === 'omin') o.omin.miasta.push(t); else cele.push({ t, rola });
    }
  };
  const rolaNa = (r) => { koniec(); rola = r; };
  let zla = false; // „nie przez”, „bez”: następna rola jest omijaniem
  for (let i = 0; i < n; i++) {
    const x = w[i];
    if (/^(omijajac|omijaj|omijac|omin|ominmy|ominac|omijamy|unikaj|unikajac|unikac|pomijajac|pomin|pominieciem|objedz|objezdzajac|objechac|wymin)$/.test(x)) { rolaNa('omin'); zla = true; continue; }
    if (x === 'z' && w[i + 1] === 'pominieciem') continue;
    if (x === 'z' && w[i + 1] === 'dala' && w[i + 2] === 'od') { rolaNa('omin'); zla = true; i += 2; continue; }
    if (x === 'bez') { rolaNa('omin'); zla = true; continue; }
    if (x === 'nie') { let k = i + 1; while (k < n && k < i + 4 && !/^(przez|na|do|tras|drog|autostrad)/.test(w[k])) k++; const num = numerOd(w, i + 1); if (/^(przez|na|tras|drog|autostrad)/.test(w[k] || '') || num[0]) { rolaNa('omin'); zla = true; if (/^(przez|na)$/.test(w[k])) i = k; continue; } continue; }
    if (x === 'przez' || x === 'via' || x === 'poprzez' || x === 'zahaczajac' || x === 'zahacz' || x === 'zahaczyc') { if (rola === 'omin' && w[i - 1] !== 'i') zla = false; rolaNa('przez'); if (w[i + 1] === 'o') i++; if (x === 'via' && w[i + 1] && w[i + 1].startsWith('carpati')) { o.drogi.push('S19'); rola = null; i++; } continue; }
    { const na = NAZWANE.find(([r]) => r.test(x)); if (na) { koniec(); (rola === 'omin' ? o.omin.drogi : o.drogi).push(na[1]); if (rola !== 'omin') rola = null; continue; } }
    const poprz = w[i - 1] || '';
    const wAdresie = (rola === 'cel' || rola === 'na') && buf.length && /^\d/.test(x); // „do Lublina na Lipową 12”: numer domu
    if (!wAdresie && x !== 'a' && x !== 'de') {
      const [nr, ile] = numerOd(w, i);
      const pewna = DROGA.test(x) || /^(a|s|dk)\d/.test(x) || rzecz(x) != null || (rola === 'przez' || rola === 'omin') || /^(tras|drog|autostrad|ekspresow|krajow)/.test(poprz);
      if (nr && pewna) { koniec(); (rola === 'omin' ? o.omin.drogi : o.drogi).push(nr); i += ile - 1; if (rola !== 'omin') rola = rola === 'przez' ? 'przez' : null; continue; }
    } else if (x === 'a') {
      const [nr, ile] = numerOd(w, i); // „a cztery”, „a czwórką”
      if (nr && /^A\d/.test(nr)) { koniec(); (rola === 'omin' ? o.omin.drogi : o.drogi).push(nr); i += ile - 1; if (rola !== 'omin') rola = null; continue; }
    }
    if (/^autostrad/.test(x) && rola !== 'omin') { koniec(); o.szybko = true; rola = null; continue; }
    if (/^(autostrad|ekspresow)/.test(x) && rola === 'omin') { o.omin.autostrady = true; continue; }
    if (/^(platn|oplat|bramek)/.test(x) && rola === 'omin') { o.omin.platne = true; if (/^(drog|odcink|autostrad)/.test(w[i + 1] || '')) i++; continue; }
    if (/^(drog|tras)/.test(x) && rola === 'omin') continue;
    if (/^(tras|drog|ekspresow|szos|krajow)/.test(x)) { rolaNa(null); continue; }
    if (x === 'do' || (x === 'w' && /^(strone|kierunku)$/.test(w[i + 1] || ''))) { if (x === 'w') i++; if (w[i + 1] === 'domu') { koniec(); o.dom = true; rola = null; i++; continue; } if (/^(pracy|roboty|biura)$/.test(w[i + 1] || '')) { koniec(); o.praca = true; rola = null; i++; continue; } rolaNa('cel'); continue; }
    if (x === 'na' || x === 'kierunek') {
      if (/^(stale|pewno|razie|szybko|teraz)$/.test(w[i + 1] || '')) { i++; continue; }
      // „do Lublina na Lipową 12”: dalszy ciąg adresu; „do Krakowa na Rzeszów”: przez Rzeszów
      if (rola === 'cel' && buf.length) { let k = i + 1; const s = []; while (k < n && !/^(przez|via|omijajac|tras\w*|drog\w*|nie|bez|do)$/.test(w[k])) s.push(w[k++]); const j = s.join(' '); if (/\d/.test(j) || ULICZNE.test(j) || (s.length === 1 && /ą$/i.test(org[i + 1]))) { buf.push({ o: org[i], n: x }); continue; } }
      rolaNa('na'); continue;
    }
    if (/^zawsze$/.test(x)) continue;
    if (rola) buf.push({ o: org[i], n: x });
  }
  koniec(); void zla;
  // cel: ostatnie „do”; gdy go nie ma – ostatnie „na”; wcześniejsze „na” to miasta po drodze
  const od = cele.filter((c) => c.rola === 'cel'); const ma = o.dom || o.praca;
  const cel = ma ? null : od.length ? od.at(-1) : cele.at(-1) || null;
  for (const c of cele) if (c !== cel) o.przez.push(c.t);
  o.cel = cel ? cel.t : null;
  o.jedz = /\b(jedz|jedzmy|jedziemy|pojedzmy|pojedz|prowadz|poprowadz|nawiguj|ruszamy|ruszaj|lecimy|zawiez|kieruj)\b/.test(cale);
  if (o.szybko && o.drogi.length) delete o.szybko;
  o.omin.miasta = o.omin.miasta.filter((x) => !/^(korki|korkow|zatory|wypadek|miasta|centrum|swiatel|gadania)$/.test(bezOgonkow(x)));
  // „przez Orlen”, „przez stację”: to punkt po drodze, nie miasto – zostawiamy zwykłemu rozumieniu
  if (o.przez.some((x) => { const r = rozumiej(x); return r && r.typ === 'punkty'; })) return null;
  const cos = o.przez.length || o.drogi.length || o.omin.miasta.length || o.omin.drogi.length || o.zapamietaj || o.zapomnij;
  const razem = (o.cel || ma) && (o.omin.platne || o.omin.autostrady || o.szybko || o.pref || o.ulubiona);
  return cos || razem ? o : null;
}
