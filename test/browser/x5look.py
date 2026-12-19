"""Wygląd w X5 System (1280x720): zrzuty stanów. Test mostu do X5 System (js/x5.js): strona otwarta tak, jak w aplikacji na radiu (obiekt window.X5, ekran 1280x720).
Sprawdza: GPS podawany przez X5, „Do domu”, manewry i trasę wysyłane do X5, głos telefonu przez X5, koniec prowadzenia.
Uruchom: python3 test/browser/x5.py <katalog_zrzutów>
"""
import json, math, sys, threading, http.server, socketserver, functools, os
from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/x5look'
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
};
"""


PHOTON = {'features': [
  {'geometry': {'coordinates': route_coords()[-1]}, 'properties': {'name': 'Zamek Lubelski', 'street': 'ul. Zamkowa', 'housenumber': '9', 'city': 'Lublin', 'state': 'Lubelskie'}},
  {'geometry': {'coordinates': [22.57, 51.25]}, 'properties': {'name': 'Zamkowa', 'city': 'Lublin', 'state': 'Lubelskie', 'osm_value': 'residential'}},
  {'geometry': {'coordinates': [22.58, 51.24]}, 'properties': {'name': 'Plac Zamkowy', 'city': 'Lublin', 'state': 'Lubelskie'}},
  {'geometry': {'coordinates': [22.53, 51.22]}, 'properties': {'name': 'Zamek w Janowcu', 'city': 'Janowiec', 'state': 'Lubelskie'}},
  {'geometry': {'coordinates': [22.50, 51.21]}, 'properties': {'name': 'Zamek Kazimierz Dolny', 'city': 'Kazimierz Dolny', 'state': 'Lubelskie'}}]}
KBD = int(sys.argv[2]) if len(sys.argv) > 2 else 0   # wysokość klawiatury radia (px), 0 = bez
errors = []
def fj(route, data): route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps(data))
with sync_playwright() as p:
    br = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'])
    ctx = br.new_context(viewport={'width': 1280, 'height': 720}, device_scale_factor=1, locale='pl-PL', service_workers='block')
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
    page.add_init_script(FAKE_X5)
    page.route('https://mapy.geoportal.gov.pl/**', lambda r: r.fulfill(status=404, body=b''))
    page.route('https://tiles.openfreemap.org/planet', lambda r: fj(r, {'tilejson': '2.2.0', 'tiles': ['https://tiles.mock/{z}/{x}/{y}.pbf'], 'minzoom': 0, 'maxzoom': 14}))
    page.route('https://tiles.mock/**', lambda r: r.fulfill(status=200, headers={'access-control-allow-origin': '*'}, body=b''))
    page.route('https://tiles.openfreemap.org/fonts/**', lambda r: r.fulfill(status=404, body=b''))
    page.route('https://router.project-osrm.org/**', lambda r: fj(r, {'code': 'Ok', 'routes': [osrm()]}))
    page.route('https://valhalla1.openstreetmap.de/**', lambda r: fj(r, {'edges': []}))
    page.route('https://188-68-247-201.sslip.io/**', lambda r: r.fulfill(status=503, headers={'access-control-allow-origin': '*'}, body=b''))
    page.route('https://overpass-api.de/**', lambda r: fj(r, {'elements': []}))
    page.route('https://photon.komoot.io/**', lambda r: fj(r, PHOTON))
    page.goto(f'http://127.0.0.1:{PORT}/index.html')
    page.wait_for_function('window.__nav && window.__nav.map && window.__nav.map.loaded()', timeout=30000)
    kb = lambda: page.evaluate("(h) => { let k = document.getElementById('kbd'); if (!h) { if (k) k.remove(); return; } if (!k) { k = document.createElement('div'); k.id = 'kbd'; k.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;background:repeating-linear-gradient(90deg,#555 0 60px,#666 60px 64px);opacity:.92;color:#fff;font:20px sans-serif;display:grid;place-items:center'; k.textContent = 'KLAWIATURA RADIA (przybliżenie)'; document.body.appendChild(k); } k.style.height = h + 'px'; }", KBD)
    shot = lambda n: (kb(), page.wait_for_timeout(300), page.screenshot(path=f'{OUT}/{n}.png'), page.evaluate("document.getElementById('kbd') && document.getElementById('kbd').remove()"))
    page.evaluate(f"__x5.fix({LAT0}, {LNG0}, 5, 0, -1, 200, Date.now())")
    page.wait_for_timeout(1500)
    page.screenshot(path=f'{OUT}/1-start.png')
    page.click('#q'); page.wait_for_timeout(400); shot('2-pole')
    page.fill('#q', 'Zamek'); page.wait_for_selector('#results .r-main:has-text("Zamek Lubelski")', timeout=8000); page.wait_for_timeout(300); shot('3-wyniki')
    page.click('#results button:has-text("Zamek Lubelski")'); page.wait_for_selector('.route-card', timeout=8000); page.wait_for_timeout(1200)
    page.screenshot(path=f'{OUT}/4-trasy.png')
    page.evaluate("document.getElementById('opts').open = true"); page.wait_for_timeout(300); page.screenshot(path=f'{OUT}/5-opcje.png')
    page.click('#btn-start'); page.wait_for_timeout(500)
    for lng, lat in route_coords()[:40]:
        page.evaluate(f"__x5.fix({lat}, {lng}, 5, 14, 0, 200, Date.now())"); page.wait_for_timeout(40)
    page.wait_for_timeout(1200); page.screenshot(path=f'{OUT}/6-jazda.png')
    page.evaluate("document.getElementById('banner').hidden = false; document.getElementById('banner').className = 'glass info'; document.getElementById('banner').innerHTML = '<div class=b-ico></div><div><div class=b-title>Fotoradar za 400 m</div><div class=b-sub>Ograniczenie 50 km/h</div></div>'"); page.wait_for_timeout(300); page.screenshot(path=f'{OUT}/6b-baner.png'); page.evaluate("document.getElementById('banner').hidden = true")
    page.evaluate("window.__nav.endNav()"); page.wait_for_timeout(800)
    page.click('#btn-menu'); page.wait_for_timeout(600); page.screenshot(path=f'{OUT}/7-menu.png')
    br.close()
print('BŁĘDY:', errors or 'brak')
