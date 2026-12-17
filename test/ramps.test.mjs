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
