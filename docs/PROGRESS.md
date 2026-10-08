# Flenq — Implementation Progress

Capture of what has been **built in the codebase** (editor + engine), as of this session.
Planning/business spec in `docs/spec.md`; architecture in `docs/architecture.md`.

> Status legend: ✅ done · 🟡 partial (UI done, runtime stub) · ⬜ not started

> **Phase A (persistence) — nearly finalized:** ✅ Editor Save/Load (web → `apps/api` → D1)
> confirmed working; ✅ `connections`/`secrets` backend built. Only the **real `DataAdapter`**
> (Hyperdrive/REST) + `resolveConnection` + per-owner quota remain before persistence is fully
> closed. Runtime (Phase B) is scoped as a **static-interpreter-first / Dynamic-Workers-hybrid**
> design (see `docs/spec.md` §2).

> **Active build (this session) — "Booking Concierge + Follow-up Engine"**: see
> `docs/booking-concierge-followup-v1.md`. Current status: ✅ Tg Tier-1 buttons + callback
> delivery verified end-to-end (webhook `allowed_updates` incl. `callback_query`); ✅ Tg
> **Tier 2** (2026-10-03, uncommitted): polls (`sendPoll`/`stopPoll` + `poll_answer`
> InboundEvent on the chat lane), rich inbound (contact/location/venue → structured
> payload, audio/video/sticker media kinds), outbound albums (`mediaGroup` → one
> `sendMediaGroup`), forward/copy/pin + `replyTo`, `@username` chat targets,
> `allowed_updates` grew `poll`/`poll_answer`, `telegram_output` gained
> `kind`/`*Config`/`pin`/`forwardTo`/`replyTo`/`mediaGroup` config; ✅ **Cloudflare Web Search**
> (2026-10-04, uncommitted): `platform` provider routed through `env.AI.websearch()` (Exa default,
> Ceramic/Linkup options, AI Gateway billing + optional BYOK alias) with legacy providers locked
> behind an `Unlock BYO providers` toggle, engine compat date → 2026-10-03; ✅ builder knowledge
> gaps closed (voice + text prompts: Telegram Tier 1/2 section, wait event kinds, web-search guide,
> `set_prop` structure hints for keyboard and `*Config` objects); ✅ `telegram-tier2-playground`
> template; ✅ Tier 2 `*Config` fields now form editors (kind-gated, no JSON placeholders) — all
> suites green (connectors 108 / tg-worker 75 / engine 249 / engine-app 318 / shared 126 / web
> typecheck); ✅ binding
> discoverability fixed both layers (channel/listen-aware curated tree in `bindings.ts`;
> `chatInputExecutor` channel pin from `nodeType`); 🔄 **Step 1** redesigned
> booking-concierge flow (tap-switch → `payload.data`, flow-owned tap replies, buttons only on
> OFFER) — 3 open decisions; ⬜ **Step 2** `Send to chat` (explicit chat target on outbound);
> ⬜ **Step 3** reminder/follow-up agent + Function sub-flow; ⬜ SQL console / table-editor upgrade
> for platform DBs (JSON record store, no raw SQL).

---

## 1. Blocks added / upgraded

### Agents & Memory ✅
- **`agent`** block — model-agnostic ReAct loop (`TOOL:` / `ANSWER:` protocol), tool-calling
  via `toolRunner`, `memory` input port, `systemPrompt`/`prompt` bindable.
- **`memory`** block — store declaration (`session`/`d1`/`r2`), `sessionKey`, `maxTurns`,
  `retentionDays`. Source-only (no input port); wired into an agent's `memory` input.
- **`ai`** block — stateless one-shot chat (distinct from `agent`).

### Media & Voice (Phase 1 — Steps 1–5) 🟡
- **`MediaAttachment`** shared model (`@flenq/shared/message/media`) — ``kind``
  `image|audio|video|voice|file`, `url` (engine proxy `/media/{key}` or external), ``key``,
  `contentType`, `size`, `name`, `durationMs`, `meta`; rides `Message.media`` on both
  directions (chat adapter → DO `ingest`/`send`/`handleInbound` → `ChatPanel`).
- **Inbound media plumbing** — `chat_input` exposes attached media; `chat-session`
  persists/broadcasts/enqueues them; `chat-inbound` maps them onto the `InboundEvent`.
- **`POST /media/upload`** (engine `handlers.ts`, proxied by `apps/api` `/media/upload`) —
  multipart `file` or raw body, allowlist + per-kind caps (**image/audio/voice 10 MiB,
  video 50 MiB**, file 5 MiB), R2 write namespaced `media/{instance}/{session}/…`,
  returns a `MediaAttachment`; optional `kind` hint (recorder uploads → `voice`).
- **StorageAdapter** now accepts audio/video/voice content types and honors a per-object
  `maxObjectBytes` override; existing `/media/{key}` proxy read serves uploads too.
- **Attach / paste / drag-drop composer (spec §5, Step 6)** — `ChatPanel` now uploads
  attachments (paperclip picker, clipboard paste, drop zone) straight to `POST /media/upload`
  (via the API proxy) with per-draft status chips (uploading spinner / done check / error +
  reason, remove X), local image thumbnails, upload blocks send until ready, and sends media
  alongside text on both the WS frame and the HTTP `/chat/<session>` fallback. Engine
  `chat-session` `/message` route now passes `media` through like the WS path. Media-only
  messages allowed. Fix: **relative `/media/{key}` refs are now prefixed with the engine
  host in `MediaCard`** (`resolveMediaUrl`) — the page origin doesn't serve `/media/`, so
  uploads/attachments were rendering broken until the browser hit the engine worker that
  owns R2. **Media sniffing tightened** (`extractMedia`): only engine-owned `media/…` keys or
  a media `contentType` count as media — stray `{url, key}` data/achievement records no longer
  ride along on every agent reply (regression test). Tests: `packages/engine` **163/163**,
  `apps/engine` **165/165**, web tsc + prod build clean.
- **Vision (spec §2.3)** — `MediaRef` normalized image input on `AiAdapter.generate`/
  `generateStream` (`images`); `MODEL_VISION`/`visionModelFor` swap a Workers AI text model
  to `@cf/meta/llama-3.2-11b-vision-instruct` when images are attached (BYOK
  openai/claude/gemini stay as-is); Workers AI `image_url` base64 content blocks, OpenAI
  `image_url`, Claude `image` base64 `source`, Gemini `inline_data`; `ai` block config
  `image`/`images`; URL refs auto-downloaded to base64. Tests: `apps/engine` **165/165**
  (7 new: swap/keep/block shapes for all 4 providers + stream).
- **Vision model override (agent + AI inspectors)** — new **`visionModel`** property on both
  blocks (dropdown: Automatic → llama-3.2-11b-vision; a pinned model; **No vision / off /
  disabled** to ignore images entirely). Threaded through `AiAdapter` options →
  `visionModelFor`. Exposed from `@flenq/engine` (`visionDisabled`). BYOK multimodal models
  still win regardless. Tests: `packages/engine` **159/159** (+6: executor forward/drop +
  override/off/BYOK matrix), `apps/engine` **165/165**.
- **Vision block + agent tool (spec §2.3)** — new `vision` block/executor: analyzes a single
  image (`/media/{key}` ref or https URL — adapters resolve engine media from R2) and returns
  a text `description`. Registers as a selectable agent tool via the shared executor registry
  + `AGENT_TOOL_BLOCK_KEYS`/Tools dropdown; the agent's mediaNote now lists attachment URLs so
  it can call the tool on demand. Dedicated **`imageModels`** dropdown (image-understanding
  models only — Platform = llama-3.2-11b-vision-instruct; BYOK = multimodal lists) so text-only
and vision models never mix in the same picker; Platform model names shown bare (no `@cf/…`
paths) with full values underneath. **Model pickers now render brand logos** (`@lobehub/icons`):
AI / Vision / agent model dropdowns show the provider logo next to each model name (Meta,
OpenAI, Claude, Gemini, Mistral, DeepSeek, Qwen, Zhipu/GLM, Google, Replicate, Stability;
Automatic/No-vision get neutral marks). Tests: `packages/engine` **163/163** (+3 vision executor).
- **Agent-returned media (spec §3, tool-agnostic)** — agent executor collects media from
  tool observations by **shape** (`url` + `key`, or url + image/audio/video content type),
  never by tool name — screenshots, `media.put`, a future `image_gen`, nothing privileged,
  nothing defaulting to browser. Carried deduped on the agent output as `media`;
  `chat_output` attaches upstream-produced media when it has no explicit media wiring.
  Fixes the "everything becomes a browser tool" misroute: a bare-JSON blob like
  `{"action":"search","query":…}` now maps to `web_search`, `{"method":…}` →
  `http_request`, and `action` alone → browser as the fallback. Tests: `packages/engine`
  **159/159** (+6 total: agent media carry + chat_output upstream fallback + explicit-override; vision override + off + BYOK matrix).
- **Chat render hardening (§2.4/§7)** — one bubble per message, direction-aware order:
  user = photo(s) then caption; assistant = text then produced media (tools return
  material trailing the explanation). Image cards click-to-open; file cards show
  name + size + download. Live-browser overlay no longer mirrors every tool as
  `browser tool: …` — only real browser actions appear there (ChatPanel renders the rest).

### Data Store / Query 🟡 (inspector done, persistence stub)
- Full **CRUD** operations: Select / Insert / Update / Delete / Query (raw SQL).
- Production-grade inspector (`DataStoreRenderer`):
  - Conditional fields per operation (table/columns/where/values/sql/limit).
  - **Connection** picker (BYOD) — `loadOptionsMethod: "connections"`.
  - **Action preview** tile (live summary of the operation).
  - **`Values` Key-Value editor** (`KeyValueEditor`) — no hand-typed JSON; raw-JSON toggle.
  - Bind picker on `where`/`sql`.
- Engine `dataExecutor` + `DataAdapter` interface coded and type-correct; **no real
  adapter implemented** (runs in `fallback` mode until `adapters.data` is wired).

### Web Search ✅ (inspector + engine)
- **`web_search`** block — providers: **Platform (managed)**, Brave, Tavily, SerpAPI, **Google**.
- Default = **Platform (managed)** (API key hidden; secret lives in Settings).
- **Platform backend (2026-09-06)**: keyless DuckDuckGo HTML scrape by default; block `endpoint`
  (SearXNG JSON) and managed Google (`SEARCH_API_KEY`+`SEARCH_CX`) are ordered overrides (§3.14). The
  agent's `web_search` tool is pinned to `platform` — the model sees only `query`/`count`/`language`,
  never provider or keys.
- **Cloudflare Web Search (2026-10-04)**: `platform` now calls `env.AI.websearch()` through the
  account AI Gateway (`FLENQ_AI_GATEWAY`, default `default`), `searchProvider` = exa (default) /
  ceramic / linkup, optional `byokAlias` for a gateway-stored provider key; wired via
  `apps/engine/src/adapters/search.ts` in all three registries. Order: block `endpoint` (SearXNG) →
  Cloudflare Web Search → legacy managed Google → DDG scrape (failures without a `byokAlias`
  fall through). BYO providers hide behind the block's `Unlock BYO providers` toggle; the agent
  tool pins `searchProvider`/`byokAlias` from tool config, never from model args.
- `cx` shown only for Google; `env:` jargon removed.
- **Query is a Dynamic field** → Bind picker.
- Engine `webSearchExecutor` (fetch-based) normalizes all providers → `{ results: [...] }`.
- Listed as an **agent tool**.

### Logic (earlier session, verified working)
- `condition` (If) with `ConditionBuilder`, `switch` (Router) with `SwitchBuilder`,
  `delay`, `datetime` renderer, options loader (`loadOptionsMethod`).

### Wait / Listen ✅ (v1 — inbound-event block)
- **`wait_for_inbound`** (Triggers) — surfaces the inbound event that woke the current
  turn as a first-class output (`message`, `payload`, `channel`, `timestamp`, `event_id`)
  so downstream blocks bind `{{step.<id>.message}}` / `{{step.<id>.payload.x}}`.
- Palette icon (`Hearing`), inspector `notice` explainer; loops are untouched (still always
  listen) — this is a *visible handle* on the engine's existing `step.waitForEvent` park,
  not a new parking primitive.
- Engine: run input is now **threaded to the interpreter** (`ExecutorInput.input`); the
  `chat_input` block reads the run-input message/channel; condition + switch executors
  resolve nested `{{step.*}}` bindings in left/right values (they previously only resolved
  top-level keys).
- Bugs fixed along the way: `INBOUND_EVENT_TYPE` renamed `flenq.inbound` → `flenq_inbound`
  (Cloudflare rejects dots in `waitForEvent` types).
- Out of v1: mid-flow park (checkpoint split), agent-invoked waits, configurable event
  types / approve-reject racing, conditional listening.
- Full design record: `docs/events-and-wait-v1.md` (model, CF research, buffering
  semantics, queue/ingestion, v1 in/out scope, data-change trigger plan + state).

### Event inlet + consumer ✅ (unlocks real execution testing)
- **`POST /events`** engine route (`apps/engine/src/handlers.ts`) enqueues an `InboundEvent`
  onto `INBOUND_QUEUE` — the seam the UI "Run/Test" button, web chat, and webhook trigger will
  use. Plain chat-string shorthand (builds a `Message`) and full webhook/cron/data_change
  payloads supported; defaults fill `event_id` (uuid), `type` (`message`), `timestamp`.
- `handleFetch` / `queueMessages` extracted from `index.ts` into a module free of
  `cloudflare:workers` value imports → directly unit-testable (`tests/ingress.test.ts`: 8 tests).
- **`INBOUND_EVENT_TYPE` moved** to `apps/engine/src/inbound.ts` (re-exported from `workflow.ts`).
- Enables the local loop **create → turn 1 → park → `POST /events` → consumer → resume → journals**.

### Data change trigger 🟢 (surface + listener + wiring done)
- **`trigger_data_change`** (Triggers) — fires when selected data changes; no input port.
- Settings: **Connection** (BYOD), **Table**, **Watch mode** (`platform` managed /
  `poll` interval / `webhook` push, default `platform`), **Check every** seconds shown only
  in Poll mode (conditional field in the inspector). **Row change** selector (Any/Added/
  Changed/Removed; `Removed` marked webhook/platform-only in the inspector).
- Palette + canvas icon (`DataTable`, teal); jargon-free `notice` explainer.
- **Listener built** — per-trigger `PollTrigger` DO (`apps/engine/src/durable/poll-trigger.ts`):
  cursor + alarm co-located, `POST/DELETE /poll-triggers` control routes, pure testable core in
  `poll-core.ts` (param-SQL watermark delta), enqueues `data_change` events onto the queue.
- **Trigger→instance wiring + ingestion built (2026-09-01)** — `POST /instances` provisions
  each trigger's machinery from a shared graph scan (`@flenq/shared` `collectTriggerWiring`):
  PollTrigger DOs (poll), DataStore DO watches (platform), public `POST /webhooks/{path}`
  routes (webhook, registered by the API), and `SchedulerTrigger` DOs for `trigger_scheduler`
  (cron / fireAt alarm fire path). **Scheduler test-vs-deploy lifecycle done (2026-09-04, spec
  §3.12):** `instanceMode` (`"test"` fires-once-then-destroys vs `"deploy"` recurring) threaded
  from API `createInstanceService`; `pause/start/dispose` verbs + `PATCH /scheduler-triggers`
  controlled by API `controlInstanceService`. Remaining: teardown on instance delete for
  poll/platform/webhook triggers + webhook secrets (see docs/events-and-wait-v1.md §8).

---

## 2. Editor (canvas + inspectors)

### Block catalog → canvas
- `FlowCanvas` `nodeTypes` derived from `BLOCK_TYPES` (no hard-coded list) — agent/memory/etc.
  now render.
- `BaseNode` renders **input handles per block** (`inputs` array), guards empty inputs
  (Memory has none), **output labels** right-aligned next to the dot, **kebab menu** +
  right-click **context menu** (Delete / Duplicate / Select).
- Per-block **icons** with group accent colors: agent=Chip, memory=Book, data_store=DataBase,
  switch=Split, web_search=Search (teal), media=Document, etc.

### Per-block inspectors
- `PropertyRenderer` dispatches by `prop.type`; custom renderers: `ConditionBuilder`,
  `SwitchBuilder`, `CodeRenderer`, `DatetimeRenderer`, `ToolsRenderer`, `DataStoreRenderer`,
  `KeyValueEditor`, `BindingPicker`.
- **`CodeRenderer`** — JSON validation (empty = valid, not an error), Dynamic tag, plain
  placeholders/descriptions (no `{{ }}` jargon in UI text).

### Binding picker (no more manual `{{ }}`)
- **`BindingPicker`** — click-to-insert popover on every **Dynamic** field (ai, agent,
  store where/sql, web_search query, KV value rows). Lists upstream blocks + output fields
  and inserts `{{ step.<id>.<field> }}`.
- `computeBindSources` walks edges to find upstream nodes.

### Canvas UX
- **Undo/Redo** — coalesced history (400 ms), toolbar buttons + Ctrl/Cmd+Z / Shift+Z / Ctrl+Y.
- Export/Import single node as JSON.
- Fixed: duplicate/delete crash (change objects vs Node[]), empty-input handle guard,
  `{{ }}`-jargon cleanup, invalid-JSON-on-empty fix.

### Palette fix
- `Channel` group added to `groupOrder` so the **HTTP Request** block is visible (was hidden).

---

## 3. Engine

- `agentExecutor` — ReAct loop, `memoryKey`, `toolRunner`.
- `memoryExecutor` + `memory.ts` (`MemoryStore` interface, `InMemoryStore`).
- `dataExecutor` + `DataAdapter` (select/insert/update/delete/query).
- `webSearchExecutor` (Brave/Tavily/SerpAPI/Google/Platform).
- `httpExecutor`, `browserExecutor`, `mediaExecutor`, `aiExecutor`, `chat*Executor`,
  `condition/delay/switch` executors.
- `registry.ts` — `buildRegistry(adapters)`; `trigger_http_webhook`/`trigger_scheduler`
  passthrough.
- `interpreter.ts` — `runTool` (runs another block type inline) + memory resolution via the
  incoming `memory` edge.
- **135 engine tests pass** (agent loop, memory, wire resolution, data, web search, browser
  handoff/sessionId, …) across 6 files; `apps/engine` **143/143** across 11 files.

---

## 4. Key design decisions (locked)

- **Triggers have no input port** — they are entry points (webhook fires on request,
  scheduler on cron). They are *not* tools.
- **Tools** = built-in action block *types* run inline by name.
- **Custom block** = a user-authored, reusable block that appears in the palette and is
  **wired on the canvas** like any native block (usable in *any* flow, not agent-specific).
  It encapsulates logic or a sub-flow; other users could publish it to the marketplace.
- **Callable function (agent tool)** = a user-authored sub-flow the **AI agent invokes at
  runtime by name** (`TOOL:`). Distinct from a custom block: custom block = *wired*; callable =
  *model-called*. They share "reusable user logic" but are **separate building blocks**.
- **Binding** = `{{ step.<id>.<field> }}` resolved at runtime; wire = execution order,
  binding = data reference.
- **Memory** works by **wiring** (Memory → Agent `memory` port), not by binding.
- **Store** persistence is intentionally a stub awaiting the `DataAdapter` + connection layer.
- **Custom block ≠ callable function ≠ template.** Custom block = wired palette node
  (references a sub-flow). Callable function = user sub-flow the **agent** invokes by name
  (`TOOL:`). Template = pasted nodes (not a block). Custom block + callable share the
  `callFlow` seam but are separate surfaces.
- **`callFlow`** runs a saved sub-flow in a scoped/namespaced context (prefixed node IDs),
  depth-guarded + cycle-detected; extracts exposed outputs. Used by `customExecutor` (wired)
  and `toolRunner` (agent callable). **Built** (`packages/engine/src/interpreter.ts` →
  `callFlowImpl` + `CallFlow*` types); sub-flow inputs surfaced via `{{globals._input.*}}`
  (added `globals.` binding support to `@flenq/shared` bindings). The two surfaces
  (`customExecutor`, `toolRunner`→callable) are still to be wired on top.
- **Tools vs callable.** Built-in tools (block *types*) run via `runTool` — **already works**.
  Callables run via `callFlow` (pending). `agent.tools` is an allowlist; ReAct loop feeds
  tool observations back. Agent built-in tool usage is functional today; callables need `callFlow`.
- **Data adapter (BYOD).** `connection` → `resolveConnection` (Secrets Store) →
  `buildDataAdapter` (`platform` D1 / Hyperdrive `postgres`+`mysql` / `rest` fetch). Per-owner
  **quota** enforced in the adapter (plan-tiered size cap on shared D1). **Parameterized
  queries mandatory** (no SQL injection). Drizzle to unify D1+Postgres.
- **Connectors taxonomy.** Channel connectors = per-Worker ingress (WhatsApp/Telegram/email/…);
  action blocks = tool blocks, no Worker (Sheets/Calendar/social-post). Blocks are executors,
  not per-Worker. (Source: `docs/architecture.md` §7.5.)
- **Event / change triggers.** A `trigger_data_change` block (no input port) fires a flow on
  source changes via **webhook** (push: Airtable/Notion/Supabase/Graph), **poll + watermark**
  (Google Sheets / BYOD DB without webhooks; cursor in KV/D1), or **platform-native** (managed
  D1 adapter publishes a write-event). Mirrors n8n's "On new row" triggers.
- **Runtime model (decided): static-interpreter-first, Dynamic Workers as an enhancement (hybrid).**
  v1 = `apps/engine` as a **normal Workflows Worker** with our interpreter (graph is *data*;
  triggers call `env.WORKFLOWS.create({ params: { flowId } })`). Later adopt **Dynamic Workflows**
  (`@cloudflare/dynamic-workflows`) for per-flow sandbox isolation and `@cloudflare/codemode`
  `DynamicWorkerExecutor` for the untrusted `code` block. Full spec + business model in
  `docs/spec.md` (§2, §4).
- **Storage architecture (decided).** Engine stores split by state, each isolated per entity:
  `data_store` platform → **our DO-SQLite** (`DataStoreDO`, per owner/flow; scale upgrade from v1
  D1); `data_store` BYOD (postgres/mysql/rest) → **direct TLS** to the user's DB (no DO/Hyperdrive);
  `memory` (agent) → **our `MemoryDO` + Vectorize** (SQLite source of truth + Workers AI embeddings;
  Cloudflare Agent Memory retained as optional managed swap);
  media → R2; cache/secrets → KV; journals → D1 (→ Queue). Runtime **resolver bridge** needed
  (engine `DB` ≠ api D1) for BYOD to resolve at runtime.   (Architecture §7.10, spec §3.8.)
- **Agent capability stack (decided).** One multi-modal `agent` orchestrates tools and can live inside a
  workflow: model (Workers AI/AI Gateway), memory (Agent Memory — wired), vision (Workers AI multimodal —
  planned `vision` block), web computer-use (Browser Run — built), local compute (`@cloudflare/computer`
  workspace — planned `computer`/`code` block, early preview), plugins/skills (remote MCP servers — planned
  `mcp` tool type), multi-channel chat (connectors + `ChatAdapter`). Users compose all on the canvas, no code
  (spec §3.9, architecture §7.11).

---

## 5. Pending / not yet built

- ✅ **Real `DataAdapter`** (D1/Postgres/MySQL/REST) — `platform` (managed D1 + quota), `rest`,
  and **`postgres`/`mysql` direct TLS** (no Hyperdrive) all built and **wired into
  `apps/engine/src/workflow.ts`** (data_store block no longer falls back). `resolveConnection` via
  `apiSecretsResolver` — calls the API's internal endpoint over the `API` service binding, so engine `DB` ≠ api D1
  no longer blocks BYOD (the api owns the `connections`/`secrets` tables). Per-scope quota enforced.
  *(Full plan → `docs/adapters-checklist.md`.)*
- ✅ **Editor Save/Load wiring** — `apps/web` calls `POST/PATCH/GET /agents` (flowGraph); connection
  picker fetches `/connections`. **Confirmed working** end-to-end.
- ✅ **Connections/Secrets backend** — built (POST/GET/DELETE `/connections` + `/secrets`, RBAC,
  value never returned). Settings **UI pending**.
- ⬜ **Runtime (Phase B):** wire triggers → `env.WORKFLOWS.create()` on the static Workflows Worker;
  later the Dynamic Workflows Loader (`docs/architecture.md` §7.8). `apps/engine` interpreter already
  exists (`workflow.ts` + `packages/engine`).
- ✅ **Chat adapter** — `chatAdapter(env)` + `ChatSession` Durable Object (WebSocket + history buffer)
  deliver `web-chat` replies per session; other channels are safe deferred connectors; wired into
  `workflow.ts`. **Inbound now wired too**: `ChatSession` enqueues visitor messages (`ws.onmessage` +
  `POST /message`) as `InboundEvent`s on `INBOUND_QUEUE` (fires the parked instance); engine proxy
  route `POST|WS /chat/<sessionId>` → DO. Pure event builder (`chat-inbound.ts`) + proxy tests.
  Frontend WS client shipped in **ChatPanel** (`apps/web/app/components/editor/ChatPanel.tsx` —
  auto-reconnect, tool-card + handoff + heartbeat event handling). (Architecture §7.11, spec §3.9.)
- 🔮 **IoT / device channels (envisioned)** — IoT is a connector+trigger extension, not a new runtime:
  Cloudflare **Pub/Sub (MQTT)** for device telemetry ingress, `DataStoreDO` per-device state, `device_command`
  as the actuation analog of `chat_output`, agent+vision+memory for intelligence. Documented in spec §3.10,
  architecture §7.12. (Cloudflare Pub/Sub is beta — main maturity risk.)
- ✅ **Durable semantic memory — our `MemoryDO` + Vectorize** — the `memoryStore(env, scope)` factory
  (`apps/engine/src/adapters/memory.ts`) cascades `MEMORY` → `AgentMemoryStore` (managed Cloudflare
  Agent Memory) · `MEMORY_DO` → `DoMemoryStore` (our production default) · neither → KV-only
  transcript. `DoMemoryStore` = a `MemoryDO` per installed agent (SQLite `memories`, scoped by resolved
  memory scope, deduped by content hash) + shared Vectorize index `flenq-memory` (768-dim
  `@cf/baai/bge-base-en-v1.5`, metadata `agentId`+`scope`) + keyword `LIKE` fallback.
  `recall(key, query)` → embed → vector top-K → hydrate from SQLite → `## Recalled memory` bullets;
  `remember(key, content)` → explicit fact. `MemoryStore` interface + `workflow.ts` wiring unchanged.
  Agent Memory beta proved gated (not allowlisted → `10018`; remote-only broke dev) → our own build is
  the default. Tests: memory-adapter + memory-core (see below). (Architecture §7.10, spec §3.8.)
- ✅ **Automatic memory extraction (Agent Memory-mirrored)** — `append()` mirrors turns into the
  `MemoryDO` (`mirrorTurns`), which re-arms its idle alarm per turn; at idle (~20s) it batches
  oldest-first un-mined turns and LLM-extracts (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) memories
  classified as **fact/event/instruction/task**, content-addressed dedupe, **topic-key supersession**
  (facts/instructions supersede same-topic rows; latest recalls, history preserved), vector-indexed via
  the same path as `remember`. Failed/empty batches keep turns and retry; mined turns cleared only on
  success; KV transcript is the verbatim safety net. Never runs per-model-turn — idle batching only.
  (Architecture §7.10, spec §3.8, adapters-checklist §3.)
- ✅ **wrangler per-env bindings fixed** — wrangler does NOT inherit `durable_objects`/`workflows`/
  `queues`/`browser`/`ai`/`vectorize` into named environments (silently dropped on `-e staging|prod`).
  `apps/engine/wrangler.jsonc` now declares all of them in `staging` + `production`, with per-env
  account-level resource names: queue `flenq-inbound-{staging,prod}`, vectorize `flenq-memory-{staging,prod}`
  (DO class names stay identical — DO classes are per-Worker namespaces, no collision).
  `wrangler deploy -e staging|production --dry-run` validate clean with the full binding set.
- ✅ **Platform `data_store` → `DataStoreDO` (DO-SQLite)** — `data_records`/`data_quota` migrated from
  shared D1 into a per-owner Durable Object (`apps/engine/src/durable/data-store.ts`, addressed via
  `idFromName(ownerId)`). Storage logic is pure + testable (`apps/engine/src/adapters/platform-store.ts`,
  over a `SqlLike` surface) and executed against the DO's SQLite. Adapter routes platform mode to the DO
  when `DATA_STORE` is bound, with the legacy D1 path kept for local dev. Quota + injection-safe `where`
  builder preserved. (Architecture §7.10, spec §3.8.)
- ✅ **Connection resolver bridge** — engine `DB` (`flenq-dev`) ≠ api `DB` (`flenq-api-dev`); the engine now resolves
  BYOD `connections`/`secrets` at runtime via a new `API` service binding → API internal endpoint
  (`apps/api/src/modules/internal/internal.route.ts`, gated to service-binding-only by `CF-Connecting-IP` absence).
  `apiSecretsResolver` (`apps/engine/src/adapters/data.ts`) replaces `d1SecretsResolver`, with a D1 fallback for local
  dev. `ownerId` is threaded end-to-end (API provisioning → `AgentParams.ownerId` → `buildDataAdapter` → resolver
  `x-owner-id` + per-call store/query scoping), so BYOD resolution and platform data are owned-scoped. No follow-ups
  remain. (Architecture §7.4, §7.10; `packages/engine/src/executors/data.ts`.)
- ⬜ **`media` catalog block** (engine `mediaExecutor` exists, not placeable).
- ✅ **Vector memory backend** — built as part of durable memory (above): our Workers AI embeddings +
  shared Vectorize index `flenq-memory`, no Agent Memory dependency.
- ✅ **Custom block type** — `customExecutor` (`packages/engine/src/executors/custom.ts`) runs a
  saved/inline sub-flow via `callFlow` and returns its node outputs (namespaced under the node id so
  `{{ step.<id>.<subNode>.* }}` binds). Config: `subFlow`/`flow`, `inputs` (→ `{{globals._input.*}}`),
  optional `outputNodes`. Registered in `buildRegistry` as `custom`. The editor side still needs the
  palette entry + `BlockType` declaration (`block.ts`), but the engine execution path is complete.
  Separate from agent callables.
- ✅ **Callable function (agent tool)** — the agent ReAct loop now resolves a tool entry
  `{ name, subFlow }` and runs the saved sub-flow via `callFlow`, feeding `r.all` back as the tool
  observation; built-in block tools still route through `toolRunner`. `toolRunner`/callable dispatch
  unified in `executors/agent.ts` (`resolveToolMap`). Distinct from the wired custom block.
- ✅ **`trigger_data_change` block** — **surface done**: connection, table, **Watch mode**
  (platform/poll/webhook), **Row change** (any/insert/update/delete), Poll-only interval;
  `DataTable` icon. **Listener built**: per-trigger `PollTrigger` DO (cursor + alarm
  co-located; `POST/DELETE /poll-triggers`; pure, testable core in `poll-core.ts`; param-SQL
  watermark delta; enqueues `data_change` events). **Wiring + ingestion built (2026-09-01)**:
  `POST /instances` provisions PollTrigger DOs / DataStore watches / webhook routes /
  SchedulerTrigger DOs from the shared graph scan; remaining gaps are teardown-on-delete +
  webhook secrets. (`docs/events-and-wait-v1.md` §7/§8).
- ⬜ **AI-assisted builder** (prompt → streamed flow onto canvas) — design agreed, not built.
- 🟡 **AI stream truncation fix + Browser Live View/HITL (design record)** — `docs/browser-live-view-and-stream-v1.md`, locked into spec §3.13:
  Workstream A = `MODEL_MAX_OUTPUTS`/`max_tokens` on the Workers AI path + `finish:"length"` detection (can't silently
  commit a capped reply); Workstream B = `Cloudflare.getLiveView` + `Cloudflare.handoff`, emit `{type:"browser"}`, editor
  card with live iframe + AI transcript. Engine decision recorded: **Chromium (Browser Run) stays default; Kitesurf not
  adopted** (stateless → no Live View/HITL, beta, WPT gaps). **Workstream A shipped (2026-09-05)**: per-model
  `MODEL_MAX_OUTPUTS` table + `maxOutputTokensFor`/`resolveMaxOutputTokens`, `max_tokens` always sent on Workers AI +
  BYOK, `finish:"length"` → reply marked `truncated` / status "truncated", agent `maxOutputTokens` prop, engine 122/122,
  api 83/83. **Workstream B shipped end-to-end (2026-09-05)**: browser action **registry rewrite** (per-action params
  schemas → real `describeTools` tools; aliases `navigate/agent/ai_extract/input/type/search`; unknown-action hard errors)
  + **Quick Actions** (`content/markdown/links/json/pdf/snapshot/scrape/scroll_to` via adapter `quickAction()` +
  `capText`/`capJson`) + real `act()`/click/fill via Stagehand; **agent-loop hardening** (balanced multi-TOOL parsing,
  unknown-tool recovery observations, `flushStream` protocol suppression); structured **`{type:"tool"}` events**
  replacing legacy `status:"tool"`; adapter `liveView()` auto-mint + `handoff()` + `keep_alive`; editor **LiveViewOverlay
  redesign** (portrait bottom-right dock, full-width live iframe + slim bottom AI-activity console with KIND_DOTs, header
  LIVE pill) + **ChatPanel tool cards** + chat-side **Approve/Deny** via a **handoff decision mailbox on the ChatSession
  DO** (race native `handoffComplete` vs 1s mailbox poll vs timeout; `sessionId` threaded from `input.globals`); **WS
  heartbeat** (client 30s "ping" + DO `setWebSocketAutoResponse`); `type:"tool"` plus control frames routed in
  `handleInbound`. Tests: `packages/engine` **135/135** (handoff sessionId), `apps/engine` **143/143** (3 new mailbox
  tests + `cloudflare:workers` vitest stub), web `tsc --noEmit` clean. Runtime verification = **redeploy engine+web**
  (user has a deployed staging env; pending harnessed test after deploy).
- ⬜ **Official Carbon theming migration** (currently `theme === "white" ? Moon : Sun`).

---

## 5. Execution visibility + instance lifecycle (agreed plan, 2026-09-01)

> Note: this is a *planned* section (agreed 2026-09-01, not yet built). The existing
> "Pending / not yet built" list remains above; when phases land they move down here as ✅.

Goal: **production-grade, n8n-style execution visibility** — every block in the palette
runs for real, users watch the flow execute node-by-node, and deployed flows behave as
one living instance per flow (or per chat session). Decisions recorded in this session.

### Design facts (current behavior)
- **One agent = one Workflow instance.** `createInstanceService` generates a fresh UUID
  per create; the engine `WORKFLOW.create`s it and it parks at `wait-for-inbound` (24h
  timeout). Re-running the editor **Run** spawns a *new* instance every time (zombies) —
  the old one stays parked until timeout.
- **Every flow parks after every turn** (`while(true) { collect-inbound → run-turn →
  waitForEvent }`). There is no "end of flow" concept: flows sleep indefinitely until the
  24h timeout kills them, and nothing re-arms the park.
- **Chat is NOT multi-user safe:** all sessions share the agent's single instance →
  state (memory/journals) collides across users. `ChatSession` DO and the chat adapter are
  already session-scoped, but the *instance* is not keyed by session.
- **Journals are engine-owned, in the engine D1.** The API's D1 is a different database,
  so `GET /journals` on the API used to read an empty table. Fixed 2026-09-01: engine
  exposes `GET /internal/journals` (token-gated via `INTERNAL_TOKEN`, Drizzle read) and
  the API proxies it over the `ENGINE` service binding.
- **Journals are completion-only + polled.** Nodes are journaled *after* they finish
  (`success`/`error`/`outputJson`); the UI polls at 1.5s. Fast flows therefore light all
  nodes green at once — no running pulse, no sequence, no path.

### Phase 1 — Instance lifecycle (foundation)
- **Resume-or-create**: `POST /instances` (and the deploy path) reuses a parked instance
  instead of always creating:
  - keyed **per flow** (`agentId`) for webhook/cron/poll/data_change (singleton),
  - keyed **per session** (`agentId + sessionId`) for chat (multi-user isolation),
  - editor **Run** keeps creating fresh instances (testing ground, by design).
- **Terminal state**: flows either re-arm their park (always-on: webhook/cron/deploy) or
  end explicitly (graph completes without a wait → instance completes and frees itself).
- **Run history records**: `instances` rows + status transitions (running/ended/errored)
  power the Runs-history UI (Phase 4).

### Phase 2 — Full telemetry (the "4 things" + streaming)
- **Node-start events**: engine emits `node.running` before a node executes (extend the
  interpreter's `onNode` hook → journal `status: "running"` rows), then `node.completed`
  with success/error/output.
- **Path + turn in journals**: record the edge taken (source→target) and the turn number,
  so branch animation is factual (condition/switch true/false) across multi-turn flows.
- **Run lifecycle**: `run.started` / `run.finished` with explicit end — UI stops cleanly.
- **SSE stream** per instance (replaces 1.5s polling) for genuine real-time delivery.
- **Fail-loudly**: executors return `{ ok: false, error }` when a required adapter/binding
  is missing instead of silent `fallback: true` — a red node with a reason, never a green
  lie. (ai/browser/chat/data/media/memory executors today fall back silently.)

### Phase 3 — Execution visualization (UI)
- **Sequential check badges**: per-node status overlay (✓ green / ✕ red / spinner ⏳),
  revealed in execution order (journals by `createdAt`), paced ~300–500ms per node so
  fast flows still narrate a sequence (n8n-style display replay; slow blocks are genuine).
- **Animated edge activation**: an edge lights up + animates only when the token travels
  source→target (based on Phase 2 path data), so branches show the real path taken.
- **Output panel**: click a node → its `outputJson` (CodeSnippet) + error reason.
- **Run console**: bottom drawer listing executed nodes chronologically with status tags,
  durations, expandable outputs.

### Phase 4 — Run history / version-control UI
- **Runs list** (per agent): instance id, time, status, duration.
- Each run renders its **graph snapshot as it was at that run** (`instances.flow_graph`),
  with a "flow changed since this run" indicator when the current canvas differs.
- Unrelated to editor undo/redo — undo/redo is the in-memory editing buffer (client-only,
  resets on reload) and never interacts with persisted runs/versions.

### Phase 5 — Block confidence (production readiness)
- **Wire remaining adapters in staging**: browser (Stagehand credentials), web_search
  (`SEARCH_ENDPOINT` var); verify AI/data/chat/memory/media already wired.
- **Coverage matrix**: one engine test per executor proving real (non-fallback) execution
  with a mock adapter — condition/switch/delay/wait/http/web_search/custom/ai/agent/data/
  memory/chat/media/browser.
- **Real E2E flows** in staging: webhook → AI → chat-output; cron echo; agent-with-tool;
  data_store write → platform watch fire; multi-session chat bot.

---

## 6. Session log — 2026-09-01 (editor UX + data integrity)

> Build-state capture for the latest session. Earlier entries above remain accurate; this section
> records what changed since.

### `custom` block Test (`callFlow` unavailable → fixed)
- `apps/api/src/modules/test/test.route.ts` — `/test-node` forwards `x-owner-id` (user.id) to the
  engine so sub-flow resolution is owner-scoped.
- `apps/engine/src/handlers.ts` `POST /test-node` — builds `callFlowImpl({ registry,
  inlineStep, resolveFlow: apiFlowResolver(env, ownerId) })` and injects `callFlow` +
  `globals.ownerId` into the executor, so testing a `custom` block runs its saved/inline sub-flow
  instead of throwing.
- `packages/engine/src/executors/custom.ts` — honors `outputNodes`/`declaredOutputs`:
  `callFlow({ outputNodes })` → returns `r.outputs` when declared, else `r.all` (all sub-node
  outputs namespaced downstream as `{{ step.<customId>.<subNode>.<field> }}`).
- `apps/engine/src/adapters/flow.ts` — `apiFlowResolver` now sends `x-flenq-internal-token`
  (mirrors `apiSecretsResolver`); previously tokenless → API `/internal/flows/:id` 403.
  ⚠️ still to re-verify end-to-end: `callFlow: no flow resolved for <id>` may also mean the
  function id doesn't exist for the owner (`resolveUserFlow` owner check).

### Function outputs declaration (All / Manual + auto-fill)
- `editor.tsx` — `createFunctionOutputs { mode: "all"|"manual", values: string[] }` in the
  Create Function modal: All (default) vs Manual node-id chips + **Auto-fill from graph**
  (`rfNodes` ids or `lastOutputs` keys after Test/Run); persisted as `userFlows.outputs`
  (`apps/web/app/lib/api.ts` `UserFlowInput.outputs: unknown`).
- `DeclaredOutputsRenderer` rebuilt — single `path` input per row (label auto = last segment),
  `Live:` preview + inferred-type `Tag`, `{ n fields }`/`[ n items ]` with expandable
  `CodeSnippet` for nested values, `Tile` stack (320px-safe). No duplicate label, no `→` glyph.

### Inspector shell (collapsible rod, right side)
- `apps/web/app/components/editor/InspectorShell.tsx` — collapsed = floating 48px rod
  (`right 12`, `translateY(-50%)`, tooltips below via `Button hasIconOnly iconDescription`),
  expanded = 368px docked (`48px` rail + `320px` panel), 220ms animations, `zIndex` 6/7/8
  (toasts raised to 20 — `editor.module.scss`).
- `editor.tsx` — starts **closed**, `useEffect [selectedId]` auto-opens when a block is selected;
  scroll fix: `PropertyInspector` outer `flex:1 minHeight:0 width:100%`, inner `overflowY:auto`.

### Header + theming
- `HeaderName prefix=""` on editor/landing/login/AppHeader (no "IBM Flenq").
- Palette toggle = `HeaderGlobalAction` — `Apps` (window) icon when collapsed, `Close` X when
  expanded (X blends with palette rail via `palette-active` class, `editor.module.scss:46`).
- Brand accent restored to Carbon blue in `apps/web/app/styles/theme.ts` (white `#0f62fe`,
  g100 `#78a9ff`; previously Tela teal).

### Flow draft (localStorage) removed
- `editor.tsx` — `draftKey` autosave/restore effects and `localStorage.removeItem(draftKey)`
  calls removed (flow only; function-edit dirty logic untouched). `flenq-agent-id` kept.
  ⚠️ dirty detection still raw `JSON` compare of `rfNodes/edges` (includes `selected`/`execState`).

### Data integrity: nested bindings + values JSON
- `packages/shared/src/flow/bindings.ts` — `resolveNodeConfig` now deep-resolves
  (`resolveDeep`): `{{ step.* }}` inside nested objects/arrays (values/headers/body/where)
  resolves before execution (previously only top-level strings, e.g. AI prompts).
- `packages/engine/src/executors/data.ts` — `normalizeValues`: string `values` (raw JSON mode)
  is `JSON.parse`'d before `adapter.store`; invalid text throws `values must be valid JSON`
  (never persisted literally); objects pass through; empty → `{}`.
- Tests: `executors.test.ts` (parse / throw / pass-through), `interpreter.test.ts` (nested
  resolution end-to-end; missing source node → exact binding `undefined`, consistent with
  top-level semantics). **108 engine + 84 shared tests pass.** ⚠️ `packages/shared` must be
  rebuilt (`pnpm --filter @flenq/shared build`) for engine/API/web to see binding changes.

### Notes / open items
- Secrets: `secrets.value` is **plaintext** in API D1 today (comment says encrypted; no code).
  Agreed next: AES-GCM per-owner encryption + `{{ secret:<name> }}` runtime resolution via
  `/internal/secrets/:key`, then move web_search/AI provider keys out of `flow_graph`.
- Staging poll 401 (`connection.resolve.failed` status:401, token present, curl with same token
  → 403/404 works) — needs diagnosis of the service-binding path vs manual curl; likely
  secret/env mismatch between `flenq-engine-staging` and `flenq-api-staging`.
- `callFlow: no flow resolved for e31fba6e-…` — token header added; verify function exists for
  the owner (API `users` table empty in staging).

---

## 6b. Session log — 2026-09-05 (browser Live View + tool cards + chat handoff)

> Full design record: `docs/browser-live-view-and-stream-v1.md` §1–§3b. Everything below is
> **built and unit-tested**; pending = **redeploy** of engine + web to the staging env.

### Browser executor rewrite (registry + Quick Actions)
- `packages/engine/src/executors/browser.ts` — action **registry** (each action declares
  `params`/`optionalParams`/`displayName`); `describeTools` emits real parameter schemas so the
  model stops guessing args. **Aliases**: `navigate→goto`, `agent→agentic`, `ai_extract→extract`,
  `input/type→fill`, `search→google_search`, scroll variants. **Unknown action** → hard
  `{ok:false,error}` observation. **Quick Actions**: `content`/`markdown`/`links`/`json`/`pdf`/
  `snapshot`/`scrape`/`scroll_to`/scroll — deterministic, offloaded from the weak 3B model.
- `apps/engine/src/adapters/browser.ts` — `quickAction()` (+ `capText`/`capJson` bounded) +
  `keep_alive`. Catalog `browser` action options extended (`packages/shared`).

### Agent-loop hardening
- Balanced multi-TOOL parsing, whitespace + `[TOOL]`/`(tool)`/`tool:` variants, empty→continue.
- Unknown tool → `「tool X is not available; choose from […]」` observation, loop retries.
- `flushStream` suppresses raw `TOOL:`/`ANSWER:` protocol text from the visible reply.

### Structured tool events (`type:"tool"`, replaces `status:"tool"`)
- Agent executor emits `{type:"tool", id, name, args, status:"running"|"ok"|"error", summary?,
  error?}` via `emit`; threaded through `runTool`/callable dispatch. Consumed by ChatPanel cards
  + LiveViewOverlay console. Ephemeral (not persisted in history).

### Chat-side Approve/Deny (HITL, + native Live View controls)
- Rationale: CF Workflows delivers `sendEvent` only at `waitForEvent`, never mid-step → the chat
  button can't interrupt `handoff()`. Built a **decision mailbox on the ChatSession DO**
  (`handoff_decision`): WS control frame `{kind:"handoff", action}` → `applyHandoffControl`
  (store + broadcast `status:"decided"`) → adapter `handoff()` **races** native
  `Cloudflare.handoffComplete` vs 1s poll of `getHandoffDecision()` (read-and-clear) vs timeout.
  Approve→`approved-by-chat`, Deny→`denied-by-chat`. `sessionId` from `input.globals?.sessionId`
  passes through adapter/started-emit. `env.ts` `ChatSessionStub` gained
  `set/get/clearHandoffDecision`. UI: "Human review needed" card + Approve/Deny buttons in
  `ChatPanel.tsx`; LiveViewOverlay keeps native CDP Done/Failed.

### Live View overlay redesign (user feedback)
v1 (desktop-wide, short) → v2 portrait **bottom-right dock** (`width:min(480px,100vw-48px)`,
`height:min(720px,100vh-160px)`): full-width live iframe + slim 148px bottom "AI activity"
console (`KIND_DOT`s: running/ok/error) + header **LIVE pill** (green dot = connected live).
Minimized → corner pill; `InlineLoading` retained for minimized/handoff/waiting states.

### WS stability — heartbeat
- `apps/web/app/components/editor/heartbeat.ts` — 30s client `"ping"`; ChatSession DO
  `setWebSocketAutoResponse` + inbound guards. Prevention only (no reconnect/backoff).

### Comms correctness + web typecheck
- ChatPanel/LiveViewOverlay WS handler: `type:"tool"` / `type:"handoff"` / heartbeat guarded;
  legacy `status:"tool"` branch removed from both (status branch = complete/thinking/truncated).
- Web: full `pnpm typecheck` blocked by Node v22.18.0 vs react-router >22.22.0; workaround
  `./node_modules/.bin/tsc --noEmit -p tsconfig.json` clean (route types in `.react-router/types`).

### Tests + harness
- `packages/engine` **135/135**: new "passes the chat sessionId into handoff" (handoff called
  with `expect.objectContaining({sessionId:"sess-42"})`, started emit includes it).
- `apps/engine` **143/143**: 3 new mailbox tests (`tests/chat-session.test.ts`); new
  `tests/stubs/cloudflare-workers.ts` (inert DO/WorkflowEntrypoint + type exports +
  `WebSocketRequestResponsePair` polyfill) aliased in `vitest.config.ts`.
- Rebuilds required after any `packages/engine` change (apps consume dist).

### Open runtime items
- **Redeploy engine + web** (staging env exists) → harnessed run: live-view minting, handoff
  from both surfaces, Quick Actions, WS uptime over an idle minute; watch `wrangler tail`.
- Model bump `llama-3.2-3b-instruct` → `llama-3.3-70b-instruct-fp8-fast` awaiting user approval.
- Deferred (user): chat **image/media** handling (AI returns images + product details +
  automation), **stop/cancel generation** UX, deploy-state viewer (post-deploy workstream).

---

## 6c. Session log — 2026-09-06 (web search platform default + agent tool control)

> Spec §3.14. Everything below is **built and unit-tested**; pending = model-provider staging choice.

### Platform `web_search` → keyless DuckDuckGo default
- Research: every search API needs an API key; Google's SERP blocks server scrapers; a real SearXNG
  instance can't run on Workers (Python app). Built the keyless **`platform`** provider: the engine
  fetches `https://html.duckduckgo.com/html/?q=<query>` (UA header), parses `result__a`/`result__snippet`,
  unwraps `/l/?uddg=` redirects, decodes entities/strips tags → normalizes to
  `{ results: [{ title, url, snippet }] }`.
- **Overrides** (in order): block `endpoint` (SearXNG JSON `?q=&format=json`, `data.results[]`) →
  managed Google (`SEARCH_API_KEY`+`SEARCH_CX`, CSE `items[]`) → DDG scrape default. Keyed providers
  (tavily/serpapi/brave/google) unchanged; absent required key → `missing api key for <provider>` never a crash.
- **Wiring**: `registry.ts` `Adapters.search?: WebSearchOptions { managedGoogle? }`; `webSearchExecutor`
  default `provider:"platform"`; `apps/engine/src/env.ts` `SEARCH_API_KEY`/`SEARCH_CX`; threaded through
  `workflow.ts` + `handlers.ts` (managedGoogle passed only when both vars set).

### Agent `web_search` tool pinned to platform
- `WEB_SEARCH_MODEL_PROPS = { query, count, language }` — the only schema the model sees for web_search
  (`blockToolSchema` now exported from `@flenq/engine`). `webSearchToolConfig(args)` re-injects
  `provider:"platform"` and strips `apiKey`/`cx`/`endpoint` at runtime. `TOOL_PROP_DENYLIST` +=
  `apiKey`, `cx`. → no「missing api key」loops, no provider guessing.
- **`describeTools` institutional rewrite** — ReAct/LangChain/HF-shaped prompt: task framing →
  `Available tools:` (schema + purpose) → conditional `Tool selection:` hints
  (`image_gen`/`vision`/`web_search`) → the exact `TOOL: <name>\n<json arguments>` protocol → `Rules:`
  (documented params only; **batch only independent calls**, dependent calls wait for their observation;
  keep going until a final `ANSWER:`). Runtime already ran multi-`TOOL:` replies in order (fallback); the
  prompt rule now permits true parallelism of independent calls.
- **Observation cap** — `MAX_TOOL_OBSERVATION_CHARS = 2000` + `…[observation truncated]` marker so one
  giant tool result can't blow the context window (opencode `TOOL_OUTPUT_MAX_CHARS` mirror; §3.14).
- `PropertyInspector` web_search provider fallback `"brave"` → `"platform"`; block notice text cleaned of
  internals (no DuckDuckGo / `SEARCH_API_KEY` mentions in the UI).
- **Tests**: `packages/engine` **186/186** (DDG parse unwrap/decode, managed-google platform, searxng
  endpoint, missing-key, provider default, describeTools web_search schema = query/count/language only,
  runtime pin even if the model passes `google`, glued-call platform args) · `apps/engine` **184/184** ·
  `@flenq/shared` + `@flenq/engine` dists rebuilt.

### Researched: opencode's tool system (what to mirror)
- opencode internals: internal tool contract (provider-independent, ours already is), strict
  arg-validation → model-facing repair observation, case-insensitive unknown-tool repair before erroring,
  output truncation, parallel independent-call batching, permission allow/deny/ask, plugin tool hooks,
  persisted tool lifecycle (flenq already has running/ok/error tool events + ids).
- **Adopted this session** (both mirror opencode): independent-call batching prompt rule + the 2000-char
  observation cap.
- **Deferred (optional, not needed for v1)**: per-tool arg-validation repair messages and typo tool-name
  matching — the loop already recovers via unavailable-tools observations (agent.ts:751).

### Next (agreed, not started)
- **Custom Script block** (Phase 1): `run_code` catalog entry + `apps/code-runner` Worker + executor +
  editor (with save-to-library as `kind:"script"` + animated inspector expansion + Test affordance).
  **No agent-callable / callable-function machinery** — a script is a canvas block that runs in-flow
  (data flow via edges/bindings), optionally saved to the Functions library as a reusable function.
  Sandbox = dedicated code-runner Worker isolate + per-request limits; `node:vm` = hygiene only.
  (spec §3.15.)
- **Platform builder agent** (voice-autonomous canvas editing): platform-level session (not a block)
  with graph-mutation tools; dedicated `BuilderSession` DO + builder-scoped memory keyspace; manual +
  voice write the same draft with a shared undo stack. Voice = a channel, TTS/STT on Workers AI.
  **Shipped 2026-09-07 — see §6h.**

---

## 6d. Session log — 2026-09-06 (history-trim regression fix)

### Symptom
Chat agent with **Mistral** (and the default `llama-3.3-70b`): every turn replied as if it had no
memory — *"I don't have access to any previous messages"* / *"What did I ask last?"* → denial. Not the
attachments, not the model being weak — a history-budget bug.

### Root cause
`@cf/mistralai/mistral-small-3.1-24b-instruct` (and `@cf/meta/llama-3.3-70b-instruct-fp8-fast`) have
`maxOutput == context` (128k / 24k). The agent's history trim used
`modelBudget = context − OUTPUT_RESERVE_TOKENS − maxOutputTokens`, which is **negative** for those
models → `keepWithin` kept only the single newest turn → the model never saw prior turns.

### Fix (`packages/engine/src/executors/agent.ts`)
- `REPLY_OUTPUT_ALLOWANCE = 4096`; `modelBudget = context − reserve − min(maxOutputTokens, 4096)`.
- The request-time `budgetMaxTokens` already clamps real `max_tokens` to `context − input − reserve`
  at the call boundary, so reserving the full output ceiling for history was both wrong (kills
  history) and unnecessary. Update: `mistral` → ~121k budget, `llama-3.3-70b` → ~17.8k.
- Regression test: "feeds past turns for full-context-maxOutput models" (prompt capture across two
  runs on `@cf/mistralai/mistral-small-3.1-24b-instruct` asserts prior turns are in the conversation).
- Tests: `packages/engine` **187/187**, `apps/engine` **184/184**; dist rebuilt.

---

## 6e. Session log — 2026-09-06 (image tooling: Invalid URL + image history)

### Symptom (production)
Chat agent correctly planned `vision → web_search` to find a product shown in an image, but
called the `vision` tool with the literal editor placeholder as the image URL
(`{"url":"{{ step.<chat_input>.media[0].url }}"}`) → `TypeError: Invalid URL`.

### Root causes
1. **Placeholder leak into the model.** `catalog/blocks.ts` puts human-facing binding examples
   in tool-field descriptions (e.g. `vision.imageUrl`: *"…a chat attachment
   ({{ step.<chat_input>.media[0].url }})…"*). `blockToolSchema`/`describeTools` copied those
   verbatim into the model's tool schema; LLMs treat the `{{ }}` as a concrete value and echo it.
2. **No image history.** Memory turns are plain `{role, content}`; prior images were never stored
   or re-sent, so the model couldn't "look again" at a picture from an earlier turn.

### Fixes (`packages/engine/src/`)
- `sanitizeToolDescription` strips `{{ … }}` bindings from every model-facing tool description,
  replacing them with the neutral phrase "a previously captured value" (applied in
  `blockToolSchema` + `describeTools`). The model can no longer learn a placeholder as a URL.
- `MemoryTurn` gains optional `media?: MediaRef[]`.
- Agent persists THIS turn's media as `url` refs on the user turn; re-attaches the most recent
  history images (`MAX_REATTACHED_HISTORY_IMAGES = 6`) into every subsequent prompt as real
  vision bytes, so a later "compare to the previous image" turn actually sees it. Raw base64 is
  never written to the durable transcript (KV/row transcripts stay bounded).
- Attachment hint now tells the model: `/media/…` refs are engine-hosted and resolve ONLY via the
  `vision` tool — never through `http_request`.
- Regression tests: placeholder stripping in `describeTools`, and persist+re-attach of media refs.
- Tests: `packages/engine` **189/189**, `apps/engine` **184/184**; dist rebuilt.

### Wait-and-listen design (asked, not yet built)
The wait/listen block (`wait_for_inbound`) is the durable re-arm point in `workflow.ts`'s loop; the
user wants inspector config to control it. Proposed config (to be added to the block's catalog
schema + `workflow.ts`):
- `listenFor` (event-type filter): only resume when an inbound event's `type`/`message` matches a
  pattern — otherwise keep waiting (currently everything resumes).
- `eventFilter` (rich match): e.g. match a field (`payload.status == "approved"`).
- `timeout` (re-arm vs fail): when no event arrives, re-arm and keep waiting (never fail the
  instance) — fixes the "idle → instance errors → message silently dropped" regression.
This needs: catalog `wait_for_inbound` schema, workflow loop reading the config, and the
interpreter listener passing config through. (Deferred to a dedicated change.)

---

## 6f. Session log — 2026-09-06 (Custom Script spec, planned)

Custom Script (`run_code`) scoped + specced in `docs/spec.md` §3.15. Decisions locked with the user:

- **Authoring:** plain JS function body; `input` (bound flow values) + `globals` (run/session/ts);
  `return` any value → block output; `async` allowed; no imports/`fetch`/`process`/DOM.
- **Runner:** dedicated `apps/code-runner` Worker (`POST /` → `{code,input,globals,timeoutMs}` →
  `{ok,result}|{ok:false,error}`), fresh `node:vm` context per request = hygiene only; the true
  security boundary is the Worker isolate + per-request CPU/memory limits (Workers `node:vm` is a
  polyfill stub, not a real V8 inline isolate). Sandbox-ready call shape for a later DO→Container VM.
- **Library:** scripts persist in the existing Functions library as `kind:"script"` on the `UserFlow`
  model (code + timeoutMs instead of a sub-flow graph); reuses `/functions` CRUD + palette machinery.
- **Not in scope (user-confirmed):** no agent-callable, no callable-function seam, no "expose to
  agent" toggle. A script is a pure canvas block, optionally saved to the library as a reusable
  function.
- **Editor UX (user-confirmed):** animated inspector-panel width expansion (~460→680px,
  `transition:width 200ms`) when a `run_code` block is selected; Monaco editor + name/Save-to-library
  + Test button + collapsible input/globals + binding-picker strip + collapsible output/error footer.
- **Build order:** catalog → code-runner Worker + engine service binding → executor + registry +
  `Adapters.codeRunner` → editor (palette/icon, expansion, Test) → tests → build + full test pass.

---

## 6g. Session log — 2026-09-07 (Custom Script: QuickJS-WASM runner implemented + verified)

The phrase from §6f was **"we run the wrapped user body as a plain async function"** — that plan relied on
`new Function`/`eval`, which **Cloudflare Workers bans at request time** (Code generation from strings
disallowed). This session replaced it with a real in-VM sandbox:

- **Decision:** `apps/code-runner` executes user code inside **QuickJS compiled to WASM**
  (`quickjs-emscripten-core` + `@jitl/quickjs-wasmfile-release-sync`). Sync variant: regular async
  functions work, and we don't need asyncify (no host-async-called-from-JS); `new Function`/`eval` and
  `node:vm` are both unavailable on Workers — this is the sandbox.
- **`.wasm` static import:** `wrangler deploy --dry-run` confirms `quickjs.wasm` ships as a sibling
  asset and is loaded via a static `import wasmModule from "...quickjs.wasm"` (pre-compiled module,
  no runtime fetch/compile — the sanctioned Workers pattern). Total bundle 595KB gzip 252KB.
- **Runner shape:** fresh runtime+context per request; wraps user code as
  `"use strict"; const input = <literal>; const globals = <literal>; (async () => { <code> })()`;
  `memoryLimitBytes: 256MB`; interrupt handler + low-frequency microtask polling (`POLL_INTERVAL_MS=4`)
  replace naive `Promise.all` waiting — a never-resolving async now returns
  `{ok:false,error:"code timed out",durationMs:5000}` instead of a Cloudflare 1102; host
  `setTimeout`/`setInterval`/`setImmediate`/clears are bridged so async bodies can await real delays;
  `resultHandle` always disposed; QuickJS `setProp` **borrows** (caller disposes handles it passes).
- **Tests/verification:** `apps/code-runner` 11/11, `packages/engine` 196/196, repo `pnpm typecheck`
  clean, web `pnpm build` clean. **Deployed to `flenq-code-runner` and verified live:** `return 1` →
  `{"ok":true,"result":1,"durationMs":0}`; input/globals aggregation; real `setTimeout` → result 7;
  never-resolving async → clean timeout error; thrown error + syntax error captured;
  `typeof process === "undefined"`.
- **Known gaps / next:** add a `run_code` test-node test with a fake `CODE_RUNNER` fetcher in
  `apps/engine/tests`; update `docs/media-and-voice-v1.md` to match the shipped editor/config contract
  (no `globalThis`, no inline `ctx`).

## 6h. Session log — 2026-09-07 (Voice Builder agent shipped)

Per `docs/voice-builder-v1.md`. The platform-level builder agent now edits the live canvas by voice.

- **Models (verified in SDK source):** LLM `@cf/meta/llama-3.3-70b-instruct-fp8-fast` via the existing
  agents SDK adapter (AI Gateway gateway-id path optional — direct Workers AI when unset); STT
  `@cf/deepgram/flux` **hardcoded** in `WorkersAIFluxSTT` (no model option); TTS
  `@cf/deepgram/aura-1` configurable via `new WorkersAITTS(ai, { model })`. Barge-in = SDK-native
  (interrupt frame → server aborts TTS pipeline + `onInterrupt`); our agent loop wires
  `signal: context.signal` + a `cancelCheck`.
- **DO `apps/engine/src/durable/builder-voice.ts`:** `class BuilderVoiceSession extends withVoice(Agent)`;
  session name = `{userId}:{flowId}`; `beforeCallStart` ownership gate (row lookup + 403); call-start
  greeting named **"Flenq"**; `onTurn` returns a `NarrationPipe` (AsyncIterable) while a detached
  `runTurn` drives the full agent ReAct loop (no separate voice starter — every turn, including typed
  `"text"` turns, runs the same pipeline and is spoken back).
- **Graph tools (`apps/engine/src/builder-tools.ts`):** pure appliers `applyGraphTool` for
  add/delete/duplicate/connect/disconnect/set_prop/move/rename + `BUILDER_TOOL_DEFS` adding
  test_node/run_flow/undo/redo/save_flow; every mutation re-validates via `parseFlowGraph` so the
  canvas pull can never receive an invalid graph; `graphDigest` narrates diffs.
- **Write-through + bridge:** every tool result is PATCHed to the API `agents` row
  (`apps/engine/src/builder-bridge.ts`, internal route w/ token + ownership 403) and broadcast to the
  editor as `{type:"graph"}` messages. Engine `node-run.ts` runs **in-call** `run_single_node` and
  **in-call** `run_flow` (fresh workflow instance `instanceMode:"test"`) with a `watchTestRun` poller
  (journals `run.finished` every 3s ≤ 90s, keep-alive held) that speaks pass/fail + failed-nodeId and
  broadcasts live run/test events.
- **API:** internal GET `/agents/:id` now returns `ownerName` (join `users.name`) so the prompt can
  know the speaker's name; `builder_prompt` column (migration 0006) feeds per-flow caller guidance;
  route `/agents/flenq-builder*` → `routeAgentRequest` in `handlers.ts`.
- **Editor (`apps/web`):** `VoiceBuilder.tsx` floating tab (fixed bottom-center) — mic gate
  (`getUserMedia` pre-call, released on `startCall`), listen/think/speak pill + mic level, live
  transcript rows, event log (add/delete/link/undo/redo/save/test/run glyphs), mute, end, expandable
  conversation-history + text-input panel (typed turns ride the same call). `editor.tsx` `applyAgentPatch`
  bridge applies canvas mutations via `toReactFlowNodes`/`toReactFlowEdges` (skips `record()` so voice
  edits don't spam undo history), runs run/test highlights + `saveState` toasts, and **agent undo/redo
  use the SAME client history/future stacks and PATCH the restored graph** so D1 + the DO stay synced
  (§3.5).
- **Tests/verification:** `apps/engine` 199/199 (15 new builder-tools graph-applier tests), `apps/api`
  83/83, `apps/web` `tsc --noEmit` + `react-router build` clean, engine + api `tsc` clean,
  `@flenq/engine` rebuilt, `wrangler deploy --dry-run` lists `FLENQ_BUILDER (BuilderVoiceSession)`.
- **Known gaps / next:** make TTS model configurable (opted to defer); wire builder-scoped memory
  keyspace; deploy + live voice test of top-level `example` flow.

## 6i. Session log — 2026-09-07 (voice builder: focus UX + write_code + clean narration)

Follow-ups to §6h from live user testing of the voice builder.

- **Agent "focus" UX** — when the builder acts on a block (`{type:"graph", op:"apply/test}`), the editor now selects it (opens the introspector), pulses a highlight ring on the node (`data.agentFocus` + `flenq-agent-pulse` in `BaseNode.tsx`), and drives `FlowCanvas` to fit the node via a `focusRequest {nodeId, nonce}` prop handled by a `FocusController` child (uses `useReactFlow` inside `<ReactFlow>`; fitView only fires on a nonce change so normal node updates never reset the camera).
- **`write_code` tool** (`builder-tools.ts`) — dedicated Custom-Script authoring: resolves the block by id or label, requires target be `run_code`, syntax pre-checks the body with a new Workers-safe `checkJsBalance` lexer (no `eval`/`new Function` — forbidden in workerd; balances `()[]{}` + string/comment/template states), then sets `config.code`. Errors name the problem + list run_code blocks on the canvas.
- **`set_prop` option validation** — option-typed properties with a static list now reject out-of-list values early and name the allowed values in the error, so the model hears its choices. `graphDigest` now also emits per-node `options` guidance (static `allowed` list or a `use` hint for loader-driven pickers like `aiModels`/`aiProviders`) and a `code` summary (language/lines/head) for run_code blocks — fixing the "change the model → invented 'new model'" loop by telling the model what a real value looks like.
- **Tool descriptions finally reach the model** — `describeTools` only renders schematic text; the builder passed tools with no description/label and the resolver overwrote schemas for non-catalog tools, so the model had to guess arg names. Fixed: `executors/builder.ts` passes `label: description` + declared schema; `executors/agent.ts` `resolveToolMap` now keeps a caller-supplied schema when the name isn't a catalog block.
- **Clean narration (no more reading tools aloud)** — `ProtocolSpeechFilter` at the voice boundary strips `TOOL:`/`ANSWER:`/`<<role>>` lines and the brace-balanced JSON argument blocks from streamed deltas before TTS (cross-chunk brace/string state). The executor's protocol-suppression only handles replies that *open* with protocol; a model that narrates prose first flipped live-mode and every raw `TOOL: …{…}` was spoken.
- **Verification:** `apps/engine` 211/211 (+12 new builder-tools/digest tests), `packages/engine` 196/196, `apps/engine` + `apps/web` tsc clean, `@flenq/engine` rebuilt, `apps/web` `react-router build` clean.
- **Deploy:** engine + web both changed (write_code/set_prop/digest/narration + focus UX). User deploys independently.

---

## 6j. Session log — 2026-10-04 (Cloudflare Web Search + Tier 2 editor/builder polish)

> Everything below is **built and unit-tested**; all suites green, nothing committed yet.

### Cloudflare Web Search replaces the platform backend
- Research: Cloudflare's Web Search API (open beta 2026-10-02) — `env.AI.websearch({ gatewayId,
  query, provider, limit, byokAlias })` → `Response` with `{ items[{url,title,description}],
  metadata }`; query ≤1024 chars, limit 1–10; billed to AI Gateway credits or a BYOK key stored on
  the gateway (no CF markup). Installed `@cloudflare/workers-types` predates the method → binding
  narrow-cast in the adapter.
- **Executor** (`webSearchExecutor`): new `WebSearchOptions.websearch` injected impl; `platform`
  resolution = explicit SearXNG `endpoint` → Cloudflare Web Search (default `searchProvider:"exa"`,
  `count` clamped to 10, `byokAlias` passed through) → legacy managed Google → DDG scrape. A
  websearch failure without `byokAlias` falls through to the legacy chain; with one it surfaces
  (explicit config errors must not hide). `normalize` gained the `websearch` shape.
- **Wiring**: new `apps/engine/src/adapters/search.ts` (`searchAdapter(env)` → `gatewayId:
  FLENQ_AI_GATEWAY || "default"`, `env.AI.websearch`, HTTP errors rethrown with status + body
  snippet) replaced the inline `managedGoogle` ternary in `workflow.ts`/`handlers.ts`/`node-run.ts`.
  Engine `compatibility_date` → 2026-10-03 (binding requirement per CF docs).
- **Catalog/inspector**: `web_search` gained `searchProvider` (exa/ceramic/linkup, default exa) and
  `byokAlias`; BYO providers (brave/tavily/serpapi/google) are filtered out of the Provider dropdown
  unless the block's new `Unlock BYO providers` toggle is on (a flow already on a BYO keeps showing
  it); `isPropertyVisible` hides `searchProvider`/`byokAlias` off-platform. `OptionsField` now takes
  `blockType` for the lock.
- **Agent**: `webSearchToolConfig` pins `searchProvider`/`byokAlias` from the tool's Inspector
  config (model args for them are stripped); `describeTools` wording kept (tests pin the phrasing).

### Tier 2 editor polish ("introspection" update)
- The four Tier 2 `telegram_output` configs are no longer raw JSON code boxes with JSON
  placeholders: new `TelegramConfigRenderer.tsx` (form editors for poll question/options/toggles,
  contact, location, venue; unknown keys like `vcard`/`heading` survive; opt-in "Edit JSON" mode
  mirrors `KeyboardBuilder`). `isPropertyVisible` gates each config to its `kind` (Reply type), so
  only the active config shows.
- `wait_for_inbound` notice now names button taps and poll votes (and drops the em-dash).

### Builder knowledge (voice + text)
- `builder-voice.ts`: WAIT bullet covers button tap / poll vote / schedule + the bindable payload
  paths (`message.text`, `payload.data`, `payload.messageRef.messageId`, `payload.optionIds`);
  new TELEGRAM BLOCKS bullet (Telegram On/Out, `text` binding, Reply types + config object shapes,
  keyboard rows shape + callback flow, edit/delete/reply-to/forward/pin/album) and a WEB SEARCH
  bullet (managed Platform, search engine options, unlock toggle).
- `builder-tools.ts`: add_node quick guide grew the Telegram pair + event kinds + web-search managed
  note; new `OBJECT_PROP_HINTS` (keyboard/poll/contact/location/venue shapes) feed `structureHints`
  and `shapeProps` (full JSON in `get_graph`), and `set_prop`'s description names them.

### Tier 2 test template
- `templates.ts` += `telegram-tier2-playground`: Telegram On → send poll → wait `poll_answer` → ack
  (binds `payload.optionIds`) → inline Yes/No buttons → wait `callback_query` → ack (binds
  `payload.data`, replies to `payload.messageRef.messageId`, pins) → share contact → send location.

### Verification
- `@flenq/shared` 126 · `@flenq/engine` 249 (+6 websearch, +1 agent pinning) · `@flenq/engine-app`
  318 · `@flenq/connector-telegram` 75 · `@flenq/connectors` typecheck · `apps/web` typecheck.
- Deploys touched: engine (executor/wiring/builder prompts/compat date) + web (inspector, renderer,
  templates). Shared rebuilt.

---

## 6k. Session log — 2026-10-07 (platform observability Phase 1 + Telegram polish)

> Committed: `045e9f1` + `6d3a2d8` (observability), `16b21cd` (Telegram tier 2), `ac71c01`
> (marketing pages). Full spec: `docs/observability-v1.md` (Phase 2 section added same day).

### Observability Phase 1 — platform failure alerts (shipped + live-tested)

- **New package `packages/observability`** (28 tests, zero deps): `fireAlert` (5-min
  throttle via `reserveMemory`, then **queue-first** enqueue with `dedupKey`, direct
  best-effort fetch fallback when unbound), strict `deliverFailure` (throws on non-2xx,
  queue path), never-throws `emitFailure`/`journalFailure`, `consumeAlertBatch` (ack on
  2xx / `msg.retry()` on failure / drop with no destination), `summaryText` with
  `[flenq:<source>:<kind>]` prefix, `FailureEvent.source` tagging.
- **Emit hooks A-E**: run failures ×2 (`workflow.ts`), data-change trigger fail +
  dormant (`poll-trigger.ts fail()`, journal row added), cron enqueue catch
  (`schedule-trigger.ts`, guarded by `SIMULATE_CRON_FAILURE=1` secret for deploy-path
  fault injection), telegram `tg.out.failed` (`outbound.ts`), inbound give-up at
  `attempt >= 3` (`handlers.ts` — poison/dedup/resume, alert BEFORE drop).
- **Delivery = at-least-once Queues**: each worker owns its own queue + DLQ
  (`flenq-platform-alerts[-staging|-prod]`, `flenq-connector-telegram-alerts[-staging|-prod]`
  + `-dlq*`), `max_retries: 3`, dead-letter for exhausted messages; `dedupKey` in every
  webhook body collapses at-least-once replays. No secrets = silent off (per worker, per
  env, `wrangler secret put ALERT_* --env staging|production`).
- **Verification**: shared 126 · packages/engine 249 · connectors 108 · connector-telegram
  80 · apps/engine 330 · observability 28; `wrangler deploy --dry-run` passes for both
  workers (queue + DLQ bindings valid); user ran live staging tests end-to-end.

### Observability templates + fault injection

- **`alert-run-failure`** template (Ops): Telegram On → HTTP → Telegram Out. First version
  used a dead host, but live testing showed Cloudflare returns **530/1016 as a normal
  response**, so the node succeeded (`ok:false` output) and no alert fired — correctly:
  HTTP status is flow-level data, not a platform crash. Fixed to `url: "not-a-url"` so
  `fetch` throws a `TypeError` → real executor failure → `[engine:run]` alert.
- **`analytics-reporter`** cron → `*/2 * * * *` (2-min cadence for staging cron tests).
- Template taxonomy locked: **platform layer** (executor throws, trigger/cron/queue dead —
  operator alerts) vs **flow layer** (`ok:false`, business rejections — user's own checks +
  Phase 2 flow logs). A user's bad URL never pages the operator.

### Telegram

- **Quiz fix** (`client.ts`: `type: "quiz"` + `correct_option_ids`) — verified live.
- **`telegram-field-kit` template** — spy-themed interactive kit (brief/pin/fwd/boom/rep/
  contact/loc/safehouse), exercises pin/forward/delete/reply/contact/location/venue.
  Live test: 💣 Detonate + 📞 Answer inline buttons work end-to-end (callback → switch →
  self-destruct/threaded reply). Findings: **forward is best-effort and silent**
  (`outbound.ts` swallows to `log.warn`), target `@username` must `/start` the bot first,
  and **KeyboardBuilder has no visual button preview** (known UX gap, queued).

### Interview proposal + Phase 2

- Proposal writeup delivered (Loom brackets: [name], hours); Slack parity = the same
  generic webhook (`text` field).
- **Phase 2 spec written into `docs/observability-v1.md`**: Analytics Engine from day one
  for logs, D1 = slim pruned spine for the live timeline, dashboard surfaces, verbosity
  toggle, dead-man heartbeat, user destinations. Decision: DO storage explicitly rejected
  (loses SQL/search; instances park forever so no GC win).
- **Phase 2 MVP built (same day)**: header redesign (top nav = Dashboard / Editor /
  Settings; new fixed `DashboardNav` sub-header = Flows / Runs / Database on dashboard
  routes); engine `runs` spine table (`migrations/0003`, written fire-and-forget at all
  three `run.finished` sites in `runTurn`) + token-gated `GET /internal/runs` with
  owner/agent/status filters; API `GET /runs` (owner scope decided API-side, `owner_id`
  force-applied engine-side, no cross-D1 join); web `/dashboard/runs` page (Failures-only
  default, run timeline modal reusing journal rows, per-flow deep link `?agent=` from the
  Flows row "Runs" button). Drizzle snapshot chain for `0002_journal_telemetry` was broken
  (duplicate id/prevId) and repaired before generating `0003`. Verified: engine 334 (+
  4 recordRun), api run.service 10/10 (1 pre-existing `database.route` failure unrelated),
  engine/api/web typecheck, web build. Local D1 migrations applied; staging/prod D1 needs
  `wrangler d1 migrations apply` (CD) before runs rows appear.

## 6l. Session log — 2026-10-08 (Phase 2: rails, realtime, retries, database trail)

> Uncommitted. Spec: `docs/observability-v1.md` (Phase 2 + §Scale path).

- **Sticky right rails**: shared `FlowRail.tsx` + `RightRail` (`ContentWithRail`, 340px rail,
  no content cap → equal page gaps) on Dashboard / Runs / Settings. Rail: Health (failures +
  Running now), doughnut "Runs · last 7d", Activity sparkline, Recent-activity feed (LIVE/FAIL
  tags), Quick actions.
- **Realtime Option A** (WS push deferred to Phase 3): engine `GET /internal/journals/running`
  (30-min window, `NOT EXISTS run.finished`, instance allowlist, parked flows safe) → API
  `GET /runs/running`; runs page pins live rows (teal Running tag, 1s duration tick), silent
  8s visible-only table poll, 2s timeline poll while a running run's modal is open; dashboard
  rail feed refreshes every 10s. Journal SSE stream untouched.
- **Retry tracking**: interpreter `onNodeAttempt` → `journalAttempt` rows (`Attempt N/M
  failed: …`), per-run `retries` counter (`runs.retries`, migration `0004`), inspector
  Retries NumberInput + Backoff Dropdown, Retries column, `retries` in run.finished journal
  output + timeline-modal subtitle.
- **Database trail card** (Database section right rail, `DatabaseTrailCard` — NOT in the
  flows/runs rails): new D1 `db_events` (migration `0005`) written fire-and-forget by
  `/internal/database/*` for console query/sql + mutations (browse GETs excluded);
  `GET /internal/database/usage` (per-DO snapshot via new `usageSql` +
  `DataStoreV2.usage`) + `events`; API `GET /database/trail` aggregates per-connection
  usage + 7-day summary (owner force-scoped engine-side, BYOD connections skipped). Card
  shows platform-wide totals (all databases: used/quota, tables, rows) + per-database
  10 GB usage bars with %, today's actions/failures, 7-day sparkline, action breakdown
  (queries/SQL/writes/DDL) and an 8-row trail feed with inline errors; refreshes after
  every mutation + manual Refresh. Database page widened 1200 → 1400 to fit the rail
  beside its 300px table sidebar.
- **Quota fix**: `DEFAULT_QUOTA_BYTES` 10 MB → **10 GB** (`data.ts` + `platform-store.ts`) —
  matches the StoreReq doc comment and the product limit.
- Misc: dashboard `TableToolbarSearch` uses Carbon's value arg (web baseline tsc 7 → 6);
  flows action buttons left-aligned with fixed widths; delete icon un-buttoned; stray `zzv`
  removed from `RailCard`.
- Docs: `observability-v1.md` §Scale path (D1 quota-vs-lock analysis, pricing, escape order).
- Verified: apps/engine **340**, api **165/166** (1 pre-existing `database.route` failure),
  web tsc **6** (all pre-existing property-renderers) + build ✓. Local D1 0004+0005 applied
  (0005 via sqlite3 — `wrangler d1 migrations apply` crashes on a corrupted local
  `SENTRY_DO`); staging/prod need CD `wrangler d1 migrations apply`.

---

## 7. Notable environment notes
- Node v22.18.0 triggers a React Router warning (wants >22.22.0); build/dev still run.
- Shared package must be **rebuilt** (`pnpm --filter @flenq/shared build`) after editing any
  `packages/shared` source — `apps/web`/`apps/engine` consume the compiled `dist`, not source.
- `wrangler dev` does not hot-reload a changed `@flenq/shared` `dist` — restart dev servers after
  shared rebuilds.
