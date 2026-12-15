#!/usr/bin/env bash
# Perbarui Laporan Penghasilan ke versi terbaru di GitHub. Jalankan sebagai root: laporan-update
set -euo pipefail
APP_DIR=/opt/laporan-penghasilan
SVC=laporan-penghasilan
[ "$(id -u)" = 0 ] || { echo "Jalankan sebagai root (sudo laporan-update)"; exit 1; }
/usr/local/bin/laporan-backup || echo "Peringatan: backup sebelum update gagal"
OLD=$(git -C "$APP_DIR" rev-parse --short HEAD)
git -C "$APP_DIR" fetch --depth 1 origin main
git -C "$APP_DIR" reset --hard origin/main
NEW=$(git -C "$APP_DIR" rev-parse --short HEAD)
install -m 755 "$APP_DIR/deploy/update.sh" /usr/local/bin/laporan-update
systemctl restart $SVC
for i in $(seq 1 20); do curl -fs http://127.0.0.1:3000/healthz >/dev/null && break; sleep 1; done
if curl -fs http://127.0.0.1:3000/healthz >/dev/null; then echo "Diperbarui: $OLD -> $NEW. Aplikasi berjalan."
else journalctl -u $SVC -n 30 --no-pager; echo "Aplikasi tidak jalan setelah update. Kembalikan dengan: git -C $APP_DIR reset --hard $OLD && systemctl restart $SVC"; exit 1; fi
