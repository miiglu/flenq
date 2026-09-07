# Flenq — Voice Builder Agent (v1 plan)

Design record (2026-09-07). **Planning only — nothing built.** Scope locked with the user: the agent
builds/edits flows on the canvas by **live voice** — you talk, it adds/connects/reconfigures blocks,
saves, tests, and narrates back. This is NOT the in-editor ChatPanel and NOT telephony; it is the
in-app live-voice builder. Text input is a free side-channel for the same agent, but the product
surface is the voice call.

Related: `docs/PROGRESS.md` §6c/§6e (`AI-assisted builder` agreed, not built; voice = a channel),
`docs/media-and-voice-v1.md` (voice notes / Tier-2 live voice groundwork), `docs/chat-features-v1.md`
(chat surfaces), `docs/spec.md` §3.9/§3.13/§3.15, `docs/architecture.md` §7.11.

Status legend: 🟡 planned · ⬜ not built · ✅ built

**Locked decisions this session:**
- **Channels:** primary = **live voice** via `@cloudflare/voice` (WebRTC-style binary audio over
  WebSocket, no SFU). Text (`sendText`) reuses the same agent purely as a fallback/quiet mode on the
  SAME WS call — one agent, two input modes, same tools, same draft.
- **No dedicated state DO for the draft.** The flow graph stays **D1 write-through** (`/functions`
  CRUD, `flowGraph`) exactly as the editor persists today. The DO's job is ONLY the voice pipeline
  affinity + the graph **tool applier**; it is not a second copy of draft state. A DO is unavoidable
  for live voice (socket affinity + SQLite conversation + `keepAlive`), so we pay for it once, on the
  voice agent, not per-surface.
- **One shared undo stack.** Every canvas mutation — manual drag OR agent patch — lands in the same
  client-side action log (`editor.tsx` `history`/`future` refs) through the same `setRfNodes`/
  `setRfEdges` path. Agent "undo/redo" commands are sent to the client as graph-command messages; the
  client pops its local stack and re-persists via PATCH. No server versioning.
- **Agent edits = the same mutations the editor validates.** Catalog block types, `validateGraph`,
  createNodeId/createEdgeId, prop shapes — all from `packages/shared`, so the agent cannot author a
  graph the canvas would reject.
- **Voice provider:** built-in Workers AI (no keys) — `WorkersAIFluxSTT` (continuous STT,
  `@cf/deepgram/flux`) + `WorkersAITTS` (`@cf/deepgram/aura-1`). Swappable to Deepgram/ElevenLabs via
  the same mixin later (already-planned seam).

---

## 1. What the user experiences

1. In the editor, click the **headset button** in the canvas toolbar (next to Run). A slim
   **Voice Builder strip** docks at the bottom (same home as the ChatPanel dock, separate tab).
2. **Start Call** — mic opens; status pill: `listening → thinking → speaking`, with live
   `interimTranscript` (fast feedback), `audioLevel`, mute.
3. Talk like: *"add a webhook block named Orders, connect it to a Custom Script, and have the script
   score each order. Use 5000ms timeout."*
4. Blocks light up on the canvas **as the agent applies each tool** (same node highlight/edge
   animation the editor already uses for runs). The agent narrates: *"Added Orders webhook, connected
   to Score script, timeout set to 5 seconds."*
5. Say *"undo"* → the last change reverts (shared undo stack). Say *"save and run it"* → draft saved
   to D1 and one test run executes; the agent reads back pass/fail.
6. **End Call** closes the mic-only session. The transcript stays in the strip for review.

Controls on the strip: Start/End, Mute, status pill, live transcript, last graph events (`➕ node`,
`🔗 edge`, `✏️ prop`, `↩️ undo`, `💾 saved`, `▶️ ran: ok/fail`).

---

## 2. Architecture

```
Browser (mic) ──binary PCM(16kHz)──► /agents/flenq-builder/{flowOwnerKey}
  useVoiceAgent  ◄──TTS audio + {type:"graph"} messages──┘
                         │
   ┌─────────────────────▼──────────────────────────────┐
   │ BuilderVoiceSession (withVoice(Agent)) — a DO       │
   │  • transcriber = WorkersAIFluxSTT(env.AI)  (live)   │
   │  • tts         = WorkersAITTS(env.AI)     (aura-1)  │
   │  • onTurn(transcript):                              │
   │      parse flowKey from session name / connection   │
   │      → run builder agent loop (engine executor)     │
   │        with GRAPH tools                             │
   │  • onMessage(): custom {type:"graph-command",...}   │
   │  • beforeCallStart(): auth + flow ownership gate    │
   │  • SQLite: conversation + builder memory            │
   └───────────────┬────────────────┬────────────────────┘
                   │                │
        /functions CRUD         broadcast graph patches
        (D1 write-through)      back to the session client
                   │                │
                   ▼                ▼
        FlowDraft row         editor action-log applies
        (same as Save)        (+ re-PATCH to stay in sync)
```

No new runtime surfaces that didn't exist: the voice agent is a **new DO class in `apps/engine`**
(the engine Worker already owns DOs + Workflows + D1), reached via `routeAgentRequest`. The graph
read/write is the existing `functions` handler. The loop is the existing agent executor given a
builder system prompt + a new tool map. Only the voice pipeline and the tools are new.

### 2.1 Why this shape (decisions honored from the session)
- Live voice **requires** a DO (WebSocket affinity, per-call transcriber session, SQLite
  persistence) — `withVoice` gives the whole pipeline (STT, sentence-chunked streaming TTS,
  interruption, persistence) on the Workers AI binding, no third-party keys, beta but official.
- Draft state does **not** need a DO: single-user editor, mutations are write-through to D1, and the
  open canvas applies agent patches to its own action log. A `BuilderSession`-style state DO would be
  another authoritative copy with a sync protocol — deferred until multi-surface/multi-writer editing
  is real (see §7).
- **Prompt control** is a normal flow property/attachment (see §3.4): a per-flow builder prompt, like
  the agent block's `systemPrompt`, plus the hardcoded safety rails.

---

## 3. Design details

### 3.1 Voice agent DO — `apps/engine/src/durable/builder-voice.ts`

```ts
import { Agent, routeAgentRequest } from "agents";
import { withVoice, WorkersAIFluxSTT, WorkersAITTS } from "@cloudflare/voice";

const BuilderVoice = withVoice(Agent, { historyLimit: 20 });

export class BuilderVoiceSession extends BuilderVoice<Env> {
  transcriber = new WorkersAIFluxSTT(this.env.AI);
  tts = new WorkersAITTS(this.env.AI);

  beforeCallStart(conn) {
    // flow key parsed from conn → instance name; reject cross-owner.
    // Auth: session cookie / SignedUrlQuery param on the WS handshake.
  }
  onCallStart(conn) { /* broadcast {type:"builder-status", status:"live"} */ }
  onCallEnd(conn)   { /* save memory, cleanup */ }
  onInterrupt(conn) { /* user started talking mid-TTS → cancel loop */ }

  async onTurn(transcript, ctx) {
    // graph applier + agent loop; returns AsyncIterable<string> narrations
  }
}
```

Wrangler: new `durable_objects` binding `FlenqBuilder` class `BuilderVoiceSession` +
`migrations[].new_sqlite_classes: ["BuilderVoiceSession"]`; `ai.binding = "AI"` already present in
engine. Routing: `routeAgentRequest(req, env)` for `/agents/flenq-builder/*` on the engine worker
(keep existing handler paths — agents SDK routes only its own prefix).

### 3.2 Graph tools (the core)

All tools take a `flowKey` implicit from the session; each call **loads current graph → mutates →
validates → PATCH → broadcasts `{type:"graph", nodeId?, edgeId?}`**. Broadcast is fire-and-forget; the
client reconciles against its own state via the action log.

| Tool | Params | Behavior (mirrors editor) |
|---|---|---|
| `add_node` | `type`, `position?`, `label?`, `config?` | catalog-validate `type`; `createNodeId()`; emit `➕ node` |
| `delete_node` | `nodeId` | remove node + its edges |
| `duplicate_node` | `nodeId` | copy + offset (+40,+40) |
| `connect` | `source`, `target`, `sourceHandle?`, `targetHandle?` | `createEdgeId()`; reject self/dup/invalid handle |
| `disconnect` | `edgeId` (or source+target+handles) | remove edge |
| `set_prop` | `nodeId`, `path`, `value` | deep-set on `node.data.config|label|…`; value parsed from speech arg-JSON |
| `move_node` | `nodeId`, `x`, `y` | absolute reposition |
| `rename` | `nodeId`, `label` | node label |
| `undo` / `redo` | — | send `{type:"graph-command", cmd:"undo"} ` to the client; client pops local stack + PATCHes |
| `get_graph` | — | return node list with labels (agent's own context) |
| `test_node` | `nodeId` | `onTestNode` path (existing `/test-node`) |
| `run_flow` | — | existing createInstance/run path; result → narration |
| `save_flow` / `save_to_library` | `name?` | `PATCH /functions/{id}`; `createFunction(kind)` for library |

Every mutation runs `validateGraph` (from `packages/shared/flow/graph`) on the result before PATCH;
on failure → spoken error + no write. Repeated `add_node` in one turn batching: turns are not
batched (each speech utterance = one agent step, maxSteps 8) — parallel-write risk is avoided by
**serializing all graph tools in the DO** (one at a time, await before next), matching the
`resolveToolMap` structure already used by the chat agent.

### 3.3 Agent loop + prompt

Reuse the existing engine agent executor (`packages/engine/src/executors/agent.ts` ReAct loop +
`describeTools`), fed with:
- **system prompt** = hardcoded builder rails + optional per-flow user prompt;
- **tool map** = the graph tools above (ToolDefs `kind:"block"` reusing `blockToolSchema`, or explicit
  `schema` params);
- **transcript** as the user turn; **context.messages** (SQLite) as prior turns;
- **maxSteps 8** clamp; reuse the cancel/memory machinery.

Speaker rails (hardcoded, not overridable):
- Only catalog blocks (`packages/shared/catalog/blocks.ts`); never invent a type.
- Never touch deployed instances — edits target the **draft** only.
- Confirm destructive edits (delete, disconnect) by restating the action first; undo always available.
- Keep spoken replies short (voice); narrate tool results in one line each.

### 3.4 Prompt control

A `builderPrompt` (text, optional) stored on the flow row (like the agent block's `systemPrompt`).
Ship a sensible default; user can override per flow. This is the layer the user configures ("keep
billing under premium", "name all blocks with prefix `shop-`", "never add more than one webhook").

### 3.5 The shared undo stack (client)

- Manual edits already call `setRfNodes`/`setRfEdges` → `record()` → debounced 400ms snapshot into
  `history.current`.
- Agent patches arrive as actions into the **same** setters (via a `applyAgentPatch` bridge) → same
  `record()` → same stacks. So Ctrl+Z undoes manual AND agent edits alike; `redo` symmetric.
- Agent `undo` tool = client command; client pops `history.current`, applies, then `PATCH`s the
  restored graph so D1 and the DO stay consistent.

### 3.6 Client — `apps/web/app/components/editor/VoiceBuilder.tsx`

- `useVoiceAgent({ agent: "flenq-builder", name: ownerKey, host })` (owned by the signed-in user;
  `beforeCallStart` enforces ownership server-side).
- Renders the dock strip (§1); `sendText` fallback input hidden behind a chevron (default off).
- `lastCustomMessage` (type `"graph"`) → `applyAgentPatch` → action log; `"builder-status"` →
  status pill; narration arrives as TTS audio (no extra rendering needed) + transcript row.
- Mute, output-device pick (`setSinkId` where available), mic level, interim transcript.

---

## 4. Persistence & state (no state DO)

| What | Where | How |
|---|---|---|
| Draft graph | D1 `UserFlow.flowGraph` | agent tools PATCH through `/functions/{id}` (same as Save) |
| Undo/redo stack | Browser (editor.tsx refs) | single action log, manual + agent |
| Conversation history | DO SQLite (`@cloudflare/voice`) | `context.messages`, capped 20 |
| Builder memory | DO SQLite + existing MemoryDO keyspace | what the session changed / cross-session preferences |
| Flow prompt | `UserFlow` row (`builderPrompt`) | default + per-flow override |
| Per-call audio | streaming only (no R2) | not stored; transcript text is |

---

## 5. Costs / limits (Workers AI, no keys)

- STT: `@cf/deepgram/flux` ~ 1 credit/3 mins of audio on the AI Gateway-style pricing; TTS
  `@cf/deepgram/aura-1` ~ per-char. Both bill to the account's Workers AI usage. Calculator at
  build: X calls/day × Y min/call → credits/day (already-have the pricing seams in §4 of spec.md).
- DO: same billing as existing DOs (`keepAlive` during active call; SQLite storage).
- Bounds: `historyLimit 20`, `maxMessageCount 1000`, per-call duration suggestion ~5 min idle
  disconnect (configurable), single speaker per session (beforeCallStart).

---

## 6. Files & build order

| Step | File | Change |
|---|---|---|
| 1 | `apps/engine/package.json` + `wrangler.jsonc` | add deps `agents`, `@cloudflare/voice` (+ `@cloudflare/voice/react` for the hook types); `FlenqBuilder`/`BuilderVoiceSession` DO binding + SQLite migration (AI binding already present) |
| 2 | `apps/engine/src/durable/builder-voice.ts` (new) | the `withVoice` agent + lifecycle hooks (§3.1) |
| 3 | `apps/engine/src/builder-tools.ts` (new) | graph tool appliers sharing `validateGraph`/catalog (pure, unit-testable, no DO imports) |
| 4 | `apps/engine/src/handlers.ts` | route `/agents/flenq-builder/*` via `routeAgentRequest` (non-conflicting prefix) |
| 5 | `packages/engine/src/executors/builder.ts` (new) | builder agent loop: build system prompt + tool map → reuse agent executor; register if it should be a block (it is NOT — platform surface, but executor reused) |
| 6 | `apps/web/app/components/editor/VoiceBuilder.tsx` (new) | dock strip + `useVoiceAgent` (§3.6) |
| 7 | `apps/web/app/routes/editor.tsx` | `applyAgentPatch` bridge → action log; headset toggle; undo/redo command handler |
| 8 | `packages/shared/src/flow/graph.ts` (+ catalog) | export `blockToolSchema`-style schemas for the graph tools so `describeTools` renders correctly |
| 9 | Tests | BuilderTools unit (add/connect/set_prop/undo PATCH + validateGraph on every write); DO voice loop with fake transcriber/TTS; web action-log applying agent patches to a known canvas |
| 10 | Build + deploy | `pnpm typecheck`, `pnpm -r test`, web build; user verifies voice call in editor |

After deploy, the Chrome-permissions + mic capture path needs a manual pass (auto-scroll to strip,
harmless "Status: connecting").

---

## 7. Deferred (deliberately out of v1)

- **Outbound telephony** (`@cloudflare/voice-twilio`) — a separate product (call customers), not the
  in-app builder.
- **Background editing** — agent edits with the editor closed (needs D1-authoritative
  draft + undo versioning or a `BuilderSession` DO). Revisit when scheduled/voice edits must apply
  without an open canvas.
- Multi-writer / multi-surface realtime sync (WebRTC Live View-style).
- Wake-word only-call, multi-speaker, ElevenLabs/Deepgram TTS-voice personas.

---

## 8. Open decisions (answer before build)

- **Mic-permission flow:** browser prompts on Start Call — accept the platform default Chrome prompt,
  or build a small pre-call gate explaining what voice will do?
- **`test_node` / `run_flow` depth in v1:** full test-run with spoken result, or narration-only
  ("saved, ready to test") in the first cut?
- **Builder prompt location:** a per-flow `builderPrompt` on the flow row (my default), or a
  user-scoped global default that flows inherit?
- **Voice strip vs ChatPanel dock:** replace the ChatPanel dock, or side-by-side tabs?