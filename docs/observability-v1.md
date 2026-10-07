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

## Package API

```ts
type FailureKind = "run" | "trigger" | "cron" | "dormant" | "queue";

interface FailureEvent {
  kind: FailureKind;
  error: string;
  ts: string;                 // ISO
  agentId?: string;
  instanceId?: string;
  ownerId?: string;
  turn?: number;
  node?: string;              // failed node id when known
  extra?: Record<string, unknown>;
}

// Parse destination from worker env. Missing/empty = undefined = disabled.
destFromEnv(env: Record<string, string | undefined>): AlertDestination | undefined;

// Fire-and-forget. NEVER throws, never blocks the caller.
// - webhook mode: POST { text: <summary>, ...event }  (text field = Slack renders it as-is)
// - telegram mode: POST sendMessage { chat_id, text }
// - 5s AbortController timeout, all errors swallowed + console.warn("alert.delivery.failed")
emitFailure(dest, event): Promise<void>;

// Throttle helper: caller passes a get/put kv (DO storage).
// key = kind + instanceId + error hash; inside windowMs = skipped.
throttle(key, windowMs, kv): Promise<boolean>;
```

## Emit points (apps/engine)

| # | Site | File | kind | Notes |
|---|------|------|------|-------|
| A1 | Node failure branch (journal `run.finished ok=0`) | `src/workflow.ts` (~:313) | `run` | already journals; add emit |
| A2 | Thrown run error catch | `src/workflow.ts` (~:323) | `run` | already journals; add emit |
| B | Data-change trigger fail + dormant (alarm deleted, currently log-only) | `src/durable/poll-trigger.ts` `fail()` | `trigger` / `dormant` | journal a failure row + emit; dormant is the silent killer |
| C | Scheduler/cron trigger failure | `src/durable/schedule-trigger.ts` | `cron` | journal + emit |
| D | Telegram connector queue drop | `apps/connectors/telegram/src/outbound.ts` (`tg.out.failed`) | `queue` | 10-line import; enabled by secrets on the connector worker |

Rules at every hook: emit is `void`-called (fire-and-forget), wrapped so it can never fail the
run; throttled per instance+error so a looping cron does not spam; alert delivery failure must
not affect workflow behavior (covered by tests).

## Tests

- Package (`packages/observability`): disabled without dest; webhook payload shape (`text` first);
  telegram sendMessage body; timeout swallowed; never-throws on fetch rejection; throttle window.
- Engine (`apps/engine` tests): hook wrapper non-blocking (mock fetch failing, run path
  unaffected); poll-trigger fail journals + emits; schedule-trigger same.
- Full baselines stay green: shared 126, packages/engine 249, connectors 108,
  connector-telegram 75, apps/engine suite (capture baseline before change).

## Deploy

1. `pnpm --filter @flenq/observability build && test && typecheck`
2. All suites green → rebuild consumers (`@flenq/connectors` if D lands in)
3. `wrangler deploy` engine + connector-telegram
4. `wrangler secret put ALERT_*` on both workers (whichever mode)
5. Force a test failure (bad cron/trigger) → alert arrives

## Out of scope (Phase 2)

- Settings page / per-account destinations / DB table
- Per-user flow logs UI (reads the same D1 `journals` rows)
- Logpush setup (independent Cloudflare config)
