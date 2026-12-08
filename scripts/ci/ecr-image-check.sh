#!/bin/bash
# Checks that every NivasGo image of one commit exists in ECR (nivasgo/api, web, admin, deploy; tag = full SHA).
#   scripts/ci/ecr-image-check.sh <full commit sha>
set -euo pipefail
sha=${1:?full commit sha}
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::not a full commit sha: $sha"; exit 2; }
missing=0
for repo in nivasgo/api nivasgo/web nivasgo/admin nivasgo/deploy; do
  if aws ecr describe-images --repository-name "$repo" --image-ids "imageTag=$sha" >/dev/null 2>&1; then
    echo "found $repo:$sha"
  else
    echo "::error::$repo:$sha is not in ECR (only commits built by deploy-qa on main have images)"
    missing=1
  fi
done
exit "$missing"
