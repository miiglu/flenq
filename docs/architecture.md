# Flenq — Architecture

> Language: TypeScript · Runtime: Cloudflare · UI: IBM Carbon + React Flow ·
> Monorepo: pnpm workspaces.
>
> This doc is **developer-facing** and lives with the code. Product/planning
> context (pivots, business model rationale, verified Cloudflare claims) lives
> outside the repo. Here we capture the **current implemented structure** and the
> **target architecture it is evolving toward** (spec §5).

---

## 1. High-level platform map (target)

```
┌──────────────────────────────────────────────────────────────────────┐
│ FRONTEND — Cloudflare Pages + Vite + React (IBM Carbon)              │
│ Dashboard · Canvas (React Flow) · Marketplace · Docs                 │
├──────────────────────────────────────────────────────────────────────┤
│ CONNECTORS — one Worker per channel (BYO creds)  [ingress]           │
│ whatsapp · gmail · email · web-chat · telegram · sms                 │
│ + native: Browser (Run) · AI (Workers AI, BYOK optional)             │
├──────────────────────────────────────────────────────────────────────┤
│ QUEUE — Cloudflare Queues  [decouple buffer/retry / DLQ]             │
│ inbound → consumer → engine                                          │
├──────────────────────────────────────────────────────────────────────┤
│ API LAYER — Workers (per-resource)                                   │
│ auth · agents · flows · templates · marketplace · billing            │
├──────────────────────────────────────────────────────────────────────┤
│ ENGINE — Cloudflare Workflows (per installed agent)                  │
│ interprets flow_graph · durable · retryable · waits                  │
│   └─ Browser Run (AI agent + extract) → DO                           │
├──────────────────────────────────────────────────────────────────────┤
│ DATA — D1 (relational) · KV (hot cache) · R2 (archives)              │
└──────────────────────────────────────────────────────────────────────┘
```

### 1.1 One Worker per connector (channel isolation)
Each channel connector is its own deployed worker: `whatsapp`, `gmail`, `email`,
`web-chat`, `telegram`, `sms`. Inbound → filter/parse → publish to a Cloudflare
Queue and ack the provider (200) → the queue's consumer resumes the target
installed agent's Workflow instance via `sendEvent()`. Shared parsing/sending
logic lives in `packages/connectors`; outbound sending is engine-side. The AI
worker is a separate dedicated Worker.

Implemented so far: **telegram** (ingress + egress, `apps/connectors/telegram` — see
`docs/connector-telegram-v1.md`); the other channels (whatsapp/gmail/email/web-chat/sms)
remain planned.

```
Connector Worker ──publish──▶ Cloudflare Queue ──consumer──▶ sendEvent() ──▶ Workflow instance
   (webhook/SSE/WS)                 ▲                            (resumes waiting step)
        │                           │
        └── 200 ack to provider ────┘
```

### 1.2 Engine = Cloudflare Workflows (the durable runtime)
- **1 Workflow instance = 1 live installed agent** for a business; lives
  indefinitely.
- The canvas graph is **data (JSON)**, interpreted at runtime —
  `step.waitForEvent()` (1s–365d) + `sendEvent()` → reactive chat/webhook/cron.
- **Idle/waiting instances cost no CPU, no concurrency, ≈ free** → thousands of
  parked agents nearly free.
- Durable Objects are used only for **browser session persistence** + optional
  chat ingress shard — NOT as the graph engine.
- See §7.8 — the engine is delivered as a **Worker Loader** that runs each flow as a
  **Dynamic Workflow** (loaded on demand, isolated, per-flow governed), not one static
  interpreter class.

### 1.3 Browser = Cloudflare Browser Run (no VPS)
Headless Chrome on Cloudflare's network (Puppeteer/Playwright/CDP). Sessions
persist in a Durable Object. **AI extraction endpoint** + **agentic browsing**
via Playwright MCP / Stagehand.

### 1.4 AI = dedicated Worker → AI Gateway
Default **Workers AI** (`env.AI.run()`, open models). Optional **BYOK**
(Claude/OpenAI/Gemini) via AI Gateway "Store Keys" → Secrets Store keyed
`{user_id}_{provider}`; raw keys never in D1/KV/R2/client. The AI worker is the
sole model-call egress.

### 1.5 Data
D1 (relational: users/agents/instances/templates/subscriptions/marketplace) +
KV (hot cache) + R2 (conversations/media/archives). Keep heavy data out of D1.

---

## 2. The four pillars (what differentiates it)

| Pillar | Implementation |
|---|---|
| **1. Conversation Engine** | Chat agents with memory (session-scoped `Message`), real-time via `waitForEvent`/`sendEvent` |
| **2. Native Browser block** | Cloudflare Browser Run — open/extract/fill/click + AI extraction, a canvas block |
| **3. Developer Marketplace** | Verified Developer Program, 70/30 recurring split (Flenq-ledger + bulk transfer) |
| **4. Channel-agnostic** | Web chat default; WhatsApp/Gmail/Email/Telegram/SMS via user BYO credentials |

---

## 3. Data flow through the engine (dynamic canvas → durable execution, spec §6)

```mermaid
flowchart LR
    subgraph Build["Build-time (canvas)"]
        RF["React Flow editor<br/>Carson UI"] --> G["flow_graph JSON<br/>nodes + edges"]
    end

    subgraph Data["Persistence (D1)"]
        G --> DB[("agents.flow_graph<br/>instances.config")]
    end

    subgraph Runtime["Run-time (per installed agent)"]
        IN["Inbound event<br/>webhook / chat / cron"]
        EV["sendEvent()"]
        WF["Workflow instance<br/>durable + retryable"]
        IP["Interpreter<br/>walks graph"]
        EX["Executors<br/>condition · ai · http ·<br/>browser · data · chat"]
        JD["Journal<br/>node results"]
        IN --> EV --> WF --> IP --> EX --> JD
    end

    DB --> WF
    EX -- "bindings {{step.id.field}}" --> EX
    JD --> R2["conversations / archives (R2)"]
```

### 3.1 Block declaration model (borrowed from n8n, MIT)
Every canvas block is **declared, not hardcoded**: a `BlockType` describes its
inputs, outputs, `outputNames` (e.g. condition `["true","false"]`) and its
`properties`. The editor, interpreter, validator — and the user's config form —
all consume the same declaration.

```ts
type BlockType = {
  type: string;            // "condition" | "ai" | "http" | "browser" | ...
  inputs: string[];        // connection ports: ["main"]
  outputs: string[];       // ["main"] or ["main","main"]
  outputNames?: string[];  // ["true","false"]
  properties: Property[];  // the form fields the user fills
};
```

### 3.2 Condition grammar (borrowed from n8n)
A condition node stores `{ options, conditions:[{leftValue, operator, rightValue}],
combinator: "and"|"or" }`, evaluates to a boolean, and routes the item to the
`true` or `false` output. The interpreter follows the edge whose
`sourceHandle` matches.

---

## 4. Current repository structure (implemented so far)

```mermaid
graph TD
    ROOT["flenq/ · pnpm workspace"] --> SHARED["@flenq/shared"]
    ROOT --> ENGINE["@flenq/engine"]
    ROOT --> CFG["wrangler configs + .github/workflows"]

    SHARED --> B["block · declaration schema"]
    SHARED --> C["conditions · grammar + evaluator"]
    SHARED --> M["message · conversation model"]
    SHARED --> F["flow · graph + bindings"]
    SHARED --> K["catalog · built-in block types"]
    SHARED --> D["db · D1 types (contract only)"]

    ENGINE --> T["types · executor/step/journal contracts"]
    ENGINE --> I["interpreter · walks flow_graph"]
    ENGINE --> X["executors · condition/delay/http/ai/browser/data/chat"]
    ENGINE --> R["registry · block-type → executor, adapters injected"]

    I --> SHARED
    X --> SHARED

    root((implemented)) -.-> SHARED
    root -.-> ENGINE

    subgraph future["Target (not yet implemented)"]
        WEB["apps/web · React Flow + Carbon canvas"]
        WENG["apps/engine · Workflows Worker"]
        WAI["apps/ai · AI Worker"]
        WCONN["apps/connectors · one Worker per channel"]
        WAPI["apps/api · auth/agents/billing"]
    end
```

### 4.1 `packages/shared` — the type-level contract
Consumed by editor + interpreter + connectors + API so they all speak the same
graph/block/message vocabulary. **Pure types + evaluators; no runtime engine, no
SQL.**

```
packages/shared/src/
  block/        block-declaration schema + property types
  conditions/   filter operator types, condition schema, evaluator
  message/      Message model + roles + InboundEvent
  flow/         flow_graph types + {{step.id.field}} binding resolver
  catalog/      built-in block declarations (logic · switch · http · ai · agent · browser · data_store · web_search · media · memory · triggers · chat)
  db/           D1 table TS types (actual .sql lives in apps/api)
```

### 4.2 `packages/engine` — the graph interpreter
Deployment-free: only needs a `Step` surface (Workflows `step.do` in production,
inline in tests). Executors are adapter-injected so external infrastructure (AI
provider, Browser Run, D1, chat channel) is pluggable.

```
packages/engine/src/
  interpreter.ts   walks flow_graph, resolves bindings, routes true/false, journals;
                   runTool(name,args) for agent tools; memory-edge resolution
  registry.ts      block-type → executor; adapters {ai,browser,data,chat,media,memory}
  executors/       condition · delay · switch · http · ai · agent · browser ·
                   data_store · web_search · media · memory · chat
  types.ts         Step / ExecutorInput / NodeResult / Journal contracts
```

---

### 4.3 Runtime / adapter seam (current state)

Executors are **adapter-injected** so external infrastructure stays pluggable. The
registry accepts:

```ts
interface Adapters {
  ai?: AiAdapter;
  browser?: BrowserAdapter;
  data?: DataAdapter;        // interface built, NO implementation yet
  chat?: ChatAdapter;
  media?: MediaAdapter;
  memory?: MemoryStore;      // in-memory only, for now
}
```

State of each seam today:
- **ai** — wired when a provider adapter is supplied; otherwise stateless `fallback`.
- **browser** — adapter-driven (Cloudflare Browser Run target).
- **data** — `DataAdapter` interface + `dataExecutor` are coded and type-correct, but
  **no implementation exists**; without `adapters.data` the store runs in `fallback`
  mode (no persistence). The `connection` field is the planned key → client resolver.
  When implemented, the adapter enforces a **per-owner storage quota** (plan-tiered size
  cap on the shared multi-tenant D1) — track bytes/rows per `ownerId`, reject writes over
  cap. D1's native per-DB limit does not protect a single user in a shared DB.
- **chat** — channel send adapter.
- **media** — R2 adapter exists in `apps/engine`; the `media` block is **not yet in the
  catalog** (engine-only today).
- **memory** — `InMemoryStore` only; durable D1/R2/KV backing deferred (vector backend
  deferred).

Interpreter extras:
- `runTool(name, args)` — lets the **agent** invoke a block *type* inline as a tool
  (http_request / browser / data_store / media / web_search). Tools are primitive
  actions, not user-authored sub-flows.
- **Memory edge resolution** — the interpreter follows the incoming `memory` edge
  (targetHandle === `"memory"`) to find the Memory node and keys its store by that
  node's `sessionKey`.

---

## 5. Interpreter execution model

```mermaid
sequenceDiagram
    participant Q as Run start
    participant I as Interpreter
    participant E as Executor
    participant J as Journal

    Q->>I: run(flow_graph, instanceConfig)
    loop for each reachable node
        I->>I: pick entry / next node
        I->>I: merge config + resolve bindings
        I->>E: execute(config, outputs, step)
        E-->>I: node output
        I->>I: route: true/false edge or fan-out
        I->>J: append NodeResult
    end
    I-->>Q: journal[]
```

---

## 6. Staging & production deployment

```mermaid
flowchart LR
    A["main"] -->|CI green| ST["CD · Staging<br/>auto"]
    A -->|PR/merge gate| CI["CI: typecheck · lint · build · test · coverage"]

    B["production<br/>or v* tag"] -->|CI green| PR["CD · Production<br/>protected env · human approver"]
    CI --> A
    CI --> B

    ST --> CF["flenq-staging projects / D1<br/>--env staging"]
    PR --> CP["flenq-production projects / D1<br/>--env production"]
```

---

## 7. Block / tool / data / connector design (editor + engine phase)

These decisions were locked during the editor/engine build-out and refine §1–§4.

### 7.1 Custom block vs callable function vs template (distinct)
- **Custom block (macro)** — user-authored, reusable block in the palette, **wired on the
  canvas** like a native block; references a saved sub-flow definition. Usable in *any* flow,
  not agent-specific. Publishable to the marketplace.
- **Callable function (agent tool)** — a user-authored sub-flow the **agent invokes at
  runtime by name** (`TOOL:`). Not a canvas node; a runtime capability. Wired (custom block)
  vs model-called (callable) — different surfaces, same `callFlow` seam.
- **Template** — a pasted copy of nodes, *not* a block. Separate from both.

### 7.2 `callFlow` execution seam (built)
- `callFlow(req, inputs)` runs a saved/inline sub-flow in a **scoped** context (separate
  `outputs` map per invocation, so `{{ step.x.y }}` resolves locally with no parent collision).
  Depth-guarded (`DEFAULT_CALLFLOW_DEPTH = 8`) + cycle detection via the ancestor `callStack`.
  Maps caller `inputs` → sub-flow `{{ globals._input.* }}` bindings; extracts requested
  `outputNodes` → returns as the block's result. Shared by `customExecutor` (wired) and
  `toolRunner` (agent callable). Implemented in `packages/engine/src/interpreter.ts`
  (`callFlowImpl` + `CallFlow*` types); tests in `packages/engine/tests/callflow.test.ts`.

### 7.3 Agent tools model
- `agent.tools` = **allowlist** of tool entries (security boundary). Each entry is either a
  built-in block type (string or `{blockType}`) or a user **callable function** (`{name, subFlow}`).
  Built-in tools run via `runTool` (inline). Callables run via `callFlow` — the saved sub-flow's
  `all` outputs are fed back as the tool observation. `resolveToolMap` (`executors/agent.ts`)
  dispatches by name. The ReAct loop (`TOOL:`/`ANSWER:` protocol) feeds observations back until
  `ANSWER:` or max iterations.

### 7.4 Data adapter (external / BYOD) + per-user quota
- Engine stays provider-agnostic via `DataAdapter`. `connection` → `resolveConnection`
  (Secrets Store) → `buildDataAdapter(type, secrets)`.
- Types: `platform` (managed multi-tenant D1, `ownerId` isolation + **quota**),
  `postgres`/`mysql` (**Hyperdrive** edge pooler), `rest` (`fetch` to Supabase/REST/HTTP DB),
  `d1` (user's own — lower priority).
- **Per-owner quota** enforced in the adapter: track bytes/rows per `ownerId` (plan-tiered
  cap); reject over cap. D1's native per-DB limit is insufficient in a shared DB. BYOD has no
  platform cap (user owns size/cost).
- **Parameterized queries mandatory** — `where`/`values` passed as bound params, never
  string-concatenated (SQL-injection safe). Drizzle suggested to unify D1 + Postgres dialects.
- State: `DataAdapter` interface + `dataExecutor` coded, stub (`fallback`); no real adapter.

### 7.5 Connectors taxonomy
- **Channel connectors** (per-Worker, ingress): services that *push* events (webhooks) —
  WhatsApp, Telegram, SMS, web-chat, email, Gmail, LinkedIn/X/IG DMs. Each its own Worker →
  Queue → triggers a flow.
- **Action / integration blocks** (tool blocks, **NO Worker**): outbound API calls — Google
  Sheets, Notion, Slack, Google Calendar, Outlook (calendar), social posting. Run via the
  engine (http/SDK) + a Connection secret; agent-callable as tools.
- A service may be **both** (Gmail/Outlook: channel + action). Marketplace: developers
  publish both. **Blocks are executors, not per-Worker** — one flow = one engine runtime.

### 7.6 Persistence / Save-Load (phase A — Save/Load ✅ confirmed 2026-08-29)
- Flows persist: editor → `apps/api` (`createAgent` / `updateAgent` / `getAgent`) → D1
  (`agents.flow_graph`). Editor Save/Load wired and confirmed working; load-on-open via
  `?agent=` URL param or `localStorage`. Also persists connections/secrets (backend built).
- Remaining: real `DataAdapter` (Hyperdrive/REST) + per-owner quota + `resolveConnection`
  (backend wiring), then the runtime/trigger layer (§7.8).

### 7.7 Event / change triggers ("listen for data changes")
- A **`trigger_data_change`** block (no input port, like all triggers) fires a flow when a
  source changes. Three mechanisms:
  - **webhook (push)** — source emits events → connector Worker → Queue → flow. Used for
    Airtable/Notion/Stripe, Supabase/Neon, Microsoft Graph (Excel/Outlook) change notifications.
  - **poll + watermark** — a per-trigger **Durable Object** (`PollTrigger`) holds the cursor
    and owns the alarm (ticks on `interval`). On alarm it fetches the source, diffs against the
    stored cursor, fires the flow on delta, then updates the cursor — single-instance atomic,
    nearly free when idle. Used for Google Sheets / static Excel / BYOD DBs without webhooks.
    (A D1 `trigger_state` row is a fallback, but DO is preferred.)
  - **platform-native** — managed D1 `DataAdapter` publishes a change event on every write →
    Queue → flow (real-time, no polling).
- Source→mechanism table lives in the editor/engine build notes. Mirrors n8n's
  "On new row / On row updated" triggers.

### 7.8 Runtime substrate — Dynamic Workers + Dynamic Workflows (decided 2026-08-29)

Cloudflare **Dynamic Workers** (open beta, Workers Paid) spins up an isolated Worker
*at runtime* from code supplied at request time. **Dynamic Workflows**
(`@cloudflare/dynamic-workflows`, MIT) runs a Cloudflare Workflow *inside* a Dynamic
Worker, so the workflow **definition is loaded per flow/tenant** instead of being fixed
at deploy time. This is the runtime substrate for deployed flows — it replaces the
hand-built "one engine Worker interprets all graphs" model.

**Why (scaling):**
- One Flenq deployment serves **unlimited distinct flows** — no per-flow Worker/deploy/registration.
- **Near-zero idle cost**: a flow's isolate is created on demand and hibernates between
  `step.sleep` / `step.waitForEvent`; dormant flows cost ≈ nothing. Cost scales with
  *active* executions, not customer count.
- **Isolate-level multi-tenancy** on the edge (ms boot, no VM/container cold start); the
  Workflows engine handles persistence/retries/resume across isolate recycles.
- **Per-flow isolation + governance**: each flow runs as its own Dynamic Worker, so we can
  attach per-flow CPU/subrequest **limits**, **egress allow-lists**, and **BYOD quota**
  (DO Facets give per-flow SQLite) — the pricing/connector/quota model. Untrusted user code
  (the `code` block, agent-generated JS) is sandboxed per flow.

**Model (three parts):**
1. **Worker Loader** — the single deployed Worker (`apps/engine`); has a `worker_loaders`
   binding (`LOADER`) + a `workflows` binding to a `DynamicWorkflow` class.
2. **Dynamic Worker** — the per-flow code, loaded on demand by `env.LOADER.get(flowId, loaderFn)`.
   For us this is our interpreter bundle (`packages/engine`), which reads the flow graph from
   D1 by `flowId` and walks it with `step.do()` per node.
3. **`DynamicWorkflow` class** — `createDynamicWorkflowEntrypoint(...)` reloads the correct
   flow's Dynamic Worker when the engine resumes a step, using `flowId`/`ownerId` from instance
   metadata.

**Glue:** `wrapWorkflowBinding({ flowId, ownerId })` tags every `create()` so the engine routes
back to the right flow on resume. The Dynamic Worker sees a normal `Workflow` binding
(`env.WORKFLOWS`).

**Integration (MVP, design "a" — interpreter-inside-Dynamic-Worker):**
- Triggers (`trigger_http_webhook` / `trigger_scheduler` / `trigger_data_change`) call
  `env.WORKFLOWS.create({ params: { flowId } })`.
- `loadFlow(flowId)` returns the interpreter module + `env: { WORKFLOWS: wrapWorkflowBinding({ flowId, ownerId }), DB, SECRETS, ... }`;
  the interpreter's `run(event, step)` reads the graph from D1 and `step.do()`s each node.
- Scheduler sleeps → `step.sleep()`; approval waits → `step.waitForEvent()` (native).
- Per-flow limits/egress/quota attached via the Dynamic Worker's bindings (plan tiers, connector
  allow-lists, DO-Facet SQLite for the BYOD cap).

**vs the "normal" (static) Workflow we use today:** static = one workflow *class* in our deploy
switching on `flowId` data (our current interpreter); dynamic = the workflow *code* is loaded per
flow as isolated, governed, reclaimable code. Both know the customer via `flowId`; the difference
is **isolation + governance + idle-cost**, not "knowing which customer."

**Major caveats / open items:**
- **Dynamic Workers is open beta on the Workers Paid plan** (entitlement required for prod;
  local dev works via `wrangler dev` — the playground runs on `localhost`).
- Requires `worker_loaders` + `workflows` bindings in `apps/engine/wrangler.jsonc`.
- **Never put secrets in `wrapWorkflowBinding` metadata** (persisted in the event payload,
  readable via `instance.status()`). Route only `flowId`/`ownerId`; fetch secrets from the
  Secrets Store binding at runtime.
- **Pricing dimension**: billed on requests + CPU time + **unique Dynamic Workers created per
  day** — keep a stable per-`flowId` mapping (not per-invocation) so isolates are reused.
- **Local module supply**: `LOADER.get(id, loaderFn)` needs the interpreter as a module string;
  in dev we inline/import the `packages/engine` bundle, in prod we fetch/compile per flow (TBD).
- The `apps/engine` pivot is a **refactor, not a rewrite** — `packages/engine` interpreter is
  reused; we add the Loader + `DynamicWorkflow` wrapper and route triggers through `create()`.

### 7.8.1 Implementation specifics (from full Dynamic Workers docs)

These close the open items flagged above and turn §7.8 into a concrete build plan:

- **`get(id, cb)` not `load()`** — `load(code)` creates a fresh Worker every call (billed as 1
  unique Dynamic Worker per invocation). `get(flowId, cb)` **caches by ID**, reuses warm isolates,
  and only runs `cb` on miss; `cb` must return identical code for the same id (change code → new
  id). We key by `flowId` → 1 unique DW/day per active flow (not per run) and warm reuse cuts
  repeated startup CPU (Dynamic Workers bill isolate-init + parse).
- **`globalOutbound` = egress control** — `null` blocks all network (`fetch`/`connect` throw);
  a loopback `ctx.exports` Service Binding redirects all outbound through our policy Worker. This
  implements the §7.5 connector allow-list **at the sandbox boundary**, not in app code.
- **`env` + `ctx.exports` loopback bindings** — inject per-flow bindings (DB, SECRETS, AI,
  BROWSER, tool proxies) and per-flow identity (`flowId`/`ownerId` via `ctx.props`) **without
  putting secrets in metadata** (which is persisted in the payload). Closes the metadata-secret
  caveat cleanly.
- **Build-time bundling** — Dynamic Workers accept no build step; TS must be pre-compiled.
  `@cloudflare/worker-bundler`'s `createWorker()` compiles + bundles. Do it at **deploy time**,
  embed the interpreter bundle string in the Loader, and `get()` returns it (no runtime bundling
  cost). Resolves the "local module supply" open item.
- **`@cloudflare/codemode` `DynamicWorkerExecutor`** — runs LLM-generated JS in an isolated
  Dynamic Worker with `globalOutbound: null` (network blocked, only tool RPC proxies) + 30s timeout.
  This is the safe sandbox for the `code` block and agent "code mode" — no custom work needed.
- **`tails`** — attach a Tail Worker (`tails: [ctx.exports.FlowTail({ props: { flowId } })]`) for
  per-flow log/error observability.
- **Per-flow `limits` binding** (`cpuMs`/`subrequests`) enforces plan tiers at the sandbox — the
  technical half of the charging model (see `docs/spec.md`).

### 7.9 Sequencing decision — static-interpreter-first (hybrid)

Dynamic Workers is an **enhancement, not a prerequisite**. Recommended path:

- **v1 (now):** ship `apps/engine` as a **normal static Workflows Worker** with our interpreter
  (already built in `packages/engine` + `apps/engine/workflow.ts`). One `WorkflowEntrypoint` class;
  the graph is *data*; triggers call `env.WORKFLOWS.create({ params: { flowId } })`. Scales to 50k
  concurrent/account, idle ≈ free, unlimited flows from one deploy. Per-flow governance
  (limits/egress/quota) enforced *in-app* rather than at the sandbox boundary.
- **Gap:** untrusted user code (`code` block / agent code-mode) needs a real sandbox. Options:
  (a) defer the free-form `code` block (ship only the curated catalog), or (b) adopt Dynamic
  Workers **only** for that block via `DynamicWorkerExecutor`.
- **Hybrid (recommended):** static interpreter for orchestration now; add Dynamic Workers later
  for full per-flow isolation, or adopt `@cloudflare/codemode` just for the `code` block. Avoids
  betting the core runtime on a Paid-plan beta while still shipping.

---

### 7.10 Storage architecture (data_store + memory)

The engine's persistence splits by state; each store is isolated per entity/tenant (spec §3.8):

- **`data_store` platform (managed) → our DO-SQLite.** Migrate `data_records`/`data_quota` from
  the shared D1 into a Durable Object (`DataStoreDO`) addressed per `ownerId`/`flowId`. Per-instance
  SQLite = isolation + no single-writer bottleneck. The current D1 impl is the v1; DO is the scale
  upgrade.
- **`data_store` BYOD (postgres/mysql/rest) → direct TLS.** Already built; connects to the user's
  own DB via `postgres.js`/`mysql2`/fetch. No DO, no Hyperdrive (Hyperdrive is only for *our*
  managed DB, an optional later upgrade).
- **`memory` (agent) → our `MemoryDO` + Vectorize.** Durable semantic memory rebuilt in-house after
  Cloudflare Agent Memory proved beta-gated (findings below). A `MemoryDO` Durable Object per installed
  agent (SQLite = source-of-truth `memories` rows, scoped by resolved memory scope) + one shared
  Vectorize index (`flenq-memory`, metadata `agentId` + `scope`) + Workers AI embeddings
  (`@cf/baai/bge-base-en-v1.5`, 768-dim). Recall: embed the query → vector top-K (tenant-filtered) →
  hydrate full content from SQLite → bullet list injected into the prompt as `## Recalled memory`;
  keyword `LIKE` fallback when Vectorize is missing/errored. `remember()` writes explicit facts
  (deduped by content hash). **Automatic extraction (mirrors the Agent Memory pipeline):** `append()`
  mirrors new turns into the MemoryDO, which re-arms its idle alarm each turn; when the conversation
  goes idle (~20s) the DO runs the extraction stage — structured transcript → Workers AI
  (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) extracts candidate memories, each classified into a kind
  (**fact / event / instruction / task**), deduped by content-address (sha-256 of content) and stored via
  the same `remember` path; facts/instructions carry an optional topic key and **supersede** an older
  same-topic memory (latest surfaces, history preserved). Raw turns stay verbatim in KV (the transcript),
  so nothing is lost if an extraction batch fails — mined turns are only cleared after success, and a
  failed run re-arms on a retry cadence. Ingestion is batched at natural idle checkpoints, never
  per-model-turn (the Cloudflare-recommended constraint). Retrieval stays single-pass vector→keyword
  (vs Agent Memory's parallel multi-source retrieval) as a v1. (Full design → `docs/adapters-checklist.md` §3.)

**Findings — Cloudflare Agent Memory (private beta).** Chosen originally for speed (§7.10 decision),
but the beta gates blocked production: `wrangler agent-memory namespace create flenq-agent-memory` →
**code 10018 "Not allowed"** (account not allowlisted), and the `agent_memory` binding is **remote-only**
so it forces a remote preview session and failed `wrangler dev` (earlier **10193 "You are not authorized
to use Agent Memory bindings"**). We stopped waiting on the beta and built our own stack. Agent Memory
remains the **future managed swap**: the `MemoryStore` interface (`packages/engine/src/memory.ts`) is
untouched and the factory (`apps/engine/src/adapters/memory.ts`) cascades `MEMORY` → `AgentMemoryStore`
(managed) · `MEMORY_DO` → `DoMemoryStore` (our production default) · neither → KV-only transcript.
Re-enable recipe: create the namespace once allowlisted, re-add `agent_memory` to `wrangler.jsonc`.
- **media → R2**, **cache/resolved secrets → KV**, **journals → D1 (→ Queue batch, optional)**.

**Runtime resolver bridge (resolved):** the engine's `DB` ≠ the API's D1 where connections/secrets
live. Fixed via an internal API endpoint (`apps/api/src/modules/internal/internal.route.ts`,
`GET /internal/connections/:id`, gated to service-binding-only by `CF-Connecting-IP` absence) called
by the engine over a new `API` service binding. `apiSecretsResolver` (`apps/engine/src/adapters/data.ts`)
replaces `d1SecretsResolver` and returns `{ type, config, credentials }`; falls back to the D1 resolver
when no `API` binding is present (local dev). BYOD (postgres/mysql/rest) now resolves end-to-end.

---

### 7.11 Agent capability stack (MCP / vision / computer-use)

The `agent` node is a single multi-modal orchestrator: one ReAct loop that reasons and calls an
allowlisted tool set, and can sit inside a larger workflow. Each capability is a Cloudflare-native
primitive, exposed in Flenq as a block or agent tool (spec §3.9).

- **Model / reasoning** — Workers AI + AI Gateway. `ai`/`agent` blocks (built).
- **Memory** — Cloudflare Agent Memory (`agent_memory` binding). `memory` block (wired; recall/remember).
- **Vision** — Workers AI multimodal (`@cf/meta/llama-3.2-11b-vision-instruct`, `moondream3.1`,
  `gemma-3-12b-it`, `mistral-small-3.1-24b`, `glm-5.3-flash`) or AI Gateway→Claude. New `vision`
  block (planned) → image + prompt → text; powers document/screen understanding.
- **Web computer-use** — **Browser Run** + Stagehand (`browser` block, built). Navigation/click/
  screenshot, plus **Live View + human-in-the-loop** (`Cloudflare.getLiveView` / `handoff`). **Chromium
  is the locked default engine; Kitesurf (agent-first, stateless engine) is not adopted** — stateless ⇏
  Live View/HITL, unverified Stagehand compat, beta, fails bot challenges (spec §3.13). Optional future:
  per-node `engine` routing flag for cheap bulk extraction/screenshots.
- **Local compute / files / shell** — **`@cloudflare/computer`** (early preview, Aug 2026): a durable
  `Workspace` (SQLite FS on a DO) + `exec()` across an isolate (just-bash/Dynamic Worker) and
  Cloudflare Containers (full Linux, FUSE). New `computer`/`code` block (planned) targets this for
  file/shell work. **Distinct from Browser Run**: browser = operate websites; computer = operate a
  filesystem + run code.
- **Plugins / skills (MCP)** — remote MCP servers on Workers (stateless 2026-07-28 spec; OAuth via
  `workers-oauth-provider`). New `mcp` tool type whose `toolRunner` calls the server over Streamable
  HTTP and feeds the result back as the `TOOL:` observation (existing agent loop unchanged). Users bring
  third-party tools without per-integration coding. Cloudflare's own `mcp-server-cloudflare`
  (Workers/KV/R2/D1) can be exposed to the agent.
- **Channels** — channel connectors (per-Worker ingress + egress); `chat_output` → `ChatAdapter.send`
  dispatches by `channel` (web-chat DO+WS v1; WhatsApp/Telegram/email deferred as connectors).
- **Observability / live preview** — Agent Traces; terminal + workspace audit; browser screenshots can
  stream to a run inspector in the builder.

**Skills = native callables (`callFlow`) or external MCP servers** (registered via api: URL + token in the
connections/secrets store; agent `tools` allowlist references them).

**Caveats:** `@cloudflare/computer` is early preview (unstable, not production); pin the stateless MCP
client; Workers AI vision is open-weight (top-tier via AI Gateway→Claude). All optional tooling on top of
the existing interpreter — the `agent` block degrades gracefully when a capability is absent.

---

## 7.12 IoT / device channels (envisioned)

IoT is a **connector + trigger** extension of the agent capability stack (§7.11), not a new runtime.
Cloudflare primitives map cleanly to our existing blocks:

| IoT need | Cloudflare primitive | Flenq mapping |
| --- | --- | --- |
| Device ingress (telemetry) | **Pub/Sub MQTT** (beta) | new `trigger_device_event` connector (MQTT topic / WebSocket) |
| Per-device state | Durable Objects (SQLite) | `DataStoreDO` keyed per `deviceId` (§7.10) |
| Cold telemetry history | R2 / D1 / **Analytics Engine** | `data_store` + time-series |
| Intelligence | Agent + vision + memory | capability stack (§7.11) |
| Actuation (commands) | publish to MQTT topic / device API | new `device_command` egress block (analog of `chat_output`) |
| Observability | Workers Observability / Analytics Engine | run inspector |

Flow: sensor → MQTT → Flenq trigger → `agent` (anomaly via vision/AI) → `data_store` (per-device DO)
→ `chat_output` (WhatsApp alert) → `device_command` (remediation). The *nodrix* project proves the
Workers + D1 + R2 + DO stack is viable for telemetry + automations. Main risk: Pub/Sub MQTT is beta.

## 8. Status

| Area | State |
|---|---|
| Monorepo scaffold + tooling | ✅ done |
| `packages/shared` (contract + evaluators) | ✅ done · 44 tests |
| `packages/engine` (interpreter + executors) | ✅ done · 77 tests |
| CI/CD staging + production workflows | ✅ in-repo (needs repo secrets + remote secrets to run) |
| `apps/web` (React Flow + Carbon canvas) | 🟢 canvas + per-block inspectors + Save/Load (✅ confirmed); `DataAdapter` wiring pending |
| `apps/api` (auth/agents + connections/secrets) | 🟢 Hono + Drizzle; agents CRUD (Save/Load backend) + `connections`/`secrets` modules + D1 migrations generated |
| `apps/engine` (Workflows Worker) | 🟡 static interpreter **built**; Dynamic Workflows Loader design decided (§7.8 + §7.9 hybrid); pivot pending |
| `DataAdapter` / runtime wiring | 🟡 interface + `dataExecutor` coded; real impl (Hyperdrive/REST) + `resolveConnection` + per-owner quota **pending** |
| `apps/ai` (AI Worker) | ⬜ next |
| `apps/connectors` (one Worker per channel) | ⬜ next |

> **Phase A (persistence) status:** ✅ Editor Save/Load (web → `apps/api` → D1) confirmed working;
> ✅ `connections`/`secrets` backend modules built. Remaining tail = the **real `DataAdapter`**
> (Hyperdrive/REST) + `resolveConnection` + per-owner quota, and wiring connections into the
> running engine. The Dynamic Workflows Loader (§7.8) is the designated Phase B runtime.
