# nivasgo/deploy: the deploy/ folder as an image (ECR repo nivasgo/deploy, tag = commit SHA). The box pulls it to get
# the scripts and compose files of the release it deploys, so no git checkout is needed on the server
# (`nivasgo-deploy <sha>` extracts /deploy to /opt/nivasgo/releases/<sha>). Build from the repo root:
#   docker buildx build --platform linux/arm64 -f deploy/Dockerfile --build-context photos=docs/design/photos \
#     -t nivasgo/deploy:<sha> deploy
# The demo photos (4 MB, already EXIF-free) ride along as /deploy/seed-photos for the QA seed (deploy/compose.qa.yml);
# PROD never runs the seed, and demo photos are blocked there by the app and the database.
FROM busybox:1.37
COPY . /deploy
COPY --from=photos . /deploy/seed-photos
