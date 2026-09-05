# Flenq — Browser control, Live View/HITL, and AI stream truncation (v1)

Design record (2026-09-05) — **both workstreams are now BUILT end-to-end**. Sections keep
their design rationale + touchpoints but reflect the final as-built shape. Two orthogonal
workstreams + one engine-selection decision. They touch disjoint files and did not disturb
each other.

- **A.** AI stream half-cut fix — the "conversation starts smoothly, then cuts off" bug.
- **B.** Live browser view + human-in-the-loop — an expanded card over the editor showing
  the browser + the AI interacting, powered by Cloudflare Browser Run's native features.
- **Engine decision.** Chromium (Browser Run) stays the default; Kitesurf is evaluated and
  **not adopted as a replacement**.

Status legend: 🟡 designed · ⬜ not built · ✅ built

**Summary of what shipped (2026-09-05):** stream truncation fixed (Workstream A); browser
registry rewrite + Quick Actions + live view + native/chat handoff (Workstream B engine +
adapter); editor chat **tool cards** + chat-side **Approve/Deny** handoff (workstream B
web); redesigned Live View overlay (portrait, bottom-right, LIVE pill, bottom AI activity
console); 30s client heartbeat + DO auto-pong (WS stability). Both editor overlays and the
chat panel use the tool/handoff event stream. Verified: `packages/engine` 135/135,
`apps/engine` 143/143, web `tsc --noEmit` clean.

---

## 1. Workstream A — AI stream truncation ("starts smoothly, then cuts off")

### Symptom
During a chat, the agent's reply streams normally and then stops **mid-sentence**. The
stream ends, the partial text is stored as if it were the complete answer, and the UI
shows a finished (not truncated) message.

### Root cause (verified)
`apps/engine/src/adapters/ai.ts` sends **no `max_tokens`** on the Workers AI path:

- `generate()` — payloads at lines 77-79
- `generateStream()` — payloads at lines 102-104

Workers AI therefore applies the model's **default output cap (~256 tokens for
`@cf/meta/llama-3.2-3b-instruct`)**. The stream ends cleanly (`finish`, no error), the
agent executor sees `got=true`, and the partial `acc` is committed as *complete*
(`packages/engine/src/executors/agent.ts:243-259`).

BYOK Claude already sends `max_tokens: 1024` (ai.ts:42, 233) — the "already fixed"
impression was wrong; the fix only covered BYOK providers. Reasoning/tool tokens count
against the same cap, so "thinking" makes the visible cut-off worse.

### Design (agreed)
1. **Per-model output table** `MODEL_MAX_OUTPUTS` in `packages/engine/src/executors/ai.ts`,
   mirroring the existing `MODEL_CONTEXT_WINDOWS` (line 12). Unknown models → safe default.
   New resolver `maxOutputTokensFor(model)`.
2. **Send `max_tokens`** on the Workers AI path (both `generate` and `generateStream`),
   resolved via the table.
3. **Optional per-node override** `maxOutputTokens` (number) on the `agent` block catalog
   (`packages/shared/src/catalog/blocks.ts`), resolved as `min(nodeValue, modelMax)` in
   `agentExecutor`. **Model-driven default wins** — never exceed the model's max.
4. **Finish detection on the Workers AI stream path.** The chunk type already carries
   `finish?: string` (`ai.ts:87`). Apply `getStreamFinish` (ai.ts:320) inside the Workers
   AI stream loop (currently only BYOK paths detect it). When `finish === "length"`, a
   capped reply must **not** be silently committed: fall back to a one-shot `generate`
   under the resolved cap, or surface truncation.
5. BYOK polish (optional): thread `maxTokens`/`maxOutputTokens` into the OpenAI/Gemini
   stream payloads (Claude already sends 1024).

### As-built (✅ 2026-09-05)
- `MODEL_MAX_OUTPUTS` table + `maxOutputTokensFor()` + `resolveMaxOutputTokens()` in
  `packages/engine/src/executors/ai.ts`; `max_tokens` now always sent on the Workers AI
  path (generate + stream) and BYOK.
- Stream loop detects `finish:"length"` → reply marked `truncated` / status `"truncated"`
  (never silently committed as complete).
- `agent` block gained a `maxOutputTokens` prop; `agentExecutor` resolves
  `min(nodeValue, modelMax)`.

### Touchpoints
| File | Change |
|---|---|
| `packages/engine/src/executors/ai.ts` | `MODEL_MAX_OUTPUTS`, `maxOutputTokensFor`, extend `AiAdapter.generate/generateStream` params |
| `apps/engine/src/adapters/ai.ts` | `max_tokens` in both Workers AI payloads; finish detection in the stream loop |
| `packages/engine/src/executors/agent.ts` | resolve `min(node, modelMax)`, pass through, handle `finish:"length"` |
| `packages/shared/src/catalog/blocks.ts` | `maxOutputTokens` property on `agent` block |

---

## 2. Browser control model — two layers of AI (as-built)

The browser feature has **two LLM layers**, and `TOOL: browser` is the control channel
between them. This is the intended delegation contract, not a bypass.

1. **Main agent (orchestrator)** — `agentExecutor` loop (`packages/engine/src/executors/agent.ts:187`).
   Decides *what to accomplish*, picks URL/action, **authors the `prompt`**. Emits
   `TOOL: browser\n{"url":..., "action":..., "prompt":...}` (agent.ts:269-292). The result is
   fed back as the observation (agent.ts:294) so it can plan the next step.
2. **Stagehand browser LM** (`WorkersAiClient`, `apps/engine/src/adapters/browser.ts:39`).
   Executes the instruction into DOM operations (`page.act` / `page.extract`). The main agent
   never sees the DOM — deliberately, so a weak (3B) main model isn't asked to guess selectors
   or burn its context on page noise.

### Action matrix — today vs. intended
| Action | Controlled by | Main agent supplies | Today's behavior |
|---|---|---|---|
| `goto` | main agent (deterministic) | `url` | ✅ navigate (works) |
| `extract` / `ai_extract` | browser LM | `url` + `prompt` | ✅ AI extract (works) |
| `agentic` | browser LM | `url` + `prompt` | ✅ real `act()` via Stagehand (rebuilt) |
| `click` / `fill` | main agent (deterministic) | `url` + `selector` (+`text`) | ✅ real click/fill via Stagehand (rebuilt) |
| `screenshot` | main agent (raw) | `url` | ✅ works (R2) |
| `live_view` | cloudflare Live View | — (auto-minted) | ✅ built |
| `handoff` | human (HITL) | `url` + `instructions` | ✅ built (native + chat Approve/Deny) |

### Registry rewrite + Quick Actions (as-built ✅)
`packages/engine/src/executors/browser.ts` was rebuilt around an **action registry**:
- Every action declared with `params`, `optionalParams`, `displayName`. `describeTools` now
  emits real parameter schemas (`url(string), action, selector, prompt, text`) so the model
  stops guessing args / tripping `requireField`.
- **Aliases** normalize model drift: `navigate`→`goto`, `agent`→`agentic`, `ai_extract`→`extract`,
  `input`/`type`/`fill`→`fill`, `search`→`google_search`, `scroll_down`/`scroll_up` → `scroll`.
- **Unknown actions** return a hard `{ ok:false, error }` observation (no silent no-op).
- **Quick Actions** (deterministic, offloaded from the weak 3B model): `content` (text),
  `markdown`, `links` (anchors), `json` (form/table data), `pdf`, `snapshot` (full a11y),
  `scrape` (content+links), plus `scroll_to`/`scroll_down`/`scroll_up`. Driven through the
  adapter's `quickAction()` (`apps/engine/src/adapters/browser.ts`) — `capText`/`capJson`
  bounded so payloads never blow the agent's context.
- Catalog: `packages/shared/src/catalog/blocks.ts` extended the `browser` action options so
  the inspector lists all registry actions + quick actions with friendly labels.

### Gaps (fixes in Workstream B) — all resolved
- ~~Built-in block tools have no parameter schema~~ → registry with schemas.
- ~~`agentic` must route to a real `act()`~~ → done.
- ~~`click`/`fill` must be real operations~~ → done.

---

## 3. Workstream B — Live browser view + human-in-the-loop

### Research: Cloudflare Browser Run ships this natively (April 2026)
- **Live View** — `page.createCDPSession()` → `Cloudflare.getLiveView { mode:"tab", expiresInMs }`
  → `devtoolsFrontendUrl` (`live.browser.run/ui/view?mode=tab&wss=...&jwt=...`). Interactive
  (click/type/scroll), shows page + DOM + console + network. URL valid 5 min default, up to 1 h;
  refresh by re-minting keyed on the stable `targetId`.
- **Human in the Loop** — `Cloudflare.handoff { instructions, timeout }` → code awaits
  `Cloudflare.handoffComplete` → human clicks Done/Failed in the Live View → agent resumes
  with `{ success, reason }`. Only `mode:"tab"` supports handoff.
- Official reference UI: `cloudflare/agents/examples/browser-live-view` — a chat panel with a
  **tabbed-browser card** (tab strip + iframe) polling minted URLs. This is exactly the
  requested "expanded card floating over the editor."

### Feature design
1. **Adapter** (`apps/engine/src/adapters/browser.ts`)
   - `livePage()`: mint Live View URL right after first `goto` (so the human watches the whole
     node), re-mint ~every 4 min keyed by `targetId`.
   - `handoff({ instructions, timeout })`: `Cloudflare.handoff` → await `handoffComplete`.
2. **Executor** (`packages/engine/src/executors/browser.ts`)
   - `BrowserAdapter`: optional `liveView()` and `handoff()`.
   - New actions `live_view` (emits `{ type:"browser", url, targetId }` **immediately** over the
     existing `emit({ type, ... })` channel — types.ts:108) and `handoff` (blocks until human
     finishes; timeout-enforced). Real `agentic` → `act()`. Real `click`/`fill`.
   - Block-tool **schema** so `describeTools` lists `browser — parameters: url(string), action, prompt, selector`.
3. **Catalog** (`packages/shared/src/catalog/blocks.ts`) — `live_view` + `handoff` actions and a
   `instructions` property on the `browser` block.
4. **Web** (`apps/web` editor) — expandable card over the editor:
   - Left: live iframe (`sandbox="allow-same-origin allow-scripts"`), tab strip keyed by
     `targetId`, "Open in new tab" fallback.
   - Right: live transcript of the AI/browser interaction (reuses already-streaming
     `reasoning`/`status`/`tool` events) so you see **browser + AI together**.
   - Handoff: banner with instructions + Done/Failed state.

### Constraints
- Requires the **Browser Run add-on** enabled and **remote-mode** execution; Live View is not
  available on the local simulator (mirrors the `MEMORY` binding note in wrangler.jsonc).
- Needs current `@cloudflare/playwright` types for the `Cloudflare.*` CDP commands.

---

## 3b. Workstream B — as-built (✅ 2026-09-05)

### Agent-loop hardening (real-run blob did not render correctly)
- `agent.ts` parsing: **balanced multi-TOOL extraction** (was regex single-match), whitespace
  tolerance, `[TOOL]`/`(tool)`/`tool:` variants, description-boundary trimming; empty →
  `continue`, not a false final answer.
- **Unknown tool** → structured observation `「tool X is not available; choose from [a,b,c]」`
  and the loop retries — recovery instead of silent divergence.
- **Protocol suppression in `flushStream`**: raw `TOOL:`/`ANSWER:` protocol text no longer leaks
  into the visible chat reply. Final-answer past multi-tool lines also suppressed.
- `capText`/`capJson` on tool observations bound context growth from big browser/DB payloads.

### Structured tool events (`type:"tool"`)
`{type:"tool", id, name, args, status:"running"|"ok"|"error", summary?, error?}` — emitted by the
agent executor for every built-in tool **and** callable; **replaces** the legacy
`status:"tool"` `status` event. Threaded through `runTool`/callable dispatch so agent-driven
browser turns surface. Consumed by ChatPanel (tool cards) and LiveViewOverlay (activity
console). Not persisted in history (ephemeral, like `status`).

### Handoff — native **and** chat-side Approve/Deny
Final UX (user decision): HITL review works from **BOTH** surfaces — the native browser Live
View handoff controls (CDP) *and* Approve/Deny buttons in the chat thread.

Why the chat button can't be a direct interrupt: Cloudflare Workflows only delivers
`sendEvent` **at** `waitForEvent`, never mid-step. So the click cannot poke `handoff()`.
Solution — a **decision mailbox on the ChatSession DO** (`handoff_decision` in storage):

1. `ChatPanel` button → WS `JSON.stringify({kind:"handoff", action:"approve"|"deny"})`
   (control frame, no `text`) → DO `applyHandoffControl` → **stores** the decision + broadcasts
   `{type:"handoff", status:"decided", action}` back to the panel.
2. Adapter `handoff(instructions?, timeoutMs?, sessionId?)` **clears any stale decision**
   (read-and-clear) before starting, calls `Cloudflare.handoff`, then **races** three settle
   paths — the native `cdp.once("Cloudflare.handoffComplete")`, a 1s-interval poll of
   `chatSessionStub.getHandoffDecision()` (read-and-clear), and the timeout — first wins, one
   shared `finish()` clears the timer.
3. Approve → `{success:true, reason:"approved-by-chat"}`; Deny → `{success:false,
   reason:"denied-by-chat"}`; native done → `handoffComplete`'s reason; timeout → timeout reason.
4. `sessionId` is threaded: executor reads `input.globals?.sessionId` and passes it to the
   adapter; included in the `started` emit.

Mailbox RPCs on `ChatSessionStub` (`apps/engine/src/env.ts`): `setHandoffDecision(action, source?)`,
`getHandoffDecision()` (read-and-clear), `clearHandoffDecision()`.

### Live View overlay — final design (user feedback on v1)
User feedback: the first overlay was too short and too wide; the AI activity panel too wide and
unprofessional; the browser card should be well-placed and wide. **Redesigned:**
- **Portrait frame docked bottom-right** (`right:24, bottom:24`), `width: min(480px, 100vw-48px)`,
  `height: min(720px, 100vh-160px)`, floating over the canvas (not the earlier centered
  desktop-wide card).
- Body = **full-width live browser iframe** on top → slim **bottom "AI activity" console**
  (~148px, muted, uppercase header) showing colored `KIND_DOT`s (running dot / ✓ ok / ⚠ error)
  instead of the wide ALL-CAPS status labels.
- Header = **LIVE pill** (green dot when connected && showing; gray otherwise) — replaced the
  `<InlineLoading>` "Live" indicator (InlineLoading retained for minimized-pill / handoff /
  waiting-for-browser states).
- Minimized → small pill bottom-right; stale URLs don't reopen.

### Chat panel (ChatPanel.tsx)
- **Tool cards**: `{type:"tool"}` upsert-by-id into `tools`; each card renders name,
  `InlineLoading`/Checkmark/Warning by status, humanized summary, click-to-expand JSON args.
  Cleared on send + clearChat; empty-state includes `tools.length===0`. Rendered between
  messages and reasoning. "Flenqing…" thinking indicator unchanged.
- **Handoff card**: on `{type:"handoff", status:"started"}` → "Human review needed" card with
  instructions (open the Live View, drive the page) + **Approve** (primary) / **Deny**
  (`danger--ghost`) buttons; settles to "Approved — resuming…"/"Denied — stopping this step…"
  on `decided`; resets on send/clearChat.

### WS stability — heartbeat (30s client ping)
- LiveViewOverlay + ChatPanel open sockets could die silently mid-run (no intra-turn traffic to
  keep CF's WS alive) → **`apps/web/app/components/editor/heartbeat.ts`**: client pings text
  `"ping"` every 30s.
- `ChatSession` DO (`apps/engine/src/durable/chat-session.ts`): `setWebSocketAutoResponse(
  "ping"→"pong")` at the auto-response layer + a `handleInbound` guard for text frames; control
  frames routed to `applyHandoffControl`. No aggressive reconnect/backoff — prevention only.

### Test harness notes
- `apps/engine/tests/stubs/cloudflare-workers.ts` — in-node stub for the `cloudflare:workers`
  module (inert `DurableObject`/`WorkflowEntrypoint` + type exports + `WebSocketRequestResponsePair`
  global polyfill); `apps/engine/vitest.config.ts` aliases `cloudflare:workers` → stub.
- **New tests**: `packages/engine/tests/executors.test.ts` (handoff receives
  `sessionId:"sess-42"` + started emit includes it); `apps/engine/tests/chat-session.test.ts`
  (3 mailbox tests: set/get read-and-clear, clear, latest-overwrites).
- Totals: `packages/engine` **135/135**, `apps/engine` **143/143** (11 files), web `tsc --noEmit`
  clean. `packages/engine` rebuilt (apps consume the dist).

---

## 4. Engine decision — Chromium vs Kitesurf (recorded 2026-09-05)

### What Kitesurf is
Cloudflare's agent-first browser (launched Aug 6, 2026, free beta). Rust/Wasm engine
(Blitz + Stylo + Boa), **no Chromium**, runs inside V8 isolates on Workers, stateless
per-job, exposes the **same CDP endpoint** as Browser Run (opt-in via `browser=kitesurf`).
3.1-3.8x less CPU and 4.7-7x less memory for typical agent tasks; 215k+ Web Platform Tests passing.

| | Kitesurf | Chromium (Browser Run) |
|---|---|---|
| Engine | Rust→Wasm, in isolates | Chromium/Blink process |
| Session model | **stateless**, per-job | stateful, persistent |
| Live View / HITL | **not applicable** (needs stateful sessions) | ✅ native |
| Stagehand `act`/`extract` | unverified on it | ✅ |
| Bot challenges / real-TLS | ❌ fails (Cloudflare's own docs) | ✅ |
| Video / WebGL / pixel-perfect | ❌ | ✅ |
| Long authenticated sessions | ❌ | ✅ |
| Status | beta, free, per-account limits | GA, paid |

### Decision
**Chromium remains the default engine for the Flenq `browser` block. Kitesurf is not adopted
as a replacement.**

Rationale:
- The planned feature set (`agentic`, `click`/`fill`, **Live View**, **HITL handoff**) requires
  **stateful Chromium sessions**. Kitesurf's stateless model can't power them.
- Beta + per-account limits + WPT gaps + unverified Stagehand compatibility + bot-challenge
  failures make it unsafe as a default for production flows.

Future option (not now): a per-node `engine: "chromium" | "kitesurf"` selector for **cheap bulk
extraction/screenshot** jobs where fidelity doesn't matter — Kitesurf's resource profile shines
there. This is a routing flag, not a migration.

---

## 5. Cloudflare Computer — context note (recorded)

`@cloudflare/computer` (preview, Aug 3, 2026) is **not** a browser engine and **not** a
computer-use vision model. It's an agent **workspace runtime**: a durable filesystem (SQLite in a
Durable Object) + pluggable execution backends (fast Workers isolates vs full Linux containers)
with AI-SDK file/shell tools (`read`/`write`/`edit`/`ls`/`exec`). **No GUI** — headless, and no
managed way to attach a display.

Role in Flenq's stack: the "hands" for code/file work (a future `code`/`computer` block), next to
Browser Run as the "screen." Preview-only → not production.

## 6. Related references
- Cloudflare Browser Run: Live View + Human in the Loop docs ([developers.cloudflare.com/browser-run](https://developers.cloudflare.com/browser-run/))
- Reference UI: `github.com/cloudflare/agents` → `examples/browser-live-view`
- Kitesurf: blog.cloudflare.com/kitesurf, developers.cloudflare.com/browser-run/kitesurf
- `@cloudflare/computer`: blog.cloudflare.com/cloudflare-computer, github.com/cloudflare/computer