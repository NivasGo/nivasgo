#!/bin/bash
# Registers the runner once (registration kept in /host/state), then runs it. Nothing secret is printed.
set -euo pipefail
cd /actions-runner
mkdir -p /host/state /host/logs
sudo chown runner:runner /work
mkdir -p /work/_work /work/_tool /work/_cache /work/_tmp

if [ -f /host/state/.runner ]; then
  cp /host/state/.runner /host/state/.credentials /host/state/.credentials_rsaparams .
else
  if [ -z "${RUNNER_TOKEN:-}" ]; then
    echo "ci-runner: not registered yet; start it with: pnpm runner:up" >&2
    exit 1
  fi
  ./config.sh --unattended --url "$RUNNER_REPO_URL" --token "$RUNNER_TOKEN" --name nivasgo-pc \
    --labels nivasgo --work /work/_work --replace >/dev/null
  cp .runner .credentials .credentials_rsaparams /host/state/
  echo "ci-runner: registered as nivasgo-pc"
fi
unset RUNNER_TOKEN

# The runner's own logs go to the host folder (the after-job hook deletes ones older than 7 days).
rm -rf _diag && ln -sfn /host/logs _diag

for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 1; done
docker info >/dev/null
exec ./run.sh
