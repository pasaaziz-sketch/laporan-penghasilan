#!/usr/bin/env bash
# Pasang Laporan Penghasilan di VPS Ubuntu (22.04 / 24.04) — DigitalOcean Droplet.
# Pemakaian (sebagai root):
#   bash install.sh DOMAIN EMAIL
#   contoh: bash install.sh laporan.namatoko.com pemilik@gmail.com
# Aman dijalankan ulang (untuk memperbarui atau memperbaiki pemasangan).
set -euo pipefail

DOMAIN="${1:-}"; EMAIL="${2:-}"
REPO="https://github.com/pasaaziz-sketch/laporan-penghasilan.git"
APP_DIR=/opt/laporan-penghasilan
DATA_DIR=/var/lib/laporan-penghasilan
BACKUP_DIR=/var/backups/laporan-penghasilan
SVC=laporan-penghasilan
PORT=3000

say(){ printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
die(){ printf '\n\033[1;31mGAGAL: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "Jalankan sebagai root (atau pakai sudo)."
[ -n "$DOMAIN" ] || die "Domain belum diisi. Contoh: bash install.sh laporan.namatoko.com pemilik@gmail.com"
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || die "Domain tidak valid: $DOMAIN"
. /etc/os-release; [ "${ID:-}" = ubuntu ] || echo "Peringatan: skrip ini diuji di Ubuntu; sistem Anda: ${PRETTY_NAME:-?}"

say "Memasang paket sistem (nginx, certbot, sqlite3, git, ufw)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg git nginx certbot python3-certbot-nginx sqlite3 ufw

NODE_MAJOR=$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || echo 0)
NODE_MINOR=$(node -v 2>/dev/null | sed -E 's/^v[0-9]+\.([0-9]+).*/\1/' || echo 0)
if [ "${NODE_MAJOR:-0}" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "${NODE_MINOR:-0}" -lt 13 ]; }; then
  say "Memasang Node.js 22 LTS"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -e "require('node:sqlite')" 2>/dev/null || die "Node.js $(node -v) belum mendukung SQLite bawaan. Butuh Node 22.13 atau lebih baru."

say "Mengambil kode aplikasi ke $APP_DIR"
id -u laporan >/dev/null 2>&1 || useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin laporan
if [ -d "$APP_DIR/.git" ]; then git -C "$APP_DIR" fetch --depth 1 origin main && git -C "$APP_DIR" reset --hard origin/main
else git clone --depth 1 "$REPO" "$APP_DIR"; fi
install -d -o laporan -g laporan -m 750 "$DATA_DIR"
install -d -m 700 "$BACKUP_DIR"

FIRST_PW=""
if [ ! -f "$DATA_DIR/data.db" ]; then
  FIRST_PW=$(openssl rand -base64 24 | tr -d '/+=\n' | cut -c1-12)
  install -m 600 /dev/null /etc/laporan-penghasilan.firstrun
  echo "ADMIN_PASSWORD=$FIRST_PW" > /etc/laporan-penghasilan.firstrun
fi

say "Membuat layanan systemd ($SVC)"
cat > /etc/systemd/system/$SVC.service <<EOF
[Unit]
Description=Laporan Penghasilan
After=network.target

[Service]
Type=simple
User=laporan
Group=laporan
WorkingDirectory=$APP_DIR/server
Environment=NODE_ENV=production
Environment=PORT=$PORT
Environment=HOST=127.0.0.1
Environment=DB_PATH=$DATA_DIR/data.db
Environment=INDEX_PATH=$APP_DIR/index.html
EnvironmentFile=-/etc/laporan-penghasilan.firstrun
ExecStart=/usr/bin/env node --disable-warning=ExperimentalWarning server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA_DIR

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now $SVC
systemctl restart $SVC
for i in $(seq 1 20); do curl -fs "http://127.0.0.1:$PORT/healthz" >/dev/null && break; sleep 1; done
curl -fs "http://127.0.0.1:$PORT/healthz" >/dev/null || { journalctl -u $SVC -n 30 --no-pager; die "Aplikasi tidak mau jalan (lihat log di atas)."; }
rm -f /etc/laporan-penghasilan.firstrun   # password awal hanya dipakai sekali

say "Mengatur Nginx untuk $DOMAIN"
cat > /etc/nginx/sites-available/$SVC <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    client_max_body_size 64m;
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 120s;
    }
}
EOF
ln -sf /etc/nginx/sites-available/$SVC /etc/nginx/sites-enabled/$SVC
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

say "Firewall: buka SSH, HTTP, HTTPS"
ufw allow OpenSSH >/dev/null; ufw allow 'Nginx Full' >/dev/null; ufw --force enable >/dev/null

say "Backup database otomatis tiap hari (disimpan 14 hari di $BACKUP_DIR)"
cat > /usr/local/bin/laporan-backup <<EOF
#!/bin/sh
set -e
f="$BACKUP_DIR/data-\$(date +%F).db"
sqlite3 "$DATA_DIR/data.db" ".backup '\$f'"
gzip -f "\$f"
find "$BACKUP_DIR" -name 'data-*.db.gz' -mtime +14 -delete
EOF
chmod 755 /usr/local/bin/laporan-backup
echo "15 2 * * * root /usr/local/bin/laporan-backup" > /etc/cron.d/laporan-backup
install -m 755 "$APP_DIR/deploy/update.sh" /usr/local/bin/laporan-update

say "Memasang HTTPS (Let's Encrypt)"
SERVER_IP=$(curl -fs4 --max-time 10 https://ifconfig.me || curl -fs4 --max-time 10 https://api.ipify.org || echo "?")
DNS_IP=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1{print $1}' || true)
HTTPS_OK=0
if [ "$DNS_IP" = "$SERVER_IP" ]; then
  if [ -n "$EMAIL" ]; then certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect && HTTPS_OK=1
  else certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect && HTTPS_OK=1; fi
else
  echo "DNS $DOMAIN mengarah ke '${DNS_IP:-tidak ada}', bukan ke IP server ini ($SERVER_IP)."
  echo "Tambahkan A record $DOMAIN -> $SERVER_IP di pengelola domain, tunggu beberapa menit, lalu jalankan skrip ini lagi."
fi

say "Selesai"
if [ "$HTTPS_OK" = 1 ]; then echo "Website: https://$DOMAIN"; else echo "Website (sementara tanpa HTTPS): http://$DOMAIN  atau  http://$SERVER_IP"; fi
if [ -n "$FIRST_PW" ]; then
  echo
  echo "  Login pertama   : username  admin"
  echo "                    password  $FIRST_PW"
  echo "  Catat password ini, lalu ganti di Pengaturan > Akun saya."
fi
echo
echo "Perintah berguna:"
echo "  laporan-update                      # ambil versi terbaru dari GitHub"
echo "  systemctl status $SVC      # cek status"
echo "  journalctl -u $SVC -f      # lihat log"
echo "  ls $BACKUP_DIR        # daftar backup"
