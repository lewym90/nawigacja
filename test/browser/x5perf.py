"""Płynność nawigacji w X5 System: jazda po Lublinie na prawdziwych kaflach (plik .mbtiles), ekran 1280x720.
Mierzy klatki mapy (zdarzenie „render”) podczas prowadzenia: kl./s, mediana i 95. centyl przerwy między klatkami.
To nie jest radio (karta graficzna jest tu programowa), ale różnice między ustawieniami są porównywalne.

Uruchom: python3 test/browser/x5perf.py <plik.mbtiles> <katalog_czcionek> [wariant ...]
  warianty: teraz (jak w 0.36.1), radio (profil „Radio” z 0.37), albo JS wykonany po starcie strony.
"""
import gzip, json, math, os, sqlite3, sys, threading, http.server, socketserver, functools, time
from playwright.sync_api import sync_playwright

MBT, FONTS = sys.argv[1], sys.argv[2]
VARIANTS = sys.argv[3:] or ['teraz', 'radio']
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Q, directory=ROOT))
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

db = sqlite3.connect(MBT, check_same_thread=False)
lock = threading.Lock()
def tile(z, x, y):
    with lock:
        r = db.execute('select tile_data from tiles where zoom_level=? and tile_column=? and tile_row=?', (z, x, (1 << z) - 1 - y)).fetchone()
    if not r: return b''
    d = r[0]
    return gzip.decompress(d) if d[:2] == b'\x1f\x8b' else d

# trasa przez środek Lublina: Al. Racławickie → Krakowskie Przedmieście → Lubartowska (punkty co ok. 10 m)
WAY = [(22.5280, 51.2470), (22.5420, 51.2468), (22.5530, 51.2477), (22.5600, 51.2480), (22.5650, 51.2490), (22.5665, 51.2520), (22.5680, 51.2580)]
def dense(way, step=10.0):
    out = [list(way[0])]
    for (x1, y1), (x2, y2) in zip(way, way[1:]):
        k = 111320 * math.cos(math.radians(y1)); d = math.hypot((x2 - x1) * k, (y2 - y1) * 110540); n = max(1, int(d / step))
        for i in range(1, n + 1): out.append([x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n])
    return out
PTS = dense(WAY)
def osrm():
    n = len(PTS) - 1
    return {'distance': n * 10, 'duration': n * 0.7, 'geometry': {'type': 'LineString', 'coordinates': PTS},
            'legs': [{'summary': 'Al. Racławickie', 'annotation': {'distance': [10] * n, 'maxspeed': [{'speed': 50, 'unit': 'km/h'}] * n},
                      'steps': [
                {'name': 'Al. Racławickie', 'distance': n * 6, 'duration': n * 0.4, 'maneuver': {'type': 'depart', 'location': PTS[0]}},
                {'name': 'Lubartowska', 'distance': n * 4, 'duration': n * 0.3, 'maneuver': {'type': 'turn', 'modifier': 'left', 'location': PTS[int(n * 0.8)]}},
                {'name': '', 'distance': 0, 'duration': 0, 'maneuver': {'type': 'arrive', 'location': PTS[-1]}}]}]}

FAKE_X5 = """
window.__x5log = [];
window.X5 = {
  gotowe(v) {}, manewr(s) {}, trasa(s) {}, ucisz() {}, klatki() {}, wynik() {},
  mow(id, t) { setTimeout(() => { __x5.ttsEv(id, 'start'); setTimeout(() => __x5.ttsEv(id, 'end'), 300); }, 50); },
  graj(id, d) { setTimeout(() => __x5.grajEv(id, 'end'), 300); },
};
"""
def fj(route, data): route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps(data))
def font(route):
    u = route.request.url.split('/fonts/')[1]
    stack, rng = u.split('/'); stack = stack.replace('%20', ' ').split(',')[0]
    f = os.path.join(FONTS, stack, rng)
    if os.path.exists(f): route.fulfill(status=200, headers={'access-control-allow-origin': '*', 'content-type': 'application/x-protobuf'}, body=open(f, 'rb').read())
    else: route.fulfill(status=404, body=b'')
def tiles(route):
    z, x, y = route.request.url.split('/')[-3:]
    route.fulfill(status=200, headers={'access-control-allow-origin': '*', 'content-type': 'application/x-protobuf'}, body=tile(int(z), int(x), int(y.split('.')[0])))

def run(p, variant):
    br = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'])
    ctx = br.new_context(viewport={'width': 1280, 'height': 720}, device_scale_factor=1, locale='pl-PL', service_workers='block',
                         user_agent='Mozilla/5.0 (Linux; Android 11; X5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36 X5System/1.5')
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.add_init_script(FAKE_X5)
    page.add_init_script("localStorage.setItem('nav.settings', JSON.stringify({quality:'lite', qualityChosen:true, theme:'night', ttsEngine:'system'" + (", x5stary:true" if variant == 'teraz' else '') + "}))")
    page.route('https://mapy.geoportal.gov.pl/**', lambda r: r.fulfill(status=404, body=b''))
    page.route('https://tiles.openfreemap.org/planet', lambda r: fj(r, {'tilejson': '2.2.0', 'tiles': ['https://tiles.mock/{z}/{x}/{y}.pbf'], 'minzoom': 0, 'maxzoom': 14}))
    page.route('https://tiles.mock/**', tiles)
    page.route('https://tiles.openfreemap.org/fonts/**', font)
    page.route('https://router.project-osrm.org/**', lambda r: fj(r, {'code': 'Ok', 'routes': [osrm()]}))
    page.route('https://valhalla1.openstreetmap.de/**', lambda r: fj(r, {'edges': []}))
    page.route('https://188-68-247-201.sslip.io/**', lambda r: r.fulfill(status=503, headers={'access-control-allow-origin': '*'}, body=b''))
    page.route('https://overpass-api.de/**', lambda r: fj(r, {'elements': []}))
    page.route('https://photon.komoot.io/**', lambda r: fj(r, {'features': []}))
    page.goto(f'http://127.0.0.1:{PORT}/index.html')
    page.wait_for_function('window.__nav && window.__nav.map && window.__nav.map.loaded()', timeout=60000)
    if variant not in ('teraz', 'radio'): page.evaluate(variant)
    lng, lat = PTS[0]
    page.evaluate(f"__x5.fix({lat}, {lng}, 5, 0, 90, 200, Date.now())")
    page.wait_for_timeout(800)
    res = page.evaluate(f"__x5.home({PTS[-1][1]}, {PTS[-1][0]})")
    assert res == 'ok', res
    page.evaluate("window.__fr = []; window.__nav.map.on('render', () => window.__fr.push(performance.now()))")
    t0 = time.time(); i = 0
    def hd(i):
        a, b = PTS[max(0, i - 1)], PTS[min(len(PTS) - 1, i + 1)]
        return (math.degrees(math.atan2((b[0] - a[0]) * math.cos(math.radians(a[1])), b[1] - a[1])) + 360) % 360
    mark = None
    while time.time() - t0 < 26:
        i = min(len(PTS) - 1, int((time.time() - t0) * 1.4))  # 14 m/s = 50 km/h, punkty co 10 m
        lng, lat = PTS[i]
        page.evaluate(f"__x5.fix({lat}, {lng}, 5, 14, {hd(i):.1f}, 200, Date.now())")
        if mark is None and time.time() - t0 > 8: mark = page.evaluate('performance.now()')  # rozgrzewka: pierwsze kafle
        page.wait_for_timeout(1000)
    fr = [t for t in page.evaluate('window.__fr') if t >= mark]
    d = sorted(b - a for a, b in zip(fr, fr[1:]))
    span = (fr[-1] - fr[0]) / 1000 if len(fr) > 1 else 1
    pr = page.evaluate('window.__nav.map.getPixelRatio()')
    os.makedirs('/tmp/x5perf', exist_ok=True)
    page.screenshot(path=f'/tmp/x5perf/{len(os.listdir("/tmp/x5perf"))}-{variant[:20].replace("/", "_")}.png')
    br.close()
    if errs: print('  błędy strony:', errs[:3])
    return {'kl/s': round(len(fr) / span, 1), 'mediana ms': round(d[len(d) // 2], 1) if d else None,
            'p95 ms': round(d[int(len(d) * 0.95)], 1) if d else None, 'maks ms': round(d[-1], 1) if d else None, 'pixelRatio': pr}

with sync_playwright() as p:
    for v in VARIANTS:
        print(v[:80], run(p, v), flush=True)
