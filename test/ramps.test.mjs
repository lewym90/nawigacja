import test from 'node:test';
import assert from 'node:assert/strict';
import { rampLoops } from '../js/valhalla.js';

// trasa na zachód co ok. 70 m; zjazd na łącznicę i powrót tą samą drogą w tym samym kierunku
const west = (n, lat = 51.25) => Array.from({ length: n }, (_, i) => [22.55 - i * 0.001, lat]);
const st = (type, i, coords, distance) => ({ name: '', ref: '', distance, maneuver: { type, location: coords[i] } });

test('rampLoops: zjazd i powrót na tę samą drogę w tym samym kierunku = do wyprostowania', () => {
  const c = west(40);
  const route = { geometry: { coordinates: c }, legs: [{ steps: [st('depart', 0, c, 700), st('off ramp', 10, c, 350), st('fork', 15, c, 350), st('on ramp', 20, c, 1400), st('arrive', 39, c, 0)] }] };
  assert.equal(rampLoops(route).length, 1);
});

test('rampLoops: zjazd w bok na inną drogę zostaje', () => {
  const c = [...west(11), ...Array.from({ length: 30 }, (_, i) => [22.54, 51.25 + (i + 1) * 0.0007])];
  const route = { geometry: { coordinates: c }, legs: [{ steps: [st('depart', 0, c, 700), st('off ramp', 10, c, 350), st('fork', 15, c, 350), st('turn', 20, c, 1400), st('arrive', 40, c, 0)] }] };
  assert.equal(rampLoops(route).length, 0);
});

test('straightenRamps: każdy zjazd sprawdzany osobno, zły kandydat nie blokuje dobrego', async () => {
  const { straightenRamps } = await import('../js/valhalla.js');
  const c = west(60);
  const mk = (d, t) => ({ routes: [{ distance: d, duration: t, geometry: { coordinates: c }, legs: [{ steps: [st('depart', 0, c, 0), st('arrive', 59, c, 0)] }] }] });
  const route0 = { routes: [{ distance: 10000, duration: 600, geometry: { coordinates: c }, legs: [{ steps: [st('depart', 0, c, 700), st('off ramp', 10, c, 350), st('fork', 15, c, 350), st('on ramp', 20, c, 1400), st('off ramp', 35, c, 300), st('fork', 40, c, 300), st('on ramp', 45, c, 900), st('arrive', 59, c, 0)] }] }] };
  const calls = []; let first = null;
  const res = await straightenRamps(route0, async (ex) => { calls.push(ex.length); first = first || ex[0]; return ex.length === 1 && ex[0] === first ? mk(10050, 640) : mk(17000, 900); });
  assert.equal(calls.length, 2); // dwa osobne sprawdzenia, łączone dopiero gdy pomogło więcej niż jedno
  assert.equal(res.ex.length, 1);
  assert.equal(res.osrm.routes[0].distance, 10050);
});
