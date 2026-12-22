import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rozpakuj, najblizsze, naTrasie, otwarte, opis, F } from '../js/punkty.js';
import { wczytajSlowa, rozumiej, celZTekstu } from '../js/slowa.js';
import { buildLine } from '../js/geo.js';

wczytajSlowa(JSON.parse(fs.readFileSync(new URL('../data/slowa.json', import.meta.url))));

test('dowolne słowa -> kategoria punktów', () => {
  const T = {
    paliwo: ['gdzie tu najbliżej zatankuję', 'najbliższa stacja paliw', 'jadę na rezerwie', 'kończy mi się paliwo', 'muszę zatankować', 'gdzie jest gaz', 'szukam stacji benzynowej', 'Orlen po drodze', 'potrzebuję wachy, znajdź shella'],
    myjnia: ['muszę umyć auto', 'gdzie jest jakaś myjnia', 'mam brudny samochód'],
    gumy: ['złapałem gumę', 'mam kapcia', 'gdzie wymienię opony', 'przebiłem oponę', 'szukam wulkanizacji'],
    kompresor: ['gdzie mogę dopompować koła', 'kompresor'],
    przeglad: ['muszę zrobić przegląd', 'najbliższa stacja kontroli pojazdów', 'szukam diagnosty'],
    warsztat: ['auto mi się zepsuło', 'potrzebuję mechanika', 'znajdź warsztat'],
    parking: ['gdzie mogę zaparkować', 'jakiś parking', 'darmowy parking w okolicy'],
    wc: ['muszę siku', 'gdzie jest toaleta', 'potrzebuję do łazienki', 'WC'],
    mop: ['zróbmy przerwę', 'najbliższy MOP', 'chciałbym odpocząć'],
    fastfood: ['zjadłbym kebaba', 'jedziemy do maka', 'najbliższy McDonald\'s', 'mam ochotę na burgera'],
    kawiarnia: ['napiłbym się kawy', 'gdzie na kawę'],
    restauracja: ['zjadłbym coś', 'jestem głodny', 'gdzie tu można zjeść obiad', 'mam ochotę na pizzę'],
    hotel: ['szukam noclegu', 'gdzie się można przespać', 'jakiś hotel'],
    bankomat: ['potrzebuję bankomat', 'muszę wypłacić pieniądze', 'potrzebuję gotówki'],
    paczkomat: ['muszę odebrać paczkę', 'najbliższy paczkomat', 'inpost'],
    poczta: ['gdzie jest poczta', 'mam awizo'],
    urzad: ['urząd miasta', 'muszę do urzędu', 'do skarbówki jakiegoś'],
    budowlany: ['jedź do Castoramy', 'sklep budowlany', 'potrzebuję kupić wkręty'],
    galeria: ['najbliższa galeria handlowa'],
    market: ['gdzie jest Biedronka', 'muszę zrobić zakupy', 'jakiś sklep po drodze', 'Żabka', 'lidl'],
    szpital: ['najbliższy szpital', 'gdzie jest SOR'],
    apteka: ['dodaj po drodze aptekę', 'potrzebuję leki', 'boli mnie głowa'],
    policja: ['najbliższy komisariat', 'gdzie jest policja'],
  };
  const zle = [];
  for (const [k, l] of Object.entries(T)) for (const t of l) { const r = rozumiej(t); if (!r || r.kat !== k) zle.push(`${t} -> ${JSON.stringify(r)} (miało być ${k})`); }
  assert.deepEqual(zle, []);
});

test('szczegóły prośby: marka, po drodze, całą dobę, LPG', () => {
  assert.deepEqual(rozumiej('Orlen po drodze'), { typ: 'punkty', kat: 'paliwo', marka: 'Orlen', podrodze: true, calodobowe: false, lpg: false, darmowy: false });
  assert.equal(rozumiej('całodobowa apteka').calodobowe, true);
  assert.equal(rozumiej('stacja z gazem').lpg, true);
  assert.equal(rozumiej('darmowy parking').darmowy, true);
});

test('polecenia nawigacji dowolnymi słowami', () => {
  const T = { koniec: ['zakończ trasę', 'wyłącz nawigację', 'skończ prowadzenie'], ile: ['ile jeszcze', 'o której dojadę', 'daleko jeszcze?', 'ile zostało kilometrów'], bezautostrad: ['wolę bez autostrady', 'omijaj ekspresówki'], bezplatnych: ['bez płatnych dróg', 'omiń opłaty'],
    korki: ['omiń korki', 'jest jakaś szybsza trasa?', 'pokaż inną drogę'], dom: ['jedź do domu', 'wracamy do domu', 'zawieź mnie do domu'], praca: ['do pracy'], cicho: ['wycisz głos', 'przestań gadać'], noc: ['włącz tryb nocny'], fotoradar: ['zgłoś fotoradar', 'zgłoś suszarkę'], najkrotsza: ['najkrótsza trasa'] };
  const zle = [];
  for (const [k, l] of Object.entries(T)) for (const t of l) { const r = rozumiej(t); if (!r || r.typ !== 'polecenie' || r.id !== k) zle.push(`${t} -> ${JSON.stringify(r)} (miało być ${k})`); }
  assert.deepEqual(zle, []);
});

test('adres zostaje adresem', () => {
  const T = { 'Jedź na Lipową 12 w Lublinie': 'Lipową 12 w Lublinie', 'zawieź mnie na ulicę Pocztową 5': 'Pocztową 5', 'poprowadź do Zamościa': 'Zamościa', 'chcę jechać pod Halę Globus': 'Halę Globus', 'jedziemy do Kazimierza Dolnego': 'Kazimierza Dolnego', 'prowadź na ulicę Hotelową': 'Hotelową' };
  for (const [t, c] of Object.entries(T)) assert.deepEqual(rozumiej(t), { typ: 'cel', tekst: c }, t);
  assert.equal(rozumiej('Lipowa 12', { wpisane: true }), null);
  assert.equal(rozumiej('Pocztowa 5 Lublin', { wpisane: true }), null);
  assert.equal(rozumiej('Zamek Lubelski', { wpisane: true }), null);
  assert.equal(rozumiej('Bankowa 3', { wpisane: true }), null);
  assert.equal(celZTekstu('Zamek'), null);
});

const J = { n: ['', 'Orlen', 'BP'], a: ['', 'Lipowa 3, Lublin'], h: ['', '24/7'], la: [5124000, 100, 5000], lo: [2255000, 0, 0], ni: [1, 2, 1], ai: [1, 0, 0], hi: [1, 0, 0], f: [3, 0, 2] };
test('rozpakowanie i najbliższe', () => {
  const l = rozpakuj(J);
  assert.equal(l.length, 3);
  assert.deepEqual([l[1].lat, l[1].lng, l[1].n], [51.241, 22.55, 'BP']);
  const n = najblizsze(l, 51.2411, 22.55);
  assert.equal(n[0].n, 'BP'); assert.ok(Math.abs(n[0].m - 11) < 2);
  assert.deepEqual(najblizsze(l, 51.2411, 22.55, { marka: 'Orlen' }).map((p) => p.n), ['Orlen', 'Orlen']);
  assert.equal(najblizsze(l, 51.2411, 22.55, { calodobowe: true }).length, 1);
  assert.equal(opis(l[0]), 'Lipowa 3, Lublin, całą dobę, LPG');
  assert.ok(l[0].f & F.LPG);
});

test('po drodze: tylko przed autem i blisko trasy', () => {
  const line = buildLine(Array.from({ length: 101 }, (_, i) => [22.5, 51 + i * 0.005]));
  const p = (lat, lng) => ({ lat, lng, n: 'X', a: '', h: '', f: 0 });
  const r = naTrasie([p(51.05, 22.51), p(51.2, 22.512), p(51.3, 22.53), p(51.4, 22.501)], line, 12000);
  assert.deepEqual(r.map((x) => x.lat), [51.2, 51.4]); // 51,05 za nami, 51,3 za daleko w bok (2 km)
  assert.ok(Math.abs(r[0].off - 838) < 15 && Math.abs(r[0].m - (22240 - 12000)) < 150);
});

test('godziny otwarcia', () => {
  const sr = (h, m = 0) => new Date(2026, 11, 23, h, m); const nd = (h) => new Date(2026, 11, 27, h);
  assert.equal(otwarte('24/7'), true);
  assert.equal(otwarte('Mo-Fr 08:00-20:00; Sa 08:00-14:00', sr(10)), true);
  assert.equal(otwarte('Mo-Fr 08:00-20:00; Sa 08:00-14:00', sr(21)), false);
  assert.equal(otwarte('Mo-Fr 08:00-20:00; Sa 08:00-14:00', nd(10)), false);
  assert.equal(otwarte('Mo-Su 18:00-02:00', sr(1)), true);
  assert.equal(otwarte('Mo-Su,PH 06:00-22:00', sr(23)), false);
  assert.equal(otwarte('sunrise-sunset', sr(12)), null);
  assert.equal(otwarte('', sr(12)), null);
});

test('odmienione nazwy -> mianownik, najlepszy wynik pierwszy', async () => {
  const { warianty, uloz } = await import('../js/odmiana.js');
  const T = { Warszawy: 'Warszawa', Zamościa: 'Zamość', Krakowa: 'Kraków', 'Kazimierza Dolnego': 'Kazimierz Dolny', 'Lipową 12 w Lublinie': 'Lipowa 12 Lublin', Nałęczowa: 'Nałęczów', Puław: 'Puławy', 'Nadbystrzycką 40': 'Nadbystrzycka 40', 'Halę Globus': 'Hala Globus', Gdańska: 'Gdańsk', Poznania: 'Poznań', Łodzi: 'Łodź', Katowic: 'Katowice', Rzeszowa: 'Rzeszów', Świdnika: 'Świdnika', Torunia: 'Toruń' };
  for (const [a, b] of Object.entries(T)) assert.equal(warianty(a)[0], b, a);
  const l = [{ main: 'Warszawa', sub: 'Górki Małe', typ: 'hamlet', lat: 51.6, lng: 22 }, { main: 'Warszawa', sub: 'Mazowieckie', typ: 'city', lat: 52.23, lng: 21.01 }];
  assert.equal(uloz('Warszawy', l, 51.25, 22.57)[0].typ, 'city');
  const u = [{ main: 'Lipowa 12', sub: 'Kalina', typ: 'house', lat: 50.6, lng: 18.8 }, { main: 'Lipowa 12', sub: 'Lublin', typ: 'apartments', lat: 51.24, lng: 22.55 }, { main: 'Lipowa 12A', sub: 'Lublin', typ: 'kindergarten', lat: 51.24, lng: 22.55 }];
  const n = uloz('Lipową 12 w Lublinie', u, 51.25, 22.57)[0];
  assert.deepEqual([n.main, n.sub], ['Lipowa 12', 'Lublin']);
  const z = [{ main: 'Zamościa', sub: 'Łęg Tarnowski', typ: 'residential', lat: 50, lng: 20.9 }, { main: 'Zamość', sub: 'Lubelskie', typ: 'city', lat: 50.72, lng: 23.25 }];
  assert.equal(uloz('Zamościa', z, 51.25, 22.57)[0].typ, 'city');
});
