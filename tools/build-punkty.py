#!/usr/bin/env python3
"""Buduje data/punkty/*.json: przydatne punkty z OpenStreetMap dla całej Polski (automat punkty.yml, raz w miesiącu).

Wejście: GeoJSON po jednym obiekcie w linii (osmium export -f geojsonseq), wyjście: po jednym małym pliku na kategorię
plus index.json. Z tych samych plików korzysta nawigacja w telefonie i X5 System w radiu.
Gdy wynik jest podejrzanie mały, nic nie zapisujemy: poprzednie pliki zostają.
"""
import json, os, sys, math, hashlib, datetime

W_POLSCE = lambda la, lo: 48.9 < la < 55.0 and 14.0 < lo < 24.3
ZAMKNIETE = ('private', 'no', 'customers', 'permit', 'residents', 'employees')
# najmniejsza liczba punktów, przy której wierzymy w wynik
MINIMUM = {'paliwo': 6000, 'apteka': 6000, 'market': 5000, 'bankomat': 5000, 'restauracja': 8000}


def kategorie(t):
    """Znaczniki OSM -> lista kategorii (jeden obiekt może być np. stacją z kompresorem)."""
    a, s, k = t.get('amenity', ''), t.get('shop', ''), []
    if any(t.get(x) in ('yes', '1') for x in ('disused', 'abandoned')) or t.get('opening_hours') in ('closed', 'off'):
        return k
    if a == 'fuel': k.append('paliwo')
    if a == 'car_wash' or (a == 'fuel' and t.get('car_wash') == 'yes'): k.append('myjnia')
    if s == 'car_repair': k.append('warsztat')
    if s == 'tyres' or (s == 'car_repair' and t.get('service:vehicle:tyres') == 'yes'): k.append('gumy')
    if a == 'compressed_air' or (a == 'fuel' and t.get('compressed_air') == 'yes'): k.append('kompresor')
    if a == 'vehicle_inspection': k.append('przeglad')
    if a == 'parking' and t.get('access') not in ZAMKNIETE and parking(t): k.append('parking')
    if t.get('highway') == 'services' or (t.get('highway') == 'rest_area' and (t.get('name') or t.get('toilets') == 'yes')): k.append('mop')   # bez bezimiennych zatoczek
    if a == 'toilets' and t.get('access') not in ZAMKNIETE: k.append('wc')
    if a == 'restaurant': k.append('restauracja')
    if a == 'fast_food': k.append('fastfood')
    if a == 'cafe': k.append('kawiarnia')
    if t.get('tourism') in ('hotel', 'motel', 'guest_house', 'hostel'): k.append('hotel')
    if a == 'atm' or (a == 'bank' and t.get('atm') == 'yes'): k.append('bankomat')
    if a == 'post_office': k.append('poczta')
    if a == 'parcel_locker': k.append('paczkomat')
    if a == 'townhall' or t.get('office') == 'government': k.append('urzad')
    if s == 'supermarket' or (s == 'convenience' and 'żabka' in (t.get('brand', '') + t.get('name', '')).lower()): k.append('market')
    if s == 'mall': k.append('galeria')
    if s == 'doityourself': k.append('budowlany')
    if a == 'hospital': k.append('szpital')
    if a == 'pharmacy': k.append('apteka')
    if a == 'police': k.append('policja')
    return k


def parking(t):
    """Bez zatoczek i placyków pod blokiem: nazwany, płatny, piętrowy, P+R albo na co najmniej 30 aut."""
    if t.get('name') or t.get('fee') == 'yes' or t.get('park_ride', 'no') != 'no': return True
    if t.get('parking') in ('multi-storey', 'underground'): return True
    try: return int(t.get('capacity', '0')) >= 30
    except ValueError: return False


def flagi(k, t):
    f = 0
    if t.get('opening_hours', '').replace(' ', '') in ('24/7', 'Mo-Su00:00-24:00'): f |= 1      # całą dobę
    if k == 'paliwo' and t.get('fuel:lpg') == 'yes': f |= 2                                     # LPG
    if k in ('parking', 'wc') and t.get('fee') == 'yes': f |= 4                                  # płatny
    if k in ('parking', 'wc') and t.get('fee') == 'no': f |= 8                                   # darmowy
    if k == 'szpital' and t.get('emergency') == 'yes': f |= 16                                   # SOR
    if k in ('restauracja', 'fastfood', 'kawiarnia') and (t.get('drive_through') == 'yes'): f |= 32  # bez wysiadania
    return f


def nazwa(k, t):
    marka = t.get('brand') or ''
    n = t.get('name') or marka or t.get('operator') or ''
    if k in ('paliwo', 'bankomat', 'paczkomat', 'market'): n = marka or t.get('name') or t.get('operator') or ''
    return ' '.join(n.split())[:48]


def adres(t):
    ul = t.get('addr:street') or t.get('addr:place') or ''
    nr = t.get('addr:housenumber') or ''
    m = t.get('addr:city') or ''
    if ul == m: m = ''
    a = (ul + ' ' + nr).strip()
    return (a + (', ' if a and m else '') + m)[:70]


def srodek(g):
    """Środek obiektu: punkt albo środek prostokąta obejmującego obrys."""
    if g['type'] == 'Point': return g['coordinates'][1], g['coordinates'][0]
    xs, ys = [], []
    def zbierz(c):
        if isinstance(c[0], (int, float)): xs.append(c[0]); ys.append(c[1])
        else:
            for x in c: zbierz(x)
    zbierz(g['coordinates'])
    return (min(ys) + max(ys)) / 2, (min(xs) + max(xs)) / 2


def wczytaj(linie):
    zb = {}
    for l in linie:
        l = l.strip('\x1e \n')
        if not l: continue
        o = json.loads(l)
        t = o.get('properties') or {}
        ks = kategorie(t)
        if not ks: continue
        la, lo = srodek(o['geometry'])
        if not W_POLSCE(la, lo): continue
        for k in ks: zb.setdefault(k, []).append((round(la * 1e5), round(lo * 1e5), nazwa(k, t), adres(t), (t.get('opening_hours') or '')[:80], flagi(k, t)))
    return zb


def bez_powtorek(l, k):
    """Ta sama rzecz jako punkt i obrys: do 40 m, ta sama (albo pusta) nazwa. Zostaje wpis z większą liczbą danych."""
    kom, out = {}, []
    for p in sorted(l, key=lambda p: -(bool(p[2]) * 4 + bool(p[3]) * 2 + bool(p[4]))):
        kx, ky = p[0] // 40, p[1] // 60
        dub = False
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for q in kom.get((kx + i, ky + j), ()):
                    if math.hypot((p[0] - q[0]) * 1.11, (p[1] - q[1]) * 0.69) < 40 and (p[2] == q[2] or not p[2] or not q[2]): dub = True
        if dub: continue
        kom.setdefault((kx, ky), []).append(p)
        out.append(p)
    return sorted(out)


def spakuj(l):
    """Kolumny: współrzędne jako różnice (×1e5), napisy przez słowniki (0 = pusty)."""
    def slownik(i):
        ile = {}
        for p in l:
            if p[i]: ile[p[i]] = ile.get(p[i], 0) + 1
        s = [''] + sorted(ile, key=lambda x: (-ile[x], x))
        return s, {x: n for n, x in enumerate(s)}
    n, ni = slownik(2); a, ai = slownik(3); h, hi = slownik(4)
    la, lo, pa, po = [], [], 0, 0
    for p in l: la.append(p[0] - pa); lo.append(p[1] - po); pa, po = p[0], p[1]
    return {'n': n, 'a': a, 'h': h, 'la': la, 'lo': lo, 'ni': [ni[p[2]] for p in l], 'ai': [ai[p[3]] for p in l], 'hi': [hi[p[4]] for p in l], 'f': [p[5] for p in l]}


def main(we, kat, probnie=False):
    with open(we, encoding='utf-8') as f: zb = wczytaj(f)
    zb = {k: bez_powtorek(l, k) for k, l in zb.items()}
    for k, l in sorted(zb.items()): print(f'{k:12} {len(l):6}')
    if not probnie:
        zle = [k for k, m in MINIMUM.items() if len(zb.get(k, ())) < m]
        if zle: sys.exit('Podejrzanie mało: ' + ', '.join(zle) + ' – poprzednie pliki zostają.')
    os.makedirs(kat, exist_ok=True)
    idx = {'v': 1, 'data': datetime.date.today().isoformat(), 'zrodlo': '© OpenStreetMap contributors (ODbL)', 'kat': {}}
    for k, l in sorted(zb.items()):
        s = json.dumps(spakuj(l), ensure_ascii=False, separators=(',', ':')).encode()
        with open(os.path.join(kat, k + '.json'), 'wb') as f: f.write(s)
        idx['kat'][k] = {'ile': len(l), 'b': len(s), 'sha': hashlib.sha256(s).hexdigest()[:16]}
    with open(os.path.join(kat, 'index.json'), 'w', encoding='utf-8') as f: json.dump(idx, f, ensure_ascii=False, separators=(',', ':'))
    print('razem', sum(len(l) for l in zb.values()), 'punktów,', sum(x['b'] for x in idx['kat'].values()) // 1024, 'kB')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], '--probnie' in sys.argv)
