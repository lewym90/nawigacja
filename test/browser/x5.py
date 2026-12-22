"""Test mostu do X5 System (js/x5.js): strona otwarta tak, jak w aplikacji na radiu (obiekt window.X5, ekran 1280x720).
Sprawdza: GPS podawany przez X5, „Do domu”, manewry i trasę wysyłane do X5, głos telefonu przez X5, koniec prowadzenia.
Uruchom: python3 test/browser/x5.py <katalog_zrzutów>
"""
import json, math, sys, threading, http.server, socketserver, functools, os
from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/x5shots'
os.makedirs(OUT, exist_ok=True)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Q, directory=ROOT))
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

LAT0, LNG0 = 51.2, 22.55
def route_coords():
    pts = [[LNG0, LAT0]]
    for i in range(1, 61): pts.append([LNG0, LAT0 + i * 100 / 111195.0])
    lat = pts[-1][1]; k = 111195.0 * math.cos(math.radians(lat))
    for i in range(1, 41): pts.append([LNG0 + i * 100 / k, lat])
    return pts

def osrm():
    pts = route_coords()
    return {'distance': 10000, 'duration': 700, 'geometry': {'type': 'LineString', 'coordinates': pts},
            'legs': [{'summary': 'Al. Próbna', 'annotation': {'distance': [100] * 100, 'maxspeed': [{'speed': 50, 'unit': 'km/h'}] * 100},
                      'steps': [
                {'name': 'ul. Testowa', 'distance': 6000, 'duration': 400, 'maneuver': {'type': 'depart', 'location': pts[0]}},
                {'name': 'Al. Próbna', 'distance': 4000, 'duration': 300, 'maneuver': {'type': 'turn', 'modifier': 'right', 'location': pts[60]}},
                {'name': '', 'distance': 0, 'duration': 0, 'maneuver': {'type': 'arrive', 'location': pts[-1]}}]}]}

FAKE_X5 = """
window.__x5log = [];
window.X5 = {
  gotowe(v) { __x5log.push(['gotowe', v]); },
  manewr(s) { __x5log.push(['manewr', s]); },
  trasa(s) { __x5log.push(['trasa', s.length ? JSON.parse(s).length : 0]); },
  mow(id, t, r, p, v) { __x5log.push(['mow', id, t]); setTimeout(() => { __x5.ttsEv(id, 'start'); setTimeout(() => __x5.ttsEv(id, 'end'), 300); }, 50); },
  ucisz() { __x5log.push(['ucisz']); },
  klatki(f, m, h) { __x5log.push(['klatki', f, m, h]); },
  cele(s) { __x5log.push(['cele', s]); },
  graj(id, d) { __x5log.push(['graj', id, d.slice(0, 40), d.length]); setTimeout(() => { __x5.grajEv(id, 'start'); setTimeout(() => __x5.grajEv(id, 'end'), 200); }, 30); },
};
// 0.37: w X5 System strona nie może grać sama (WebView zabierał radiu fokus audio)
const _play = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () { __x5log.push(['audio-play', String(this.src).slice(0, 30)]); return _play.call(this); };
"""

errors = []
def fj(route, data): route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps(data))
with sync_playwright() as p:
    br = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'])
    ctx = br.new_context(viewport={'width': 1280, 'height': 720}, device_scale_factor=1, locale='pl-PL', service_workers='block')
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(f'{m.type}: {m.text}') if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
    page.add_init_script(FAKE_X5)
    page.route('https://mapy.geoportal.gov.pl/**', lambda r: r.fulfill(status=404, body=b''))
    page.route('https://tiles.openfreemap.org/planet', lambda r: fj(r, {'tilejson': '2.2.0', 'tiles': ['https://tiles.mock/{z}/{x}/{y}.pbf'], 'minzoom': 0, 'maxzoom': 14}))
    page.route('https://tiles.mock/**', lambda r: r.fulfill(status=200, headers={'access-control-allow-origin': '*'}, body=b''))
    page.route('https://tiles.openfreemap.org/fonts/**', lambda r: r.fulfill(status=404, body=b''))
    page.route('https://router.project-osrm.org/**', lambda r: fj(r, {'code': 'Ok', 'routes': [osrm()]}))
    page.route('https://valhalla1.openstreetmap.de/**', lambda r: fj(r, {'edges': []}))
    page.route('https://188-68-247-201.sslip.io/**', lambda r: r.fulfill(status=200, headers={'access-control-allow-origin': '*', 'content-type': 'audio/mpeg'}, body=b'ID3' + b'\x00' * 2000) if '/nav-tts' in r.request.url else r.fulfill(status=503, headers={'access-control-allow-origin': '*'}, body=b''))
    page.route('https://overpass-api.de/**', lambda r: fj(r, {'elements': []}))
    page.route('https://photon.komoot.io/**', lambda r: fj(r, {'features': []}))
    page.goto(f'http://127.0.0.1:{PORT}/index.html')
    page.wait_for_function('window.__nav && window.__nav.map && window.__nav.map.loaded()', timeout=30000)

    log = lambda: page.evaluate('__x5log')
    assert ['gotowe', '1'] in log(), log()
    assert page.evaluate("document.documentElement.classList.contains('x5')")
    assert page.evaluate("speechSynthesis.getVoices()[0].voiceURI") == 'x5-android'
    # GPS z X5
    page.evaluate(f"__x5.fix({LAT0}, {LNG0}, 5, 0, -1, 200, Date.now())")
    page.wait_for_function("window.__nav.S.pos && Math.abs(window.__nav.S.pos.lat - %f) < 1e-6" % LAT0, timeout=5000)
    print('GPS z X5: OK', page.evaluate('[window.__nav.S.pos.lat, window.__nav.S.pos.lng]'))
    page.wait_for_timeout(1200)
    page.screenshot(path=f'{OUT}/1-start.png')

    # Do domu (dom z X5 System, bo w nawigacji nie ma zapisanego)
    end = route_coords()[-1]
    res = page.evaluate(f"__x5.home({end[1]}, {end[0]})")
    print('DO DOMU:', res)
    assert res == 'ok', res
    # jazda: pozycje co 100 m
    pts = route_coords()
    for i, (lng, lat) in enumerate(pts[:58]):
        page.evaluate(f"__x5.fix({lat}, {lng}, 5, 14, 0, 200, Date.now())")
        page.wait_for_timeout(60)
    page.wait_for_timeout(800)
    page.screenshot(path=f'{OUT}/2-jazda.png')
    man = [json.loads(e[1]) for e in log() if e[0] == 'manewr']
    tr = [e[1] for e in log() if e[0] == 'trasa']
    print('MANEWRY (ostatnie 3):', man[-3:])
    print('TRASA (liczba punktów):', tr)
    last = man[-1]
    assert last['on'] and last['dyst'] and last['tekst'] and last['eta'], last
    assert last['ikona'] == 'right', last
    assert tr and tr[-1] > 50, tr
    # pasy ruchu: te same, co na karcie manewru, idą do X5 ([aktywny, kąty…])
    page.evaluate("""Object.defineProperty(window.__nav.S.nav, 'pasyX5', { configurable: true, set() {},
        get() { return { l: [{ angles: [-90], on: false }, { angles: [0], on: false }, { angles: [0, 90], on: true }], mij: false }; } })""")
    lng, lat = pts[57]
    page.evaluate(f"__x5.fix({lat}, {lng}, 5, 14, 0, 200, Date.now())")
    page.wait_for_timeout(200)
    man = [json.loads(e[1]) for e in log() if e[0] == 'manewr']
    print('PASY:', man[-1].get('pasy'), man[-1].get('pasyMij'))
    assert man[-1].get('pasy') == [[0, -90], [0, 0], [1, 0, 90]] and man[-1].get('pasyMij') == 0, man[-1]
    page.evaluate("delete window.__nav.S.nav.pasyX5")
    # głos telefonu przez X5
    page.evaluate("window.__nav.voice.setVoice('system'); window.__nav.voice.say('Test głosu X5', { prio: 4 })")
    page.wait_for_timeout(1500)
    mow = [e for e in log() if e[0] == 'mow']
    print('MOWA:', mow[-3:])
    assert any('Test głosu' in e[2] for e in mow), mow
    assert not page.evaluate("window.__nav.voice.speaking"), 'kolejka głosu zablokowana'
    # głos z serwera (Marek) gra Android przez X5.graj, nie element <audio> strony
    page.evaluate("window.__nav.voice.setVoice('marek'); window.__nav.voice.say('Test nagrania X5', { prio: 4 })")
    page.wait_for_function("__x5log.some(e => e[0] === 'graj')", timeout=8000)
    page.wait_for_timeout(800)
    graj = [e for e in log() if e[0] == 'graj']
    print('NAGRANIE:', graj[-1][:3], graj[-1][3], 'znaków')
    assert graj[-1][2].startswith('data:audio/mpeg;base64,'), graj[-1]
    assert not page.evaluate("window.__nav.voice.speaking"), 'kolejka głosu zablokowana po nagraniu'
    assert not [e for e in log() if e[0] == 'audio-play'], [e for e in log() if e[0] == 'audio-play']
    # przerwanie ważniejszym komunikatem ucisza Androida
    page.evaluate("window.__nav.voice.say('Pierwszy', { prio: 1 }); window.__nav.voice.say('Drugi pilny', { prio: 4 })")
    page.wait_for_timeout(1500)
    assert ['ucisz'] in log(), 'brak X5.ucisz przy przerwaniu'
    assert not [e for e in log() if e[0] == 'audio-play'], 'strona grała sama'
    print('GŁOS Z SERWERA PRZEZ ANDROIDA: OK')
    # schowana mapa: kamera stoi
    page.evaluate("__x5.pod(true)")
    assert page.evaluate("document.documentElement.classList.contains('x5-pod')")
    page.evaluate("__x5.pod(false)")
    assert not page.evaluate("document.documentElement.classList.contains('x5-pod')")
    # cele dla Startu X5 (moje adresy i ostatnie) oraz wyszukiwanie z adresem z Kalendarza
    cele = [json.loads(e[1]) for e in log() if e[0] == 'cele']
    print('CELE:', cele[-1][:2] if cele else 'brak')
    assert cele, 'X5.cele nie przyszło'
    assert page.evaluate("__x5.szukaj('Grodzka 7')") == 'prowadzi'
    # koniec prowadzenia
    page.evaluate("window.__nav.endNav()")
    page.wait_for_timeout(500)
    man = [json.loads(e[1]) for e in log() if e[0] == 'manewr']
    tr = [e[1] for e in log() if e[0] == 'trasa']
    assert man[-1] == {'on': False}, man[-1]
    assert tr[-1] == 0, tr
    print('KONIEC PROWADZENIA: OK')
    assert page.evaluate("__x5.szukaj('Grodzka 7')") == 'ok'
    assert page.evaluate("document.getElementById('q').value") == 'Grodzka 7'
    page.wait_for_timeout(11000)
    cele = [json.loads(e[1]) for e in log() if e[0] == 'cele']
    assert any(c and c[0]['main'] for c in cele), cele[-1]
    print('CELE PO JEŹDZIE:', [c['main'] for c in cele[-1]])
    r = page.evaluate(f"__x5.jedz({LAT0 + 0.01}, {LNG0}, 'Próbny cel', 'Lublin')")
    print('JEDŹ:', r)
    print('ZAJEDŹ:', page.evaluate(f"__x5.zajedz({LAT0 + 0.004}, {LNG0 + 0.002}, 'Orlen', 'stacja paliw')"))
    assert r == 'ok', r
    page.screenshot(path=f'{OUT}/3-po.png')
    br.close()

bad = [e for e in errors if 'Failed to load resource' not in e]
print('BŁĘDY KONSOLI:', bad if bad else 'brak')
assert not bad
print('OK')
