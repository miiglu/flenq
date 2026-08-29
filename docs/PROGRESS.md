# Flenq — Implementation Progress

Capture of what has been **built in the codebase** (editor + engine), as of this session.
Planning/business spec in `docs/spec.md`; architecture in `docs/architecture.md`.

> Status legend: ✅ done · 🟡 partial (UI done, runtime stub) · ⬜ not started

> **Phase A (persistence) — nearly finalized:** ✅ Editor Save/Load (web → `apps/api` → D1)
> confirmed working; ✅ `connections`/`secrets` backend built. Only the **real `DataAdapter`**
> (Hyperdrive/REST) + `resolveConnection` + per-owner quota remain before persistence is fully
> closed. Runtime (Phase B) is scoped as a **static-interpreter-first / Dynamic-Workers-hybrid**
> design (see `docs/spec.md` §2).

---

## 1. Blocks added / upgraded

### Agents & Memory ✅
- **`agent`** block — model-agnostic ReAct loop (`TOOL:` / `ANSWER:` protocol), tool-calling
  via `toolRunner`, `memory` input port, `systemPrompt`/`prompt` bindable.
- **`memory`** block — store declaration (`session`/`d1`/`r2`), `sessionKey`, `maxTurns`,
  `retentionDays`. Source-only (no input port); wired into an agent's `memory` input.
- **`ai`** block — stateless one-shot chat (distinct from `agent`).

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
- `cx` shown only for Google; `env:` jargon removed.
- **Query is a Dynamic field** → Bind picker.
- Engine `webSearchExecutor` (fetch-based) normalizes all providers → `{ results: [...] }`.
- Listed as an **agent tool**.

### Logic (earlier session, verified working)
- `condition` (If) with `ConditionBuilder`, `switch` (Router) with `SwitchBuilder`,
  `delay`, `datetime` renderer, options loader (`loadOptionsMethod`).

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
- **77 engine tests pass** (agent loop, memory, wire resolution, data, web search, …).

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
  and `toolRunner` (agent callable). Not built yet.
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

---

## 5. Pending / not yet built

- ⬜ **Real `DataAdapter`** (D1/Postgres/…) + `connection` → client resolution (apps/api).
  - Must enforce a **per-owner storage quota** (plan-tiered size cap on the shared multi-tenant
    D1: track bytes/rows per `ownerId`, reject writes over cap). D1's native limit alone does
    **not** protect a single user in a shared DB. *(Last remaining Phase A item. Full adapter
    build plan → `docs/adapters-checklist.md`.)*
- ✅ **Editor Save/Load wiring** — `apps/web` calls `POST/PATCH/GET /agents` (flowGraph); connection
  picker fetches `/connections`. **Confirmed working** end-to-end.
- ✅ **Connections/Secrets backend** — built (POST/GET/DELETE `/connections` + `/secrets`, RBAC,
  value never returned). Settings **UI pending**.
- ⬜ **Runtime (Phase B):** wire triggers → `env.WORKFLOWS.create()` on the static Workflows Worker;
  later the Dynamic Workflows Loader (`docs/architecture.md` §7.8). `apps/engine` interpreter already
  exists (`workflow.ts` + `packages/engine`).
- ⬜ **`media` catalog block** (engine `mediaExecutor` exists, not placeable).
- ⬜ **Vector memory backend** (embedding adapter + Vectorize) — deferred.
- ⬜ **Custom block type** (user-authored palette block: declaration + palette entry + wiring +
  interpreter executes its body/sub-flow). Separate from agent callables.
- ⬜ **Callable function (agent) block** + `callFlow` interpreter seam (sub-flow the agent invokes
  at runtime by name).
- ⬜ **`trigger_data_change` block** (webhook / poll+watermark / platform-native change events).
- ⬜ **AI-assisted builder** (prompt → streamed flow onto canvas) — design agreed, not built.
- ⬜ **Official Carbon theming migration** (currently `theme === "white" ? Moon : Sun`).

---

## 6. Notable environment notes
- Node v22.18.0 triggers a React Router warning (wants >22.22.0); build/dev still run.
- Shared package must be **rebuilt** (`pnpm build` in `packages/shared`) after editing
  `blocks.ts` — `apps/web` consumes the compiled `dist`, not source.
