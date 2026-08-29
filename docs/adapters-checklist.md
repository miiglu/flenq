# Flenq — Adapter Build Checklist (Phase B runtime)

> Tracks the external-capability adapters the engine needs but that are currently
> **missing or falling back**. Phase A (Save/Load + connections/secrets backend) is
> done; these are the runtime wiring gaps. Each block's *executor* already exists in
> `packages/engine` — only the concrete adapter + `buildRegistry({...})` wiring in
> `apps/engine/src/workflow.ts` is missing. See `docs/architecture.md` §7, `docs/spec.md`.

Legend: ⬜ not started · 🟡 partial · ✅ done

---

## 1. DataAdapter (`data_store` block) — ⬜
Interface: `packages/engine/src/executors/data.ts` (`DataAdapter`). Currently **no concrete
impl exists** and `workflow.ts` does not pass `data` (falls back to `{ ok:false, fallback:true }`).

- [ ] **Concrete impl** `apps/engine/src/adapters/data.ts`:
  - [ ] `platform` — managed multi-tenant D1 (`env.DB`) with **per-owner quota** (track
        bytes/rows per `ownerId`, reject over plan cap). Parameterized queries only.
  - [ ] `postgres` / `mysql` — via **Hyperdrive** (`env.HYPERDRIVE.connectionString`).
  - [ ] `rest` — fetch-based (generic JSON API).
  - [ ] `d1` — user's own D1 binding (future).
- [ ] **`resolveConnection`** — map `connection` → Secrets Store secret (in `apps/api`)
      resolved at run start; secrets fetched once, injected into adapter (not in metadata).
- [ ] **Per-owner quota** enforced in adapter (plan-tiered size cap). (Spec §3.4, §4.4.)
- [ ] **Wire into `workflow.ts`**: `data: dataAdapter(env, { secretsFetcher })`.
- [ ] Unit tests (platform insert/select/quota reject; sql-injection guard).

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

## 3. MemoryStore (`agent` + `memory` blocks) — ⬜
Interface: `packages/engine/src/memory.ts` (`MemoryStore`). Only `InMemoryStore` (per-run,
not durable); `workflow.ts` passes no `memory` (agent history lost between turns/instances).

- [ ] **Durable impl** `apps/engine/src/adapters/memory.ts`:
  - [ ] `session` store on D1 (`journals`/`memory` table) or KV (`SESSION_STATE`) keyed by
        `mem:<memoryKey>`.
  - [ ] `d1` / `r2` variants (spec §3 memory block).
  - [ ] `retentionDays` eviction.
- [ ] **Wire into `workflow.ts`**: pass to both `agentExecutor(adapter.ai, memoryStore)` and
      `memoryExecutor(memoryStore)`.
- [ ] Vector memory backend (embedding + Vectorize) — **deferred** (note in checklist, not built).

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
