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
      - other channels (whatsapp/telegram/email/slack) → **deferred connectors**: safe no-op
        (returns `messageId`, logs) so flows never error.
      - no binding / no `sessionId` → degrades to no-op return (reply still produced).
- [x] **Durable Object** `apps/engine/src/durable/chat-session.ts`: WebSocket upgrade + history buffer
      (capped 100/session, persisted to DO storage). Re-exported from `src/index.ts`; bound +
      migrated in `wrangler.jsonc` (`CHAT_SESSION`, `new_classes: ["ChatSession"]`).
- [x] **Wire into `workflow.ts`**: `chat: chatAdapter(this.env)` passed to `buildRegistry`.
- [x] `media` refs (R2 `/media/{key}` URLs) are forwarded on send.
- [x] Unit tests — `apps/engine/tests/chat-adapter.test.ts` (web-chat delivery, per-session scoping,
      missing-binding no-op, deferred-channel safety). 28 tests pass.
- [ ] **Frontend WS client** (`apps/web`) — connect to `ChatSession` WebSocket to render live replies.
      Separate task; required for true end-to-end web-chat.
- [ ] **Channel connectors** (WhatsApp/Telegram/email) — deferred (per-Worker ingress + egress).

## 3. MemoryStore (`agent` + `memory` blocks) — ✅ (Cloudflare Agent Memory)
Interface: `packages/engine/src/memory.ts` (`MemoryStore`). Implemented as `AgentMemoryStore`
(`apps/engine/src/adapters/memory.ts`), wired into `workflow.ts` (both `agent` + `memory` executors).

- [x] **Decision: use Cloudflare Agent Memory** (`agent_memory` binding) instead of a hand-rolled
      DO `MemoryStore`. It is DO + Vectorize + Workers AI under the hood: durable, semantic recall,
      auto-compaction, per-entity isolation. (Architecture §7.10, spec §3.8.)
- [x] **Adapter** `apps/engine/src/adapters/memory.ts`: exact transcript in `SESSION_STATE` KV
      (load/append, keeps `history`/`count`/`tokenEstimate` working); mirrors turns into Agent
      Memory via `ingest` for durable semantic recall. Binding errors are best-effort (never break a run).
- [x] **Semantic recall + remember**: `recall(key, query)` → synthesized answer; `remember(key, content)`
      → explicit fact. `agent` injects `recall` as a `## Recalled memory` system section; the `memory`
      block exposes `recall` output + `remember` config. Both optional on `MemoryStore` → KV-only /
      `InMemoryStore` degrade gracefully (no-op).
- [x] **Multi-tenant isolation**: profile name + KV transcript key are scoped by `agentId`
      (`memoryStore(env, event.payload.agentId)`), so different agents/customers never share a
      profile or transcript (docs isolation model `namespace > profile > memory`).
- [x] **Binding + Env**: `MEMORY?: AgentMemoryBinding` in `Env`; `agent_memory` entry in
      `wrangler.jsonc` (`MEMORY` → namespace `flenq-agent-memory`). **Private beta** — must create
      the namespace; binding optional, degrades to KV-only when absent.
- [x] **Wire into `workflow.ts`**: `memory: memoryStore(this.env)` passed to `buildRegistry`.
- [x] Unit tests — `apps/engine/tests/memory-adapter.test.ts` (KV transcript, ingest side-effect,
      binding-error resilience, profile-name sanitization). 19 tests pass.

---

## 4. Related runtime gaps (same phase, not strictly "adapters")
These are needed to actually *run* a saved flow end-to-end; listed so the phase is complete.

- [ ] **Trigger → instance wiring**: `trigger_*` nodes should call
      `env.WORKFLOWS.create({ params: { agentId, graph, instanceId } })` (currently passthrough).
- [x] **`callFlow` seam** (custom block wired + agent callable) — shared by `customExecutor`
      and `toolRunner`. **Built**: `callFlowImpl` + `CallFlow*` types in
      `packages/engine/src/interpreter.ts`; sub-flow inputs via `{{ globals._input.* }}`
      (added `globals.` binding support to `@flenq/shared`). Tests: `packages/engine/tests/callflow.test.ts`.
      The two surfaces (`customExecutor`, `toolRunner`→callable) are still to be wired on top. (Spec §3.2.)
- [ ] **`code` block / agent code-mode** sandbox — `@cloudflare/codemode` `DynamicWorkerExecutor`
      (network-blocked, 30s). (Architecture §7.8.1.)
- [ ] **`trigger_data_change`** block (webhook / poll+watermark / platform-native). (Spec §3.6.)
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
(`storageAdapter`, R2) · ✅ logic/http/web_search/chat_input (no adapter) · ✅ triggers passthrough.
