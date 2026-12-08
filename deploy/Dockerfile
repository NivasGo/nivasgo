# nivasgo/deploy: the deploy/ folder as an image (ECR repo nivasgo/deploy, tag = commit SHA). The box pulls it to get
# the scripts and compose files of the release it deploys, so no git checkout is needed on the server
# (`nivasgo-deploy <sha>` extracts /deploy to /opt/nivasgo/releases/<sha>). Build from the repo root:
#   docker buildx build --platform linux/arm64 -f deploy/Dockerfile -t nivasgo/deploy:<sha> deploy
FROM busybox:1.37
COPY . /deploy
