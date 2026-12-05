#!/bin/bash
# Writes /opt/nivasgo/staging.env ONCE, on the box (never on a laptop, never in git). Random values come from
# openssl; nothing is printed except the Mailpit user, whose password is shown once for you to keep.
#
#   sudo bash new-env.sh <domain> <origin-shared-secret-file> <backup-bucket>
#
# <origin-shared-secret-file>: a file holding the zone's ORIGIN_SHARED_SECRET (the value of the Cloudflare
# Transform Rule, go-live-config.md "Origin secret"); the zone has one value for every environment.
set -euo pipefail
domain=${1:?domain, e.g. nivasgo.in}
secret_file=${2:?file with ORIGIN_SHARED_SECRET}
bucket=${3:?backup bucket (tofu output backup_bucket)}
out=/opt/nivasgo/staging.env
[ -e "$out" ] && { echo "$out exists; edit it instead"; exit 1; }
origin=$(tr -d '\r\n' < "$secret_file")
[ ${#origin} -ge 32 ] || { echo "ORIGIN_SHARED_SECRET must be at least 32 characters"; exit 1; }
rnd() { openssl rand -hex "$1"; }
mail_pw=$(rnd 12)
mail_hash=$(docker run --rm caddy:2.11.9-alpine caddy hash-password --plaintext "$mail_pw")
umask 077
install -d -m 0750 /opt/nivasgo
cat > "$out" <<CONF
# NivasGo staging box. Secrets: root only (mode 600). Single quotes keep \$ literal.
STAGING_WEB_HOST='staging.$domain'
STAGING_ADMIN_HOST='admin-staging.$domain'
STAGING_API_HOST='api-staging.$domain'
STAGING_FILES_HOST='files-staging.$domain'
STAGING_MAIL_HOST='mail-staging.$domain'
BACKUP_BUCKET='$bucket'
POSTGRES_PASSWORD='$(rnd 24)'
MIGRATOR_DB_PASSWORD='$(rnd 24)'
API_DB_PASSWORD='$(rnd 24)'
WORKER_DB_PASSWORD='$(rnd 24)'
MINIO_ROOT_PASSWORD='$(rnd 24)'
APP_SECRET='$(rnd 32)'
JWT_KEYS='k1:$(rnd 32)'
TOTP_ENCRYPTION_KEY='$(openssl rand -base64 32)'
PAYMENTS_SIMULATED_SECRET='$(rnd 24)'
ORIGIN_SHARED_SECRET='$origin'
MAIL_UI_USER='nivasgo'
MAIL_UI_PASSWORD_HASH='$mail_hash'
CONF
chmod 600 "$out"
echo "wrote $out"
echo "Mailpit login: nivasgo / $mail_pw  (shown once; keep it in the team password manager)"
