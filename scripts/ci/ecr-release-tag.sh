#!/bin/bash
# Adds a release tag (v*) to the images of one commit in ECR, so the keep-last-20 lifecycle rule never expires an
# image PROD runs or may roll back to (infra/terraform/envs/shared: v* images are protected first). Tags are
# immutable: an existing tag is never moved; the same tag on the same image is accepted as done.
#   scripts/ci/ecr-release-tag.sh <full commit sha> <release tag>
set -euo pipefail
sha=${1:?full commit sha}
tag=${2:?release tag}
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::not a full commit sha: $sha"; exit 2; }
[[ "$tag" =~ ^v[0-9A-Za-z._-]{1,127}$ ]] || { echo "::error::not a release tag: $tag"; exit 2; }
for repo in nivasgo/api nivasgo/web nivasgo/admin nivasgo/deploy; do
  manifest=$(aws ecr batch-get-image --repository-name "$repo" --image-ids "imageTag=$sha" \
    --query 'images[0].imageManifest' --output text)
  media_type=$(aws ecr batch-get-image --repository-name "$repo" --image-ids "imageTag=$sha" \
    --query 'images[0].imageManifestMediaType' --output text)
  if [ -z "$manifest" ] || [ "$manifest" = None ]; then
    echo "::error::$repo:$sha is not in ECR"
    exit 1
  fi
  existing=$(aws ecr describe-images --repository-name "$repo" --image-ids "imageTag=$tag" \
    --query 'imageDetails[0].imageDigest' --output text 2>/dev/null || true)
  wanted=$(aws ecr describe-images --repository-name "$repo" --image-ids "imageTag=$sha" \
    --query 'imageDetails[0].imageDigest' --output text)
  if [ -n "$existing" ] && [ "$existing" != None ]; then
    if [ "$existing" = "$wanted" ]; then echo "$repo:$tag already on $sha"; continue; fi
    echo "::error::$repo:$tag already points at another image ($existing)"
    exit 1
  fi
  aws ecr put-image --repository-name "$repo" --image-tag "$tag" --image-manifest "$manifest" \
    --image-manifest-media-type "$media_type" >/dev/null
  echo "tagged $repo:$sha as $tag"
done
