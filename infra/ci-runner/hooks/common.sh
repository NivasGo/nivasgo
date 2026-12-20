#!/bin/bash
# Shared by the job hooks: sizes and pruning. Sizes in whole GB.

# Docker's images, containers, volumes and build cache in the private daemon, plus the work volume.
runner_used_gb() {
  local docker_b work_b
  docker_b=$(docker system df --format '{{.Size}}' | awk '
    { v=$1; n=v+0; u=v; sub(/^[0-9.]+/, "", u)
      m = (u=="kB"||u=="KB") ? 1e3 : (u=="MB") ? 1e6 : (u=="GB") ? 1e9 : (u=="TB") ? 1e12 : 1
      t += n*m } END { printf "%d", t }')
  work_b=$(sudo du -sb /work 2>/dev/null | cut -f1)
  echo $(( (docker_b + work_b) / 1000000000 ))
}

drive_free_gb() { df -B1G --output=avail /host | tail -1 | tr -d ' '; }

# Everything not in use: containers, images, volumes, networks, build cache.
prune_docker() {
  docker ps -aq | xargs -r docker rm -f >/dev/null 2>&1 || true
  docker system prune -af --volumes >/dev/null 2>&1 || true
  docker builder prune -af >/dev/null 2>&1 || true
}
