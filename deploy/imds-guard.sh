#!/bin/sh
# Keep containers away from the EC2 instance role (ADR 0033). The instance metadata service answers every container
# because the instance's hop limit is 2 (needed by api, worker and backup for their AWS calls). This adds one rule to
# Docker's DOCKER-USER chain, which every container-to-outside packet passes through:
#   drop anything sent to 169.254.169.254 whose source is NOT in the "aws" network (172.31.250.0/24).
# Only api, worker, backup and the QA-only seed are on that network. Traffic of the host itself (OUTPUT chain) is not affected.
# Idempotent. Installed by deploy.sh as /usr/local/sbin/nivasgo-imds-guard and run by nivasgo-imds-guard.service
# (After + PartOf docker.service, so it comes back after a reboot and after "systemctl restart docker").
set -eu
AWS_SUBNET=${NIVASGO_AWS_SUBNET:-172.31.250.0/24}
IPT=${IPTABLES:-iptables}
$IPT -N DOCKER-USER 2>/dev/null || true
if ! $IPT -C DOCKER-USER -d 169.254.169.254/32 ! -s "$AWS_SUBNET" -j DROP 2>/dev/null; then
  $IPT -I DOCKER-USER 1 -d 169.254.169.254/32 ! -s "$AWS_SUBNET" -j DROP
fi
