#!/bin/bash
# After every job: delete the job's checkout (test output, screenshots, reports in it), its containers, networks
# and volumes, the runner's temp files, and runner logs older than 7 days. Images and build cache stay (caches).
set -uo pipefail
docker ps -aq | xargs -r docker rm -f >/dev/null 2>&1 || true
docker network prune -f >/dev/null 2>&1 || true
docker volume prune -af >/dev/null 2>&1 || true
if [ -n "${GITHUB_WORKSPACE:-}" ] && [ -d "$GITHUB_WORKSPACE" ]; then
  sudo find "$GITHUB_WORKSPACE" -mindepth 1 -delete 2>/dev/null || true
fi
sudo rm -rf /work/_work/_temp/* /work/_tmp/* 2>/dev/null || true
find /host/logs -type f -mtime +7 -delete 2>/dev/null || true
echo "NivasGo runner: job workspace, containers and temp files deleted"
