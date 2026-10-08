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

- Package (27): disabled without dest; webhook payload shape (`text` first + `dedupKey`);
  telegram sendMessage body; strict `deliverFailure` (throws on non-2xx/network);
  never-throws `emitFailure`; throttle window; queue-mode enqueue with dedupKey + direct
  fallback; `consumeAlertBatch` success/retry/no-dest/malformed.
- Engine (4 dispatch + 4 journal = 326 total): `queueMessages` routes alert batches to the
  consumer and never the inbound path; delivery failure retries the message; `journalFailure`
  never throws.
- Connector (80): `handleQueue` routes alert batches, retries on failed delivery, acks with no
  destination; `fireAlert` from `tg.out.failed` posts to the webhook (and stays silent without).
- Full suites green: shared 126, packages/engine 249, connectors 108, connector-telegram 80,
  apps/engine 330, observability 28.

## Deploy

1. `pnpm --filter @flenq/observability build && test && typecheck`
2. All suites green (commands above) + `wrangler deploy --dry-run` passes for both workers
3. `wrangler deploy` engine + connector-telegram (wrangler creates the queues + DLQs)
4. `wrangler secret put ALERT_*` on both workers (whichever mode)
5. Force a test failure (bad cron/trigger / dead-host template) → alert arrives;
   fail the webhook (bad URL) → message retries ×3 → visible on the DLQ

## Out of scope (Phase 2)

- Settings page / per-account destinations / DB table
- Per-user flow logs UI (reads the same D1 `journals` rows)
- Logpush setup (independent Cloudflare config)
