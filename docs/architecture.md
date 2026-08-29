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

## 7. Status

| Area | State |
|---|---|
| Monorepo scaffold + tooling | ✅ done |
| `packages/shared` (contract + evaluators) | ✅ done · 44 tests |
| `packages/engine` (interpreter + executors) | ✅ done · 77 tests |
| CI/CD staging + production workflows | ✅ in-repo (needs repo secrets + remote secrets to run) |
| `apps/web` (React Flow + Carbon canvas) | 🟡 canvas + per-block inspectors built; save/load + adapter wiring pending |
| `apps/engine` (Workflows Worker binding) | ⬜ next |
| `apps/ai` (AI Worker) | ⬜ next |
| `apps/connectors` (one Worker per channel) | ⬜ next |
| `apps/api` (auth/agents/billing) + D1 migration | ⬜ next |
