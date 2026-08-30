# Flenq — Borrowed Baseline Spec (Condition Grammar & Node Schema)

Source of truth: **n8n** IF node + node-definition system (MIT, github.com/n8n-io/n8n),
extracted from actual source at commit time of this doc. Langflow (Apache-2.0) confirms
the "template + vertex" canvas model for the conversation pillar.

Why borrow: Flenq's automation core is n8n-shaped by design. Copying the *proven shape*
(schema, operator list, evaluation model) saves us from inventing a grammar and gives
users an instantly familiar experience. This is baseline to *start from*, not to fork as code (different stack: ours is TS + Cloudflare + React).

---

## 1. The core node-declaration model (borrow this whole shape)

n8n's entire canvas is data-driven: every node is defined by a **declaration** (JSON/TS)
describing its inputs, outputs, and its configurable properties. The editor auto-renders
the form from this. Flenq should mirror this exactly.

For each block type, we declare:

```ts
type BlockType = {
  type: string;            // e.g. "condition", "ai", "http", "browser", "data", "delay"
  displayName: string;     // "If (Branch)"
  inputs: string[];        // e.g. ["main"]            → connection ports
  outputs: string[];       // e.g. ["main", "main"]    → the wires coming out
  outputNames: string[];   // e.g. ["true", "false"]   → named branches
  properties: Property[];  // the form fields the user fills (see §2, §3)
};
```

Key idea: **a block is declared, not hardcoded.** The editor, the runtime interpreter,
and validation all consume the same declaration. Change the declaration → the canvas
re-renders a new block. This is what makes the canvas "dynamic."

---

## 2. Property types (the form-rendering layer)

n8n's `INodeProperties` drives the UI. Core types we adopt (map to our React form
renderers, built on **IBM Carbon `@carbon/react`**):

| Property type | Renders as | Notes |
|---|---|---|
| `string` | text input | supports expression binding `{{ step.id.field }}` |
| `number` | number input | |
| `boolean` | toggle | |
| `options` | dropdown | fixed enum |
| `collection` | optional sub-form | user can add optional fields (e.g. IF "Options") |
| `filter` | **the condition builder UI** | multi-rule AND/OR editor (see §3) |
| `code` | code editor | advanced escape hatch (n8n "Code" node / expression) |
| `notice` / `notice_help` | info banner | |

Every property can also accept an **expression** (`={{ ... }}`) so users can bind to
a prior node's output instead of a literal. **This is the "user declares their own
config" mechanism.** The same block works for different users because the values are
bound at runtime.

---

## 3. The IF / condition block — the authoritative borrowed grammar

Extracted verbatim from `packages/nodes-base/nodes/If/V2/IfV2.node.ts` and
`packages/workflow/src/node-parameters/filter-parameter.ts`.

### 3.1 Supported value types

```
FilterOperatorType =
  'string' | 'number' | 'boolean' | 'array' | 'object' | 'dateTime' | 'any'
```

### 3.2 Full operator list (per type) — this is Flenq's baseline operator set

| Type | Operations |
|---|---|
| **string** | `empty`, `notEmpty`, `equals`, `notEquals`, `contains`, `notContains`, `startsWith`, `notStartsWith`, `endsWith`, `notEndsWith`, `regex`, `notRegex` |
| **number** | `empty`, `notEmpty`, `equals`, `notEquals`, `gt`, `lt`, `gte`, `lte` |
| **dateTime** | `equals`, `notEquals`, `after`, `before`, `afterOrEquals`, `beforeOrEquals` |
| **boolean** | `empty`, `notEmpty`, `true`, `false`, `equals`, `notEquals` |
| **array** | `contains`, `notContains`, `lengthEquals`, (length comparisons) |
| **any** | generic comparison fallback |

### 3.3 Condition schema (the JSON a condition node stores)

```ts
// from interfaces.ts (FilterValue / FilterConditionValue)
{
  options: {
    caseSensitive: boolean;   // default true, user toggles "Ignore Case"
    leftValue: string;
    typeValidation: 'strict' | 'loose';
    version: 1 | 2 | 3;        // n8n's own node-versioning; we can collapse to 1
  },
  conditions: [
    {
      id: string;
      leftValue:  NodeParameterValue | NodeParameterValue[];   // bound field or literal
      operator:  { type: FilterOperatorType; operation: string };
      rightValue: NodeParameterValue | NodeParameterValue[];   // comparison operand
    }
  ],
  combinator: 'and' | 'or';    // how the rules join
}
```

**Canonical example** (from n8n's builder hint):
```jsonc
{
  "combinator": "and",
  "options": { "caseSensitive": true, "leftValue": "", "typeValidation": "strict", "version": 2 },
  "conditions": [
    { "leftValue": "={{ $json.price }}", "rightValue": "30", "operator": { "type": "number", "operation": "lt" } }
  ]
}
```

### 3.4 How it evaluates (the interpreter's job)

- A node has **two outputs: `true` and `false`**.
- For each incoming item, evaluate all `conditions` joined by the `combinator`
  (and/or) → a single boolean.
- `true` → route the item to the `true` output; `false` → `false` output.
- Failures (with `continueOnFail`) route to `false`; otherwise the error propagates.
- `regex` uses a safe-regex parser; `equals`/coerce respects `caseSensitive` and
  `typeValidation`.

**Translation insight for Flenq:** a "logic connector" = a named output edge
(`fromPort: "true"` / `"false"`). The interpreter follows the edge selected by the
boolean, exactly as established in the earlier architecture discussion. The condition
node is symmetric with the AI/browser/HTTP nodes — it just returns a boolean channel
instead of data.

### 3.5 Options (per-node optional config)

- `ignoreCase` (boolean) — case-insensitive string comparison
- `looseTypeValidation` (boolean) — coerce types loosely vs strictly

---

## 4. Other core blocks we adopt the same pattern from (from n8n's node catalog)

| Block | n8n equivalent | Stored config (all user-declared via UI form) |
|---|---|---|
| **Logic: if/else** | `If` (above) | condition schema §3.3 |
| **Logic: switch/router** | `Switch` | multiple cases: [{ value, outputs }] |
| **Logic: wait/delay** | `Wait` | `resume` (interval / at-time / webhook), candidate times |
| **Logic: loop** | `Loop Over` / SplitInBatches | batch size, max iterations, limit |
| **Logic: error trigger** | `Error Trigger` | catch errors; route to recovery flow |
| **Data: store/query** | DB / Sheets nodes | connection + query params |
| **HTTP** | `HTTP Request` | method, url (bindable), headers, body, auth |
| **AI (understand/generate/reason)** | `AI Agent` / LLM nodes | model, prompt (bindable + user-specific), BYOK key ref |
| **Browser** | (n8n community `Browser`/Puppeteer) | url, action (goto/click/fill/extract), wait strategy |
| **Trigger: webhook** | `Webhook` | path, method, auth, response mode |
| **Trigger: scheduler/cron** | `Schedule Trigger` | cron expression, timezone, limit |

Each block = one declaration (§1) + a runtime `execute()` in the interpreter that
takes the node's stored config (user's inputs + bindings) and performs the action.
**We provide the operator/types/grammar; the user declares the operands via the UI —
identical to n8n, Zapier, Make.**

---

## 5. The advanced escape hatch (must ship)

n8n offers a **Code node** (write JS, receive `$input`, return items) as the universal
escape hatch for anything the fixed blocks can't express. We adopt this:

- A **"Code/Expression"** block where advanced users write plain JS.
- It receives the current context (prior node outputs) and returns data or a boolean.
- Complements — does not replace — the curated blocks.

This covers the 5% of power users without polluting the 95% friendly path.

---

## 6. Sub-workflows / Functions — modular reuse via Execute Sub-workflow (borrowed from n8n)

Flenq's **Function** (`user_flows` row `kind=custom_block`) is n8n's *sub-workflow*: a
saved, reusable graph called from a parent flow via a **Function block** (`custom`
executor + `callFlow` seam). This section borrows n8n's verified shape for how a
sub-workflow declares its contract and how a caller maps into it, so we do not invent
a second I/O model.

Source: n8n `ExecuteWorkflowTrigger` + `ExecuteWorkflow` at `n8n@2.7.4`
`packages/nodes-base/nodes/ExecuteWorkflow/ExecuteWorkflowTrigger/ExecuteWorkflowTrigger.node.ts:98-229`
and `packages/nodes-base/nodes/ExecuteWorkflow/ExecuteWorkflow/ExecuteWorkflow.node.ts:230-360`
(and docs `n8n-docs/n8n-nodes-base.executeworkflow.md:5-17`).

### 6.1 The callee declares its input contract (adapt from `ExecuteWorkflowTrigger`)

The sub-workflow's **trigger** *is* its input schema. In n8n that is one
`ExecuteWorkflowTrigger` node, first in the graph; in Flenq it is the owning
`UserFlowRow.inputs` (stored JSON, `packages/shared/src/db/schema.ts:131`) plus the
sub-flow graph. Both shapes are persisted, not inferred:

```ts
// n8n trigger "Input data mode" (INPUT_SOURCE)
type InputSource = "workflowInputs" | "jsonExample" | "passthrough";

// Flenq mirrors it (stored in UserFlowRow.inputs)
type FunctionInputsSchema =
  | { inputSource: "workflowInputs"; workflowInputs: { values: Array<{ name: string; type: string /* any|string|number|boolean|array|object */; description?: string }> } }
  | { inputSource: "jsonExample"; jsonExample: string } // JSON string; types inferred from example values (null = any)
  | { inputSource: "passthrough" }                       // accept all data, no contract
```

Behavior (n8n `ExecuteWorkflowTrigger.node.ts:206-229`, `getFieldEntries`):

* `workflowInputs` — typed named fields; `execute()` trims caller data to exactly the
  declared keys, injecting `FALLBACK_DEFAULT_VALUE` (`null`) for missing declared fields.
  Agent `toolWorkflow` / `fromAI()` relies on this: no typed fields → the model has no
  schema to fill.
* `jsonExample` — same contract but *generated* from an example JSON object. Each key's
  type is inferred from the example value (`null` → `any`).
* `passthrough` — no schema; every caller item is passed through as-is (including
  `binary`). Used when the sub-workflow genuinely handles `any` or carries binary; zero-
  input sub-workflows use passthrough + a "Keep Only Set" node + sticky note so they do
  not silently read stray caller fields.

**Mapping for Flenq:** the `UserFlow` *is* the trigger. When no `workflowInputs` are
declared we are in passthrough. Declared fields live in `user_flows.inputs`. The
interpreter surfaces them to the sub-flow via `globals._input` (`packages/engine/src/interpreter.ts:263-266`:
`{...ctx.globals, _input: req.inputs}`), exactly as bindings read `{{globals._input.*}}`.

### 6.2 The caller maps inputs — automatic, then selective, then manual (adapt from `ExecuteWorkflow`)

The caller is one **Function block** (`custom`, group `Logic`, `packages/shared/src/catalog/blocks.ts:98-107`
+ `packages/engine/src/executors/custom.ts`). It points at `config.subFlow` (the saved
function id) and carries `config.inputs: Record<string, unknown>`. Flenq mirrors the
three n8n stages, applied to `config.inputs`:

1. **Automatic population** — when the caller selects a function whose `UserFlow.inputs`
   has a schema (`workflowInputs` or `jsonExample` inferred), the Function block inspector
   *auto-populates* one row per declared field. Implementation mirrors n8n's
   `resourceMapper { localResourceMapperMethod: loadSubWorkflowInputs, mode: map }`
   (`ExecuteWorkflow.node.ts:230-260`) and docs "input items will automatically display,
   ready for you to fill in or map values" (`execteworkflow.md:5-8`).

2. **Selective** — each populated field can be *removed* for this call. n8n: "You can
   optionally remove requested input items, in which case the sub-workflow receives `null`"
   (same doc `15`). Flenq: removing a row omits that key from `config.inputs`; the callee
   sees `undefined` (coerced to `null` by trigger trimming if strict).

3. **Manual / binding** — each remaining field's *value* is a literal or an expression
   binding `{{ step.<id>.<field> }}` ( `bindings.ts: computeBindSources` supplies the
   upstream `BindSource[]`; `KeyValueEditor`/`BindingPicker` insert `{{...}}`; the
   interpreter resolves via `bindings.ts:59-70` + `callFlow`). n8n equivalents: `Attempt to
   convert types` (type coercion) and the mapping UI. For passthrough/manual fallback, the
   builder adds arbitrary key/value rows by hand (operator "I declare my own config").

Thus **manual** is the fallback (`passthrough` / no schema → the `KeyValueEditor` rows
with the Raw JSON toggle), and **automatic→selective→manual-value** is the industrial path
when a schema exists. Both persist to the same `config.inputs` shape so the engine does
not branch.

### 6.3 Outputs — always automatic (no per-caller projection)

n8n: "The last node of Workflow B sends the data back to the Execute Sub-workflow node"
(`n8n-docs/n8n-nodes-base.executeworkflowtrigger.md` + `break-workflows-into-smaller-parts`).
There is no caller-side "outputNodes" picker; every sub-workflow node output is available,
namespaced under the caller block id by the interpreter.

Flenq mirrors this: `customExecutor` always returns `r.all` (`custom.ts:23-27`) — all node
outputs of the sub-flow, namespaced under `step.<customId>.*`. Downstream bindings use
`{{ step.<customId>.<subNode>.<field> }}`; `OUTPUT_FIELDS` (`bindings.ts:9-18`) drives the
picker suggestions. We intentionally removed the pre-industrial `outputNodes` JSON projection
(`custom` catalog formerly had `code:outputNodes`) — selective projection lives in the old
`callFlowImpl` `outputNodes` filter (`interpreter.ts:284-287`) but is no longer exposed on
`custom`.

### 6.4 Interaction with existing baselines

* §1 Block declaration — `Function` keeps one declaration (notice only); its dynamic form is
  driven by the callee schema, not by static `properties` (resourceMapper pattern).
* §2 Property types — typed `workflowInputs.values[].type` reuses the §3.1 `FilterOperatorType`
  type set (`string|number|boolean|array|object|any`); code/notice/datetime renderers unchanged.
* §3 Condition grammar — unchanged; sub-flow inputs can carry any §3.1-typed value.
* C4 parameter-bound edges — sub-workflow values may also arrive via param-bound edges
  (`edge.target_handle` = param name); `callFlow` `_input` is the wire-form fallback for the
  canvas-era builder.

---

## 7. What we deliberately do NOT copy

- n8n is **Vue** + its own CRDT-based node editor → we use **React Flow** (already locked).
- n8n runs on Node/self-host; we run on **Cloudflare Workflows + Durable Objects** (the
  durability/interpreter layer is ours; the *node model* is borrowed).
- n8n's **commercial licensing restriction** → Flenq is the *opposite* (marketplace sell).

We borrow the **data model / grammar / UX pattern**, not the code or the engine.

---

## 8. Concrete recommendation for Flenq mapping

Adopt this exact baseline, with minimal adaptation:

1. **Block declaration schema** (§1) → our `packages/shared` types.
2. **Property types** (§2) → our React form renderers, one per type.
3. **Condition grammar** (§3) → our `condition` block, operator set verbatim.
4. **Per-instance config** → stored with each installed agent (their bindings + values),
   injected at runtime by the interpreter (`{{step.<id>.<field>}}` resolution).
5. **AND/OR combinator + true/false named outputs** → mirrors how a "logic connector"
   works on the canvas.
6. **Code block** (§5) → power-user escape hatch.
7. **Sub-workflows / Functions** (§6) → `UserFlowRow.inputs/outputs/params` is the callee
   contract; Function block `config.inputs` is caller mapping; **auto-populate from callee
   schema → selective remove → manual/binding value**; outputs are always automatic
   (`r.all`), no projection JSON.

This gives Flenq a **proven, industry-standard automation core** without racking
anything from scratch — and the differentiators (conversation engine, native browser,
marketplace) are layered on top of this borrowed, reliable baseline.

---

# PART 2 — Conversation-Engine Baseline (borrowed from Langflow)

Source: **Langflow** (Apache-2.0, github.com/langflow-ai/langflow), the OSS
conversation+canvas platform — the closest existing thing to Flenq's *conversation*
pillar that n8n lacks. Extracted from `src/lfx/src/lfx/graph/` at commit time.

Why: n8n gives us the automation-core baseline; Langflow gives us the
**conversation-native** baseline (chat as first-class interface vertices, session data
model, streaming, durable checkpoint/resume). Flenq = n8n's automation shape + Langflow's
conversation shape, implemented in our TS/Cloudflare/React stack.

---

## C1. Interface components: the "chat boundary" is a first-class node type

Langflow's core idea that n8n lacks: **the conversation I/O is a node on the canvas.**
These are `InterfaceComponentTypes` (from `graph/schema.py`):

```
INPUT_COMPONENTS  = ChatInput, WebhookInput, TextInput
OUTPUT_COMPONENTS = ChatOutput, DataOutput
CHAT_COMPONENTS   = ChatInput, ChatOutput
```

- A **ChatInput** vertex is where a user's message enters the graph.
- A **ChatOutput** vertex is where the reply leaves; it renders as a chat bubble and is
  streamable.
- This makes conversation a *first-class graph citizen* — not a bolt-on channel — which
  is exactly Flenq's Differentiator #1.

**Flenq mapping:** add first-class `ChatInput` / `ChatOutput` block types to our
block-declaration model. Chat I/O is a normal block, routable to/from web chat,
WhatsApp, etc.

---

## C2. The Message data model (the conversation unit)

From `lfx/schema/message.py` — the single unit of conversation:

```ts
type Message = {
  session_id: string | null;   // the conversation thread id — scope of "memory"
  context_id?: string | null;  // sub-context within a session
  sender: string | null;       // "User" / "AI" / "System" / "Tool"
  sender_name?: string | null; // display label
  text: string;                // via content_blocks (TextContent) OR legacy data.text
  files?: Array<{ path: string }>;  // attachments / media
  stream_url?: string;         // when the message is a stream, not a complete string
};
```

Built on LangChain-style roles: `HumanMessage`, `AIMessage`, `SystemMessage`,
`ToolMessage`. Multimodal via typed `content_blocks` (text + media), with a
`text_stream` for streaming responses.

**Key properties for Flenq:**
- **`session_id` is the memory scope.** "Remember and respond in real time" = the Graph
  carries context scoped by `session_id`.
- **Streaming is modeled as a lazy iterator + a `stream_url`**, not buffering the full
  reply.
- **Roles are explicit** (Human/AI/System/Tool) — needed for real agent memory.

**Flenq mapping:** define our `Message` type (D1/KV storage keyed by `session_id`),
with the same roles, streaming (`stream_url`), and file attachments.

---

## C3. How a vertex (node) runs — the build pipeline

From `vertex/base.py`. Every node has an async build:

```
build(…)
  ├─ if INACTIVE → skip (branch-not-taken optimization)
  ├─ if frozen & built & not loop → return cached result (memoization)
  ├─ _reset()
  ├─ build_params()  → merge edge-bound params + field params
  ├─ _build_each_vertex_in_params_dict()
  │    └─ for any param that is a Vertex → recursively build the predecessor first
  ├─ run component (build_results)
  ├─ finalize_build() → set result, artifacts, messages, token usage
  └─ return result (or error)
```

Important mechanics to borrow:
- **Lazy build / dataflow:** a node doesn't run until its output is actually needed
  by a downstream node. Params that are `Vertex` references trigger upstream builds.
  (Matches Flenq's graph-interpreter, but adds dependency-driven lazy execution.)
- **Memoization + frozen flag:** a node that's already built with no changed inputs is
  not rebuilt → cheap re-runs.
- **INACTIVE pruning:** branch-not-taken subtrees are skipped (the "conditionally
  excluded" set) — this is how unmatched branches don't execute. Directly maps to our
  true/false edge-following, plus loop-state handling.
- **Failure** raises `ComponentBuildError` with a formatted trace; with `continueOnFail`
  it falls through to a `false`/error output.

**Flenq mapping:** our interpreter adopts lazy dependency-driven builds, memoization,
and INACTIVE-branch pruning on top of Workflows `step.do`.

---

## C4. Edges bind PARAMETERS, not just data flow

From `edge/schema.py` + `vertex/base._set_params_from_normal_edge`:

- Each edge has `source_handle` (an output) and `target_handle` (an **input parameter
  name** on the target node).
- When an edge connects node A → node B, it sets **B's parameter** to A's output.
- Lists supported: a param can accumulate a list of upstream vertices.

**This is a meaningful extension over "named true/false outputs":** in conversation/LLM
graphs, an edge feeds a *named input* (e.g. "model", "prompt", "memory") rather than
pure sequential flow. Flenq should support **parameter-bound edges** (edge → param),
not only ordered flow — critical for AI blocks (prompt/model/knowledge come from
different upstream nodes).

---

## C5. Session state (the "remember" part)

From `graph/state/model.py` + `StateVertex`:
- State is **modeled** (Pydantic), built dynamically from each component's typed
  outputs via `build_output_getter` / `get_output_by_method`.
- A `StateVertex` aggregates selected outputs into a structured state object.

Conceptual takeaway: **conversation memory = structured state derived from node
outputs, not an opaque string history.** Flenq's memory = typed output accumulation
(+ optional raw transcript in R2).

---

## C6. Durable checkpoint / resume (human-in-the-loop)

From `graph/checkpoint/` (schema, store, resume):

- A `GraphCheckpoint` snapshots execution so a run can **pause and resume later** —
  used for HITL approvals and long conversations.
- Only serializable values are checkpointed; opaque handles are dropped and
  re-derived from the rebuilt component (they warn if a dependency needs re-deriving).
- Resume **re-builds components from the checkpoint** and continues as the same run.

**Flenq mapping — this is the conversation-side equivalent of Workflows `waitForEvent`:**
- For a live chat agent, Flenq can use **Workflows `waitForEvent`** directly (see spec
  §5.2) for pause/resume.
- For longer HITL-style pauses in non-chat automations (approval steps), mirror the
  checkpoint semantics: persist serializable run-state, re-derive handles on resume.
- **Design rule:** keep only serializable run-state in the checkpoint; put opaque
  handles/browser sessions in R2/their DO and re-attach on resume.

---

## C7. Streaming responses

From `InterfaceVertex.stream()`:
- Producer returns an (async) iterator of message chunks.
- The output vertex iterates to yield chunks, then assembles `complete_message`,
  stores a `Message`, and sets a `stream_url` for the browser to read live.
- Chunk shapes: `.content` or `.text`.

**Flenq mapping:** ChatOutput returns a `stream_url` (Cloudflare Stream / SSE or a
Workers streaming endpoint); the web-chat widget consumes it live. Aligns with
Cloudflare's streaming model.

---

## C8. How Langflow slots with our architecture (summary)

| Langflow concept | Flenq equivalent |
|---|---|
| Interface components (ChatInput/Output) | First-class `ChatInput`/`ChatOutput` blocks + channel routing |
| `Message{session_id, sender, text, files, stream_url}` | Our `Message` type, keyed by session |
| Lazy dependency-driven vertex build | Graph interpreter with dependency-driven lazy execution |
| INACTIVE branch pruning + memoization | Skip untaken branches; cache unchanged nodes |
| Parameter-bound edges (edge → named input) | Edges feed named params (critical for AI blocks) |
| Structured state model | Typed memory derived from node outputs |
| Checkpoint/resume | Workflows `waitForEvent` (+ checkpoint semantics for HITL) |
| Stream iterator + stream_url | Streaming ChatOutput via SSE/Workers streaming |

**Bottom line:** borrow Langflow's *shape* for the conversation pillar (interface
nodes, session-scoped Message, lazy build, param-bound edges, structured state,
checkpoint/resume, streaming) exactly as we borrowed n8n's *shape* for the automation
core. Flenq = n8n automation core + Langflow conversation layer + Browser Run +
verified marketplace, on Cloudflare + React.
