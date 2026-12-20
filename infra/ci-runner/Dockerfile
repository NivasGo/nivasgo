# NivasGo's self-hosted GitHub Actions runner (docs/runbooks/ci-runner.md). Runs on Srini's PC next to a private
# Docker daemon (docker:dind), so CI's images, containers and caches never mix with the PC's own Docker.
# Tools the workflows expect from GitHub's ubuntu runners: git, curl, jq, sudo (apt-get in jobs), Docker CLI with
# compose + buildx, gh, the AWS CLI, Python 3. Node, uv and Terraform come from their setup actions (tool cache).
FROM ubuntu:24.04

ARG RUNNER_VERSION=2.339.1
ARG RUNNER_SHA256=54f810059f43463d2caf9d57fec2fc04fab8f57fd207c6d77be57ff7f07ba11f
ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update -qq \
  && apt-get install -y -qq --no-install-recommends ca-certificates curl git jq sudo unzip zip xz-utils gnupg \
     openssl python3 python3-venv python3-pip lsb-release procps rsync tzdata shellcheck \
     libicu74 libkrb5-3 zlib1g liblttng-ust1t64 libssl3t64 \
  && install -m 0755 -d /etc/apt/keyrings \
  && curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc \
  && echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable" \
     > /etc/apt/sources.list.d/docker.list \
  && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/gh.gpg \
  && echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/gh.gpg] https://cli.github.com/packages stable main" \
     > /etc/apt/sources.list.d/gh.list \
  && apt-get update -qq \
  && apt-get install -y -qq --no-install-recommends docker-ce-cli docker-buildx-plugin docker-compose-plugin gh \
  && curl -fsSL https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip -o /tmp/aws.zip \
  && unzip -q /tmp/aws.zip -d /tmp && /tmp/aws/install && rm -rf /tmp/aws /tmp/aws.zip \
  && rm -rf /var/lib/apt/lists/*

# The runner, as user "runner" (uid 1001) with passwordless sudo like GitHub's runners.
RUN useradd -m -u 1001 -s /bin/bash runner && echo "runner ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/runner \
  && mkdir -p /actions-runner && cd /actions-runner \
  && curl -fsSL -o runner.tgz \
     "https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/actions-runner-linux-x64-${RUNNER_VERSION}.tar.gz" \
  && echo "${RUNNER_SHA256}  runner.tgz" | sha256sum -c - && tar xzf runner.tgz && rm runner.tgz \
  && chown -R runner:runner /actions-runner

COPY --chmod=0755 entrypoint.sh /usr/local/bin/entrypoint.sh
COPY --chmod=0755 hooks/ /usr/local/lib/ci-runner/
USER runner
WORKDIR /actions-runner
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
