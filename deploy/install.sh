#!/usr/bin/env bash
# Puts Sanad online on a fresh Ubuntu 22.04/24.04 or Debian 12 server:  sudo bash deploy/install.sh
# Safe to run again: it keeps existing passwords and data, and rebuilds with the current code.
set -Eeuo pipefail
cd "$(dirname "$0")"; [ "$(id -u)" = 0 ] || { echo "شغّل الأمر مع sudo"; exit 1; }
say() { printf '\n\033[1;38;5;202m■\033[0m \033[1m%s\033[0m\n' "$1"; }
if [ ! -f .env ]; then
  read -rp "الدومين (مثل sanad.iq): " DOMAIN; read -rp "بريدك الإلكتروني (لشهادات الأمان): " ACME_EMAIL
  DOMAIN="${DOMAIN,,}"; [[ "$DOMAIN" =~ ^([a-z0-9-]+\.)+[a-z]{2,}$ ]] || { echo "الدومين غير صحيح"; exit 1; }; [[ "$ACME_EMAIL" == *@*.* ]] || { echo "البريد غير صحيح"; exit 1; }
  umask 077; hex() { openssl rand -hex 24; }; b64() { openssl rand -base64 32; }
  cat > .env <<EOF
DOMAIN=$DOMAIN
ACME_EMAIL=$ACME_EMAIL
POSTGRES_PASSWORD=$(hex)
TENANT_DB_PASSWORD=$(hex)
PLATFORM_DB_PASSWORD=$(hex)
APP_SECRET=$(b64)
MFA_ENCRYPTION_KEY=$(b64)
BACKUP_PASSPHRASE=$(hex)
BACKUP_REMOTE=
EOF
fi
DOMAIN="$(sed -n 's/^DOMAIN=//p' .env)"
say "فحص الدومين"; ip="$(curl -fsS4 --max-time 10 https://api.ipify.org || hostname -I | cut -d' ' -f1)"
for h in "admin.$DOMAIN" "app.$DOMAIN" "pos.$DOMAIN" "any-shop.$DOMAIN"; do got="$(getent ahostsv4 "$h" | awk 'NR==1{print $1}')"; if [ "$got" != "$ip" ]; then echo "  $h لا يشير إلى هذا الخادم بعد."; missing=1; fi; done
if [ "${missing:-}" ]; then echo "  أضف عند مزود الدومين سجلاً من نوع A باسم * وقيمته $ip ثم أعد تشغيل هذا الأمر."; read -rp "  أو اكتب نعم للمتابعة الآن: " ok; [ "$ok" = "نعم" ] || exit 1; fi
if ! command -v docker >/dev/null; then say "تثبيت Docker"; curl -fsSL https://get.docker.com | sh; fi
if [ "$(free -m | awk '/Mem:/{print $2}')" -lt 3800 ] && [ ! -f /swapfile ] && [ "$(swapon --show | wc -l)" = 0 ]; then say "إضافة ذاكرة مساعدة للبناء"; fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi
mkdir -p ../backups rclone
say "بناء المنصة (قد يستغرق عدة دقائق)"; for s in migrate api admin dashboard pos storefront backup; do docker compose build "$s"; done
say "التشغيل"; docker compose up -d --remove-orphans
for _ in $(seq 60); do [ "$(docker compose ps -q api | xargs -r docker inspect -f '{{.State.Health.Status}}')" = healthy ] && up=1 && break; sleep 3; done
[ "${up:-}" ] || { echo "لم تبدأ الخدمة. راجع: cd $(pwd) && docker compose logs migrate api"; exit 1; }
if [ ! -f .admin-created ]; then say "إنشاء حساب المدير"; read -rp "بريد المدير: " mail; read -rp "اسم المدير: " name; docker compose exec -T api node dist/create-admin.js "$mail" "$name" </dev/null && touch .admin-created; fi
say "المنصة تعمل"; printf '  إدارة المنصة   https://admin.%s\n  لوحة المتاجر   https://app.%s\n  الكاشير        https://pos.%s\n  كل متجر        https://رمز-المتجر.%s\n\n  احتفظ بنسخة من الملف %s/.env في مكان آمن خارج الخادم. بدونه لا يمكن فتح النسخ الاحتياطية.\n' "$DOMAIN" "$DOMAIN" "$DOMAIN" "$DOMAIN" "$(pwd)"
