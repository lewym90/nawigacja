#!/usr/bin/env bash
# Uzupełnia /opt/valhalla/custom_files/valhalla.json o ustawienia, których wymaga wersja Valhalli z obrazu
# (np. service_limits.tile.*). Bez nich usługa po aktualizacji danych pada przy starcie (kod 139).
# Domyślny plik generuje ten sam obraz, a nasze ustawienia z pliku z wydania mają pierwszeństwo.
set -e
D=/opt/valhalla/custom_files
IMG=ghcr.io/valhalla/valhalla-scripted:latest
docker run --rm --entrypoint valhalla_build_config "$IMG" \
  --mjolnir-tile-extract /custom_files/valhalla_tiles.tar --mjolnir-tile-dir /custom_files/valhalla_tiles \
  --mjolnir-admin /custom_files/admins.sqlite --mjolnir-timezone /custom_files/timezones.sqlite > /tmp/valhalla-base.json
[ -f $D/valhalla.json ] && cp $D/valhalla.json $D/valhalla.json.bak || echo '{}' > $D/valhalla.json.bak
python3 - "$D/valhalla.json.bak" /tmp/valhalla-base.json "$D/valhalla.json" <<'PY'
import json, sys
ours, base, out = sys.argv[1:4]
def merge(b, o):
    for k, v in o.items():
        b[k] = merge(b[k], v) if isinstance(v, dict) and isinstance(b.get(k), dict) else v
    return b
b = json.load(open(base)); o = json.load(open(ours))
c = merge(b, o)
# Valhalla przy starcie czyta service_limits.<nazwa>.max_locations itd. dla każdej akcji z loki.actions
# (np. „tile”). Brak takiego wpisu = awaria startu. Uzupełniamy brakujące wpisy limitami dla auta.
sl = c.setdefault('service_limits', {})
auto = dict(sl.get('auto') or {})
gen = {'max_distance': 5000000.0, 'max_locations': 20, 'max_matrix_distance': 400000.0, 'max_matrix_location_pairs': 2500, 'max_matrix_locations': 50}
names = set((c.get('loki') or {}).get('actions') or []) | {'auto', 'bicycle', 'pedestrian', 'bus', 'taxi', 'truck', 'motor_scooter', 'motorcycle', 'bikeshare', 'multimodal', 'tile'}
added = []
for n in sorted(names):
    v = sl.get(n)
    if not isinstance(v, dict):
        sl[n] = {**gen, **auto}; added.append(n)
    else:
        for k, d in gen.items():
            if k not in v and k in ('max_distance', 'max_locations', 'max_matrix_distance'):
                v[k] = auto.get(k, d); added.append(f'{n}.{k}')
json.dump(c, open(out, 'w'), indent=2)
print('valhalla.json uzupełniony', ('dodane: ' + ', '.join(added)) if added else '')
PY
