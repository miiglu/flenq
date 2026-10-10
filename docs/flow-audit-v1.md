# Flow Audit v1 — real graph validation

## Why

`validateGraph` (`apps/web/app/lib/graph.ts`) is a shape-parse: nodes have ids, edges have
strings. It accepts graphs that **silently no-op or die at run time**:

- Edge to a deleted node → interpreter returns `[]`, branch dead, no error
- Zero entry nodes (every node has an incoming edge) → run journals `run.started`/`finished`
  with **zero steps**, looks successful
- Unknown block type → fails only when reached: "No executor"
- `{{ step.abc.text }}` to a missing node → substitutes `undefined`, often a silently
  wrong-but-green step
- Orphans, raw API keys, empty agent prompts, bindings to missing blocks — all "valid"

Nothing else catches these: save and deploy have no validation; the interpreter is
forgiving by design. Canvas, deploy path, and the voice builder need one real semantic
audit.

## Design

- **`auditFlowGraph(graph: FlowGraph): AuditFinding[]`** — pure, zero-I/O, deterministic,
  in `@flenq/shared` (`packages/shared/src/flow/audit/`). Split by check family:
  `types.ts` (interfaces), `util.ts` (helpers), `rules.ts` (per-block field table),
  `context.ts` (one-pass state), `structure.ts` (A), `wiring.ts` (B), `fields.ts` (C),
  `index.ts` (orchestration).
- `validateGraph` keeps its job (shape parse at load boundaries). Audit is additive.
- **Severity**: `error` = run will fail, no-op, or provably hit `undefined`. `warning` =
  orphan, suspicious literal, likely-missing binding: works poorly, doesn't
  hard-fail. No info level in v1.
- **No deploy/save gating in v1** — warnings only. Gating follows once real-use noise is
  seen.
- **No dismiss in v1** — if a rule proves chatty in real flows, a per-finding dismiss
  persisted on the node comes later. Not built up front.
- **No em-dashes in messages or fixes** (product copy rule; enforced in tests by grep of
  message/fix strings).
- **No false positives on shipped templates**: a rule that fires on a pattern our own
  templates use (unwired switch default, single-branch condition, wire into memory for
  ordering, wire out of a reply block into a data_store) is removed, not tolerated.

```ts
interface AuditFinding {
  level: "error" | "warning";
  code: string;        // "EDGE_UNKNOWN_TARGET", "BINDING_MISSING_NODE", "FIELD_REQUIRED" …
  nodeId?: string;     // node badge + builder fix target
  edgeId?: string;     // wiring-point highlight
  path?: string;       // config key when field-level ("sql", "apiKey")
  message: string;     // human sentence
  fix?: string;        // one-line remedy
}
```

**Non-goals (v1):** binding field names inside `{{ step.x.field }}` (output shapes not
statically known); vault secret existence; `connection` names vs user's Settings;
model-id validity. Live-platform checks layer on later via builder runtime tools.

**Note:** the catalog marks no required fields (`required: true` appears nowhere in
`blocks.ts`). Required-ness lives in a per-block **rules table** inside the audit module.

## Real-time behavior

The audit is recomputed in the editor on every canvas change (debounced `useMemo`,
~300ms) against the in-memory graph. Pure function, no network. Badges, edge styling, and
inspector messages track edits as they happen — the same latency class as canvas
rendering.

## Checks

### A. Structure

| # | Check | Level |
|---|---|---|
| A1 | Duplicate node ids (interpreter returns first; clone unreachable) | error |
| A2 | Duplicate edge ids | error |
| A3 | Edge source/target references an existing node | error |
| A4 | Node type exists in catalog | error |
| A5 | Graph non-empty | error |

### B. Wiring (canvas wiring-point warnings)

| # | Check | Level |
|---|---|---|
| B1 | ≥1 entry node (no incoming edge) | error |
| B2 | ≥1 entry is a trigger (`trigger_*`, `wait_for_inbound`, `chat_input`, `telegram_input`) | error |
| B3 | No edge into a block with `inputs: []` (memory exempt: templates route a branch into it for ordering before it feeds the agent) | error |
| B5 | `sourceHandle` ∈ source outputs; `targetHandle` ∈ target inputs (condition → true/false; switch → case names + default, read from the editor's wrapper config `cases: { default, cases }` or the flat legacy form; agent → main/memory). A condition/switch edge with NO sourceHandle never fires (interpreter compares strictly). Blocks with `outputs: []` (reply blocks) fan out at run time and are not handle-checked | error |
| B6 | condition/switch has ≥1 outgoing edge | error |
| B9 | Every non-memory node reachable from a trigger entry (no orphans; memory covered by B11) | error |
| B10 | agent `memory` edge sources a `memory`-type block | error |
| B11 | memory block wired into some agent's memory input | warning |
| B12 | No cycles (visited set runs a "loop" once) | warning |

**Removed after real-use review** (each fired on shipped, correct templates):

- `EDGE_FROM_TERMINAL` (old B4): reply blocks (`outputs: []`) do return an output and the
  editor always renders a main output handle; the interpreter fans out. Send-poll →
  data_store is legal.
- `CONDITION_BRANCH_DEAD` (old B7): wiring only the true side is a normal pattern
  (unmatched items simply stop).
- `SWITCH_DEFAULT_UNWIRED` (old B8): most templates leave the default case unwired on
  purpose; an unmatched item stopping is a valid design.

### C. Fields: needs input, a setting, or a binding

| # | Check | Level |
|---|---|---|
| C1 | Rules-table required field empty (`data_store` operation-conditional; scheduler cron/fireAt; webhook path; data_change table; http url; run_code body; custom subFlow; ai prompt; web_search query; vision imageUrl; image_gen prompt; browser url except live_view/handoff; media key for get/delete). Warning-level: delay amount unset (waits 0s), media put with no content (stores empty file) | error / warning for the two noted |
| C2 | Operation-conditional fields (data_store insert/update→values; select-ish→table) | error |
| C3 | agent: systemPrompt AND prompt both empty | error |
| C4 | agent: exactly one of systemPrompt/prompt empty (often fix = binding) | warning |
| C5 | BYOK apiKey empty while provider is set to a non-platform value (agent, ai, web_search, vision, image_gen). Platform-managed values: `platform`, `workers-ai`, unset/empty | error |
| C6 | Secret-shaped field (`*apiKey*`) holding a literal (not `{{…}}`) | warning |
| C7 | `{{ step.<id>… }}` references a missing node id | error |
| C8 | Step binding references a non-ancestor node (hasn't executed yet → undefined) | error |
| C9 | Options value ∉ declared allowed list (static options only) | error |
| C10 | Structured configs sane: condition has rules; switch has cases; telegram keyboard and the active kind's config (pollConfig/contactConfig/locationConfig/venueConfig) parse as JSON; keyboard warns when `rows` missing | error / warning for keyboard shape |
| C11 | chat_output/telegram_output with nothing to send (empty text AND no upstream main edge; poll/contact/location/venue kinds check their own config field; venue checks venueConfig; skipped when Delete message is on) | error |
| C12 | Malformed `{{ … }}` matching none of step/globals/secret regexes | warning |

## Surfaces

### Canvas (wiring + node level)

- **Node tag**: corner badge next to the existing run-status badge — red square with
  count for errors, amber triangle for warnings only; hover tooltip lists that node's
  findings.
- **Wiring point**: edges with findings render red dashed + hover tooltip. Problem
  visible on the wire itself.
- **Toolbar strip**: "2 errors · 3 warnings" → findings list; each row selects/zooms the
  offending node or edge.

### Inspector (field level — where you fix)

- **Field-inline**: under the exact property (`sql`, `apiKey`, `systemPrompt`, `cron`…):
  red for errors, amber for warnings, plus the `fix` line. Same pattern as Carbon form
  validation.
- **Node-level findings with no field** (orphan, no trigger, cycle): compact list pinned
  at the top of that block's inspector.
- **Skip**: fields with no finding render untouched. No dismiss control in v1.

### Builder (voice) — same function, same truth

`BuilderVoiceSession` imports `auditFlowGraph` from `@flenq/shared`. Every graph-mutating
tool appends **new** findings on touched nodes to its observation ("saved · WARNING sql
is empty on Data store"). `check_flow` tool returns the full list. What you see tagged on
canvas is exactly what the agent is told.

## Build order

1. `auditFlowGraph` + full test matrix (`packages/shared/tests/flow.audit.test.ts`,
   fixture per rule)
2. Editor surfacing (node tag, edge highlight, findings list, inspector inline messages)
3. Builder wiring (`check_flow` + auto-append = self-correction)
4. Model/prompt updates; `describe_block` stays separate (Phase 2)
