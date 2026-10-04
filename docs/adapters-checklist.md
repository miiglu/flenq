# Flenq — Adapter Build Checklist (Phase B runtime)

> Tracks the external-capability adapters the engine needs but that are currently
> **missing or falling back**. Phase A (Save/Load + connections/secrets backend) is
> done; these are the runtime wiring gaps. Each block's *executor* already exists in
> `packages/engine` — only the concrete adapter + `buildRegistry({...})` wiring in
> `apps/engine/src/workflow.ts` is missing. See `docs/architecture.md` §7, `docs/spec.md`.

Legend: ⬜ not started · 🟡 partial · ✅ done

---

## 1. DataAdapter (`data_store` block) — ✅
Interface: `packages/engine/src/executors/data.ts` (`DataAdapter`). Concrete impl at
`apps/engine/src/adapters/data.ts`, **wired into `workflow.ts`** (un-fallbacks the block).

- [x] **Concrete impl** `apps/engine/src/adapters/data.ts`:
  - [x] `platform` — managed multi-tenant D1 (`data_records` + `data_quota` tables) with
        **per-scope quota** (byte cap, reject over limit). Parameterized queries only;
        `where` is a JSON equality object or a record id; raw SQL rejected.
  - [x] `rest` — fetch-based BYOD (generic JSON API) via `SecretsResolver`.
  - [x] `postgres` / `mysql` — **direct TLS connection** to the user's own DB via `postgres.js` /
        `mysql2` (no Hyperdrive needed). Creds come from the resolved Connection secret; queries
        are parameterized; identifiers allow-listed. Hyperdrive is only an optional platform-side
        pooling optimization, not a per-user requirement.
  - [ ] `d1` — user's own D1 binding (future).
- [x] **`resolveConnection`** — `apiSecretsResolver(env)` calls the API's internal endpoint over the
      `API` service binding (`GET /internal/connections/:id`, gated to service-binding-only), returning
      `{ type, config, credentials }`. Falls back to `d1SecretsResolver(db)` when no `API` binding is
      present (local dev). Secret `value` is never exposed beyond the in-account service call.
- [x] **Per-scope quota** enforced in adapter (plan-tiered size cap configurable via `quotaBytes`).
      (Spec §3.4, §4.4.)
- [x] **Owner scoping threaded end-to-end** — `AgentParams.ownerId` (set by the API on instance
      provisioning) flows into `workflow.ts` → `buildDataAdapter(ownerId)`, which (a) binds `ownerId`
      to `apiSecretsResolver` (sent as `x-owner-id` so the API enforces connection ownership) and
      (b) injects `ownerId` into every `store`/`query` so platform data isolation is by real owner,
      not just `sessionId`. `DataAdapter.query` gained `ownerId?`. (`apps/engine/src/workflow.ts`,
      `apps/engine/src/adapters/data.ts`, `packages/engine/src/executors/data.ts`.)
- [x] **Wire into `workflow.ts`**: `data: this.buildDataAdapter(event.payload.ownerId)` — scopes the
      run's data + BYOD resolution to the instance owner.
- [x] **Platform storage → `DataStoreDO` (DO-SQLite)** — `platform` (managed) `data_store` records now
      live in a per-owner Durable Object (`DATA_STORE` binding; migration `v2`; `idFromName(ownerId)`).
      Storage logic is pure + testable in `apps/engine/src/adapters/platform-store.ts` (over a `SqlLike`
      surface) and executed against the DO's SQLite. Legacy shared-D1 path retained for local dev.
      (`apps/engine/src/durable/data-store.ts`, `apps/engine/src/adapters/data.ts`, `wrangler.jsonc`.)
- [x] Unit tests — `apps/engine/tests/data-adapter.test.ts` (BYOD contract, raw-SQL guard, DO routing,
      owner-scoped `idFromName`), `apps/engine/tests/platform-store.test.ts` (`buildPlatformWhere`
      injection-safety + id/object filter). **Pending:** live DO-SQLite integration test (miniflare)
      for insert/select/update/delete/quota — needs a Worker runtime.

## 2. ChatAdapter (`chat_output` block) — ✅ (engine-side)
Interface: `packages/engine/src/executors/chat.ts` (`ChatAdapter`). Now wired (was omitted from
`buildRegistry`, so it always fell back).

- [x] **Adapter** `apps/engine/src/adapters/chat.ts`: `chatAdapter(env)` implements `ChatAdapter.send`.
      - `web-chat` → pushes to the per-session **`ChatSession` Durable Object** (`env.CHAT_SESSION`),
        which broadcasts over WebSocket + buffers history (architecture §7.11, spec §3.9).
      - telegram → **connector egress** over the `TELEGRAM_CONNECTOR` service binding
        (posts `TelegramSendRequest` to `https://connector-telegram/send` with
        `x-flenq-internal-token`; non-2xx degrades to `delivered:false` no-op so flows
        never error; requires `connectionId` + `sessionId`).
      - other channels (whatsapp/email/slack) → **deferred connectors**: safe no-op
        (returns `messageId`, logs) so flows never error.
      - no binding / no `sessionId` → degrades to no-op return (reply still produced).
- [x] **Durable Object** `apps/engine/src/durable/chat-session.ts`: WebSocket upgrade + history buffer
      (capped 100/session, persisted to DO storage). Re-exported from `src/index.ts`; bound +
      migrated in `wrangler.jsonc` (`CHAT_SESSION`, `new_classes: ["ChatSession"]`).
- [x] **Wire into `workflow.ts`**: `chat: chatAdapter(this.env)` passed to `buildRegistry`.
- [x] `media` refs (R2 `/media/{key}` URLs) are forwarded on send.
- [x] Unit tests — `apps/engine/tests/chat-adapter.test.ts` (web-chat delivery, per-session scoping,
      missing-binding no-op, deferred-channel safety, telegram egress) + `packages/engine/tests/chat.test.ts`
      (connectionId passthrough). 16 chat tests pass.
- [ ] **Frontend WS client** (`apps/web`) — connect to `ChatSession` WebSocket to render live replies.
      Separate task; required for true end-to-end web-chat.
- [x] **Telegram connector** — per-Worker ingress + egress built (`apps/connectors/telegram`,
      `docs/connector-telegram-v1.md`). Control plane + Settings Integrations tab live
      (`docs/connectors-v1.md` §11, `apps/api/src/modules/telegram`). Tier 1 ✅ (keyboards,
      callbacks, media/edit/delete) · Tier 2 ✅ (2026-10-03: polls + `poll_answer` events,
      rich inbound contact/location/venue, outbound albums, forward/copy, pin, reply,
      `@username` channel targets).
- [ ] **Other channel connectors** (WhatsApp/email/slack) — deferred (per-Worker ingress + egress).

## 3. MemoryStore (`agent` + `memory` blocks) — ✅ (Our MemoryDO + Vectorize)
Interface: `packages/engine/src/memory.ts` (`MemoryStore`). Production default is `DoMemoryStore`
(`apps/engine/src/adapters/memory.ts`) backed by `MemoryDO` (SQLite source of truth) + a shared
Vectorize index + Workers AI embeddings; `AgentMemoryStore` (Cloudflare Agent Memory) is retained as
the future managed swap behind the same interface.

- [x] **Decision: build our own durable memory (`MemoryDO` + Vectorize)** instead of waiting on the
      Cloudflare Agent Memory beta — not allowlisted (`agent-memory namespace create` → code 10018)
      and remote-only (broke `wrangler dev`; 10193). Ours: `MemoryDO` per installed agent
      (`idFromName(agentId)`, SQLite `memories` rows scoped by resolved memory scope) + shared
      Vectorize index `flenq-memory` (768-dim `@cf/baai/bge-base-en-v1.5`, metadata `agentId`+`scope`);
      Agent Memory stays as a drop-in swap when `MEMORY` is bound. (Architecture §7.10, spec §3.8.)
- [x] **Store** `DoMemoryStore`: exact transcript in `SESSION_STATE` KV (load/append — keeps
      `history`/`count`/`tokenEstimate` working); `recall`/`remember` delegated to the `MemoryDO`.
      Recall = embed query → vector top-K (tenant-filtered) → hydrate full content from SQLite →
      bullets injected; keyword `LIKE` fallback when Vectorize is missing/errored. Memory errors are
      best-effort (never break a run). `remember()` writes explicit facts, deduped by content hash.
- [x] **Semantic recall + remember**: `recall(key, query)` → grounded bullet facts (deterministic, no
      extra LLM synthesis); `remember(key, content)` → explicit fact (indexed immediately). `agent`
      injects `recall` as a `## Recalled memory` system section; the `memory` block exposes `recall`
      output + `remember` config. Both optional on `MemoryStore` → KV-only / `InMemoryStore` degrade
      gracefully (no-op).
- [x] **Multi-tenant isolation**: one `MemoryDO` per `agentId` (named via `idFromName`), rows + vector
      metadata tagged with the resolved memory `scope` (session / agent / custom). Different
      agents/customers never share rows; the shared vector index filters by `agentId`.
      (docs isolation model `namespace > profile > memory`.)
- [x] **Binding + Env**: `MEMORY_DO?` on `Env` (`MemoryDO` class via `new_sqlite_classes` migration v4)
      + `VECTORIZE?` (`flenq-memory`, 768-dim, cosine) in `wrangler.jsonc`. Factory cascade in
      `memoryStore(env, scope)`: `MEMORY` → `AgentMemoryStore` (managed) · `MEMORY_DO` →
      `DoMemoryStore` (production default) · neither → KV-only transcript.
- [x] **Wire into `workflow.ts`**: `memory: memoryStore(this.env, event.payload.agentId)` unchanged.
- [x] **Automatic extraction (Agent Memory-mirrored)**: `DoMemoryStore.append` mirrors new turns into
      the `MemoryDO` (`mirrorTurns` RPC, tool turns skipped). The DO re-arms its sole idle alarm on each
      mirror; at idle (~20s) it runs the extraction stage: oldest-first un-mined turns (≤200, transcript
      trimmed to a character budget) → structured prompt → Workers AI
      `@cf/meta/llama-3.3-70b-instruct-fp8-fast` → JSON items `{type, content, topic?}` (types:
      **fact/event/instruction/task**) → stored via the same content-addressed `remember` path
      (sha-256 dedupe). Facts/instructions with a topic key **supersede** an older same-topic row
      (latest surfaces; history preserved). Mined turns are deleted only after a successful extraction;
      a failed/empty batch keeps the turns and re-arms on a retry cadence. No AI binding → buffer no-ops.
      (Cloudflare constraint honored: ingest at idle batches, never after every model turn.)
- [x] **Retrieval respects supersession**: keyword/vector/recent recall returns only `superseded_at IS NULL`
      rows (vector rows for superseded memories are orphaned best-effort; SQLite stays truth).
      Single-pass vector→keyword recall (no parallel multi-source retrieval — v1 scope).
- [x] Unit tests — memory adapter (KV transcript, cascade, isolation, turn-mirroring) + MemoryDO core
      (SQLite RPC, dedupe, supersession, recall vector-vs-keyword, extraction prompt + parser, idle
      batching).

---

## 4. Related runtime gaps (same phase, not strictly "adapters")
These are needed to actually *run* a saved flow end-to-end; listed so the phase is complete.

- [x] **Trigger → instance wiring**: `POST /instances` (engine) provisions each trigger's
      machinery from the shared `collectTriggerWiring(graph, ctx)` scan — PollTrigger DOs
      (poll), DataStore DO watches (platform), SchedulerTrigger DOs (scheduler), and the API's
      public `POST /webhooks/{path}` routes (webhook). Remaining: teardown on instance delete +
      webhook secrets. (`docs/events-and-wait-v1.md` §8.)
- [x] **`callFlow` seam** (custom block wired + agent callable) — shared by `customExecutor`
      and `toolRunner`. **Built**: `callFlowImpl` + `CallFlow*` types in
      `packages/engine/src/interpreter.ts`; sub-flow inputs via `{{ globals._input.* }}`
      (added `globals.` binding support to `@flenq/shared`). Tests: `packages/engine/tests/callflow.test.ts`.
      The two surfaces (`customExecutor`, `toolRunner`→callable) are still to be wired on top. (Spec §3.2.)
- [ ] **`code` block / agent code-mode** sandbox — `@cloudflare/codemode` `DynamicWorkerExecutor`
      (network-blocked, 30s). (Architecture §7.8.1.)
- [x] **`trigger_data_change`** block (webhook / poll+watermark / platform-native). (Spec §3.6.) —
      listener (PollTrigger DO) + instance wiring + webhook/platform/scheduler ingestion built;
      teardown + webhook secrets remain.
- [x] **Custom block type** (`custom` node) — `customExecutor` runs a saved sub-flow via `callFlow`;
      registered in `buildRegistry`. Engine path done; editor needs the palette entry + `BlockType`
      declaration. Separate from callables. (`packages/engine/src/executors/custom.ts`.)
- [x] **Callable function (agent tool)** — agent `resolveToolMap` routes `{ name, subFlow }` tools to
      `callFlow` (result fed back as the tool observation); built-in block tools still use `toolRunner`.
      (`packages/engine/src/executors/agent.ts`.)
- [ ] **Connections Settings UI** (backend exists; editor has no UI to create/edit secrets).

---

## 5. Already wired (for reference — not on the checklist)
✅ `ai` (`workersAiAdapter`, Workers AI + AI Gateway) · ✅ `browser`
(`stagehandBrowserAdapter`, Stagehand + Browser Rendering) · ✅ `media`
(`storageAdapter`, R2) · ✅ logic/http/chat_input (no adapter) · ✅ `web_search`
(`searchAdapter` → `env.AI.websearch()` Cloudflare Web Search, legacy Google/DDG fallbacks) · ✅ triggers passthrough.
