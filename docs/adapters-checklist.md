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
- [x] **`resolveConnection`** — `d1SecretsResolver(db)` reads shared D1 `connections` + `secrets`
      in-process (secret `value` never over HTTP). **Requires the engine `DB` to be the same D1
      the API writes** (shared multi-tenant store) — deployment binding change if not already.
- [x] **Per-scope quota** enforced in adapter (plan-tiered size cap configurable via `quotaBytes`).
      (Spec §3.4, §4.4.) *Note:* runtime scope is currently `sessionId` (executor doesn't yet pass
      `ownerId`); threading `ownerId` from the run context is a small follow-up.
- [x] **Wire into `workflow.ts`**: `data: dataAdapter({ db: this.env.DB, secretsResolver: d1SecretsResolver(this.env.DB) })`.
- [x] Unit tests (BYOD contract + raw-SQL guard) — `apps/engine/tests/data-adapter.test.ts`.
      **Pending:** platform D1 integration test (insert/select/quota reject) needs a live D1.
- **Scale target:** migrate `platform` mode from the shared D1 to **DO-SQLite** (`DataStoreDO`,
  per `ownerId`/`flowId`) — architecture §7.10. D1 impl remains valid for low volume.

## 2. ChatAdapter (`chat_output` block) — ⬜
Interface: `packages/engine/src/executors/chat.ts` (`ChatAdapter`). No impl; `workflow.ts`
does not pass `chat` (falls back to `{ sent:false, fallback:true }`).

- [ ] **Concrete impl** `apps/engine/src/adapters/chat.ts`:
  - [ ] `web-chat` default — push reply to the live session (Durable Object `SESSION_STATE`
        + WebSocket, or poll). Must carry `media` refs (R2 `/media/{key}` URLs).
  - [ ] Channel send stubs for WhatsApp/Telegram/Email/Gmail/SMS (BYO creds via Connection)
        — Phase C; mark interface now, implement later.
- [ ] **Wire into `workflow.ts`**: `chat: chatAdapter(env)`.
- [ ] Attach `media` (from `media.put` output) to the sent message.
- [ ] Unit test (web-chat send records messageId).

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
- [ ] **`callFlow` seam** (custom block wired + agent callable) — shared by `customExecutor`
      and `toolRunner`. Not built. (Spec §3.2.)
- [ ] **`code` block / agent code-mode** sandbox — `@cloudflare/codemode` `DynamicWorkerExecutor`
      (network-blocked, 30s). (Architecture §7.8.1.)
- [ ] **`trigger_data_change`** block (webhook / poll+watermark / platform-native). (Spec §3.6.)
- [ ] **Custom block type** (user-authored palette node). Separate from callables.
- [ ] **Connections Settings UI** (backend exists; editor has no UI to create/edit secrets).

---

## 5. Already wired (for reference — not on the checklist)
✅ `ai` (`workersAiAdapter`, Workers AI + AI Gateway) · ✅ `browser`
(`stagehandBrowserAdapter`, Stagehand + Browser Rendering) · ✅ `media`
(`storageAdapter`, R2) · ✅ logic/http/web_search/chat_input (no adapter) · ✅ triggers passthrough.
