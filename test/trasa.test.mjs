import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { wczytajSlowa } from '../js/slowa.js';
import { rozbierzTrase } from '../js/trasa.js';
import { ustawDrogi, numery, wKorytarzu, punktyDrogi, przyMiescie, naDrodze, doZamkniecia, Ulubione, opisWyboru, glowneDrogi } from '../js/przez.js';
import { distM, valhallaRequest } from '../js/valhalla.js';
const plik = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url)));
wczytajSlowa(plik('../data/slowa.json')); ustawDrogi(plik('../data/drogi.json'));
const LUB = [22.5684, 51.2465]; const KRK = [19.9449, 50.0647]; const RZE = { nazwa: 'Rzeszów', lng: 21.999, lat: 50.041 };
const k = (o) => o && [o.cel && `C:${o.cel}`, o.dom && 'DOM', o.praca && 'PRACA', o.przez.length && `P:${o.przez.join('+')}`, o.drogi.length && `D:${o.drogi.join('+')}`, o.omin.miasta.length && `OM:${o.omin.miasta.join('+')}`, o.omin.drogi.length && `OD:${o.omin.drogi.join('+')}`, o.omin.platne && 'PLATNE', o.omin.autostrady && 'AUTOSTRADY', o.szybko && 'SZYBKO', o.pref, o.ulubiona && 'ULUB', o.zapamietaj && 'ZAP', o.zapomnij && 'ZAPOMNIJ'].filter(Boolean).join(' ');

test('zdania o przebiegu trasy mówione na wiele sposobów', () => {
  const T = {
    'C:Krakowa P:Rzeszów': ['jedź do Krakowa przez Rzeszów', 'jeźdź do Krakowa na Rzeszów', 'przez Rzeszów do Krakowa', 'do Krakowa via Rzeszów', 'muszę dojechać do Krakowa, najlepiej przez Rzeszów'],
    'C:Kraków P:Rzeszów': ['jedź na Rzeszów i Kraków', 'na Rzeszów a potem na Kraków'],
    'C:Krakowa D:S19': ['jedź do Krakowa trasą S19', 'prowadź do Krakowa drogą S 19', 'do Krakowa trasą es dziewiętnaście', 'jedź do Krakowa ekspresówką dziewiętnaście'],
    'C:Krakowa D:19': ['do Krakowa dziewiętnastką', 'do Krakowa drogą krajową numer 19'],
    'C:Wrocławia D:A4': ['do Wrocławia autostradą A4', 'do Wrocławia autostradą a cztery', 'jedź do Wrocławia a czwórką'],
    'C:Gdańska D:7 OM:Warszawę': ['siódemką do Gdańska omijając Warszawę'],
    'C:Krakowa OM:Radom': ['do Krakowa ale nie przez Radom', 'do Krakowa z pominięciem Radom', 'jedź do Krakowa omijaj Radom'],
    'C:Krakowa OD:7': ['do Krakowa tylko nie siódemką'],
    'C:Krakowa P:Rzeszów OM:Radom': ['wolę jechać do Krakowa przez Rzeszów a nie przez Radom'],
    'C:Krakowa P:Stalową Wolę+Rzeszów': ['do Krakowa przez Stalową Wolę potem Rzeszów'],
    'C:Krakowa P:Rzeszów ZAP': ['zawsze jeźdź do Krakowa przez Rzeszów', 'do Krakowa zawsze jeździmy na Rzeszów'],
    'P:Rzeszów': ['jedź przez Rzeszów', 'przez Rzeszów'], 'D:S19': ['trasą S19', 'S19'], 'OM:Radom': ['omiń Radom', 'nie chcę jechać przez Radom'],
    ZAP: ['zapamiętaj tę trasę'], ZAPOMNIJ: ['zapomnij tę trasę'], 'C:Krakowa ZAPOMNIJ': ['zapomnij trasę do Krakowa'],
    'DOM D:S17': ['do domu trasą S17'], 'C:Krakowa fast': ['do Krakowa najszybszą trasą'], 'C:Krakowa ULUB': ['jedź do Krakowa moją trasą', 'jedź do Krakowa tak jak zwykle'], 'C:Krakowa AUTOSTRADY': ['do Krakowa bez autostrad'],
  };
  const zle = []; for (const [w, l] of Object.entries(T)) for (const t of l) { const x = k(rozbierzTrase(t)); if (x !== w) zle.push(`${t} -> ${x} (miało być ${w})`); }
  assert.deepEqual(zle, []);
  for (const t of ['jedź do Krakowa', 'jedź do Lublina na Lipową 12', 'jedź na Lipową 12', 'jedź do Krakowa przez Orlen', 'omiń korki', 'omijaj płatne drogi', 'ile jeszcze do Krakowa', 'najbliższa stacja paliw', 'najszybsza trasa', '']) assert.equal(rozbierzTrase(t), null, t);
});
test('numery dróg i punkty w korytarzu', () => {
  assert.deepEqual(numery('19'), ['S19', '19']); assert.deepEqual(numery('s 19'), ['S19']); assert.deepEqual(numery('S99'), []);
  const l = wKorytarzu(punktyDrogi('S19'), LUB, KRK, 9); assert.ok(l.length >= 3 && l.length <= 9);
  assert.equal(wKorytarzu(punktyDrogi('S3'), LUB, KRK).length, 0);
  const m = przyMiescie(RZE); assert.ok(m.length > 5 && m.every((p) => distM(p, [RZE.lng, RZE.lat]) <= 11000)); assert.deepEqual(m.at(-1), [RZE.lng, RZE.lat]);
});
test('punkt przelotowy nie jest postojem', () => {
  const r = valhallaRequest([LUB, [22, 50.1, 1], KRK]); assert.equal(r.locations[1].type, 'through'); assert.equal(r.locations[0].type, undefined);
});
test('metry na drodze, zamykanie i główne drogi', () => {
  const s = punktyDrogi('S19'); assert.ok(naDrodze(s, 'S19') > 100000); assert.equal(Math.round(naDrodze(s, 'S3')), 0);
  const c = []; for (let i = 0; i <= 200; i++) c.push([22.3 - i * 0.003, 50.041]);
  const ex = doZamkniecia(c, { miasta: [RZE] }); assert.ok(ex.length === 3 && ex.every((p) => distM(p, [RZE.lng, RZE.lat]) < 7000)); assert.equal(doZamkniecia(c, { miasta: [{ nazwa: 'Radom', lng: 21.15, lat: 51.4 }] }).length, 0);
  assert.deepEqual(glowneDrogi(s.filter((p) => p[1] < 51.2 && p[1] > 50.1)).slice(0, 1), ['S19']);
});
test('ulubione: ten sam cel i start, droga powrotna odwrotnie, zapominanie', () => {
  const m = {}; const u = new Ulubione({ getItem: (x) => m[x] ?? null, setItem: (x, v) => { m[x] = v; } });
  const L = { lng: LUB[0], lat: LUB[1] }; const K = { lng: KRK[0], lat: KRK[1], main: 'Kraków' }; const w = { przez: [RZE], naDrogach: ['S19', 'A4'], omin: {} };
  u.dodaj(L, K, w); assert.deepEqual(u.dla({ lng: 22.6, lat: 51.2 }, { lng: 19.99, lat: 50.08 }), w); assert.deepEqual(u.dla(K, L).naDrogach, ['A4', 'S19']);
  assert.equal(u.dla({ lng: 21, lat: 52.2 }, K), null); u.dodaj(L, K, { przez: [], naDrogach: ['S7'], omin: {} }); assert.equal(u.lista().length, 1);
  assert.equal(u.usun(L, K), true); assert.equal(u.dla(L, K), null);
  assert.equal(opisWyboru({ przez: [RZE, { nazwa: 'Tarnów' }], naDrogach: ['S19'], omin: { miasta: [{ nazwa: 'Radom' }] } }), 'przez Rzeszów i Tarnów, trasą S19, omijając Radom');
});
