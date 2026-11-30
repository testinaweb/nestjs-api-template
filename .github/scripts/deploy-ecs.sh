#!/usr/bin/env bash
# Rolls each ECS service onto a new image: copies its current task definition with the
# image swapped (render-task-definition.jq), registers it as a new revision, points the
# service at it, then waits until every service is stable ON THE NEW REVISION. An ECS
# deployment circuit breaker that rolls back makes the service stable on the old
# revision, which this treats as a failure instead of a silent success.
#
# Usage: deploy-ecs.sh <cluster> <image> <service>...
set -euo pipefail

cluster="$1"
image="$2"
shift 2
repo="${image%:*}"
script_dir="$(cd "$(dirname "$0")" && pwd)"
workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT

declare -a deployed=()
declare -A revision_of=()

for service in "$@"; do
  read -r status current_td < <(aws ecs describe-services \
    --cluster "$cluster" --services "$service" \
    --query 'services[0].[status, taskDefinition]' --output text)

  if [[ "$status" != "ACTIVE" ]]; then
    echo "::notice::Skipping $service: not an active service in $cluster (status: $status)"
    continue
  fi

  aws ecs describe-task-definition --task-definition "$current_td" \
    --query taskDefinition > "$workdir/current.json"
  jq --arg repo "$repo" --arg image "$image" \
    -f "$script_dir/render-task-definition.jq" "$workdir/current.json" > "$workdir/next.json"

  new_td="$(aws ecs register-task-definition --cli-input-json "file://$workdir/next.json" \
    --query taskDefinition.taskDefinitionArn --output text)"
  aws ecs update-service --cluster "$cluster" --service "$service" \
    --task-definition "$new_td" > /dev/null

  echo "Deploying $service: $current_td -> $new_td"
  deployed+=("$service")
  revision_of["$service"]="$new_td"
done

if [[ ${#deployed[@]} -eq 0 ]]; then
  echo "::warning::No active service to deploy in $cluster"
  exit 0
fi

aws ecs wait services-stable --cluster "$cluster" --services "${deployed[@]}"

failed=0
for service in "${deployed[@]}"; do
  running_td="$(aws ecs describe-services --cluster "$cluster" --services "$service" \
    --query 'services[0].taskDefinition' --output text)"
  if [[ "$running_td" != "${revision_of[$service]}" ]]; then
    echo "::error::$service rolled back to $running_td (deployment of ${revision_of[$service]} failed)"
    failed=1
  else
    echo "$service is stable on $running_td"
  fi
done
exit "$failed"
