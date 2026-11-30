# nestjs-api-template

A reusable NestJS API boilerplate for server-to-server backends: Postgres + TypeORM,
Valkey, structured logging, security defaults, JWT/JWKS auth, Swagger docs, tests, and
CI/CD wired up out of the box. Fork or clone it, run the renaming checklist below, and
start building.

Agent-facing conventions live in [`AGENTS.md`](AGENTS.md) (Claude Code reads it via the
`CLAUDE.md` symlink) — including the strict `services/`/`tasks/`/`src/` folder
convention every new service or cronjob must follow.

## Stack

- Node 26 (LTS), TypeScript 6, NestJS 12 (monorepo mode, CommonJS output)
- PostgreSQL 18 (`pgvector/pgvector:0.8.2-pg18` image) + TypeORM 1.x (`synchronize: false`, migrations only)
- Valkey 9 (Redis-compatible) via ioredis 6, for caching and BullMQ queues, with an
  example worker service (see [Workers & queues](#workers--queues-bullmq))
- Auth: JWT bearer guard verified against a remote JWKS endpoint — works with AWS
  Cognito, Auth0, or any OIDC-ish issuer
- Swagger/OpenAPI docs at `/docs`
- Jest (unit + e2e), Docker + docker compose, GitHub Actions CI + CD — both on ARM64
  runners, so the built image is arm64 (see [CI / CD](#ci--cd))

## Quickstart

Node version is pinned two ways, kept in sync — [Volta](https://volta.sh) via the
`volta` field in `package.json` (auto-switches to the right `node`/`npm` when you `cd`
into the repo, no separate command) and `.nvmrc` for `nvm`. Use whichever you already
have installed; re-pin both (`volta pin node@<version> npm@<version>` + update
`.nvmrc`) together if the version ever changes.

```bash
cp .env.example .env
docker compose up -d        # Postgres + Valkey
npm install
npm run db-migrate          # applies database/migrations
npm run start:dev
```

Then:

- `GET http://localhost:3000/` — app name, status, and the deployed commit SHA
- `GET http://localhost:3000/health` — liveness
- `GET http://localhost:3000/ready` — readiness (checks DB + Valkey, 503 if degraded)
- `http://localhost:3000/docs` — Swagger UI
- `http://localhost:3000/tasks` — example CRUD resource

## Project layout

```
src/                        # shared code, imported via the #src/* subpath
  auth/                     # JwtAuthGuard + @CurrentUser()
  common/                   # exception filter, request-id middleware, pagination/
  config/                   # env parsing (POSTGRES_CONFIG, AUTH_CONFIG, ...)
  database/                 # TypeORM module, SnakeNamingStrategy
  entities/                 # ALL TypeORM entities (centralized)
  health/                   # /health + /ready, heartbeat/ (worker liveness)
  logger/                   # CustomLogger
  queue/                    # BullMQ helpers + QueueWorker base class
  task-events/              # example queue (constants + producer) — see below
  valkey/                   # ioredis client
services/                   # one folder per long-running app (services/*, via #services/*)
  api/src/                  #   the HTTP API: main.ts, bootstrap.ts, app.module.ts
    tasks/                  #   example CRUD resource — see below
  worker/src/               #   example BullMQ worker (no HTTP server)
tasks/                      # one folder per short-lived script/cronjob
  db-migration/             #   forward-only migration runner, run before boot
  healthcheck/              #   container health check for workers (heartbeat file)
database/
  bootstrap/                # fresh-DB SQL (extensions, generate_ulid()) — not a migration
  migrations/                # forward-only migrations, applied by tasks/db-migration
test/                        # e2e specs (jest-e2e.json)
.github/workflows/ci.yml     # every PR (and before every deploy): lint, tsc, build, unit + e2e
.github/workflows/cd.yml     # push to develop/main: CI → image to ECR → ECS rollout
.github/scripts/             # deploy-ecs.sh + render-task-definition.jq, used by cd.yml
```

**Adding a new service or cronjob**: always mirror `services/api` (for a new
long-running service) or `tasks/db-migration` (for a new short-lived task) — same file
shape, register it in `nest-cli.json`, add it to the `build` script. This is a strict
convention documented in full in `AGENTS.md` so both humans and coding agents keep the
codebase consistent as it grows. Anything shared by more than one service/task belongs
in `src/`, never duplicated.

Conventions (PKs, naming, layering, migrations) are documented in `AGENTS.md` — read
that before adding a feature.

## Auth

`JwtAuthGuard` (`src/auth/jwt-auth.guard.ts`) verifies `Authorization: Bearer <token>`
against a JWKS endpoint using [`jose`](https://github.com/panva/jose). It's unused
until you set `AUTH_CONFIG` — with no config it fails closed (every route it protects
returns 401). Protect a route with:

```ts
@UseGuards(JwtAuthGuard)
@Get('me')
me(@CurrentUser() user: JWTPayload) { ... }
```

`AUTH_CONFIG` is a JSON env var: `{"jwksUri": "...", "issuer": "...", "audience": "..."}`.

**AWS Cognito** (the default for future projects): point `jwksUri` at
`https://cognito-idp.<region>.amazonaws.com/<user-pool-id>/.well-known/jwks.json`,
`issuer` at `https://cognito-idp.<region>.amazonaws.com/<user-pool-id>`, and
`audience` at the app client ID. No code changes needed — Cognito issues standard
RS256 JWTs with a hosted JWKS. See `.env.example` for both a generic and a Cognito
example.

## The `tasks` example resource

`services/api/src/tasks/` + `src/entities/task.entity.ts` is a full example of the
Controller → Service → Repository layering with DTOs, class-validator, Swagger
decorators, guarded mutations, a paginated list (`GET /tasks?page=&pageSize=`), and a
background job: `create()` publishes `task-created` to the `task-events` queue, which
`services/worker` consumes. It exists to be copied for your first real resource —
then deleted, along with `src/task-events/`, `services/worker/src/task-events.worker.ts`,
its migration (`database/migrations/20260816120000-create-tasks.sql`) and specs, once
you don't need it anymore.

### Pagination

Every list endpoint takes `?page=1&pageSize=20` (`pageSize` max 100) via
`PaginationQueryDto` and answers `{ items, total, page, pageSize, totalPages }`
(`Page<T>`), both in `src/common/pagination/`:

```ts
@Get()
findAll(@Query() query: PaginationQueryDto) { ... }

const [items, total] = await repo.findAndCount({
  order: { createdAt: 'DESC', id: 'DESC' }, // always end on a unique column
  skip: query.skip,
  take: query.take,
});
return toPage(items, total, query);
```

Extend `PaginationQueryDto` to add filters. Always order by a unique column last, or
rows with equal sort keys can repeat or vanish between pages.

## Config & secrets

Every config group (`POSTGRES_CONFIG`, `VALKEY_CONFIG`, `AUTH_CONFIG`, and any new one
you add) resolves the same way, via `src/config/secret-config.ts`:

1. **Env var first** — if set, it's used as-is (a JSON blob, same shape either way).
2. **AWS SSM Parameter Store fallback** — if unset _and_ `NODE_ENV` is `staging` or
   `production`, the value is fetched from Parameter Store at `/${NODE_ENV}/<group>`
   (e.g. `/production/postgres`) — a single SecureString holding the same JSON shape
   as the env var, decrypted on read.
3. **Anywhere else** (local dev, CI, `NODE_ENV=test`) — Parameter Store is never
   touched. A missing required group throws at boot; an optional one (`AUTH_CONFIG`)
   is simply unset.

This means you can deploy without putting secrets in the environment at all — leave
`POSTGRES_CONFIG`/etc. unset in the ECS task definition and provision
`/staging/postgres`, `/production/postgres`, `/staging/valkey`, `/production/auth`,
etc. in Parameter Store instead. Both the API (`requireSecretConfig`/
`optionalSecretConfig`) and `tasks/db-migration/db-config.ts` (a self-contained copy,
since that task doesn't import `#src/*`) implement this identically — see `AGENTS.md`
for the full rule any new secret must follow.

**Deploy-time IAM**: whatever runtime role runs the container (e.g. an ECS task role —
distinct from the GitHub Actions CD role, which only needs ECR push) needs
`ssm:GetParameter` on the parameters it reads, plus `kms:Decrypt` if they're
SecureString with a customer-managed KMS key.

**Postgres SSL**: `POSTGRES_CONFIG`'s `ssl` field must be `false` for local/docker
Postgres and `true` against AWS RDS — RDS requires TLS, but its certificate chain isn't
in Node's default trust store, so the app maps `ssl:true` to
`{ rejectUnauthorized: false }` (same place in both implementations above).

**Read replica**: `POSTGRES_CONFIG`'s optional `readonlyHost` field points the API at a
read replica — `src/database/database.module.ts`'s `buildTypeOrmOptions` wires it into
TypeORM's `replication` option, which routes plain SELECTs to that host and everything
else (writes, transactions) to `host`, automatically, with no query-level changes
needed anywhere else. Empty/unset `readonlyHost` falls back to `host`, so this is a
no-op — reads and writes hit the same instance — until you actually provision a
replica; just set `readonlyHost` (env var or Parameter Store, same as every other
field) once one exists. The migration runner (`tasks/db-migration`) always connects to
`host` only and ignores `readonlyHost` — schema changes must go to the writer.

## Logging

`CustomLogger` (`src/logger/custom-logger.service.ts`) is the app-wide logger. Two
things worth knowing:

- **Every log line is tagged with the request that triggered it** — `requestIdMiddleware`
  stores the `x-request-id` in an `AsyncLocalStorage` (`src/common/request-context.ts`)
  that any code downstream of it (controllers, services, TypeORM queries) can read via
  `getRequestId()`, and `CustomLogger` includes it automatically. Grep a request's id
  across every line it touched, in either output mode below.
- **`LOG_JSON_FORMAT=true`** switches from colored text to one JSON object per line
  (`{timestamp, level, pid, context, requestId, message}`) — turn it on wherever logs
  get shipped to an aggregator (CloudWatch Logs Insights, etc.); leave it off for
  readable local dev output. Default is off.
- **`GET`/`POST /log-level`** changes the active levels at runtime without a redeploy
  (optional `TTL` in seconds, max 1 day, after which it reverts to `nextLogLevel`). It
  is protected by `JwtAuthGuard`, so it returns 401 until `AUTH_CONFIG` is set and a
  valid bearer token is sent. The level lives in process memory — with several
  replicas, each one must be switched separately.

## Health checks

`HealthController` (`src/health/`) hand-rolls `/health` (liveness) and `/ready`
(readiness) rather than using
[`@nestjs/terminus`](https://docs.nestjs.com/recipes/terminus), Nest's official health
module. `/ready` probes the Postgres writer, the Postgres reader (`readonlyHost`, via a
`slave` query runner — the pool every repository SELECT uses) and Valkey in parallel,
each racing a hard 1s per-check deadline (`CHECK_TIMEOUT_MS`): a dependency that
rejects **or** hangs is reported `down`, so one stuck dependency can never hang the
endpoint — `/ready` always answers in ~1s. It returns
`{ status, checks: { database, databaseReader, valkey } }` with a per-dependency
`up`/`down` breakdown, `200` when all are up and `503` ("degraded") otherwise. A dead
read replica therefore shows up here instead of as failing reads. The
breakdown is returned as a normal body (via `@Res({ passthrough: true })`), not a
thrown exception, so the global `AllExceptionsFilter` can't flatten away `checks`.

That hand-rolled approach is a deliberate call for now: Terminus's main value is
`HealthIndicator` building blocks (`TypeOrmHealthIndicator`, disk/memory checks, HTTP
ping) once you're checking several dependencies — for 2 checks, hand-rolling is
simpler and has no extra dependency. **Revisit this once health checks grow** (a third
datastore, an external API dependency, disk/memory thresholds) — that's the point
where Terminus's indicators start paying for themselves over more hand-written
try/catch blocks.

**Workers have no HTTP server**, so their liveness is a heartbeat file instead — see
[Workers & queues](#workers--queues-bullmq).

## Workers & queues (BullMQ)

Background work goes through BullMQ queues on Valkey. Every queue reuses the same
pieces from `src/queue/` (the engagen/leadmap pattern), so a new queue is a few lines:

- **`bullmq.ts`** — `producerConnection()` (API side: `enableOfflineQueue: false`, so
  a Valkey outage fails an enqueue fast instead of hanging the request),
  `workerConnection()` (`maxRetriesPerRequest: null`, required by BullMQ workers),
  `jobOptions()` (exponential backoff, completed jobs dropped, failed jobs kept for N
  seconds) and `withTimeout()` (bounds every enqueue).
- **`queue-worker.ts`** — `QueueWorker<TData, TResult>`, the base class of every
  consumer: extend it, `super(config, { queue, concurrency, jobTimeoutMs })`, implement
  `process(job)`. It owns the `Worker` lifecycle (graceful close on shutdown),
  retry-vs-final failure (`onGaveUp()` runs once, after the last attempt), a per-job
  **watchdog** (a job past `jobTimeoutMs` exits the process so ECS restarts the task and
  BullMQ hands the job out again) and `problem()` for the heartbeat.

The example queue `task-events` shows the full shape:

| Piece | Where | Notes |
| --- | --- | --- |
| Queue name, job payload, retry policy | `src/task-events/task-events.constants.ts` | Shared by producer and consumer, so it lives in `src/` |
| Producer | `src/task-events/task-events.queue.ts` | Job id = task id (idempotent); never throws — the DB write already committed |
| Consumer | `services/worker/src/task-events.worker.ts` | Loads current state from the DB; must be safe to run twice |
| Worker service | `services/worker/src/{main,worker.module}.ts` | Nest application context, no HTTP |

Jobs carry ids only, never state or PII: the consumer reads the current row, so a job
is never stale. Throw from `process()` to retry; throw BullMQ's `UnrecoverableError`
to fail at once.

**Liveness (heartbeat).** `HeartbeatService` (`src/health/heartbeat/`, registered with
`heartbeatProviders(MyWorker, ...)`) writes a timestamp to `HEARTBEAT_PATH` (default
`/tmp/heartbeat`) every `HEARTBEAT_INTERVAL_MS` (15s), **only while every worker's
`problem()` is null** (running, Valkey connection `ready`). `tasks/healthcheck` is a
separate tiny `node` process that exits 1 when the file is older than
`HEARTBEAT_STALE_MS` (60s) or missing. Because it runs out of process, it also catches
a hung event loop, which no in-process probe can report. Wire it as the container
health check:

```json
"healthCheck": {
  "command": ["CMD", "node", "dist/tasks/healthcheck/main"],
  "interval": 30, "timeout": 10, "startPeriod": 30, "retries": 3
}
```

(ECS ignores a Dockerfile `HEALTHCHECK`, and the image is shared with the API, so the
check belongs in the worker's task definition — `docker-compose.yml` does the same for
the local `worker` service.)

**Running it.** One image, two commands: the API uses the default `CMD`; the worker
overrides it with `node dist/services/worker/src/main` (ECS `command`). Locally:
`npm run start:worker:dev`, or `docker compose --profile app up` for both.

**Compatibility.** Verified with BullMQ 6 + ioredis 6 against Valkey 9.2 and 8.1, on
both RESP2 and RESP3 (ioredis 6's default): plain, retried, delayed, scheduled
(`upsertJobScheduler`) and flow jobs all pass. On AWS, BullMQ needs
`maxmemory-policy noeviction` (custom parameter group), so use a **provisioned**
ElastiCache for Valkey cluster — serverless doesn't allow it. Keep the local
`valkey/valkey` image on the same major as your ElastiCache engine version.

## Testing

```bash
npm test          # unit specs (mocked repositories/deps, no DB needed)
npm run test:e2e  # e2e specs (needs docker compose up -d + npm run db-migrate)
```

The e2e specs run against a live Postgres/Valkey:

- `health.e2e-spec.ts`: `/`, `/health`, `/ready`, request-id header.
- `tasks.e2e-spec.ts`: public reads and pagination; mutations fail closed without a
  valid token.
- `tasks-crud.e2e-spec.ts`: full create → read → update → soft-delete round trip and
  DTO validation, with `JwtAuthGuard` overridden (`overrideGuard`) — the real JWKS
  verification is covered by the spec above.
- `bootstrap.e2e-spec.ts`: helmet headers, gzip compression, and OpenAPI generation
  from `configureApp()` — the cross-cutting setup most likely to drift on upgrades.
- `log-level.e2e-spec.ts`: `/log-level` fails closed and validates its input.
- `worker.e2e-spec.ts`: API + worker together — creating a task queues a job the
  worker consumes, and the heartbeat is written while healthy and removed on shutdown.
- `typeorm-cache.e2e-spec.ts`: TypeORM's Redis query cache on our ioredis major
  (not an `AppModule` boot; talks to Postgres and Valkey directly).

**Why the test scripts run `node --experimental-vm-modules …jest.js`:** since
NestJS 12 the `@nestjs/*` packages are ESM-only. The app itself still compiles to
CommonJS and loads them through Node's native `require(esm)`, but Jest only enables
its equivalent when Node exposes `vm.SourceTextModule`, which needs that flag. Always
run tests through `npm test` / `npm run test:e2e`, not a bare `npx jest`.

## CI / CD

- **`.github/workflows/ci.yml`** — every PR, and reused by CD before every deploy
  (`workflow_call`): `lint` → `type-check` → `build` → unit `test` → bootstrap SQL →
  `db-migrate` → `test:e2e`, against real Postgres + Valkey service containers.
- **`.github/workflows/cd.yml`** — every push to `develop` (→ `staging`) or `main`
  (→ `production`):
  1. runs CI — nothing reaches an environment untested;
  2. assumes the deploy role via GitHub OIDC (no AWS keys anywhere);
  3. reads the deploy config from SSM `/${ENVIRONMENT}/deploy`;
  4. builds the image with `--build-arg GIT_SHA` (surfaced by `GET /`) and
     `--build-arg ENVIRONMENT` (baked in as `NODE_ENV=staging|production`, which turns
     on the Parameter Store fallback; an orchestrator-provided `NODE_ENV` still wins),
     and pushes `:<repo>-<env>-<timestamp>` plus `:<repo>-<env>-latest`;
  5. rolls every listed ECS service onto the immutable timestamp tag
     (`.github/scripts/deploy-ecs.sh`): copies each service's current task definition
     with the image swapped (only containers from this ECR repository; sidecars keep
     theirs), registers a new revision, updates the service, waits for
     `services-stable`, and **fails if a service ended up on any other revision** —
     with the ECS deployment circuit breaker on, a failed rollout rolls back and is
     reported as a failure instead of a silent success. Inactive services are skipped
     with a notice, so you can list a service before it exists.

**Nothing secret, and almost nothing else, is stored in GitHub.** Per GitHub
Environment (`staging`, `production`), two plain *variables* — not secrets — are
needed because they're required before AWS can be reached: `AWS_ROLE_ARN` and
`AWS_REGION`. Everything else is one SSM parameter per environment, same JSON-blob
convention as the app's config:

```bash
aws ssm put-parameter --name /staging/deploy --type String --value '{
  "ecrRepository": "123456789012.dkr.ecr.eu-west-1.amazonaws.com/my-api",
  "cluster": "StagingCluster",
  "services": ["my-api-service", "my-api-worker-service"]
}'
```

Omit `services` (or leave it empty) to only build and push the image.

**Migrations** still run when the API container starts (Dockerfile `CMD`:
`db-migration && api`), so they must be **expand-only** — the old code keeps running
during a rollout (add columns/tables; drop only in a later release once nothing uses
them). The worker overrides `CMD` and never migrates. *Possible improvement:* run
`tasks/db-migration` once per deploy as a one-off ECS task (`aws ecs run-task` with the
new image, before `deploy-ecs.sh`), so N API replicas don't each attempt it and a
failed migration blocks the rollout. It needs the task's subnets/security groups,
which would go in `/${ENVIRONMENT}/deploy` too.

**Both workflows run on `ubuntu-24.04-arm` (ARM64) GitHub-hosted runners.** This means
the CD-built Docker image is a native **arm64** image — `docker build` isn't
cross-compiling, it's compiling for the runner's own architecture, and `node:26-alpine`
resolves to its arm64 variant automatically. Whatever runs this image (ECS task
definition, EC2 instance, Fargate service, App Runner, etc.) **must be configured for
ARM64/Graviton**, or the container will fail to start with an `exec format error`. If
you need an x86_64 image instead, either change `runs-on` to `ubuntu-latest` in both
workflows, or build multi-arch with `docker buildx build --platform linux/amd64,linux/arm64`.

**CD prerequisites** (once per project; not needed for CI or local work):

- An ECR repository, an ECS cluster and its services (API + worker), each service with
  the **deployment circuit breaker with rollback** enabled.
- The `/${ENVIRONMENT}/deploy` parameter above, and `AWS_ROLE_ARN` + `AWS_REGION` as
  variables of the matching GitHub Environment.
- A deploy role trusting GitHub's OIDC provider (`token.actions.githubusercontent.com`,
  audience `sts.amazonaws.com`) **only for this repo and environment** — subject
  `repo:<owner>/<repo>:environment:<staging|production>`. Since the workflow only sets
  `environment: production` on `main`, nothing else can assume the production role,
  even on GitHub's free plan without branch protection. It needs:
  - `ssm:GetParameter` on `parameter/<env>/deploy` (+ `kms:Decrypt` via SSM if it's a
    SecureString);
  - ECR push: `ecr:GetAuthorizationToken` (`*`), and `ecr:BatchCheckLayerAvailability`,
    `ecr:InitiateLayerUpload`, `ecr:UploadLayerPart`, `ecr:CompleteLayerUpload`,
    `ecr:PutImage`, `ecr:BatchGetImage` on the repository;
  - ECS: `ecs:DescribeServices`, `ecs:UpdateService` on the services,
    `ecs:DescribeTaskDefinition`, `ecs:RegisterTaskDefinition` (`*`);
  - `iam:PassRole` on the services' task and execution roles (condition
    `iam:PassedToService: ecs-tasks.amazonaws.com`).

`.github/dependabot.yml` opens weekly PRs for npm, GitHub Actions, and Docker base
image updates (`@nestjs/*` and `@types/*` grouped into single PRs to cut down on
noise) — CI runs against every one before you merge.

## AWS SSM Parameter Store Configuration

When deploying to ECS (or any staging/production environment), the app loads secrets
from AWS SSM Parameter Store instead of environment variables. Provision these
SecureStrings once per environment:

### Required parameters

For each `NODE_ENV` (`staging` or `production`), create these parameters:

#### `/{environment}/postgres` (required)

PostgreSQL connection config — used by both the API and `tasks/db-migration`.

```json
{
  "host": "your-postgres-host",
  "port": 5432,
  "username": "username",
  "password": "password",
  "database": "database_name",
  "ssl": true
}
```

- `ssl: true` for AWS RDS; `ssl: false` for local/docker Postgres
- RDS requires TLS; the app maps `ssl:true` to `{ rejectUnauthorized: false }`

#### `/{environment}/valkey` (required)

Valkey (Redis-compatible) connection config. Set `"tls": true` for an ElastiCache for
Valkey cluster with in-transit encryption (every serverless cache, and any provisioned
cluster created with transit encryption); omit it or use `false` for a plaintext
local/docker Valkey.

```json
{
  "host": "your-valkey-host",
  "port": 6379,
  "tls": true
}
```

#### `/{environment}/auth` (optional)

JWT issuer config — required only if you want to protect routes with `@UseGuards(JwtAuthGuard)`. The config is a generic JWKS endpoint, so it works with AWS Cognito, Auth0, or any OIDC-compatible issuer.

```json
{
  "jwksUri": "https://your-issuer/.well-known/jwks.json",
  "issuer": "https://your-issuer",
  "audience": "your-app-client-id"
}
```

**For AWS Cognito**: derive the config from your pool details. If you have:

- Pool ID: `eu-west-1_ymIjrqJoS`
- Region: `eu-west-1`
- Client ID: `7snusgqmtifqkvktu0m177cbn3`

The `/{environment}/auth` parameter becomes:

```json
{
  "jwksUri": "https://cognito-idp.eu-west-1.amazonaws.com/eu-west-1_ymIjrqJoS/.well-known/jwks.json",
  "issuer": "https://cognito-idp.eu-west-1.amazonaws.com/eu-west-1_ymIjrqJoS",
  "audience": "7snusgqmtifqkvktu0m177cbn3"
}
```

**Generic pattern** (any Cognito pool):

```
jwksUri: https://cognito-idp.{REGION}.amazonaws.com/{USER_POOL_ID}/.well-known/jwks.json
issuer: https://cognito-idp.{REGION}.amazonaws.com/{USER_POOL_ID}
audience: {CLIENT_ID}
```

### Create parameters in AWS

```bash
aws ssm put-parameter \
  --name "/staging/postgres" \
  --type "SecureString" \
  --value '{...}' \
  --region us-east-1

aws ssm put-parameter \
  --name "/staging/valkey" \
  --type "SecureString" \
  --value '{...}' \
  --region us-east-1

# Optional: auth config
aws ssm put-parameter \
  --name "/staging/auth" \
  --type "SecureString" \
  --value '{...}' \
  --region us-east-1
```

Repeat for `/production/postgres`, `/production/valkey`, `/production/auth` as needed.

### IAM permissions

The ECS task role (or whatever runtime identity runs the container) must have:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["ssm:GetParameter"],
      "Resource": [
        "arn:aws:ssm:*:ACCOUNT-ID:parameter/staging/*",
        "arn:aws:ssm:*:ACCOUNT-ID:parameter/production/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": ["kms:Decrypt"],
      "Resource": ["arn:aws:kms:*:ACCOUNT-ID:key/*"],
      "Condition": {
        "StringEquals": {
          "kms:ViaService": "ssm.*.amazonaws.com"
        }
      }
    }
  ]
}
```

If using the default KMS key (not a customer-managed one), the `kms:Decrypt` statement
may not be needed — test in your environment. If parameters are unencrypted (Type:
`String` instead of `SecureString`), omit the KMS policy entirely.

### How it works

- **Env var first** — if `POSTGRES_CONFIG` is set, it's used as-is
- **Parameter Store fallback** — only consulted when `NODE_ENV` is `staging` or `production`
- **Local dev & CI** — `NODE_ENV` is neither staging nor production; Parameter Store is
  never touched, no AWS access required. Set env vars or use `.env` instead.

For details, see `src/config/secret-config.ts` and `tasks/db-migration/db-config.ts`.

## Using this as a template for a new project

1. `package.json`: rename `name`, reset `version`.
2. `docker-compose.yml` / `.env(.example)`: change the Postgres user/db name if you
   want something more specific than `app`.
3. Set `APP_NAME` in `.env` instead of hunting through code — it's what `GET /`
   returns and what titles the Swagger docs.
4. Delete `services/api/src/tasks/`, `src/entities/task.entity.ts`, and
   `database/migrations/20260816120000-create-tasks.sql` once you've copied the
   pattern for your real resources.
5. Configure `AUTH_CONFIG` for your actual issuer, or delete `src/auth/` if the
   project doesn't need auth.
6. Set up the CD prerequisites above (ECR repo, ECS services, OIDC role,
   `/${ENVIRONMENT}/deploy`, the two Environment variables) once you know the target
   AWS account — or delete `.github/workflows/cd.yml` if this project won't deploy
   from GitHub Actions. Delete `services/worker` (and its `nest-cli.json`/`build`
   entries) if the project has no background work. Confirm your deploy target runs on ARM64/Graviton
   (default here) — switch both workflows off `ubuntu-24.04-arm` first if it doesn't.
7. Update this README and `AGENTS.md`'s "What this is" section to describe the actual
   project.

## Code quality skills

All code in this repo — written by people or agents — follows SOLID, Clean Code and
YAGNI, and every change ships with tests so later changes can't silently regress it.
The concrete rules are in `AGENTS.md` ("How code is written here").

`.claude/skills/` includes a Clean Code pack (`boy-scout` + `clean-comments`/
`clean-functions`/`clean-general`/`clean-names`/`clean-tests`), Jest best practices
(`javascript-typescript-jest`), and PostgreSQL guidance (`postgresql-code-review`,
`postgresql-optimization`) — Claude Code picks these up automatically while writing or
reviewing code in this repo.

## Known issues

- **TypeScript 7 is not adopted yet.** `ts-jest`, `typescript-eslint` and
  `@nestjs/swagger` all declare `typescript < 7` as a peer. Stay on 6.x until their
  peer ranges accept 7 (Dependabot is configured to ignore TS majors until then).
- **`typeorm` ↔ `ioredis` peer override.** `typeorm@1.x` lists `ioredis ^5` as an
  *optional* peer (only used by TypeORM's Redis query-result cache).
  `package.json`'s `overrides.typeorm.ioredis = "$ioredis"` makes it use our ioredis 6.
  The cache is **verified working** on ioredis 6 by `test/typeorm-cache.e2e-spec.ts`
  (write → hit → invalidation against real Valkey). Enable it with TypeORM's
  `cache: { type: 'ioredis', options: { host, port, tls, db: 1 } }` — always on a
  **separate logical DB** (`db: 1`), because `queryResultCache.clear()` runs `FLUSHDB`
  and would wipe BullMQ queues and app keys in DB 0. Drop the override once TypeORM
  widens its peer range.
- **`npm audit`**: production dependencies are clean (`npm audit --omit=dev`). The
  remaining moderate findings are dev-only (`glob`/`minimatch` deep inside Jest's
  coverage tooling) with no upstream fix yet — they never ship in the Docker image.

## Licensing

This template ships under the [MIT License](LICENSE) — reuse it freely. When a
project built from this boilerplate becomes a real product/SaaS that shouldn't be
open source, see [`LICENSE-PROPRIETARY.example.md`](LICENSE-PROPRIETARY.example.md)
for the swap procedure (replace `LICENSE`, update `package.json`'s `license` field).
