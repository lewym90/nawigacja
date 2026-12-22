"""„W pobliżu”, stacje na mapie i polecenia dowolnymi słowami: iPhone (390x844) i radio X5 System (1280x720), prawdziwa mapa i dane.
Użycie: python3 test/browser/punkty.py <katalog_zrzutów> [cache.pkl]"""
import functools, http.server, json, os, pickle, re, socketserver, ssl, sys, threading, urllib.request
from playwright.sync_api import sync_playwright
OUT = sys.argv[1]; CACHE = sys.argv[2] if len(sys.argv) > 2 else '/tmp/punkty-cache.pkl'
os.makedirs(OUT, exist_ok=True)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Q, directory=ROOT)); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
op = urllib.request.build_opener(urllib.request.ProxyHandler(), urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile='/root/.ccr/ca-bundle.crt')))
cache = pickle.load(open(CACHE, 'rb')) if os.path.exists(CACHE) else {}
def forward(route):
    q = route.request; u = q.url; k = u + '|' + (q.post_data or '')
    if q.method == 'OPTIONS': return route.fulfill(status=204, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*'})
    if k in cache: s, h, b = cache[k]; return route.fulfill(status=s, headers=h, body=b)
    try:
        r = op.open(urllib.request.Request(u, data=q.post_data.encode() if q.post_data else None, headers={'User-Agent': 'nawigacja-test', 'Content-Type': 'application/json'}), timeout=20); b = r.read()
        h = {'access-control-allow-origin': '*', 'content-type': r.headers.get('content-type', 'application/octet-stream')}
        if r.headers.get('content-encoding'): h['content-encoding'] = r.headers['content-encoding']
        cache[k] = (200, h, b); route.fulfill(status=200, headers=h, body=b)
    except Exception as e: route.fulfill(status=503, headers={'access-control-allow-origin': '*'}, body=b'')
GEO = """(() => { const w = []; let n = 0; const p = (la, lo) => ({ coords: { latitude: la, longitude: lo, accuracy: 5, speed: 0, heading: null, altitude: 200, altitudeAccuracy: null }, timestamp: Date.now() });
 window.__gps = (la, lo, v, k) => { const q = p(la, lo); q.coords.speed = v || 0; q.coords.heading = k == null ? null : k; w.forEach((f) => f(q)); };
 Object.defineProperty(navigator, 'geolocation', { value: { watchPosition(ok) { w.push(ok); setTimeout(() => ok(p(51.2465, 22.5684)), 50); return ++n; }, clearWatch() {}, getCurrentPosition(ok) { ok(p(51.2465, 22.5684)); } } }); 
 window.__rozp = []; window.SpeechRecognition = window.webkitSpeechRecognition = class { start() { window.__rozp.push(this); } abort() { this.onend && this.onend(); } }; })();"""
X5 = "window.__log = []; window.X5 = { gotowe() {}, manewr() {}, trasa() {}, mow(id) { setTimeout(() => __x5.ttsEv(id, 'end'), 50); }, ucisz() {}, klatki() {}, cele() {}, odpowiedz(id, t) { __log.push([id, t]); } };"
bledy = []
def sprawdz(war, co):
    print(('OK   ' if war else 'BŁĄD ') + co)
    if not war: bledy.append(co)
with sync_playwright() as p:
    br = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'])
    for nazwa, roz, motyw in (('iphone', (390, 844), 'day'), ('iphone-noc', (390, 844), 'night'), ('radio', (1280, 720), 'day')):
        c = br.new_context(viewport={'width': roz[0], 'height': roz[1]}, device_scale_factor=2 if roz[0] < 500 else 1, locale='pl-PL', service_workers='block')
        page = c.new_page(); page.on('pageerror', lambda e: bledy.append('pageerror: ' + str(e)))
        page.route(re.compile(r'^https://(tiles\.openfreemap|photon|188-68-247-201)'), forward)
        page.route(re.compile(r'^https://(overpass|router|mapy\.geoportal)'), lambda r: r.fulfill(status=503, headers={'access-control-allow-origin': '*'}, body=b''))
        page.route(re.compile(r'nav-tts'), lambda r: r.fulfill(status=503, headers={'access-control-allow-origin': '*'}, body=b''))
        page.add_init_script("localStorage.setItem('nav.settings', JSON.stringify({theme: '%s', look100: true, look110: true, ttsEngine: 'system', voice033: true}))" % motyw)
        page.add_init_script(X5 if nazwa == 'radio' else GEO)
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        page.wait_for_function("window.__nav && window.__nav.map && window.__nav.map.getLayer('sel-line')", timeout=60000)
        if nazwa == 'radio': page.evaluate("__x5.fix(51.2465, 22.5684, 5, 0, -1, 200, Date.now())")
        zdj = lambda n: page.screenshot(path=f'{OUT}/{nazwa}-{n}.png')
        page.wait_for_timeout(1500)
        page.evaluate("window.__nav.map.jumpTo({ center: [22.5684, 51.2465], zoom: 13.6 })"); page.wait_for_timeout(9000)
        sprawdz(page.evaluate("!!window.__nav.map.getLayer('stacje') && window.__nav.map.queryRenderedFeatures({ layers: ['stacje'] }).length > 2"), f'{nazwa}: stacje na mapie')
        zdj('1-mapa')
        page.click('#q'); page.wait_for_timeout(500); sprawdz(page.locator('#results .kat button').count() == 23, f'{nazwa}: 23 kategorie pod polem'); zdj('2-pole')
        page.fill('#q', 'orlen'); page.wait_for_selector('#results .pkt', timeout=15000); page.wait_for_timeout(400); zdj('3-orlen')
        sprawdz('Orlen' in page.inner_text('#results .pkt .r-main'), f'{nazwa}: wpisane „orlen” → najbliższe')
        page.fill('#q', ''); page.click('#results .kat button[data-k="parking"]'); page.wait_for_selector('#poi-list .st', timeout=15000); page.wait_for_timeout(3000); zdj('4-parking')
        sprawdz(page.locator('.poi-pin').count() > 3 and page.locator('.poi-pin').count() == page.locator('#poi-list .st').count(), f'{nazwa}: numery na mapie = lista')
        page.click('#btn-poi-x'); sprawdz(page.locator('.poi-pin').count() == 0, f'{nazwa}: zamknięcie sprząta mapę')
        o = page.evaluate("window.__nav.wykonaj('złapałem gumę')"); print('     ', o); sprawdz(o and 'Pierwsza' in o, f'{nazwa}: „złapałem gumę”')
        page.wait_for_timeout(300)
        o = page.evaluate("window.__nav.wykonaj('ta druga')"); print('     ', o); page.wait_for_timeout(2500); sprawdz(page.evaluate("!!window.__nav.S.nav"), f'{nazwa}: „ta druga” → prowadzi')
        o = page.evaluate("window.__nav.wykonaj('jedź na Zamek w Zamościu')"); print('     ', o); page.wait_for_timeout(2500)
        o = page.evaluate("window.__nav.wykonaj('zawieź mnie do Warszawy')"); print('     ', o); page.wait_for_timeout(3000)
        km = page.evaluate("window.__nav.S.nav ? window.__nav.S.nav.route.distance / 1000 : 0"); sprawdz(130 < km < 260, f'{nazwa}: do Warszawy {km:.0f} km')
        o = page.evaluate("window.__nav.wykonaj('zjadłbym coś po drodze')"); print('     ', o); page.wait_for_timeout(1500); zdj('5-po-drodze')
        sprawdz(o and 'Pierwsza' in o and page.locator('#poi-list .st').count() > 3, f'{nazwa}: „zjadłbym coś po drodze”')
        o = page.evaluate("window.__nav.wykonaj('pierwsza')"); page.wait_for_timeout(3000); sprawdz(page.evaluate("!!window.__nav.S.przez"), f'{nazwa}: postój dodany do trasy'); zdj('6-jazda')
        for i in range(4):
            la, lo = page.evaluate("(i) => { const c = window.__nav.S.nav.route.coords; const q = c[Math.min(c.length - 1, 2 + i * 2)]; return [q[1], q[0]]; }", i)
            page.evaluate("([a, b]) => window.X5 ? __x5.fix(a, b, 5, 12, 0, 200, Date.now()) : __gps(a, b, 12, 0)", [la, lo]); page.wait_for_timeout(500)
        for z in ('ile jeszcze', 'wolę bez autostrady', 'wycisz głos', 'włącz tryb nocny', 'bla bla bla', 'zakończ trasę'):
            o = page.evaluate("(z) => window.__nav.wykonaj(z)", z); print('     ', z, '→', o)
        sprawdz(page.evaluate("!window.__nav.S.nav"), f'{nazwa}: „zakończ trasę”')
        if nazwa == 'radio':
            page.evaluate("__x5.polecenie(7, 'potrzebuję bankomat')"); page.wait_for_function('__log.length > 0', timeout=15000); print('     ', page.evaluate('__log')); sprawdz(page.evaluate('__log[0][0]') == '7' and not page.is_visible('#btn-mic'), 'radio: most asystenta, bez mikrofonu strony'); page.wait_for_timeout(2500); zdj('7-bankomat')
        else:
            sprawdz(page.is_visible('#btn-mic'), f'{nazwa}: mikrofon widoczny'); page.evaluate("document.getElementById('poi').hidden = true"); page.click('#btn-mic'); page.wait_for_timeout(200)
            page.evaluate("(() => { const r = __rozp.pop(); r.onresult({ results: [[{ transcript: 'gdzie jest całodobowa apteka' }]] }); r.onend(); })()"); page.wait_for_selector('#poi-list .st', timeout=15000); page.wait_for_timeout(2500); zdj('7-glos'); sprawdz('całą dobę' in page.inner_text('#poi-list'), f'{nazwa}: głosem całodobowa apteka')
        c.close()
        pickle.dump(cache, open(CACHE, 'wb'))
    br.close()
print('BŁĘDY:', bledy or 'brak')
sys.exit(1 if bledy else 0)
