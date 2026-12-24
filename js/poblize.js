// „W pobliżu”: panel z punktami (najbliższe albo po drodze), stacje paliw na mapie, polecenia dowolnymi słowami i mikrofon.
import { wczytajSlowa, slowa, rozumiej, katOpis, bezOgonkow } from './slowa.js';
import { rozbierzTrase } from './trasa.js';
import { Punkty, najblizsze, naTrasie, opis } from './punkty.js';
import { fuelDetours, bestStation, fmtExtra } from './fuel.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KOLEJNOSC = [['pierwsz', 0], ['najbliz', 0], ['drug', 1], ['trzec', 2], ['czwart', 3], ['piat', 4]];

/** app: { map, maplibregl, S, CONFIG, places, show, toast, voice, fmtDist, icon, chooseDest, startNav, endNav, przez, ustaw, szybsza, policzOdNowa, sideW } */
export function poblize(app) {
  const { map, S, show, toast, voice, fmtDist, icon } = app;
  const punkty = new Punkty(app.CONFIG.punktyUrl);
  let lista = []; let znaczniki = []; let pytanie = 0; let filtr = {}; let kat = 'paliwo';
  const gotowe = fetch(app.CONFIG.slowaUrl).then((r) => r.json()).then(wczytajSlowa).then(() => rysujPaski()).catch(() => {});

  const pozycja = () => (S.pos ? [S.pos.lat, S.pos.lng] : (() => { const c = map.getCenter(); return [c.lat, c.lng]; })());
  const nazwa = (p, k = kat) => p.n || (katOpis(k) || { jeden: 'Punkt' }).jeden.replace(/^./, (c) => c.toUpperCase());

  function pasek(el, wybrana, naKlik) {
    if (!el || !slowa()) return;
    el.innerHTML = slowa().kolej.map((id) => katOpis(id)).map((k) => `<button type="button" data-k="${k.id}" class="${k.id === wybrana ? 'on' : ''}"><i style="background:${k.kolor}"></i>${esc(k.krotko)}</button>`).join('');
    el.querySelectorAll('button').forEach((b) => (b.onclick = (e) => { e.preventDefault(); naKlik(b.dataset.k); }));
    const on = el.querySelector('.on'); if (on) el.scrollLeft = Math.max(0, on.offsetLeft - 60);
  }
  function rysujPaski() { pasek($('poi-kat'), kat, (k) => { filtr = {}; otworz(k); }); }

  function sprzataj() { znaczniki.forEach((m) => m.remove()); znaczniki = []; }
  function zamknij() { pytanie++; show('poi', false); sprzataj(); lista = []; }

  /** Otwiera panel. W prowadzeniu szuka po drodze (z kosztem objazdu), inaczej – najbliższych. Zwraca listę. */
  async function otworz(k, f = {}) {
    await gotowe;
    const nr = ++pytanie; kat = k; filtr = f;
    const op = katOpis(k); const N = S.nav; const box = $('poi-list');
    const wTrasie = !!(N && S.lastFix && f.podrodze !== false);
    show('quick', false); show('results', false); show('poi', true);
    if (document.activeElement) document.activeElement.blur();
    $('poi-tytul').textContent = (f.marka ? `${f.marka}` : op.tytul) + (wTrasie ? ' po drodze' : ' w pobliżu');
    rysujPaski(); sprzataj(); lista = [];
    box.innerHTML = '<p class="fine">Szukam…</p>';
    let wszystkie;
    try { wszystkie = await punkty.kat(k); } catch { if (nr === pytanie) box.innerHTML = '<p class="fine">Tych punktów nie ma jeszcze w pamięci. Połącz się raz z internetem, potem działają bez niego.</p>'; return []; }
    if (nr !== pytanie) return [];
    let l; let pod = '';
    if (wTrasie) {
      l = naTrasie(wszystkie, N.route.line, N.along || 0, f);
      try {
        const pos = [S.lastFix.lng, S.lastFix.lat];
        const z = l.length ? (await fuelDetours(app.CONFIG.routingOwnUrl, pos, [S.dest.lng, S.dest.lat], l, { pref: S.pref })).filter((x) => x.extraMin <= 12) : [];
        if (z.length) l = z; pod = z.length ? 'Objazd to realna różnica czasu dojazdu do celu.' : '';
      } catch { pod = 'Bez internetu: odległości liczone wzdłuż trasy, bez czasu objazdu.'; }
      if (nr !== pytanie || S.nav !== N) return [];
    } else { const [la, lo] = pozycja(); l = najblizsze(wszystkie, la, lo, f); pod = S.pos ? 'Odległość w linii prostej.' : 'Brak GPS: odległość od środka mapy.'; }
    lista = l;
    if (!l.length) { box.innerHTML = `<p class="fine">${wTrasie ? 'Przy trasie nic takiego nie ma.' : 'W promieniu 40 km nic takiego nie ma na mapie.'}</p>`; return l; }
    const naj = wTrasie && l[0].extraMin != null ? bestStation(l) : null;
    box.innerHTML = l.map((x, i) => {
      const o = opis(x); const jak = x.extraMin != null ? `za ${fmtDist(x.m)}, ${fmtExtra(x)}` : fmtDist(x.m);
      return `<div class="st"><span class="nr" style="background:${op.kolor}">${i + 1}</span><div><b>${esc(nazwa(x))}</b><small>${esc(jak)}${o ? `<br>${esc(o)}` : ''}</small>${x === naj ? '<span class="best">Najmniejszy objazd</span>' : ''}</div><button class="btn-ghost" data-i="${i}">${wTrasie ? 'Zajedź' : 'Jedź'}</button></div>`;
    }).join('') + (pod ? `<p class="fine">${pod}</p>` : '');
    box.scrollTop = 0;
    box.querySelectorAll('button[data-i]').forEach((b) => (b.onclick = () => jedz(+b.dataset.i)));
    if (!N) l.forEach((x, i) => { // w jeździe bez numerków: na horyzoncie zlewałyby się w jedno
      const el = document.createElement('button'); el.className = 'poi-pin'; el.style.background = op.kolor; el.textContent = String(i + 1); el.setAttribute('aria-label', nazwa(x));
      el.onclick = (e) => { e.stopPropagation(); const w = box.querySelectorAll('.st')[i]; if (w) { w.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); w.classList.add('blysk'); setTimeout(() => w.classList.remove('blysk'), 900); } };
      znaczniki.push(new app.maplibregl.Marker({ element: el }).setLngLat([x.lng, x.lat]).addTo(map));
    });
    if (!N) dopasuj(l);
    return l;
  }

  /** Pokazuje na mapie najbliższe punkty razem z miejscem, w którym jesteśmy. */
  function dopasuj(l) {
    const [la, lo] = pozycja(); const xs = [lo]; const ys = [la];
    for (const p of l.slice(0, 5)) { xs.push(p.lng); ys.push(p.lat); }
    const bok = app.sideW();
    const dol = bok ? 60 : Math.min(window.innerHeight * 0.62, $('poi').offsetHeight + 40);
    if (window.innerHeight - dol < 200) return;
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: bok ? { top: 60, bottom: 60, left: bok + 60, right: 110 } : { top: 110, bottom: dol, left: 50, right: 70 }, maxZoom: 15.5, pitch: 0, bearing: 0, duration: 600 });
  }

  /** Jedzie do punktu z listy: w prowadzeniu jako postój po drodze, inaczej jako nowy cel. start = od razu ruszamy (głos). */
  async function jedz(i, start = false) {
    const x = lista[i]; if (!x) return '';
    const n = nazwa(x); const op = katOpis(kat);
    zamknij();
    if (S.nav) { await app.przez({ lat: x.lat, lng: x.lng, brand: n }); return ''; }
    await app.chooseDest({ main: n, sub: [op.jeden, x.a].filter(Boolean).join(', '), lng: x.lng, lat: x.lat });
    if (start && S.pos && S.routes.length) app.startNav();
    return `Jedziemy: ${n}`;
  }

  // ---------------------------------------------------------------- polecenia dowolnymi słowami
  const tresc = (id) => { const e = $(id); return e ? e.textContent.trim() : ''; };

  /** Wykonuje zdanie i zwraca odpowiedź do powiedzenia ('' = nic nie mówić, null = nie zrozumiałem). */
  async function wykonaj(tekst) {
    await gotowe;
    const t = bezOgonkow(tekst);
    if (lista.length) { const k = KOLEJNOSC.find(([w]) => new RegExp(`^(\\w+ ){0,3}${w}`).test(t)); if (k && lista[k[1]] && !/najbliz\w* \w/.test(t)) return jedz(k[1], true); }
    if (lista.length && /^(nie|zadna|anuluj|zamknij|dziekuje)\b/.test(t)) { zamknij(); return 'Dobrze'; }
    if (/\bcal[aey] (tras|drog)|\b(przebieg|podglad) tras/.test(t)) return app.calaTrasa();
    const tr = rozbierzTrase(tekst); if (tr) return app.trasa(tr);
    const r = rozumiej(tekst);
    if (!r) return null;
    if (r.typ === 'punkty') {
      const l = await otworz(r.kat, { marka: r.marka, calodobowe: r.calodobowe, lpg: r.lpg, darmowy: r.darmowy, ...(S.nav ? {} : { podrodze: false }) });
      if (!l.length) return 'Nic takiego nie znalazłem w okolicy';
      const ile = ['', 'Pierwsza', 'Druga', 'Trzecia'];
      return l.slice(0, 3).map((x, i) => `${ile[i + 1]}: ${nazwa(x)}, ${x.extraMin != null ? `za ${fmtDist(x.m)}, ${fmtExtra(x).replace(/\s*\(.*/, '').replace('+', 'plus ')}` : fmtDist(x.m)}`).join('. ') + '. Którą wybierasz?';
    }
    if (r.typ === 'cel') return app.szukajIJedz(r.tekst);
    const zapisany = (k) => app.places.saved().find((x) => x.kind === k);
    switch (r.id) {
      case 'koniec': if (S.nav) { app.endNav(); return 'Koniec prowadzenia'; } $('btn-cancel').click(); return 'Dobrze';
      case 'ile': if (S.nav && !/\d/.test(tresc('n-dist'))) return 'Chwila, jeszcze liczę'; return S.nav ? `Zostało ${tresc('n-dist')}, ${tresc('n-time')}. Będziemy o ${tresc('n-eta')}` : 'Teraz nie prowadzę';
      case 'dom': case 'praca': {
        const x = zapisany(r.id === 'dom' ? 'home' : 'work');
        if (!x) return r.id === 'dom' ? 'Nie mam zapisanego domu. Dodaj go w polu wyszukiwania' : 'Nie mam zapisanej pracy. Dodaj ją w polu wyszukiwania';
        return app.jedzDo({ main: x.main, sub: x.sub, lng: x.lng, lat: x.lat }, r.id === 'dom' ? 'Jedziemy do domu' : 'Jedziemy do pracy');
      }
      case 'bezautostrad': S.omijaj = { ...S.omijaj, autostrady: true }; return (await app.policzOdNowa()) ? 'Omijam autostrady i ekspresówki, na ile się da' : 'Zapamiętałem na następną trasę';
      case 'bezplatnych': S.omijaj = { ...S.omijaj, platne: true }; return (await app.policzOdNowa()) ? 'Omijam płatne drogi' : 'Zapamiętałem na następną trasę';
      case 'najkrotsza': case 'najszybsza': app.ustaw('pref', r.id === 'najkrotsza' ? 'short' : 'fast'); return (await app.policzOdNowa()) ? (r.id === 'najkrotsza' ? 'Najkrótsza trasa' : 'Najszybsza trasa') : 'Zapamiętałem na następną trasę';
      case 'korki': return S.nav ? ((await app.szybsza()) ? '' : 'Lepszej trasy teraz nie ma') : 'Najpierw ustaw cel';
      case 'cicho': app.ustaw('voice', false); return '';
      case 'glos': app.ustaw('voice', true); return 'Głos włączony';
      case 'noc': case 'dzien': app.ustaw('theme', r.id === 'noc' ? 'night' : 'day'); return 'Gotowe';
      case 'fotoradar': { const b = document.querySelector('#report-grid button[data-t="camera"]') || document.querySelector('#report-grid button[data-t]'); if (!S.nav || !b) return 'Zgłaszać można w czasie prowadzenia'; b.click(); return 'Zgłoszone, dzięki'; }
      default: return null;
    }
  }

  // ---------------------------------------------------------------- mikrofon (Safari i Chrome; w X5 System robi to radio)
  const Rozp = window.SpeechRecognition || window.webkitSpeechRecognition;
  let slucha = null;
  function mikrofon(naTekst) {
    if (slucha) { slucha.abort(); return; }
    voice.unlock();
    const r = new Rozp(); slucha = r;
    r.lang = 'pl-PL'; r.interimResults = true; r.maxAlternatives = 1; r.continuous = false;
    document.body.classList.add('slucha');
    toast('Słucham…', 8000);
    let ost = ''; let blad = '';
    r.onresult = (e) => { ost = [...e.results].map((x) => x[0].transcript).join(' ').trim(); if (ost) toast(`„${ost}”`, 6000); };
    r.onerror = (e) => { blad = e.error || 'blad'; };
    r.onend = async () => {
      slucha = null; document.body.classList.remove('slucha');
      if (ost) { naTekst(ost); return; }
      if (/not-allowed|service-not-allowed/.test(blad)) { toast('Mikrofon jest zablokowany. Stuknij pole i użyj mikrofonu na klawiaturze.', 5000); if (!S.nav) $('q').focus(); } else if (blad !== 'aborted') toast('Nic nie usłyszałem', 2500);
    };
    try { r.start(); } catch { slucha = null; document.body.classList.remove('slucha'); }
  }
  async function zGlosu(t) {
    let o; try { o = await wykonaj(t); } catch { o = 'Coś poszło nie tak, spróbuj jeszcze raz'; }
    if (o === null) o = 'Nie zrozumiałem. Powiedz na przykład: najbliższa stacja paliw';
    if (o) { if ($('poi').hidden) toast(o, 6000); else $('toast').hidden = true; voice.say(o, { prio: 3 }); }
  }
  for (const id of ['btn-mic', 'btn-mic-nav']) { const b = $(id); if (!b) continue; b.innerHTML = icon.mic(24); b.onclick = () => mikrofon(zGlosu); }
  const mikro = !!Rozp && !window.X5;
  show('btn-mic', mikro);

  $('btn-poi-x').innerHTML = icon.close(22); $('btn-poi-x').onclick = zamknij;

  // ---------------------------------------------------------------- stacje paliw zawsze na mapie (po przybliżeniu)
  let stacje = null;
  async function warstwa() {
    if (!stacje) {
      try {
        const l = await punkty.kat('paliwo');
        stacje = { type: 'FeatureCollection', features: l.map((p, i) => ({ type: 'Feature', id: i, properties: { n: p.n || 'Stacja paliw', o: opis(p).replace(/, (otwarte|zamknięte)/, ''), lpg: p.f & 2 ? 1 : 0 }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } })) };
      } catch { return; }
    }
    if (!map.isStyleLoaded() && !map.getLayer('road-label')) { map.once('idle', warstwa); return; }
    if (!map.hasImage('stacja')) map.addImage('stacja', obrazStacji(), { pixelRatio: 2 });
    if (!map.getSource('stacje')) map.addSource('stacje', { type: 'geojson', data: stacje });
    if (!map.getLayer('stacje')) map.addLayer({ id: 'stacje', type: 'symbol', source: 'stacje', minzoom: 12.5,
      layout: { 'icon-image': 'stacja', 'icon-size': ['interpolate', ['linear'], ['zoom'], 12.5, 0.62, 16, 1], 'icon-padding': 4, 'text-field': ['step', ['zoom'], '', 14.5, ['get', 'n']], 'text-font': [app.CONFIG.fontRegular], 'text-size': 12, 'text-offset': [0, 1.25], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 8 },
      paint: { 'text-color': app.noc() ? '#F3D9B8' : '#7A4310', 'text-halo-color': app.noc() ? '#0D1A2C' : '#FFFFFF', 'text-halo-width': 1.4 } });
  }
  map.on('style.load', () => setTimeout(warstwa, 0));
  if (map.isStyleLoaded()) warstwa(); else map.once('idle', warstwa);
  map.on('click', 'stacje', (e) => {
    if (S.nav || S.mode === 'preview') return;
    const f = e.features[0]; const [lng, lat] = f.geometry.coordinates;
    app.chooseDest({ main: f.properties.n, sub: ['stacja paliw', f.properties.o].filter(Boolean).join(', '), lng, lat });
  });

  return { otworz, zamknij, wykonaj, gotowe, pasek, mikro, zGlosu, rozumiej: (t) => rozumiej(t, { wpisane: true }), punkty, pozycja, nazwa, jedz, get lista() { return lista; } };
}

function obrazStacji() {
  const n = 52; const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d');
  g.fillStyle = '#FFFFFF'; g.beginPath(); g.arc(26, 26, 24, 0, 7); g.fill();
  g.fillStyle = '#E07A1F'; g.beginPath(); g.arc(26, 26, 20.5, 0, 7); g.fill();
  g.strokeStyle = g.fillStyle = '#FFFFFF'; g.lineWidth = 2.6; g.lineJoin = g.lineCap = 'round';
  g.strokeRect(16, 15, 12, 21); g.fillRect(18.5, 18, 7, 5.5);
  g.beginPath(); g.moveTo(28, 26); g.lineTo(31, 26); g.quadraticCurveTo(33, 26, 33, 28.5); g.lineTo(33, 32); g.quadraticCurveTo(33, 34.5, 35, 34.5); g.quadraticCurveTo(37, 34.5, 37, 32); g.lineTo(37, 22); g.lineTo(33, 18); g.stroke();
  return g.getImageData(0, 0, n, n);
}
