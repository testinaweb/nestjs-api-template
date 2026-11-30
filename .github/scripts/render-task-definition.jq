# Turns `aws ecs describe-task-definition --query taskDefinition` output into input for
# `aws ecs register-task-definition --cli-input-json`, pointing every container that
# runs an image from $repo at $image. Sidecars from other repositories keep their image.
#
#   jq --arg repo "$ECR_REPOSITORY" --arg image "$ECR_REPOSITORY:$TAG" -f render-task-definition.jq
def from_repo: startswith($repo + ":") or startswith($repo + "@");

if ([.containerDefinitions[] | select(.image | from_repo)] | length) == 0 then
  error("no container in task definition \(.family) runs an image from \($repo)")
else
  .containerDefinitions |= map(if .image | from_repo then .image = $image else . end)
  # Read-only fields that describe-task-definition returns but register rejects.
  | del(
      .taskDefinitionArn, .revision, .status, .requiresAttributes,
      .compatibilities, .registeredAt, .registeredBy, .deregisteredAt
    )
end
