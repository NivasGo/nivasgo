#!/bin/bash
# First boot of a QA or PROD box (Ubuntu 24.04, arm64), run once by cloud-init as root: `bootstrap.sh <qa|prod>`
# (infra/terraform user_data writes /etc/nivasgo/instance.env first). Idempotent: safe to run again.
# Installs Docker + the Compose plugin, AWS CLI v2, the CloudWatch agent (CPU, memory, disk, CPU credits via the
# SSM config parameter), unattended security upgrades, a 2 GB swap file and /usr/local/bin/nivasgo-deploy.
# Needs only the instance role: no keys. Kept small: it travels inside user_data (16 KB limit, gzipped).
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
env_name=${1:?qa or prod}
# shellcheck source=/dev/null
[ -f /etc/nivasgo/instance.env ] && { set -a; . /etc/nivasgo/instance.env; set +a; }
arch=$(uname -m) # aarch64 | x86_64
step() { echo "[bootstrap $(date -u +%H:%M:%S)] $*"; }

step "packages"
apt-get update -qq
apt-get install -y -qq docker.io docker-compose-v2 jq curl unzip ca-certificates unattended-upgrades
install -d -m 0755 /opt/nivasgo /opt/nivasgo/releases
echo 'APT::Periodic::Update-Package-Lists "1"; APT::Periodic::Unattended-Upgrade "1";' > /etc/apt/apt.conf.d/20auto-upgrades
cat > /etc/docker/daemon.json <<'JSON'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }
JSON
install -d /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=200M\n' >/etc/systemd/journald.conf.d/nivasgo.conf
systemctl restart systemd-journald
systemctl enable --now docker
systemctl restart docker

if ! command -v aws >/dev/null; then
  step "AWS CLI v2"
  tmp=$(mktemp -d)
  curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-${arch}.zip" -o "$tmp/awscli.zip"
  unzip -q "$tmp/awscli.zip" -d "$tmp" && "$tmp/aws/install" >/dev/null
  rm -rf "$tmp"
fi

if [ ! -f /swapfile ]; then
  step "2 GB swap (a safety net only: the compose memory limits fit in 80 % of RAM without it)"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if ! command -v amazon-cloudwatch-agent-ctl >/dev/null && [ ! -x /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl ]; then
  step "CloudWatch agent"
  deb_arch=arm64; [ "$arch" = x86_64 ] && deb_arch=amd64
  curl -fsSL "https://amazoncloudwatch-agent.s3.amazonaws.com/ubuntu/${deb_arch}/latest/amazon-cloudwatch-agent.deb" -o /tmp/cw.deb
  dpkg -i /tmp/cw.deb >/dev/null && rm -f /tmp/cw.deb
fi
# The agent's configuration is an SSM parameter (Terraform); it reports CPU, memory, disk and CPU credits.
/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 \
  -c "ssm:${NIVASGO_CLOUDWATCH_AGENT_CONFIG:-AmazonCloudWatch-nivasgo-$env_name}" -s >/dev/null

step "nivasgo-deploy"
cat > /usr/local/bin/nivasgo-deploy <<'DEPLOY'
#!/bin/bash
# nivasgo-deploy <sha>: pull the nivasgo/deploy image of that release, unpack it to /opt/nivasgo/releases/<sha> and
# run its deploy.sh (fetch-env, pull, migrate, up, health, auto-rollback). Rollback = run it with an older sha.
set -euo pipefail
sha=${1:?release sha (the full commit SHA)}
[[ "$sha" =~ ^[0-9a-f]{7,64}$ ]] || { echo "not a commit sha: $sha"; exit 2; }
# shellcheck source=/dev/null
set -a; . /etc/nivasgo/instance.env; set +a
dir=/opt/nivasgo/releases/$sha
exec 9>/opt/nivasgo/deploy.lock; flock -n 9 || { echo "another deploy is running"; exit 1; }
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$NIVASGO_ECR_REGISTRY" >/dev/null
image="$NIVASGO_ECR_REGISTRY/nivasgo/deploy:$sha"
docker pull -q "$image" >/dev/null
rm -rf "$dir.tmp" && mkdir -p "$dir.tmp"
cid=$(docker create "$image" true)
docker cp "$cid:/deploy/." "$dir.tmp/"
docker rm "$cid" >/dev/null
rm -rf "$dir" && mv "$dir.tmp" "$dir"
chmod 0700 "$dir"/*.sh "$dir"/backup/*.sh
exec "$dir/deploy.sh" "$sha"
DEPLOY
chmod 0755 /usr/local/bin/nivasgo-deploy
step "instance-metadata guard (systemd)"
# deploy.sh installs /usr/local/sbin/nivasgo-imds-guard (deploy/imds-guard.sh) from each release; this unit runs it after
# docker.service starts and again whenever Docker restarts (PartOf), so the DOCKER-USER rule survives reboots.
cat > /etc/systemd/system/nivasgo-imds-guard.service <<'UNIT'
[Unit]
Description=Block container access to the EC2 instance metadata service, except the aws network (ADR 0033)
After=docker.service
Requires=docker.service
PartOf=docker.service
ConditionPathExists=/usr/local/sbin/nivasgo-imds-guard

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/nivasgo-imds-guard

[Install]
WantedBy=multi-user.target docker.service
UNIT
systemctl daemon-reload
systemctl enable nivasgo-imds-guard.service >/dev/null

step "done: deploy with nivasgo-deploy <sha>"
