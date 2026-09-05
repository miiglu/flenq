# Events, Wait / Listen, and the ingestion model — v1 design record

This doc records the decisions and design discussion around the **inbound event →
turn → resume** model (Built 2026-08-31). It is the reference for what v1 does and
explicitly does **not** do. Companion docs: `architecture.md` (§5.4 run model, §7.7
event/change triggers), `spec.md` (§5 §6), `PROGRESS.md` (implementation status).

## 1. The mental model

- One **installed agent** = one long-lived **Workflow instance** (per installed agent).
- The instance runs the flow graph and then **parks** in `step.waitForEvent("flenq_inbound")`.
- An **inbound event** (chat message — and later webhook/approval/data-change) wakes it.
- Each wake = one **turn** = one full execution of the graph. The instance re-parks after.
- A flow **with** a Wait/Listen block is a *listener* (stays alive, turn-based). A flow
  **without** it is one-shot (run once, finish).

## 2. What was built (v1, done)

- **`wait_for_inbound` block** ("Wait / Listen", Triggers group) — a *visible handle* on the
  engine's existing park, **not** a second waiting primitive:
  - Outputs the event that woke the current turn: `message`, `payload`, `channel`,
    `timestamp`, `event_id`.
  - No configurable properties — inspector shows a plain-language explainer only.
  - `inputs: ["main"], outputs: ["main"]` — can sit alone (entry) or be wired mid-flow.
- **Engine seam fixed:** run input was never threaded to executors. Added
  `ExecutorInput.input`; the interpreter now passes `RunContext.input` to every node.
- `chat_input` now reads the run-input `message`/`channel` (input wins over config).
- `condition` + `switch` executors now resolve nested `{{step.<id>.<field>}}` /
  `{{globals.<path>}}` bindings inside left/right values (previously only top-level
  config keys resolved).
- `passthroughTrigger` (webhook/scheduler trigers) now spreads `input.input`.
- **Bug fix:** `INBOUND_EVENT_TYPE` renamed `"flenq.inbound"` → `"flenq_inbound"`.
  Cloudflare validates `waitForEvent` types against `/^[a-zA-Z0-9_][a-zA-Z0-9-_]*$/`
  (no dots); `flenq.inbound` would throw `workflow.invalid_event_type`.
- Palette + canvas icons (`Hearing`), teal trigger accent. Inspector copy is
  **jargon-free** (a test asserts no `{{ }}` in it).

### Verification
- shared: 64 tests · engine: 101 tests · web typecheck · engine-app typecheck — all green.

## 3. Cloudflare research that shaped v1

Source: Cloudflare Workflows docs + miniflare emulation source
(`node_modules/miniflare*/binding.worker.js`).

- **`step.waitForEvent(name, { type, timeout })`** is the wait gate. Poll runs
  (e.g. approval runs) should *wait* on it; a gate is not meant to poll by default.
- **Timeout:** default 24h, max 1 year. On timeout the raw call **throws** — the
  official pattern is try/catch so a no-event timeout continues the flow.
- **Event type rules:** letters, digits, `-`, `_`; max 100 chars. No dots. (→ our rename.)
- **Payload** is immutable across steps.
- **Buffering (verified in emulation):** `receiveEvent` keeps an unbounded FIFO queue
  **per event type**; resolves the first waiter + dequeues the first event when running,
  otherwise buffers. `waitForEvent` consumes **exactly one (oldest)** buffered event,
  then registers a waiter. ⇒ one event per wait, oldest-first, no loss/coalescing/error;
  leftover events survive a timeout and deliver at the next matching wait.
- **Multi-source wait (future):** multiple `waitForEvent` calls + `Promise.race`
  = first-event-wins (official recipe).
- **`instance.status()` → `"waiting"`** is queryable (lever for pending-state UI).
- **`instance.restart({ from: { name, type: "waitForEvent" } })`** exists (lever for
  future mid-flow pause / checkpoint split). Requires durable `step.do` naming discipline.
- Cloudflare docs advise against nesting steps → validates our outer-wrap `workflowsStep`
  design.
- Agents SDK `waitForApproval()/approveWorkflow()` is sugar over this same gate.
  **Decision:** stay on plain Workflows; **do not** rebase the engine onto the Agents SDK.

## 4. Ingestion — the queue is the door

```
producers (web chat / connectors) → INBOUND_QUEUE → engine queue consumer →
sendEvent(flenq_inbound) → the right parked instance wakes → turn
```

- The queue is the **connector intake door**. It decouples "many possible sources" from
  "the right sleeping instance" and gives at-least-once delivery → dedup (KV, 24h TTL)
  → retry on parse failure.
- **Only chat is designed as a source today — and even that producer is not wired in the
  repo yet** (`INBOUND_QUEUE` is bound; nothing enqueues). The consumer is built and
  idle-waiting. `ChatSession` DO is outbound-only (reply broadcast + history).
- **Triggers (webhook / data-change / scheduler) have blocks + engine passthrough + runtime
  ingestion (built 2026-09-01):** trigger→instance wiring + webhook ingestion + the
  `SchedulerTrigger` DO fire path.
- **Verified:** cron *capability* is built (cron math, `SchedulerAdapter`,
  `scheduleNextFire`, tests), the `trigger_state` cursor table exists, and the
  `PollTrigger` / `SchedulerTrigger` DOs were built with the wiring below. Webhook *block* has
  ingestion via `POST /webhooks/{path}`.

## 5. v1 scope — in and out

**In (v1):** block + executor + run-input threading + binding resolution (incl.
conditions/switch) + tests + `flenq_inbound` fix. Loop stays always-listening.

**Out (v1) / not built:**
- Mid-flow **park** (checkpoint split via `restart({ from: { … waitForEvent } })`).
- **Agent-invoked** waits (wait as a tool).
- **Configurable event types** and approve/reject racing.
- **Conditional listening** (flows with no Wait block still listen in v1).
- Pending-**status** UI (`instance.status()`).
- **Multi-event per turn** (batching / Promise.race) — one event per turn in v1.
- All **ingestion producers** (connectors) — next stage.

## 6. Sync vs async vs poll vs push — our posture

Four ideas users mix up:
1. **Polling** — on a timer, ask the source "anything new?". Latency ≤ interval.
2. **Push/webhook** — the source calls us when something happens.
3. **Sync vs async** — result now vs "ok, work later" (queue/event/wake-up).
4. **`await`** — code-level pause.

Our runtime is **durable**: every node is a persisted checkpoint (`step.do`); `waitForEvent`
is the async "park & resume" done safely (buffering + timeouts verified); queue gives
at-least-once + dedup. So the **execution layer** can express poll/push/sync/async without
rework. The **trigger machinery** (routes, cron handler, PollTrigger DO, webhook
respond-now vs respond-after) is not built — that is the connectors stage.

## 7. Data-change trigger (`trigger_data_change`) — plan & state

Documented plan (`architecture.md` §7.7):
- **3 watch methods:** Platform (managed, write→event, real-time) · Poll + watermark
  (per-trigger `PollTrigger` DO: cursor + alarm, diff + fire) · Webhook (push).
  Shared settings: **Connection** + **Table**; **Poll interval** only for Poll.
- **Block surface (built):** inspector settings — connection, table, **Watch mode**
  (`platform`/`poll`/`webhook`, default `platform`), **Row change** (`any` default /
  `insert` / `update` / `delete`), Poll-only interval (10s min, default 60); palette +
  canvas icon (`DataTable`, teal).
- **Listener (built):** `PollTrigger` Durable Object (`apps/engine/src/durable/poll-trigger.ts`)
  — **per-trigger** (`idFromName(triggerKey)`), owns cursor + alarm. Alarm → delta read off
  the table via the `DataAdapter` → if new rows, enqueue a `data_change` `InboundEvent` on
  `INBOUND_QUEUE` (wakes the parked instance) → store cursor → re-arm. First poll baselines
  (fires nothing). Pure core in `apps/engine/src/poll/poll-core.ts` (parameterized watermark
  SQL, injection-safe identifiers). Control routes: `POST/DELETE /poll-triggers`. v1 limits:
  poll = postgres/mysql BYOD only (platform/rest → use other watch modes); deletes can't be
  watermark-detected (webhook/platform cover those); watermark column defaults `id` (config
  allows override).
- **Sequence (agreed):** block inspector → DO migration discussion → listener. **Wiring
  (built 2026-09-01):** the trigger→instance wiring + webhook ingestion that provisions
  the DO (and the flow instance it wakes) when an agent flow starts with a trigger block.
- **Decision (DO migration, settled 2026-08-31):** poll + watermark uses a **per-trigger
  `PollTrigger` Durable Object** — each DO owns its cursor (its own storage) AND its alarm
  (its own schedule; DO alarms have no Cron-granularity cap, so arbitrary `pollInterval`s are
  honored). Loop: alarm → diff table vs cursor via DataAdapter → changed ⇒ enqueue a data-change
  event on `INBOUND_QUEUE` (wakes the parked instance) + update cursor → set next alarm;
  unchanged ⇒ just set next alarm. D1 `trigger_state` stays only as a **registry** of configured
  triggers (API writes it; DO reads config at bootstrap). Ruled out: central scheduler + D1
  cursor (Cron Triggers' fixed/minute granularity can't express per-trigger intervals; global scan
  + two-system consistency). Platform path unaffected — `DataStoreDO` already fires write-events
  to the queue.

## 8. Trigger → instance wiring + ingestion (built 2026-09-01)

See `apps/engine/src/triggers.ts`, `packages/shared/src/flow/triggers.ts`, the engine
`POST /instances` handler, the API `modules/webhooks`, and `apps/engine/src/durable/data-store.ts`.
`collectTriggerWiring(graph, ctx)` is the single scan both workers use.

- **`POST /instances` (engine)** creates the Workflow instance, then scans the graph and
  provisions the engine-owned machinery:
  - **data_change + Poll** → one `PollTrigger` DO per trigger
    (`idFromName(instanceId:nodeId)`), config straight from the block (connection, table,
    watermark, interval, changeType).
  - **data_change + Platform** → registers a **data watch** on the owner's `DataStore` DO
    (`addWatch`). After a successful insert/update/delete of a watched table the DO enqueues a
    `data_change` event (`planWatchEvents` decides matches: `any` fires for every op, specific
    types filter). Watch firing is best-effort — a queue failure never breaks the store write.
- **Webhook ingestion (API, public)** — `POST /webhooks/{path}`, no auth: looks up the
  `webhook_routes` table (registered at instance-create from the same graph scan), builds an
  InboundEvent (`webhook` for `trigger_http_webhook`; normalized `data_change` for that watch
  mode — table/connection/kind/row/rows), forwards to engine `POST /events`. Unknown paths 404.
  Duplicate paths re-point to the latest instance (last create wins — v1). A shared secret
  (`x-flenq-signature`), respond-immediately semantics, and a teardown path on instance delete
  are future work.
- **`trigger_scheduler` → per-trigger `SchedulerTrigger` DO** (same pattern as poll): the
  block's cron expression or one-shot `fireAt` is armed as the DO's own alarm at the exact
  next-fire instant (`scheduleNextFire`/`cronNextFire` provide the math). On alarm it enqueues
  a `cron` InboundEvent — `{scheduleId, mode, fireAt, cron}` — waking the parked instance,
  then re-arms for the following occurrence (cron) or deactivates (fireAt). A schedule that
  can never fire again (past fireAt / invalid cron) is left dormant, never hammered. Queue
  failure still advances the schedule rather than stranding the alarm chain.
- **Test vs deploy (2026-09-04, spec §3.12):** each `SchedulerTrigger` stores an `instanceMode`
  (`"test"` for editor Run/Test, `"deploy"` for deployed) threaded from the API
  (`createInstanceService` sends `instanceMode` on every `/instances` POST). In **test** mode
  the DO fires **once then destroys itself** — an editor preview never leaves a recurring alarm
  behind — while **deploy** re-arms per config. It also gained control verbs `pause()` /
  `start()` / `dispose()` (dropping vs re-arming the alarm, gated by `enabled`), driven by the
  engine `PATCH /scheduler-triggers?id=…&action=pause|start|dispose` and the API
  `controlInstanceService` per schedule trigger (resolved from the flow graph via
  `collectTriggerWiring`).
- **Instance creation order:** DB row → engine /instances (Workflow + poll/platform/scheduler
  wiring) → webhook route registration (only after engine success, so no orphaned routes).
- **Remaining gap:** trigger **teardown on instance delete** — the scheduler triggers now have
  a full `pause/start/dispose` path (spec §3.12), but **poll / platform / webhook** triggers
  still have no `dispose()` call path (they live until re-provisioned or deployment reset) and
  **webhook secrets** (`x-flenq-signature` verification) are still future work. Both are planned
  before the trigger family ships to production customers.
- **`postgres-house-webhook` parser quirk:** the engine's BYOD pg bridge is end-to-end
  transactional (BEGIN … COMMIT in the same VARCHAR input string). Later SQL segments
  re-declare labels, so a parser that inlines the whole multi-statement input (e.g. some
  Postgres raw-connection panel configs) can't simply cursor-walk — the SQL must be re-scanned
  per segment. This is why the engine bridge marks its segments with a label prefix and ships
  them as separate inputs.

## 9. Copy decisions

- User-facing inspector copy is **plain-language, jargon-free** (no `{{ }}` syntax, no
  "inbound event", no "payload" as a term — "extra data"). A test pins this.
- The inspector is **static**; it cannot show live/runtime events. Events surface as a
  block's **output**, chosen downstream via the visual value-picker.