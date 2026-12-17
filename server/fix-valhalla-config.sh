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
json.dump(merge(b, o), open(out, 'w'), indent=2)
print('valhalla.json uzupełniony')
PY
