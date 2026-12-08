#!/bin/bash
# Writes /opt/nivasgo/.env from SSM Parameter Store (docs/adr/0033): every parameter /nivasgo/<env>/<VAR> becomes a
# VAR='value' line. Root-only (0600), replaced atomically, never printed. The instance role may read only its own
# environment's path (and the CloudWatch agent config parameter, which is outside it and so is not included).
# Parameters still holding Terraform's placeholder CHANGE_ME are left out (the variable counts as unset).
# Settings that are the box's own (SITE_DOMAIN, AWS_REGION) come from /etc/nivasgo/instance.env when SSM has none.
#
#   fetch-env.sh [<qa|prod>]        (default: NIVASGO_ENV from /etc/nivasgo/instance.env)
set -euo pipefail
# shellcheck source=/dev/null
[ -f /etc/nivasgo/instance.env ] && { set -a; . /etc/nivasgo/instance.env; set +a; }
env_name=${1:-${NIVASGO_ENV:?NIVASGO_ENV}}
path=${NIVASGO_SSM_PATH:-/nivasgo/$env_name}
out=${NIVASGO_ENV_FILE:-/opt/nivasgo/.env}

umask 077
tmp=$(mktemp "$out.XXXXXX")
trap 'rm -f "$tmp"' EXIT
aws ssm get-parameters-by-path --path "$path/" --recursive --with-decryption --output json \
  --query 'Parameters[].{n:Name,v:Value}' > "$tmp.json"
count=0
while IFS=$'\t' read -r name b64; do
  var=${name##*/}
  value=$(printf '%s' "$b64" | base64 -d)
  [ "$value" = CHANGE_ME ] && continue
  [[ "$var" =~ ^[A-Z][A-Z0-9_]*$ ]] || { echo "skipping parameter with an unusable name: $var" >&2; continue; }
  # .env is read by Docker Compose: single quotes keep $ and # literal, so a quote or newline cannot be represented.
  if [[ "$value" == *"'"* || "$value" == *$'\n'* ]]; then echo "parameter $var contains a quote or newline" >&2; exit 1; fi
  printf "%s='%s'\n" "$var" "$value" >> "$tmp"
  count=$((count + 1))
done < <(jq -r '.[] | [.n, (.v | @base64)] | @tsv' "$tmp.json")
rm -f "$tmp.json"
for pair in "SITE_DOMAIN=${SITE_DOMAIN:-}" "S3_REGION=${AWS_REGION:-}"; do
  var=${pair%%=*}; value=${pair#*=}
  if [ -n "$value" ] && ! grep -q "^$var=" "$tmp"; then printf "%s='%s'\n" "$var" "$value" >> "$tmp"; fi
done
chmod 0600 "$tmp"
mv "$tmp" "$out"
trap - EXIT
echo "wrote $out from $path ($count parameters)"
