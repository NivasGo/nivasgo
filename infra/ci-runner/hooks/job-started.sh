#!/bin/bash
# Before every job: stop the job if the PC's drive is short of space or the runner is over its cap; prune weekly.
set -uo pipefail
. /usr/local/lib/ci-runner/common.sh
cap=${RUNNER_CAP_GB:-25}
min=${RUNNER_MIN_FREE_GB:-30}

free=$(drive_free_gb)
if [ "$free" -lt "$min" ]; then
  echo "::error::NivasGo runner stopped this job: the PC's drive has ${free} GB free, under the ${min} GB minimum. Free space on C:, then re-run the job."
  exit 1
fi

stamp=/host/state/last-weekly-prune
if [ ! -f "$stamp" ] || [ $(( $(date +%s) - $(stat -c %Y "$stamp") )) -gt 604800 ]; then
  echo "NivasGo runner: weekly prune of unused Docker images, containers, volumes and build cache"
  prune_docker
  touch "$stamp"
fi

used=$(runner_used_gb)
if [ "$used" -gt "$cap" ]; then
  echo "NivasGo runner: ${used} GB is over the ${cap} GB cap; pruning Docker and the download caches"
  prune_docker
  sudo rm -rf /work/_cache/* /work/_tool/*
  used=$(runner_used_gb)
  if [ "$used" -gt "$cap" ]; then
    echo "::error::NivasGo runner stopped this job: it still uses ${used} GB after pruning (cap ${cap} GB). See docs/runbooks/ci-runner.md."
    exit 1
  fi
fi
echo "NivasGo runner: drive ${free} GB free (minimum ${min}); runner uses ${used} GB of ${cap} GB"
