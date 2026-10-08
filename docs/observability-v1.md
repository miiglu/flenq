# Observability v1: platform failure alerts

Phase 1 of platform-level failure alerting. The platform owner (Flenq operator) receives a push
alert when a platform-level failure happens: run failures, trigger failures, cron failures, and
the silent data-change trigger going dormant. No user-facing UI. User-facing per-account
notification settings + per-flow logs are Phase 2 and share this emitter.

## Shape

- **New package `packages/observability` (`@flenq/observability`)**, zero runtime deps.
  Multiple consumers by design: `apps/engine` now, `apps/connectors/telegram` (queue drops),
  any worker later. Same layout as `packages/shared` (tsc build + vitest).
- **Not** a settings page, **not** a DB table, **not** a hosted service.
- **Logpush** stays independent (Cloudflare dashboard config, ships raw worker logs anywhere).
  This package does not conflict with it and does not depend on it.

## Configuration (platform owner, wrangler secrets, engine + telegram workers)

Secrets are **per wrangler environment**: `--env staging` puts them on
`flenq-engine-staging` / `flenq-connector-telegram-staging`, `--env production` on the
production workers. No `--env` = the top-level (dev) worker. Repeat on **both** workers,
whichever mode you use:

```
cd apps/engine
wrangler secret put ALERT_WEBHOOK_URL         --env staging   # generic mode: JSON POST (Slack/Discord/any endpoint)
wrangler secret put ALERT_TELEGRAM_BOT_TOKEN  --env staging   # telegram mode (with chat id below)
wrangler secret put ALERT_TELEGRAM_CHAT_ID    --env staging

cd apps/connectors/telegram
wrangler secret put ALERT_WEBHOOK_URL         --env staging
wrangler secret put ALERT_TELEGRAM_BOT_TOKEN  --env staging
wrangler secret put ALERT_TELEGRAM_CHAT_ID    --env staging
```

No secret present on a worker = feature silently off **for that worker** (e.g. engine-only
secrets = telegram send failures do not alert).

## Delivery: queue-first with direct fallback

Alert delivery is **at-least-once via Cloudflare Queues** (each worker owns its own queue so an
inbound-event parse can never touch an alert and vice versa):

- **Producer** — `fireAlert(env, event)`: throttle (5 min per `kind:instanceId:error`), then
  `env.ALERT_QUEUE.send({...event, dedupKey})`. No queue binding (tests, local dev) → falls back
  to one direct best-effort fetch (at-most-once).
- **Consumer** — `consumeAlertBatch(batch, env)`: strict delivery (throws on network error /
  non-2xx) → message retried by the runtime (`max_retries: 3`) → exhausted messages land on a
  **dead-letter queue** (visible in the dashboard) instead of vanishing. No destination configured
  = ack/drop (same absent-secret = off contract).
- **`dedupKey`** (stable, same value as the throttle key) rides in every webhook body so receivers
  can collapse redeliveries of the same failure.

Queue names (wrangler auto-creates them + the DLQ on first deploy):

| Worker | Queue | DLQ |
|---|---|---|
| engine | `flenq-platform-alerts[-staging\|-prod]` | `flenq-platform-alerts-dlq[-staging\|-prod]` |
| connector-telegram | `flenq-connector-telegram-alerts[-staging\|-prod]` | `...-alerts-dlq[-staging\|-prod]` |

## Package API

```ts
type FailureKind = "run" | "trigger" | "cron" | "dormant" | "queue";

interface FailureEvent {
  kind: FailureKind;
  error: string;
  ts: string;                 // ISO
  source?: string;            // "engine" | "telegram" — which worker fired it
  agentId?: string;
  instanceId?: string;
  ownerId?: string;
  turn?: number;
  node?: string;              // failed node id when known
  extra?: Record<string, unknown>;
}

// Parse destination from worker env. Missing/empty = undefined = disabled.
destFromEnv(env): AlertDestination | undefined;

// Strict: resolves on 2xx, THROWS otherwise (queue consumers use this).
deliverFailure(dest, event, fetchImpl?): Promise<void>;

// Best-effort wrapper around deliverFailure: never throws (direct path).
emitFailure(dest, event, fetchImpl?): Promise<void>;

// The one entry point: throttle + enqueue (or direct fetch fallback).
// NEVER throws, never blocks — callers `void` it.
fireAlert(env, event, kv?): void;

// Shared queue consumer: deliver strict, msg.retry() on failure,
// ack on success / no destination / (retry → DLQ for malformed).
consumeAlertBatch(batch, env, opts?): Promise<void>;

// Throttle: key = `alert:{kind}:{instanceId}:{error[:120]}`, 5-min window.
throttleKey(event): string;
shouldEmit(key, windowMs, kv): Promise<boolean>;   // fails open
```

## Emit points (apps/engine)

| # | Site | File | kind | Notes |
|---|------|------|------|-------|
| A1 | Node failure branch (journal `run.finished ok=0`) | `src/workflow.ts` (~:313) | `run` | already journals; add emit |
| A2 | Thrown run error catch | `src/workflow.ts` (~:323) | `run` | already journals; add emit |
| B | Data-change trigger fail + dormant (alarm deleted, currently log-only) | `src/durable/poll-trigger.ts` `fail()` | `trigger` / `dormant` | journal a failure row + emit; dormant is the silent killer |
| C | Scheduler/cron trigger failure | `src/durable/schedule-trigger.ts` | `cron` | journal + emit |
| D | Telegram connector queue drop | `apps/connectors/telegram/src/outbound.ts` (`tg.out.failed`) | `queue` | 10-line import; enabled by secrets on the connector worker |
| E | Inbound queue message about to be given up (poison parse / processing failure at attempt ≥3) | `apps/engine/src/handlers.ts` `queueMessages` | `queue` | alert BEFORE the runtime drops the message; `INBOUND_ALERT_MIN_ATTEMPTS` in `src/alerts.ts` |

Rules at every hook: emit is `void`-called (fire-and-forget), wrapped so it can never fail the
run; throttled per instance+error so a looping cron does not spam; alert delivery failure must
not affect workflow behavior (covered by tests).

## Tests

- Package (28): disabled without dest; webhook payload shape (`text` first + `dedupKey`);
  telegram sendMessage body; strict `deliverFailure` (throws on non-2xx/network);
  never-throws `emitFailure`; throttle window; queue-mode enqueue with dedupKey + direct
  fallback; `consumeAlertBatch` success/retry/no-dest/malformed.
- Engine (4 dispatch + 4 journal + 4 give-up = 330 total): `queueMessages` routes alert
  batches to the consumer and never the inbound path; delivery failure retries the message;
  `journalFailure` never throws; inbound give-up fires only at `attempt >= 3`.
- Connector (80): `handleQueue` routes alert batches, retries on failed delivery, acks with no
  destination; `fireAlert` from `tg.out.failed` posts to the webhook (and stays silent without).
- Full suites green: shared 126, packages/engine 249, connectors 108, connector-telegram 80,
  apps/engine 330, observability 28.

## Deploy

1. `pnpm --filter @flenq/observability build && test && typecheck`
2. All suites green (commands above) + `wrangler deploy --dry-run` passes for both workers
3. `wrangler deploy` engine + connector-telegram (wrangler creates the queues + DLQs)
4. `wrangler secret put ALERT_*` on both workers (whichever mode)
5. Force a test failure (Alert Test template with `url: "not-a-url"` → `[run]`; bad cron →
   `[cron]`) → alert arrives; fail the webhook (bad URL) → message retries ×3 → visible
   on the DLQ

## Phase 2: user-level flow observability + dashboard (spec, 2026-10-07)

Two layers, hard boundary: **platform layer** (Phase 1, this doc) answers "is the machine
broken?" — operator-only, no UI, no user config. **Flow layer** (Phase 2) answers "is *my
flow* doing what I want?" — users judge their own flows (`ok:false` is data, not a platform
event), we only give them the view. A user's bad URL never pages the operator; an operator
queue outage never hides inside a user's flow logs.

### Storage: Analytics Engine from day one + D1 slim spine

Decision (user call): logs go to **Workers Analytics Engine** (binding
`ANALYTICS_ENGINE`, `analytics_engine_sql`) from day one — cheap write amplification,
per-session/per-flow queries, no 10GB cliff, no rewrite later. **DO storage explicitly
rejected**: it kills cross-run SQL (search/filter/paginate = fanning out actors), the
read paths (`/journals`, SSE, RBAC owner check) are D1-shaped today, and instances park
forever so DO storage gets no garbage-collection win — you'd still need trimming, with
worse tooling.

| Store | What | Growth control |
|---|---|---|
| **D1 `journals` (slim spine)** | node status, error (≤2KB), turn, fromEdge, duration, timestamps — what the live SSE timeline, run-failure detection, and RBAC reads already use | nightly prune cron (30d all rows, 90d `status='error'`); `output_json` trimmed to failures + verbose mode only |
| **Analytics Engine (logs + dashboard)** | one data point per node result + run lifecycle: `indexes: [instanceId, agentId, ownerId, status]`, `blobs: [error, payload?]`, `doubles: [durationMs, turn]` | retention set in the CF dashboard; payloads in blobs only when the flow is verbose or the node failed |
| **R2 (`ROOT_STORAGE`, optional)** | full per-run trace JSON when AE retention is too short for a compliance/export need | on-demand, $0.015/GB-month |

Write path: engine journals the slim row (as today, never fails the run) **and** `void`
`writeDataPoint` alongside. Read path: API worker proxies the AE SQL API with the owner's
`ownerId` force-filtered server-side (`INDEX3 = ?`) so one tenant can never read another's
rows. Logpush stays independent (raw worker logs, dashboard config, Phase 3 if spine
volume ever hurts).

### UX surfaces

1. **Runs list** (per flow): from the D1 spine, **"Failures only" is the default filter**
   (that's what debugging means, and the query stays tiny); columns: started, status,
   failed node, duration; click through to (2).
2. **Run timeline**: reuse the editor's existing `JournalRecord[]` console + SSE tail for
   historical runs — per-node rows, expandable output, red banner on the failed node.
3. **Flow health overview** (AE): error rate, run counts, p95 duration per day per flow —
   dashboard tiles, SQL over AE, never touches D1.
4. **Session drill-down**: from a chat session → all runs of its instance
   (`INDEX1 = instanceId`, ordered by ts).
5. **Verbosity toggle** (per flow): `off` (lifecycle rows only) / `errors` (default:
   failures with full payload) / `full` (every node output, pre-deploy debugging, nudge
   to `errors` on publish). Controls D1 payload writes + AE payload blobs. UI shows the
   retention badge: "runs kept 30 days".
6. **User notification destinations (2b)**: per-account webhook/email in Settings,
   sharing the Phase 1 emitter — but user-owned config, never `wrangler secret`.

### Platform additions (Phase 2)

- **Dead-man heartbeat**: absence alerting — failure alerts only fire when something runs
  and fails; a dead scheduler is silent. Every successful run stamps `last_success_at`;
  an **independent** daily check (separate schedule so one fault can't kill both) compares
  `now - last_success_at` against 2× the flow's expected interval → new `FailureKind`
  `"stale"` → same queue pipeline. Escalate after N consecutive stale checks.
- **Best-effort op failures become visible**: `tg.out.forward.failed` (and pin siblings)
  currently swallow to `log.warn` — journal a `status: "warn"` row (success stays 1 so
  failure detection and alerts don't fire) so the flow timeline shows "forward did not
  deliver" instead of nothing.

### Out of scope

- Logpush setup (independent Cloudflare config)
- Other connectors' alert wiring (same 4 spots, when they ship)

## Scale path: D1 quotas before D1 locks (2026-10-08)

Question on the table: does the shared engine D1 lock up at ~1000 users × several flows ×
several instances?

**Locking is not the wall.** Each D1 database is backed by a single Durable Object and
processes queries one at a time — writers queue instead of stampeding. Engine writes are
tiny indexed single-row inserts; bursts (parallel branch fan-out) surface as latency, not
lock errors.

**Quotas and billing are the wall** (Cloudflare pricing; Free limits hard-enforced since
Sep 2026 — queries fail past the cap):

| | Workers Free | Workers Paid |
|---|---|---|
| Rows written | 100k/day (hard fail) | 50M/month included, then $1/M |
| Rows read | 5M/day | 25B/month included |
| Storage | 5 GB | 5 GB included, $0.75/GB-mo, 10 GB/db max |

Worked example: 1000 users × 10 flows × 3 instances × 50 runs/day = **1.5M runs/day**.
Full journaling ≈ 15-20 written rows per run including index rows ≈ 30M writes/day
(~$850/month paid overage). Runs-spine only (1 row per run, after AE takes journals)
≈ 45M/month ≈ at the included 50M.

**Committed escape order:**

1. **Verbosity control** (`off/errors/full` per flow, Phase 2) — hot flows journal
   failures only; ~95% fewer journal writes.
2. **AE write path** — node results go to Analytics Engine; D1 keeps only the pruned runs
   spine (30/90d) → ~10× fewer D1 writes.
3. **Shard by owner** — Cloudflare's own guidance: D1 is designed for horizontal scale-out
   across smaller per-tenant databases (up to 50k databases/account on paid). The API
   already force-scopes every query by owner, so no cross-database join is ever needed —
   consistent with the earlier "no cross-D1 join" decision.
4. **Pruning** keeps storage flat. Batching inserts reduces per-statement overhead but not
   billing: row count is what costs.

**Realtime transport note:** dashboard polling (Option A) is cursor-based and
visibility-gated — an idle tab costs ~0 rows read, so it does not meaningfully add to the
read quota. The Phase 3 upgrade is push (engine → queue → **per-tenant** DO hub →
WebSocket), deliberately per-tenant rather than one global DO so we stay under per-DO
connection caps; the existing ChatSession DO broadcast is the pattern to copy.
