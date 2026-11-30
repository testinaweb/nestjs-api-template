# nestjs-api-template — Agent Instructions

## What this is
A reusable NestJS API boilerplate: server-to-server backend scaffold with Postgres,
Valkey, migrations, structured logging, security defaults, JWT/JWKS auth, and an
example CRUD resource showing the intended layering. Fork/clone this per project and
follow the "renaming checklist" in `README.md`.

## Before starting work
If a requirement is ambiguous, involves a design decision only the project owner can
make (architecture, infra/deployment target, a security or privacy tradeoff, a name or
convention not already established here), or conflicts with something already
documented — ask before writing code. Guessing on anything expensive to unwind is not
a shortcut, it's rework. Small, unambiguous fixes don't need a check-in; anything that
reads like "I'll just assume X" does.

## How code is written here (non-negotiable)
Every line of code — new or changed — follows these four rules. They apply to every
service, task, shared module, test and script, not just "big" features.

1. **SOLID**, applied the Nest way:
   - *Single responsibility*: a controller handles HTTP, a service holds the business
     logic, a repository/`DataSource` does persistence, a `QueueWorker` subclass
     consumes one queue. A class or function with two reasons to change gets split.
   - *Open/closed*: extend through new providers, subclasses (`QueueWorker`) or DTOs
     (`extends PaginationQueryDto`), not by adding flags to shared code.
   - *Liskov*: a subclass or alternative implementation must honour the contract of
     what it replaces (same inputs accepted, same guarantees).
   - *Interface segregation*: depend on small, specific interfaces (`HeartbeatCheck`
     has one method); never force a class to implement methods it doesn't need.
   - *Dependency inversion*: depend on abstractions injected through Nest DI
     (constructor injection, injection tokens for interfaces) — never `new` a
     collaborator inside a class, so it can be swapped and mocked in tests.
2. **Clean Code**: intention-revealing names, small functions doing one thing, at
   most 3 parameters (use an options object beyond that), no flag parameters, no
   magic numbers/strings (named constants), no duplication (shared logic goes in
   `src/`), comments explain *why*, never *what*, and no commented-out code. The
   `.claude/skills/` Clean Code pack (`boy-scout`, `clean-*`) is the detailed
   reference — follow it, and leave every file you touch cleaner than you found it.
3. **YAGNI**: build only what the current requirement needs. No speculative
   abstractions, options, config switches, extension points or "might need it
   later" code. When SOLID and YAGNI pull in different directions, choose the
   simplest design that meets today's requirement and is still testable; add the
   abstraction when a second real use case shows up. If you think something is
   missing, ask instead of building it.
4. **Tested, to protect against regressions**: every behavior you add or change ships
   with automated tests in the same change — unit tests (`*.spec.ts`, next to the
   code) for logic, e2e tests (`test/*.e2e-spec.ts`) for anything reachable through
   HTTP, a queue, the DB or config. Specifically:
   - A bug fix starts with a test that reproduces the bug and fails, then the fix
     makes it pass — so the bug can never silently come back.
   - Cover the edge cases and failure paths, not just the happy path (boundaries,
     empty/invalid input, a dependency that is down or hangs).
   - Never delete, skip (`.skip`/`.only`) or weaken an existing test to make a change
     pass. If a test is genuinely wrong, say so and explain why before changing it.
   - The whole suite must stay green after every change: new code must not break
     what was already tested.

## Stack
- Node 26 LTS — pinned in `package.json` `volta` + `.nvmrc` (CI reads `.nvmrc`), same
  major in the Dockerfile (`node:26-alpine`) and `@types/node`. TypeScript 6 (7 is
  blocked — see README "Known issues"). NestJS 12 (monorepo mode, CommonJS output)
- PostgreSQL 18 (pgvector-enabled image) + TypeORM 1.x (`synchronize: false`).
  snake_case naming via the in-repo `src/database/snake-naming.strategy.ts` (the
  `typeorm-naming-strategies` package doesn't support TypeORM 1)
- Valkey 9 (Redis-compatible) via ioredis 6, available for caching/queues (no queue
  library wired up by default). The client is BullMQ-ready (`maxRetriesPerRequest:
  null`); BullMQ 6 is verified on Valkey 8.1/9.2 — add it per project if needed
- Auth: generic JWT bearer guard verifying against a remote JWKS endpoint — works with
  AWS Cognito, Auth0, or any OIDC-ish issuer out of the box (see `src/auth/`)
- Jest (run only via `npm test`/`npm run test:e2e` — they add
  `--experimental-vm-modules`, required to load the ESM-only `@nestjs/*` packages),
  Docker + docker compose, GitHub Actions CI

## Layout (NestJS monorepo)
- `src/` — shared code: `common/` (incl. `pagination/`), `config/`, `database/`,
  `health/` (incl. `heartbeat/`), `logger/`, `queue/`, `valkey/`, `auth/`, per-queue
  folders like `task-events/`, and **`entities/` (ALL TypeORM entities live here,
  centralized)**
- `services/` — long-lived apps, each with its own `main.ts` (`services/api` = HTTP
  API, `services/worker` = BullMQ worker, no HTTP)
- `tasks/` — short-lived scripts (`tasks/db-migration` = migration runner,
  `tasks/healthcheck` = worker container health check)
- `database/bootstrap/` — fresh-DB SQL (extensions + `generate_ulid`);
  `database/migrations/` — forward-only migrations
- Shared imports use the `#src/*` subpath (package.json `imports`). Relative imports
  use an explicit `.js` extension (nodenext ESM).

## Adding a new service or task

This is a strict structural convention — always follow it exactly, don't invent a
different shape for a new one.

- **`services/<name>/`** — a long-running app with its own process/event loop (an HTTP
  API, a worker that stays up). One folder per service. `services/api` is the
  reference shape: `src/main.ts` (bootstrap), `src/app.module.ts`, one subfolder per
  feature module.
- **`tasks/<name>/`** — a short-lived script that runs to completion and exits (a
  cronjob, a one-off job, a migration runner). One folder per task. `tasks/db-migration`
  is the reference shape: flat files (`main.ts` + whatever helpers it needs), its own
  `tsconfig.json`.
- **`src/`** — code shared by more than one service/task (config, logger, database,
  valkey, auth, entities, common). Never duplicate logic between `services/*` or
  `tasks/*` — if two of them need the same thing, it belongs in `src/` and gets
  imported via `#src/*`.

To add a new one:

1. Create the folder under `services/` or `tasks/`, copying the shape of the existing
   reference (`services/api` or `tasks/db-migration`) — same file layout, same import
   style (`#src/*` for shared code, explicit `.js` extensions on relative imports).
2. Register it in `nest-cli.json` under `projects.<name>` (`root`/`sourceRoot` pointing
   at the new folder). A service reuses the shared `tsconfig.build.json`; a task
   typically gets its own `tsconfig.json` (copy `tasks/db-migration/tsconfig.json`) if
   it's a standalone script that doesn't need the shared nodenext/`#src/*` setup —
   use the shared config instead if it does need to import `src/`.
3. Add `nest build <name>` to the `build` script in `package.json` so it's included in
   `npm run build`.
4. If it needs its own way to run/start it locally, add an `npm` script analogous to
   `start`/`start:dev` or `db-migrate`.

## Config & secrets

Every service credential/config group (Postgres, Valkey, auth, and any new one you
add) is loaded through `src/config/secret-config.ts`'s `requireSecretConfig`/
`optionalSecretConfig` — **never** add a new secret that only reads an env var
directly. The rule, uniformly:

1. Try the env var first (a JSON blob, e.g. `POSTGRES_CONFIG`).
2. If unset, and `NODE_ENV` is `staging` or `production`, fetch it from AWS SSM
   Parameter Store at `/${NODE_ENV}/<group>` (a single SecureString holding the same
   JSON shape as the env var — `WithDecryption: true`).
3. Otherwise (env var unset and `NODE_ENV` isn't staging/production — i.e. local dev,
   CI, `test`), it's simply missing: `requireSecretConfig` throws,
   `optionalSecretConfig` returns `null`.

This means a deployment can omit secrets from its env entirely and let the app pull
them from Parameter Store at boot — no AWS access is ever attempted locally or in CI.
`tasks/db-migration/db-config.ts` implements the identical behavior for
`POSTGRES_CONFIG` as a self-contained copy (that task doesn't import `#src/*` — see
"Adding a new service or task" above); keep the two in sync if this pattern changes.
`loadConfiguration()` in `configuration.ts` is `async` for exactly this reason —
`ConfigModule.forRoot`'s `load` factories may return a `Promise`.

`PostgresConfig.readonlyHost` is optional and falls back to `host` when
empty/undefined (`pg.readonlyHost || pg.host`) — never assume it's set.
`database.module.ts`'s `buildTypeOrmOptions` wires it into TypeORM's `replication`
option (SELECTs → `readonlyHost`, everything else → `host`, automatic, no query-level
changes needed). The migration runner ignores it entirely and always connects to
`host` — schema changes must never target a replica. `/ready` pings both pools
(`database` and `databaseReader`).

**CI/CD follows the same rule.** `cd.yml` reads its deploy config from SSM
`/${ENVIRONMENT}/deploy` (`ecrRepository`, `cluster`, `services`). The only values in
GitHub are the Environment *variables* `AWS_ROLE_ARN` and `AWS_REGION`. Never add
account IDs, ARNs, cluster/service names or secrets to a workflow file or to GitHub
secrets — add a field to that SSM parameter instead, and document it in README
"CI / CD". CD always reruns CI (`workflow_call`) before deploying. Migrations run at
API container start, so they must stay expand-only.

## Conventions
- PKs: `char(26)` ULID via `generate_ulid()`. snake_case DB ↔ camelCase TS
  (SnakeNamingStrategy). Timestamps `created_at`/`updated_at`/`deleted_at` (soft
  delete). FKs `ON DELETE NO ACTION`.
- Layered: Controller → Service → Repository. DTOs with class-validator. Entities
  centralized in `src/entities/`. `services/api/src/tasks/` is the reference example —
  copy its shape for new resources, then delete it once real domain modules exist.
- Migrations: forward-only raw SQL in `database/migrations/`, applied by
  `tasks/db-migration` before boot. Never edit an applied migration. See the
  **db-migrations** skill.
- Logging: use `CustomLogger` (`src/logger`). Never log secrets/PII. Every log line
  is auto-tagged with the current request id (`src/common/request-context.ts`,
  `AsyncLocalStorage`) when one is available. `LOG_JSON_FORMAT=true` switches output
  to one JSON object per line for log aggregators; default is colored text.
  `/log-level` is JWT-protected — keep every operational/admin endpoint behind
  `JwtAuthGuard` too.
- Auth: protect a route with `@UseGuards(JwtAuthGuard)` from `#src/auth/jwt-auth.guard.js`;
  read the caller's claims with `@CurrentUser()`. Guard fails closed if `AUTH_CONFIG`
  isn't set.
- Never `synchronize: true`. Never hard-delete. Validate all input.
- Lists: every list endpoint is paginated — `@Query() query: PaginationQueryDto`,
  `findAndCount({ skip: query.skip, take: query.take, order })` ending the `order` on a
  unique column, `return toPage(items, total, query)` (`src/common/pagination/`). Never
  return an unbounded array.
- Queues (BullMQ) — always reuse `src/queue/`, never hand-roll connections:
  - Queue name, job payload type and `RetryPolicy` go in `src/<queue-name>/…constants.ts`
    (shared by producer and consumer). Payloads carry **ids only** — the consumer
    reads current state from the DB; never put state, secrets or PII in a job.
  - Producer: an `@Injectable()` in `src/<queue-name>/` with `producerConnection()`,
    `jobOptions()`, `withTimeout()`, a deterministic `jobId` (idempotent), closing the
    queue in `onApplicationShutdown`. If it runs after a committed DB write it must not
    throw (log and return `false`). `src/task-events/` is the reference.
  - Consumer: a class in `services/worker/src/` (or a new worker service) extending
    `QueueWorker` with a `jobTimeoutMs`; `process()` must be idempotent. Register it in
    the worker module's `providers` **and** in `heartbeatProviders(...)`.
  - A new worker service copies `services/worker` (application context, no HTTP,
    heartbeat liveness via `tasks/healthcheck`).

## Commands
- `npm run start:dev` — API in watch mode · `npm run start:worker:dev` — worker
- `npm run db-migrate` — apply pending migrations
- `npm run build` · `npm test` · `npm run test:e2e` · `npm run lint` · `npm run type-check`
- `docker compose up -d` — Postgres + Valkey for local dev
  (`docker compose --profile app up --build` — also API + worker containers)

## Upgrading dependencies
- Patch/minor bumps: fine on their own; still run the full "done" gate below.
- Any **major** bump (framework, ORM, runtime, client libs): check the upstream
  migration guide and peer ranges (`npm view <pkg>@latest peerDependencies`) first,
  tell the owner what breaks and what you plan to do, then upgrade. Never
  `--force`/`--legacy-peer-deps`; resolve a genuine peer gap with a scoped
  `overrides` entry and document why in README "Known issues".
- Node: bump `volta` + `.nvmrc` + Dockerfile `FROM` + `@types/node` major together.
- Infra images (`docker-compose.yml` and `ci.yml` services) must stay identical to each
  other and on the same major as the deployed engines (RDS, ElastiCache).
- After a major upgrade also run the real thing, not just tests: build the Docker image,
  boot it against compose, hit `/` and `/ready`, and `docker stop` it (exit code 0 =
  graceful shutdown still works).

## Before calling anything done
Work here is only finished when it's safe, sound, clean, and complete — not merely "written":

- **Safe**: the repo builds, boots, and passes its full test suite after the change.
  Never leave it in a state that wouldn't deploy. Don't leave debug code, commented-out
  blocks, or TODO stand-ins for something that should just be done.
- **Sound**: `npm run build` · `npm run type-check` · `npm run lint` · `npm test` all
  pass with zero errors, every time, for every change — not just at the end of a long
  session. If the change touches anything runtime-reachable (a module, endpoint,
  config path, migration), also run `npm run test:e2e` (needs `docker compose up -d`
  then `npm run db-migrate` first).
- **Clean**: the change follows "How code is written here" — SOLID, Clean Code,
  YAGNI. Review your own diff against it before calling it done.
- **Complete**: tests exist for new/changed behavior (not just manually verified once
  and left uncovered — see rule 4 above), and documentation reflects reality — update `README.md`
  (user-facing) and this file (agent-facing conventions) whenever behavior, config,
  commands, or conventions change. An undocumented change is an unfinished change.

If validation surfaces something you're unsure how to resolve, or a gap the
requirements didn't cover, say so and ask rather than papering over it.
