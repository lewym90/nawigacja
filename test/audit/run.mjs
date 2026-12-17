// Audyt: ta sama ścieżka co w aplikacji (provider.getRoutes), porównanie z publicznym OSRM.
import { getRoutes } from '../../js/provider.js';
import { CONFIG } from '../../js/config.js';
import { rampLoops } from '../../js/valhalla.js';
import fs from 'node:fs';
const of = globalThis.fetch;
globalThis.fetch = (u, o = {}) => of(u, { ...o, headers: { ...(o.headers || {}), Origin: 'https://lewym90.github.io' } });
const pairs = JSON.parse(fs.readFileSync(process.argv[2]));
const out = [];
for (const [name, a, b] of pairs) {
  const rec = { name };
  try {
    const T = Date.now(); const rs = await getRoutes(CONFIG, [a, b], {}); rec.ms = Date.now() - T;
    const t0 = Date.now(); const r = rs[0]; rec.engine = rs.meta.engine; rec.ramps = rs.meta.ramps; rec.km = +(r.distance / 1000).toFixed(2); rec.min = Math.round(r.duration / 60);
    rec.steps = r.steps.map((s) => [Math.round(s.at), s.type, s.modifier || '', s.text]);
    rec.coords = r.coords;
  } catch (e) { rec.err = String(e); }
  try {
    const j = await (await of(`https://router.project-osrm.org/route/v1/driving/${a.join(',')};${b.join(',')}?overview=false`)).json();
    rec.osrmKm = +(j.routes[0].distance / 1000).toFixed(2); rec.osrmMin = Math.round(j.routes[0].duration / 60);
  } catch (e) { rec.osrmErr = String(e); }
  out.push(rec);
  console.log(name, rec.ramps || '', rec.ms, rec.engine, rec.km, rec.osrmKm, rec.min, rec.osrmMin, rec.err || '');
}
fs.writeFileSync(process.argv[3], JSON.stringify(out));
