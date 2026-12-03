#!/usr/bin/env bash
# Canary for the secret scan (docs/PLAYBOOK.md rule 34): a scan with no findings proves nothing until it
# has caught one. Plants a fake AWS access key and a fake JWT, built at run time so no secret-looking
# string is ever committed, and fails unless gitleaks (same image and settings as the CI scan) reports them.
#   scripts/ci/gitleaks-canary.sh [gitleaks image]
set -euo pipefail
image="${1:-ghcr.io/gitleaks/gitleaks:v8.30.1}"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT

# tr gets SIGPIPE when head has enough; only head's status matters here.
rand() { (set +o pipefail; LC_ALL=C tr -dc "$1" < /dev/urandom | head -c "$2"); }
b64url() { base64 | tr -d '=\n' | tr '/+' '_-'; }
aws_key="AKIA$(rand 'A-Z2-7' 16)"
jwt="$(printf '{"alg":"HS256","typ":"JWT"}' | b64url).$(printf '{"sub":"%s","iat":%s}' "$(rand 'a-z0-9' 12)" "$(date +%s)" | b64url).$(rand 'A-Za-z0-9_-' 43)"
cat > "$dir/canary.env" <<EOF
AWS_ACCESS_KEY_ID=$aws_key
SESSION_TOKEN=$jwt
EOF

# Git Bash on Windows: Docker needs the Windows form of the temp path.
mount="$(cygpath -w "$dir" 2>/dev/null || echo "$dir")"
set +e
docker run --rm -v "$mount:/scan" "$image" dir /scan --no-banner --redact --report-format json --report-path /scan/report.json
status=$?
set -e
if [[ $status -ne 1 ]]; then
  echo "gitleaks canary: expected exit 1 (leaks found), got $status. The secret scan is not catching secrets." >&2
  exit 1
fi
for rule in aws-access-token jwt; do
  if ! grep -q "\"RuleID\": *\"$rule\"" "$dir/report.json"; then
    echo "gitleaks canary: the planted $rule was not reported." >&2
    exit 1
  fi
done
echo "gitleaks canary: both planted secrets were caught (aws-access-token, jwt)."
