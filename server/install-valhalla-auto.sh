#!/usr/bin/env bash
# Automatyczne odświeżanie danych Valhalli: co miesiąc (3. dnia o 4:20) serwer sam pobiera świeże dane z wydania valhalla-pl
# (GitHub buduje je 1. dnia miesiąca). Gdy dane się nie zmieniły, nic nie robi. Uruchom raz jako root.
set -e
REF=${REF:-main}
mkdir -p /opt/valhalla
curl -fsSL "https://raw.githubusercontent.com/lewym90/nawigacja/$REF/server/install-valhalla.sh" -o /opt/valhalla/update.sh
chmod +x /opt/valhalla/update.sh
echo '20 4 * * 1 root AUTO=1 /opt/valhalla/update.sh >> /var/log/nav-valhalla-update.log 2>&1' > /etc/cron.d/nav-valhalla
chmod 644 /etc/cron.d/nav-valhalla
echo "Gotowe: cotygodniowa aktualizacja ustawiona (poniedziałek 4:20). Teraz pierwsza aktualizacja (kilka minut):"
/opt/valhalla/update.sh
