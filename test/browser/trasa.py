"""Trasa po swojemu na prawdziwym silniku: „przez Rzeszów”, „trasą S19”, „omiń Radom”, zmiana w jeździe, zjazd z trasy, ulubione, wpisywanie.
Użycie: python3 test/browser/trasa.py <katalog zrzutów> <miasta.json: [[nazwa, ludzie, lat, lon]…]>"""
import json, math, os, re, sys, threading, http.server, socketserver, functools, ssl, unicodedata, urllib.parse, urllib.request
from playwright.sync_api import sync_playwright
OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
MIASTA = json.load(open(sys.argv[2])); M = {m[0]: m for m in MIASTA}
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Q, directory=ROOT)); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
op = urllib.request.build_opener(urllib.request.ProxyHandler(), urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile=os.environ.get('SSL_CERT_FILE') or '/root/.ccr/ca-bundle.crt')))
H = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*'}
def dalej(r):
    q = r.request
    if q.method == 'OPTIONS': return r.fulfill(status=204, headers=H)
    try:
        x = op.open(urllib.request.Request(q.url, data=q.post_data_buffer, method=q.method, headers={'Content-Type': 'application/json'}), timeout=20); r.fulfill(status=x.status, headers={**H, 'content-type': 'application/json'}, body=x.read())
    except urllib.error.HTTPError as e: r.fulfill(status=e.code, headers=H, body=e.read())
    except Exception: r.fulfill(status=503, headers=H, body=b'')
pros = lambda s: unicodedata.normalize('NFD', s.lower().replace('ł', 'l')).encode('ascii', 'ignore').decode()
def photon(r):
    q = pros(urllib.parse.parse_qs(urllib.parse.urlparse(r.request.url).query)['q'][0])
    l = sorted([m for m in MIASTA if pros(m[0]).startswith(q[:max(4, len(q) - 1)])], key=lambda m: -m[1])[:8]
    r.fulfill(status=200, headers={**H, 'content-type': 'application/json'}, body=json.dumps({'features': [{'geometry': {'coordinates': [m[3], m[2]]}, 'properties': {'name': m[0], 'osm_value': 'city' if m[1] > 40000 else 'town'}} for m in l]}))
bledy = []; zle = []
def spr(co, war, info=''):
    print(('OK  ' if war else 'ŹLE ') + co, info); (None if war else zle.append(co))
with sync_playwright() as p:
    br = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'])
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, geolocation={'latitude': M['Lublin'][2], 'longitude': M['Lublin'][3]}, permissions=['geolocation'], locale='pl-PL', service_workers='block')
    s = ctx.new_page(); s.set_default_timeout(45000); s.on('pageerror', lambda e: bledy.append(str(e)))
    s.route(re.compile(r'^https?://(?!127\.0\.0\.1)'), lambda r: r.fulfill(status=503, headers=H, body=b''))
    s.route('https://tiles.openfreemap.org/planet', lambda r: r.fulfill(status=200, headers={**H, 'content-type': 'application/json'}, body=json.dumps({'tilejson': '3.0.0', 'tiles': ['https://tiles.mock/{z}/{x}/{y}.pbf'], 'minzoom': 0, 'maxzoom': 14})))
    s.route('https://tiles.mock/**', lambda r: r.fulfill(status=200, headers=H, body=b''))
    s.route('https://photon.komoot.io/**', photon); s.route('https://188-68-247-201.sslip.io/valhalla/**', dalej)
    s.goto(f'http://127.0.0.1:{PORT}/index.html'); s.wait_for_function('window.__nav && window.__nav.S.pos && window.__nav.poblize.gotowe', timeout=30000); s.wait_for_timeout(1500)
    W = lambda t: s.evaluate('async (t) => { const o = await window.__nav.wykonaj(t); const S = window.__nav.S; const r = S.nav ? S.nav.route : S.routes[S.sel]; return { o, nav: !!S.nav, cel: S.dest && S.dest.main, km: r && Math.round(r.distance / 1000), min: r && Math.round(r.duration / 60), po: S.wyborPo.length, ex: S.wyborEx.length, mina: window.__blisko(r) }; }', t)
    s.evaluate("(m) => { window.__blisko = (r) => r ? m.filter((x) => r.coords.some((p) => Math.hypot((p[0] - x[3]) * 70, (p[1] - x[2]) * 111) < 12)).map((x) => x[0]) : []; }", [M[x] for x in ['Radom', 'Rzeszów', 'Kielce', 'Tarnów', 'Zamość', 'Warszawa', 'Puławy']])
    koniec = lambda: s.evaluate('window.__nav.S.nav && window.__nav.endNav()')

    x = W('jedź do Krakowa'); spr('zwykła do Krakowa', x['nav'] and x['cel'] == 'Kraków', x); koniec()
    x = W('jedź do Krakowa przez Rzeszów'); spr('przez Rzeszów', x['nav'] and 'Rzeszów' in x['mina'] and 'Radom' not in x['mina'] and x['min'] < 215, x)
    # w jeździe: dojeżdżamy do punktu za Rzeszowem inną drogą -> przeliczenie nie zawraca
    jedz = lambda lat, lng, h: [s.evaluate(fix, [lat + i * 0.0003 * math.cos(math.radians(h)), lng + i * 0.0005 * math.sin(math.radians(h)), h]) or s.wait_for_timeout(700) for i in range(9)]
    fix = "(a) => { const [lat, lng, h] = a; window.__nav.onFix({ lng, lat, speed: 25, accuracy: 5, heading: h, t: Date.now(), timestamp: Date.now() }); }"
    jedz(50.30, 21.95, 180); s.wait_for_timeout(6000)
    y = s.evaluate('() => { const S = window.__nav.S; return { km: Math.round(S.nav.route.distance / 1000), po: S.wyborPo.length, start: S.nav.route.coords[0], mina: window.__blisko(S.nav.route) }; }')
    spr('po zjeździe na północ od Rzeszowa prowadzi dalej przez Rzeszów', 'Rzeszów' in y['mina'] and y['km'] < 230, y)
    jedz(50.02, 21.40, 270); s.wait_for_timeout(6000)
    y = s.evaluate('() => { const S = window.__nav.S; return { km: Math.round(S.nav.route.distance / 1000), po: S.wyborPo.length }; }')
    spr('za Rzeszowem nie każe zawracać', y['po'] == 0 and y['km'] < 125, y); koniec()
    s.evaluate(fix, [M['Lublin'][2], M['Lublin'][3], 0])

    for t, war in [('do Krakowa trasą S19', lambda x: 'Rzeszów' in x['mina']), ('jedź na Rzeszów i Kraków', lambda x: x['cel'] == 'Kraków' and 'Rzeszów' in x['mina']), ('jedź do Krakowa omijając Radom', lambda x: 'Radom' not in x['mina'] and x['min'] < 230),
                   ('do Krakowa przez Radom', lambda x: 'Radom' in x['mina']), ('do Krakowa trasą S3', lambda x: x['nav'] and 'S3 nie prowadzi' in x['o']), ('do Krakowa przez Bzdetowo Wielkie', lambda x: not x['nav'] and 'Nie znalazłem' in x['o'])]:
        x = W(t); spr(t, war(x), x); koniec()
    x = W('jedź do Krakowa'); x = W('jedź przez Rzeszów'); spr('w jeździe: „jedź przez Rzeszów”', x['nav'] and x['cel'] == 'Kraków' and 'Rzeszów' in x['mina'], x)
    x = W('omiń Tarnów'); spr('w jeździe: „omiń Tarnów” zostaje na A4 pod miastem', 'Rzeszów' in x['mina'] and x['min'] < 230, x)
    x = W('pokaż całą trasę'); s.wait_for_timeout(1500); b = s.evaluate('(() => { const m = window.__nav.map, r = window.__nav.S.nav.route.coords; return r.filter((p, i) => i % 50 === 0).every((p) => { const q = m.project(p); return q.x >= 0 && q.y >= 0 && q.x <= innerWidth && q.y <= innerHeight; }); })()'); spr('cała trasa mieści się na ekranie', b, x['o']); s.screenshot(path=f'{OUT}/cala.png')
    koniec()
    x = W('zawsze jeźdź do Krakowa przez Rzeszów'); spr('zapamiętane bez ruszania', not x['nav'] and 'Zapamiętałem' in x['o'], x['o'])
    x = W('jedź do Krakowa'); spr('ulubiona sama z siebie', 'Rzeszów' in x['mina'] and x['po'] == 1, x)
    s.screenshot(path=f'{OUT}/jazda.png'); koniec()
    x = W('jedź do Krakowa przez Radom'); spr('powiedziana wygrywa z ulubioną', 'Radom' in x['mina'], x); koniec()
    # dotykiem: ulubiona pierwsza, obok zwykłe
    s.fill('#q', 'Kraków'); s.wait_for_selector('#results .r-main:has-text("Kraków")'); s.click('#results button:has-text("Kraków")'); s.wait_for_selector('.route-card:has-text("Twoja trasa")')
    s.wait_for_timeout(1500); s.screenshot(path=f'{OUT}/podglad.png'); k = s.eval_on_selector_all('.route-card', 'l => l.map(e => e.innerText.replace(/\\n+/g, " | "))'); spr('karty', len(k) >= 2 and 'przez Rzeszów' in k[0], k)
    s.evaluate('document.querySelectorAll(".route-card")[1].click()'); s.click('#btn-start'); s.wait_for_timeout(1000)
    y = s.evaluate('({ w: window.__nav.S.wybor, po: window.__nav.S.wyborPo.length })'); spr('inna karta: bez punktów po swojemu', y['po'] == 0, y); koniec()
    x = W('zapomnij trasę do Krakowa'); spr('zapomnij', 'Zapomniałem' in x['o'], x['o'])
    s.fill('#q', 'Kraków przez Rzeszów'); s.wait_for_selector('#results .r-sub:has-text("przez Rzeszów")'); s.screenshot(path=f'{OUT}/wpisane.png'); s.click('#results button >> nth=0'); s.wait_for_selector('.route-card:has-text("Twoja trasa")'); spr('wpisane „Kraków przez Rzeszów”', True)
    x = W('zapamiętaj tę trasę'); spr('zapamiętaj tę trasę', 'przez Rzeszów' in x['o'], x['o'])
print('BŁĘDY STRONY:', bledy); print('ŹLE:', zle); sys.exit(1 if zle or bledy else 0)
