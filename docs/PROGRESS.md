# Flenq — Implementation Progress

Capture of what has been **built in the codebase** (editor + engine), as of this session.
Planning context lives in `session-summary.md`; architecture in `docs/architecture.md`.

> Status legend: ✅ done · 🟡 partial (UI done, runtime stub) · ⬜ not started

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
- **Tools** = built-in action block *types* run inline by name. **Callable functions** = a
  future user-authored named sub-flow invoked as a subroutine (`callFlow`). Different things.
- **Binding** = `{{ step.<id>.<field> }}` resolved at runtime; wire = execution order,
  binding = data reference.
- **Memory** works by **wiring** (Memory → Agent `memory` port), not by binding.
- **Store** persistence is intentionally a stub awaiting the `DataAdapter` + connection layer.

---

## 5. Pending / not yet built

- ⬜ **Real `DataAdapter`** (D1/Postgres/…) + `connection` → client resolution (apps/api).
- ⬜ **Connections/Secrets store** UI in Settings (web_search key, store connection).
- ⬜ **`media` catalog block** (engine `mediaExecutor` exists, not placeable).
- ⬜ **Vector memory backend** (embedding adapter + Vectorize) — deferred.
- ⬜ **Callable / function (sub-flow) block** + `callFlow` interpreter seam.
- ⬜ **AI-assisted builder** (prompt → streamed flow onto canvas) — design agreed, not built.
- ⬜ **Official Carbon theming migration** (currently `theme === "white" ? Moon : Sun`).

---

## 6. Notable environment notes
- Node v22.18.0 triggers a React Router warning (wants >22.22.0); build/dev still run.
- Shared package must be **rebuilt** (`pnpm build` in `packages/shared`) after editing
  `blocks.ts` — `apps/web` consumes the compiled `dist`, not source.
