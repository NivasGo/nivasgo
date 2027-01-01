#!/bin/bash
# Deploys one release to a QA or PROD box from GitHub Actions (docs/adr/0033), with the environment's OIDC role:
#   1. finds the running instance tagged nivasgo:env=<env> (the deploy role may only send commands to that tag)
#   2. runs `/usr/local/bin/nivasgo-deploy <sha>` there with SSM send-command (document AWS-RunShellScript)
#   3. waits for it, prints the tail of its output (deploy.sh prints names and progress only, never secrets)
#   4. smoke check: https://<domain>/api/health answers 200
# Used by deploy-qa.yml, deploy-prod.yml and rollback.yml.
#
#   scripts/ci/ssm-deploy.sh <qa|prod> <full commit sha> <site domain>
set -euo pipefail

env_name=${1:?qa or prod}
sha=${2:?full commit sha}
domain=${3:?site domain}
case "$env_name" in qa | prod) ;; *) echo "::error::unknown environment $env_name"; exit 2 ;; esac
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::not a full commit sha: $sha"; exit 2; }
[[ "$domain" =~ ^[a-z0-9.-]+$ ]] || { echo "::error::not a domain: $domain"; exit 2; }

ids=$(aws ec2 describe-instances \
  --filters "Name=tag:nivasgo:env,Values=$env_name" "Name=tag:nivasgo:role,Values=app" "Name=instance-state-name,Values=running" \
  --query 'Reservations[].Instances[].InstanceId' --output text)
read -r -a instances <<<"$ids"
if [ "${#instances[@]}" -eq 0 ] && [ "$env_name" = qa ]; then
  stopped=$(aws ec2 describe-instances \
    --filters "Name=tag:nivasgo:env,Values=qa" "Name=tag:nivasgo:role,Values=app" "Name=instance-state-name,Values=stopped" \
    --query 'Reservations[].Instances[].InstanceId' --output text)
  if [ -n "$stopped" ]; then
    # Switched off between test rounds (infra.yml qa-stop): the images are in ECR; qa-start, then deploy-qa by hand.
    echo "::notice::QA is switched off (qa-stop): $sha is built and pushed, not deployed. Run infra.yml qa-start, then deploy-qa."
    exit 0
  fi
fi
if [ "${#instances[@]}" -ne 1 ]; then
  echo "::error::expected one running nivasgo-$env_name instance, found ${#instances[@]}"
  exit 1
fi
instance=${instances[0]}
echo "deploying $sha to $env_name ($instance)"

command_id=$(aws ssm send-command \
  --instance-ids "$instance" \
  --document-name AWS-RunShellScript \
  --comment "nivasgo-deploy ${sha:0:12} (${GITHUB_WORKFLOW:-manual} run ${GITHUB_RUN_ID:-0})" \
  --parameters "{\"commands\":[\"/usr/local/bin/nivasgo-deploy $sha\"],\"executionTimeout\":[\"2400\"]}" \
  --timeout-seconds 600 \
  --query 'Command.CommandId' --output text)
echo "SSM command $command_id"

# Poll every 15 s for up to 45 minutes (deploy.sh itself waits up to its own health timeout).
status=Pending
for _ in $(seq 1 180); do
  sleep 15
  status=$(aws ssm get-command-invocation --command-id "$command_id" --instance-id "$instance" \
    --query Status --output text 2>/dev/null || echo Pending)
  case "$status" in Pending | InProgress | Delayed) continue ;; *) break ;; esac
done

echo "::group::nivasgo-deploy output (tail)"
aws ssm get-command-invocation --command-id "$command_id" --instance-id "$instance" \
  --query StandardOutputContent --output text | tail -n 60 || true
aws ssm get-command-invocation --command-id "$command_id" --instance-id "$instance" \
  --query StandardErrorContent --output text | tail -n 30 || true
echo "::endgroup::"

if [ "$status" != Success ]; then
  echo "::error::deploy of $sha to $env_name ended with status $status (deploy.sh rolls back to the previous release on failure)"
  exit 1
fi

echo "smoke: https://$domain/api/health"
for attempt in $(seq 1 10); do
  if curl -fsS --max-time 10 "https://$domain/api/health" >/dev/null; then
    echo "healthy after $attempt attempt(s)"
    exit 0
  fi
  sleep 6
done
echo "::error::https://$domain/api/health did not answer 200"
exit 1
