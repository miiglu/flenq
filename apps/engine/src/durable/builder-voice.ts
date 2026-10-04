/**
 * BuilderVoiceSession — the live-voice flow builder DO (docs/voice-builder-v1.md).
 *
 * Instance name (sticky identity): `${userId}:${flowId}` → `this.ctx.id.name`.
 * Auth: `beforeCallStart` resolves `GET /internal/agents/{flowId}` with
 * `x-owner-id=userId`; a mismatch (or a missing row) rejects the call.
 *
 * Turn pipeline: `onTurn` returns a `NarrationPipe` (AsyncIterable); the real
 * work runs detached, reusing the production ReAct loop via `runBuilderAgent`
 * against a synthetic input whose `toolRunner` dispatches graph tools (see
 * builder.ts) and whose `emit` relays `{type:"stream",delta}` tokens into the
 * pipe for live TTS. Graph mutations are applied by pure `applyGraphTool`,
 * written-through to the api's `agents` row (engine DB ≠ api D1), and
 * broadcast `{type:"graph",...}` to every connection so the canvas applies the
 * same op the model just narrated — the client's undo stack is the source of
 * truth for undo/redo; this DO never rewrites history it doesn't own.
 */
import { Agent } from "agents";
import type { Connection } from "agents";
import { withVoice, WorkersAIFluxSTT, WorkersAINova3STT, WorkersAITTS } from "@cloudflare/voice";
import type { VoiceTurnContext } from "@cloudflare/voice";
import { and, desc, eq } from "drizzle-orm";
import { createLogger } from "@flenq/shared";
import type { FlowGraph } from "@flenq/shared";

import { runBuilderAgent } from "@flenq/engine";
import { workersAiAdapter } from "../adapters/ai";
import { stripSpeechGlyphs } from "./speech-flush";
import { wantsNewFlow } from "./new-flow-intent";
import { createFlowBridge } from "../builder-bridge";
import { applyGraphTool, BUILDER_TOOL_DEFS, graphDigest, nodeRefOf, resolveNodeRef } from "../builder-tools";
import type { GraphEvent } from "../builder-tools";
import { runSingleNode, startTestInstance } from "../node-run";
import { createEngineDb } from "../db/client";
import { journals } from "../db/schema";
import type { Env } from "../env";

const log = createLogger({ service: "engine" });

/** Stable, fast, tool-capable Workers AI chat model for the voice builder.
 *  qwen3-30b-a3b-fp8 (3B active) keeps first-audio latency low; gpt-oss-120b
 *  was held as the reliability fallback. Avoid llama-3.3-70b-fp8 for now — it
 *  returns empty completions (provider-side delisting/quota), not errors. */
const BUILDER_MODEL = "@cf/qwen/qwen3-30b-a3b-fp8";

/** The builder's persona name — what it introduces itself as and recognizes
 *  when the user addresses it ("Flenq", "Flenq voice builder"). */
const BUILDER_NAME = "Flenq";

/** Deepgram Aura-2 English (Workers AI `@cf/deepgram/aura-2-en`) speaker ids
 *  the voice can be set to — the 41-voice English catalog from Deepgram's
 *  model reference (cleared on Workers AI; all are en-us except draco/pandora
 *  en-gb, hyperion/theia en-au, amalthea en-ph). */
const BUILDER_SPEAKERS = [
  "amalthea",
  "andromeda",
  "apollo",
  "arcas",
  "aries",
  "asteria",
  "athena",
  "atlas",
  "aurora",
  "callista",
  "cora",
  "cordelia",
  "delia",
  "draco",
  "electra",
  "harmonia",
  "helena",
  "hera",
  "hermes",
  "hyperion",
  "iris",
  "janus",
  "juno",
  "jupiter",
  "luna",
  "mars",
  "minerva",
  "neptune",
  "odysseus",
  "ophelia",
  "orion",
  "orpheus",
  "pandora",
  "phoebe",
  "pluto",
  "saturn",
  "selene",
  "thalia",
  "theia",
  "vesta",
  "zeus",
] as const;

/** DO-storage key that mirrors the current flow's voice across hibernation
 *  wakes (class fields reset, so the speaker must come back from storage). */
const VOICE_SPEAKER_KEY = "voice.speaker";

/** The instance name used when a call starts with NO flow open yet
 *  (`userId:no-flow`). The model creates a flow via the `create_flow` tool;
 *  until then the DO holds `activeFlowId` null and edits are refused. */
export const NO_FLOW_ID = "no-flow";

/** DO-storage key for the flow a no-flow session created for the user
 *  (persisted so the session keeps targeting it across hibernation wakes). */
const BUILDER_ACTIVE_FLOW_KEY = "builder.activeFlowId";

const VoiceAgent = withVoice(Agent, { historyLimit: 20, maxMessageCount: 300 });

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Read/JSON-parse a journal output blob defensively. */
function parseOutputJson(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** One-line digest of a test_node result the model can narrate without quoting
 *  the full output blob. */
function summarizeOutput(output: Record<string, unknown>): string {
  const fields = Object.entries(output)
    .filter(([, v]) => v === null || typeof v !== "object")
    .slice(0, 3)
    .map(([k, v]) => `${k}=${typeof v === "string" ? `"${v.slice(0, 40)}"` : String(v)}`);
  return fields.length ? fields.join(", ") : "ok";
}

/** Early cap so one runaway stream can't pile unbounded delta text. */
class NarrationPipe implements AsyncIterable<string> {
  private chunks: string[] = [];
  private waiters: Array<() => void> = [];
  private emitted = "";
  private closedAt: "done" | "abort" | null = null;

  push(chunk: string): void {
    if (this.closedAt || !chunk) return;
    this.chunks.push(chunk);
    this.emitted += chunk;
    this.wake();
  }

  /** Terminate the stream. `tail` is appended verbatim when the turn produced
   *  no live narration (one-shot text); when it was already delivered live the
   *  caller passes "" and nothing is re-sent — the answer is read exactly once.
   *  A tail that restates text this pipe already delivered is also dropped, so
   *  no caller path can ever double-speak content that streamed live. */
  finish(tail: string): void {
    if (this.closedAt) return;
    if (tail && this.emitted.length < 20_000 && !this.alreadyDelivered(tail)) {
      this.chunks.push(tail);
    }
    this.closedAt = "done";
    this.wake();
  }

  private alreadyDelivered(tail: string): boolean {
    if (!this.emitted) return false;
    const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
    const e = norm(this.emitted);
    const t = norm(tail);
    return !!t && e.includes(t);
  }

  private wake(): void {
    const w = this.waiters.splice(0);
    for (const fn of w) fn();
  }

  [Symbol.asyncIterator](): AsyncIterator<string> {
    const self = this;
    let cursor = 0;
    const next = async (): Promise<IteratorResult<string>> => {
      while (cursor >= self.chunks.length) {
        if (self.closedAt) return { done: true, value: undefined };
        await new Promise<void>((resolve) => self.waiters.push(resolve));
      }
      return { done: false, value: self.chunks[cursor++]! };
    };
    return { next };
  }
}

/**
 * Strips ReAct protocol out of streamed narration before the TTS reads it, so
 * the voice never speaks the working protocol (`TOOL:`, `ANSWER:`, `<<role>>`
 * lines and the brace-balanced JSON argument that follows a `TOOL:` call).
 * Prose around calls survives verbatim; spans may split across streamed chunks
 * (brace depth + string state carry across lines). The executor's own
 * protocol-suppression only slashes protocol when a reply *opens* with it — a
 * weak model that narrates prose before a tool call flips live-mode on, and
 * every subsequent `TOOL: …{…}` token is streamed to the user. This filter
 * runs at the voice boundary where the raw deltas actually arrive.
 */
class ProtocolSpeechFilter {
  private pending = "";
  private inJson = false;
  private jsonDepth = 0;
  private quote: string | null = null;
  private esc = false;

  push(raw: string, out: (speak: string) => void): void {
    this.pending += raw;
    let nl = this.pending.indexOf("\n");
    while (nl !== -1) {
      this.classify(this.pending.slice(0, nl), out);
      this.pending = this.pending.slice(nl + 1);
      nl = this.pending.indexOf("\n");
    }
  }

  flush(out: (speak: string) => void): void {
    if (!this.pending) return;
    this.classify(this.pending, out);
    this.pending = "";
  }

  private classify(line: string, out: (speak: string) => void): void {
    let t = line.trim();
    if (!t) return;
    if (this.inJson) {
      this.scanJson(line);
      if (this.jsonDepth <= 0) this.inJson = false;
      return;
    }
    if (/^TOOL\s*:/i.test(t)) return;
    if (/^(ANSWER\s*:|<{2}\s*[a-zA-Z0-9_]+\s*>{2})/i.test(t)) return;
    if (t.startsWith("{")) {
      this.inJson = true;
      this.scanJson(line);
      if (this.jsonDepth <= 0) this.inJson = false;
      return;
    }
    // Strip inline JSON objects mid-line (e.g. prose + {"type":...}) so the
    // model's bare tool-call JSON is never spoken aloud.
    const cleaned = this.stripInlineJson(line);
    if (!cleaned) return;
    // P2.7-SLIM — after the JSON is gone a weak model often leaves a bare echo
    // lead-in ("set_prop result:", "tool result:") with nothing after it. Drop
    // a line that is ONLY such an echo so it's never spoken.
    if (/^[\s\-•*]*(?:[A-Za-z_][A-Za-z0-9_\-./:]*\s+)?result\s*:\s*$/i.test(cleaned)) return;
    out(cleaned);
  }

  /** Remove balanced {…} sub-objects from a line, returning the remaining prose. */
  private stripInlineJson(line: string): string {
    let out = "";
    let i = 0;
    while (i < line.length) {
      if (line[i] === "{") {
        // Walk a brace-balanced JSON object, skipping it entirely.
        let depth = 0;
        let q: string | null = null;
        let esc = false;
        for (; i < line.length; i++) {
          const c = line[i]!;
          if (q) {
            if (esc) esc = false;
            else if (c === "\\") esc = true;
            else if (c === q) q = null;
          } else {
            if (c === '"') q = '"';
            else if (c === "{") depth++;
            else if (c === "}") {
              depth--;
              if (depth === 0) { i++; break; }
            }
          }
        }
        // Skip trailing whitespace after the closing brace.
        while (i < line.length && line[i] === " ") i++;
      } else {
        out += line[i]!;
        i++;
      }
    }
    return out.trim();
  }

  /** Track brace balance across (string-aware) JSON lines. */
  private scanJson(line: string): void {
    for (let i = 0; i < line.length; i++) {
      const c = line[i]!;
      if (this.quote) {
        if (this.esc) this.esc = false;
        else if (c === "\\") this.esc = true;
        else if (c === this.quote) this.quote = null;
        continue;
      }
      if (c === '"') this.quote = '"';
      else if (c === "{") this.jsonDepth++;
      else if (c === "}") this.jsonDepth--;
    }
  }
}

/** Turn/connection-scoped identity captured at onTurn so detached tool calls
 *  can't read a stale `this` after the next turn starts. */
interface TurnScope {
  userId: string;
  flowId: string;
  connection: Connection;
}

export class BuilderVoiceSession extends VoiceAgent<Env> {
  /** Continuous STT backend. Nova 3 is the default: Flux on Workers AI has been
   *  intermittently failing mid-call (AiError 5030 — see the Cloudflare forums
   *  thread) while nova-3 upgrades cleanly; `FLENQ_BUILDER_STT=flux` switches
   *  back. Class fields reset per hibernation wake, both are cheap to rebuild. */
  transcriber =
    this.env.FLENQ_BUILDER_STT === "flux"
      ? new WorkersAIFluxSTT(this.env.AI)
      : new WorkersAINova3STT(this.env.AI);
  tts = new WorkersAITTS(this.env.AI, { model: "@cf/deepgram/aura-2-en" });

  /** Voice/personality selected by the user. Class fields reset on every
   *  hibernation wake (onConnect does NOT rerun), so the current speaker is
   *  mirrored in DO storage (`VOICE_SPEAKER_KEY`) and re-applied from there at
   *  the top of each turn — otherwise the voice silently reverts to the SDK
   *  default (asteria) after the first idle. */
  private activeTtsSpeaker: string | null | undefined; // undefined = not loaded this wake
  private ttsSpeakerApplied: string | null = null;

  /** In-memory write-through copy of the flow row's graph (mutated by tools,
   *  saved via PATCH after every change). `null` until a call authenticates. */
  private currentGraph: FlowGraph | null = null;

  /** Graph mutations since the last DB write, persisted ONCE per turn (the
   *  per-mutation PATCH was the voice-lag culprit — the canvas updates via
   *  broadcast regardless, so a single write at turn end suffices). Flushed
   *  early when the session switches flows or the user explicitly saves. */
  private pendingSave: { ownerId: string; flowId: string; graph: FlowGraph } | null = null;

  /** Short human summaries of what this turn's tools actually completed, for
   *  the synthesized speak-back when the loop spends every step on tools and
   *  never yields a final `ANSWER:` line. Reset at the top of each turn. */
  private turnWorkNotes: string[] = [];

  /** Per-flow instructions from `agents.builder_prompt` (usually empty). */
  private callPrompt: string | null = null;

  /** The owner's display name (`users.name`) — context for natural greetings;
   *  the model decides when to actually mention it. */
  private callUserName: string | null = null;

  /** Flow the builder created out of a `no-flow` session (create_flow tool).
   *  `undefined` = not resolved from storage this wake; `null` = still none —
   *  graph edits are refused until a flow exists. Class fields reset per wake,
   *  so the value also lives under `BUILDER_ACTIVE_FLOW_KEY`. */
  private activeFlowId: string | null | undefined;

  /** Name of the flow currently open (bound flow row name, or the name the
   *  model gave when it created one) — lets the create_flow guard tell the user
   *  what they'd be leaving. Null in a genuinely blank session. */
  private currentFlowName: string | null = null;

  /** Per-turn guard against the model re-running a tool it just succeeded at
   *  (e.g. test_node twice, a stuck loop of identical add_node). Keyed by tool
   *  name + JSON args; reset at the top of every turn. A failed call is NOT
   *  blocked — the model may retry with corrected arguments.
   *
   *  add_node/duplicate_node are the exception: two identical calls CAN be a
   *  legitimate second block, so those allow repeats up to what the user asked
   *  for (grantedRepeats — "two", "another", "one more"...). Everything else is
   *  never useful to repeat with identical args and is blocked outright. */
  private turnToolResult = new Map<string, "ok" | "error">();
  private turnToolCount = new Map<string, number>();

  /** Write/action tools covered by the repeat guard. Reads (get_graph) and
   *  intentional repeats (undo re-stepping, re-running a flow) stay open.
   *  duplicate_node is guarded like add_node (a copied block is a new block,
   *  so repeat copies are subject to the same multiplicity allowance).
   *  create_flow is guarded like the rest: a repeat of the SAME idea (same
   *  name + nothing else changing) is a stuck loop, while a different name is
   *  a legitimate "start another flow" and passes the arg-key check. */
  private static readonly REPEAT_GUARDED = new Set([
    "add_node",
    "duplicate_node",
    "delete_node",
    "connect",
    "set_prop",
    "test_node",
    "save_flow",
    "create_flow",
  ]);

  parseIdentity(): { userId: string; flowId: string } | null {
    const name = this.ctx.id.name ?? "";
    const idx = name.indexOf(":");
    if (idx < 1 || idx === name.length - 1) return null;
    const userId = name.slice(0, idx);
    const flowId = name.slice(idx + 1);
    return /^[A-Za-z0-9_-]+$/.test(userId) && /^[A-Za-z0-9_-]+$/.test(flowId)
      ? { userId, flowId }
      : null;
  }

  /** The flow a `no-flow` session created (create_flow), loaded once per wake
   *  from DO storage. Returns null in a genuinely fresh session. */
  private async storedFlowId(): Promise<string | null> {
    if (this.activeFlowId === undefined) {
      try {
        this.activeFlowId =
          ((await this.ctx.storage.get<string>(BUILDER_ACTIVE_FLOW_KEY)) as string | null) ?? null;
      } catch {
        this.activeFlowId = null;
      }
    }
    return this.activeFlowId;
  }

  /** Bridge to the *effective* flow: the flow THIS session redirected to
   *  (activeFlowId — set by create_flow, even when a call started on an
   *  existing flow), or the flow named in the instance id. `no-flow` instances
   *  resolve here so tools batched after create_flow (add_node/connect/save)
   *  land in the new row, not in a 404 on `/internal/agents/no-flow`. */
  private bridgeFor(scope: Pick<TurnScope, "userId" | "flowId">) {
    const flowId = this.activeFlowId ?? scope.flowId;
    return createFlowBridge(this.env, scope.userId, flowId);
  }

  /** Persist the deferred graph to the flow it belongs to, once. Best-effort —
   *  the canvas already applied the change via broadcast; a save failure must
   *  not break the conversation. */
  private async flushPendingSave(): Promise<void> {
    const pending = this.pendingSave;
    if (!pending) return;
    this.pendingSave = null;
    try {
      const bridge = createFlowBridge(this.env, pending.ownerId, pending.flowId);
      if (bridge.connected) await bridge.save(pending.graph);
    } catch (err) {
      log.error("builder.save.flush", "deferred save failed", {
        flow: pending.flowId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private broadcastJson(msg: Record<string, unknown>): void {
    const payload = JSON.stringify(msg);
    for (const conn of this.getConnections()) {
      try {
        conn.send(payload);
      } catch {
        // Dead/half-open socket — the voice mixin manages the rest.
      }
    }
  }

  /** Full current graph, sent to one connection only — the one that just
   *  (re)connected. The client replaces its canvas with this authoritative
   *  state, healing any broadcasts missed while the socket was down. */
  private sendGraphSync(graph: FlowGraph, conn: Connection): void {
    try {
      conn.send(JSON.stringify({ type: "graph", op: "sync", nodes: graph.nodes, edges: graph.edges }));
    } catch {
      // Dead socket — the voice mixin manages it.
    }
  }

  async beforeCallStart(conn: Connection): Promise<boolean> {
    const identity = this.parseIdentity();
    if (!identity) {
      log.warn("builder.auth.no-identity", "call refused: instance name not <userId>:<flowId>");
      return false;
    }
    try {
      // Resolve the effective flow FIRST: a session that used create_flow to
      // spin up (and switch to) a new flow keeps targeting it across wakes,
      // whether it started as a `no-flow` instance or on an existing flow.
      const stored = await this.storedFlowId();
      const effectiveFlowId = stored ?? identity.flowId;
      const bridge = createFlowBridge(this.env, identity.userId, effectiveFlowId);
      if (!bridge.connected) {
        log.error("builder.auth.no-bridge", "call refused: no API service binding", identity);
        return false;
      }

      // No effective flow yet: call started with nothing open — the model
      // creates one on the user's idea (create_flow).
      if (effectiveFlowId === NO_FLOW_ID) {
        this.currentGraph = { nodes: [], edges: [] };
        this.callPrompt = null;
        this.callUserName = null;
        this.currentFlowName = null;
        conn.setState({ builder: { userId: identity.userId, flowId: NO_FLOW_ID, name: null } });
        return true;
      }

      const row = await bridge.load();
      if (!row || row.ownerId !== identity.userId) {
        log.warn("builder.auth.denied", "call refused: caller is not the flow owner", identity);
        return false;
      }
      const graph = row.flowGraph;
      this.currentGraph = graph;
      this.callPrompt = row.builderPrompt ?? null;
      this.callUserName = row.ownerName ?? null;
      this.currentFlowName = row.name ?? null;
      conn.setState({ builder: { userId: identity.userId, flowId: effectiveFlowId, name: row.name } });
      // Push the authoritative graph to this (re)connecting client. Any apply
      // broadcast it missed while its socket was down (brief WS blip mid-call
      // reconnects a new Connection → beforeCallStart re-runs here) is healed
      // instantly, so the canvas never needs a manual refresh to catch up.
      this.sendGraphSync(graph, conn);
      return true;
    } catch (err) {
      log.error("builder.auth.error", "call refused: flow load failed", {
        ...identity,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /** Read the caller's requested voice/tone (`speaker`) from the WS upgrade
   *  query and swap the flow's TTS voice to match (Deepgram Aura-2 id). */
  onConnect(conn: Connection): void {
    try {
      const speaker = conn.uri ? new URL(conn.uri).searchParams.get("speaker") : null;
      if (speaker && (BUILDER_SPEAKERS as readonly string[]).includes(speaker)) {
        this.activeTtsSpeaker = speaker;
        this.commitTtsSpeaker(speaker);
        // Persisted so the choice survives hibernation (onConnect won't rerun).
        void this.ctx.storage.put(VOICE_SPEAKER_KEY, speaker).catch(() => { });
        log.info("builder.voice.speaker", "voice set", { speaker });
      }
    } catch {
      // Malformed URL — keep the default voice.
    }
  }

  /** Rebuild `this.tts` for the effective speaker. Called on connect and at the
   *  top of every turn (class fields reset per wake, so the stored speaker is
   *  reloaded from DO storage once — in-memory afterward for that wake). */
  private async applyTtsSpeaker(): Promise<void> {
    if (this.activeTtsSpeaker === undefined) {
      try {
        this.activeTtsSpeaker = ((await this.ctx.storage.get<string>(VOICE_SPEAKER_KEY)) as string | null) ?? null;
      } catch {
        this.activeTtsSpeaker = null;
      }
    }
    this.commitTtsSpeaker(this.activeTtsSpeaker);
  }

  private commitTtsSpeaker(speaker: string | null): void {
    if (speaker === this.ttsSpeakerApplied) return;
    // Aura-2 English (`@cf/deepgram/aura-2-en`) — 41 voices; speaker is the
    // bare voice id (e.g. "thalia"). The SDK's WorkersAITTS defaults to the
    // older Aura-1 model, so pass the model explicitly.
    this.tts = speaker
      ? new WorkersAITTS(this.env.AI, { model: "@cf/deepgram/aura-2-en", speaker })
      : new WorkersAITTS(this.env.AI, { model: "@cf/deepgram/aura-2-en" });
    this.ttsSpeakerApplied = speaker;
  }

  async onCallStart(_conn: Connection): Promise<void> {
    this.broadcastJson({ type: "builder", status: "live" });
    // Warm the actual TTS voice before any turn so the first real reply isn't a
    // cold synthesis (Workers AI/Deepgram pay a model-load cost on the first
    // request after an idle wake). Fire-and-forget — never block call start.
    await this.applyTtsSpeaker();
    void warmUpTts(this.tts).catch(() => {});
    // No one-shot speak() here: it emits the transcript immediately but its audio
    // is dropped when the user's first utterance arrives mid-synthesis (the SDK
    // aborts the connection-wide TTS pipeline) or on a cold TTS call — the text
    // shows but nothing is heard. The model introduces itself on the first turn
    // instead (systemPrompt below), which rides the same streaming narration
    // path every subsequent reply uses, so the intro is always audible.
  }

  onCallEnd(_conn: Connection): void {
    log.info("builder.call.ended", "voice call ended");
  }

  onInterrupt(_conn: Connection): void {
    log.info("builder.call.interrupted", "user barged in — builder run aborts via ctx.signal");
  }

  /** Per-connection fingerprint of the last accepted utterance. Deepgram Flux
   *  occasionally emits the same final text twice (consecutive end-of-turn
   *  events), which would otherwise run the whole turn a second time — the
   *  duplicate spoken/transcript reply — same bug class as cloudflare/agents
   *  #1454. Dropping a consecutive exact duplicate here prevents the second
   *  onTurn entirely (no double audio, no duplicate transcript, no error). */
  private lastUtterance = new Map<string, { text: string; at: number }>();

  afterTranscribe(transcript: string, conn: Connection): string | null {
    const t = transcript.trim();
    const now = Date.now();
    const prev = this.lastUtterance.get(conn.id);
    this.lastUtterance.set(conn.id, { text: t, at: now });
    // Compare normalized (case + trailing punctuation): the STT re-finalization
    // isn't byte-identical — one final may carry a period the other doesn't —
    // and an exact-only match lets the duplicate run the whole turn twice.
    const norm = (s: string) => s.toLowerCase().replace(/[.!?;,:\s]+$/, "");
    if (prev && norm(prev.text) === norm(t) && now - prev.at < 3000) {
      if (this.lastUtterance.size > 64) {
        for (const [id, r] of this.lastUtterance) {
          if (now - r.at > 10000) this.lastUtterance.delete(id);
        }
      }
      return null;
    }
    return t || null;
  }

  async onTurn(transcript: string, context: VoiceTurnContext): Promise<AsyncIterable<string>> {
    // Re-apply the flow's chosen voice before any narration (it's lost from
    // `this` on hibernation wakes unless reloaded from storage).
    await this.applyTtsSpeaker();
    const identity = this.parseIdentity();
    if (!identity) {
      return this.pipeSingle("Sorry — I can't tell which flow this call is for. Reopen me from the editor.");
    }
    const pipe = new NarrationPipe();
    void this.runTurn(identity, transcript, context, pipe);
    return pipe;
  }

  private pipeSingle(text: string) {
    const pipe = new NarrationPipe();
    pipe.finish(stripSpeechGlyphs(text));
    return pipe;
  }

  private async runTurn(
    identity: Pick<TurnScope, "userId" | "flowId">,
    transcript: string,
    context: VoiceTurnContext,
    pipe: NarrationPipe,
  ) {
    const scope: TurnScope = { userId: identity.userId, flowId: identity.flowId, connection: context.connection };
    this.turnToolResult = new Map();
    this.turnToolCount = new Map();
    this.turnWorkNotes = [];
    // True once at least one streamed delta reached the voice — used to skip a
    // synthesized recap at turn end when the model already narrated the work live.
    let narrationSpoken = false;
    try {
      const activeFlowId = await this.storedFlowId();
      // `noFlow` == genuinely blank: no flow exists for this session yet. A
      // `no-flow` instance that already created (or switched to) a flow is NOT
      // "no flow" — the canvas prompt must not re-ask for create_flow.
      const noFlow = identity.flowId === NO_FLOW_ID && !activeFlowId;
      if (noFlow) {
        // Fresh no-flow session — blank canvas until the model creates a flow.
        this.currentGraph = { nodes: [], edges: [] };
        this.callPrompt = null;
        this.callUserName = null;
        this.currentFlowName = null;
      }
      let graph = this.currentGraph;
      if (!graph) {
        const bridge = this.bridgeFor(scope);
        const row = bridge.connected ? await bridge.load() : null;
        if (!row) {
          pipe.finish("I can't find this flow's draft. Try saving it once from the editor.");
          return;
        }
        graph = row.flowGraph;
        this.currentGraph = graph;
        this.callPrompt = row.builderPrompt ?? null;
        this.callUserName = row.ownerName ?? null;
        this.currentFlowName = row.name ?? null;
      }
      const firstTurn = (context.messages ?? []).length === 0;
      const systemPrompt = buildSystemPrompt(scope, graph, this.callPrompt, this.callUserName, firstTurn, noFlow);
      // History is passed to the agent loop which trims it to the model's real
      // context window (`keepWithin`) — no hard turn cap here, so a reference to
      // something from earlier in a long build survives and prompts never start
      // mid-pair.
      const history = (context.messages ?? []).map((m) => {
        const role = m.role === "assistant" ? ("assistant" as const) : ("user" as const);
        return { role, content: m.content };
      });
      const adapter = workersAiAdapter(this.env.AI, this.env.FLENQ_AI_GATEWAY);
      const filter = new ProtocolSpeechFilter();
      // Push cleaned streamed prose straight into the live pipe — the SDK's own
      // SentenceChunker splits it per sentence and starts TTS as each one forms,
      // so speech begins (and the client flips to "speaking" + starburst) while
      // the model is still generating the tail of the answer.
      const result = await runBuilderAgent(adapter, {
        model: BUILDER_MODEL,
        systemPrompt,
        transcript,
        history,
        tools: BUILDER_TOOL_DEFS,
        maxSteps: 8,
        signal: context.signal,
        cancelCheck: () => Promise.resolve(context.signal.aborted),
        onEvent: (evt) => {
          if (evt.type === "stream" && typeof evt.delta === "string") {
            filter.push(evt.delta, (s) => {
              if (s) narrationSpoken = true;
              pipe.push(stripSpeechGlyphs(s));
            });
          }
        },
        runTool: (name, args) => this.runGraphTool(name, args, scope, transcript),
      });
      filter.flush((s) => {
        // The flush callback is also live narration: single-paragraph replies
        // contain no newline, so `push` never fires and the entire answer sits
        // in the filter's pending buffer until here. Without setting the flag
        // the final `pipe.finish(spoken)` would re-send the same text — the
        // voice speaking (and the transcript showing) the reply twice.
        if (s) narrationSpoken = true;
        pipe.push(stripSpeechGlyphs(s));
      });
      if (context.signal.aborted) {
        // Barge-in: never speak a synthesized wrap-up on top of the user's
        // interruption — but DO persist what the tools already completed and
        // broadcast, so canvas + server stay consistent.
        pipe.finish("");
      } else {
        // Prefer the model's own final answer. When the loop spent every step
        // on tools and never produced an `ANSWER:` line (result.text empty),
        // speak the completed work from the tool observations instead of
        // leaving a silent turn.
        const text = (result?.text ?? "").trim();
        const spoken = stripSpeechGlyphs(text);
        if (!spoken && this.turnWorkNotes.length === 0) {
          // Complete dead turn: the model returned no final answer, streamed
          // nothing, and no tool ran. Log it with enough detail to tell whether
          // one model is returning empty completions (vs. a pipeline change).
          log.warn("builder.turn.empty", "model returned no text and no tools ran", {
            model: BUILDER_MODEL,
            firstTurn,
            historyTurns: history.length,
            flow: scope.flowId,
          });
          pipe.finish(stripSpeechGlyphs("Sorry, I didn't catch that. Could you repeat it?"));
        } else if (narrationSpoken) {
          // The model already narrated this turn's answer live through the
          // stream — re-issuing the final text here would read the whole reply
          // a second time. Close the stream instead; the transcript already has
          // the words (this is the reply-halving fix at the source, not an
          // overlap heuristic).
          pipe.finish("");
        } else {
          pipe.finish(stripSpeechGlyphs(spoken || synthesizeCompletion(this.turnWorkNotes)));
        }
      }
      await this.flushPendingSave();
    } catch (err) {
      log.error("builder.turn.error", "builder turn failed", {
        flow: scope.flowId,
        error: err instanceof Error ? err.message : String(err),
      });
      await this.flushPendingSave();
      pipe.finish("Sorry, I hit an error working on that. Please try again.");
    }
  }

  private requireGraph(): FlowGraph {
    if (!this.currentGraph) {
      throw new Error("graph not loaded — call must authenticate first");
    }
    return this.currentGraph;
  }

  /** Tool dispatch — the model's observations are returned verbatim to the loop,
   *  so keep them short and name concrete outcomes (block label, run status).
   *  Repeated identical write calls are short-circuited so the model can't loop
   *  on "test it again" — it never re-executes, and is told to stop and answer.
   *  add_node/duplicate_node consult the user's wording first, so a legit
   *  "add two X / another X" still goes through. */
  private async runGraphTool(
    name: string,
    args: Record<string, unknown>,
    scope: TurnScope,
    userText?: string,
  ): Promise<unknown> {
    if (BuilderVoiceSession.REPEAT_GUARDED.has(name)) {
      const key = `${name}:${JSON.stringify(args ?? {})}`;
      if (this.turnToolResult.get(key) === "ok") {
        const done = this.turnToolCount.get(key) ?? 0;
        if (done < grantedRepeats(userText, name)) {
          return this.runTurnTool(name, args, scope, userText, key);
        }
        return {
          ok: true,
          note: `I already did that this turn and it succeeded — I'll answer now instead of repeating it. ${summarizeToolDone(name)}`,
        };
      }
      return this.runTurnTool(name, args, scope, userText, key);
    }
    return this.runGraphToolImpl(name, args, scope, userText);
  }

  private async runTurnTool(
    name: string,
    args: Record<string, unknown>,
    scope: TurnScope,
    userText?: string,
    key?: string,
  ): Promise<unknown> {
    const out = await this.runGraphToolImpl(name, args, scope, userText);
    const ok = !(out && typeof out === "object" && (out as { ok?: unknown }).ok === false);
    if (key) {
      this.turnToolResult.set(key, ok ? "ok" : "error");
      this.turnToolCount.set(key, (this.turnToolCount.get(key) ?? 0) + 1);
    }
    return out;
  }

  private async runGraphToolImpl(
    name: string,
    args: Record<string, unknown>,
    scope: TurnScope,
    userText?: string,
  ): Promise<unknown> {
    try {
      const activeFlowId = await this.storedFlowId();
      const noFlow = scope.flowId === NO_FLOW_ID && !activeFlowId;

      if (name === "create_flow") {
        const flowName = typeof args.name === "string" ? args.name.trim() : "";
        if (!flowName) {
          return {
            ok: false,
            error: "I need a name for the flow — ask the user for a short name, or offer a suggestion they can approve.",
          };
        }
        if (!this.currentGraph) {
          return { ok: false, error: "No active session — reconnect the voice builder and try again." };
        }
        // ONLY act on the user's explicit intent. The per-turn repeat guard
        // already blocks a same-name re-create within one turn, but a weak model
        // re-runs its earlier successful "create_flow" script at the START of
        // the NEXT turn too (same name, identical args) — and the guard resets
        // every turn. Each redundant creation broadcasts `flow_created`, which
        // switches the editor to a fresh empty canvas and wipes the build.
        // So: once ANY flow is open (this session created one, or the call
        // started on an existing flow), creating is only allowed if the user
        // EXPLICITLY asked for a brand-new flow.
        if (!noFlow) {
          if (!wantsNewFlow(userText ?? "")) {
            return {
              ok: false,
              error:
                `You're already working in${this.currentFlowName ? ` the "${this.currentFlowName}" flow` : " a flow"} — do NOT call create_flow again. ` +
                `Only create a new flow if the user explicitly asks, e.g. "create a new flow called <name>" or "start over with a new flow". ` +
                `Otherwise keep building in the open flow.`,
            };
          }
        }
        // Switching flows is allowed from ANY session state (a blank `no-flow`
        // canvas, or an existing flow the user explicitly wants to replace) —
        // the session redirects to the new flow; the editor switches the canvas
        // on `flow_created`. Before redirecting, persist whatever this turn
        // already changed in the PREVIOUS flow so its row isn't silently lost.
        if (this.pendingSave) await this.flushPendingSave();
        const bridge = this.bridgeFor(scope);
        if (!bridge.connected) {
          return { ok: false, error: "The engine isn't linked to the API right now — creating the flow failed." };
        }
        const created = await bridge.create(flowName, this.callPrompt);
        if (!created) {
          return { ok: false, error: "Creating the flow failed. Try again, or save a flow from the editor first." };
        }
        this.activeFlowId = created.id;
        this.currentFlowName = created.name;
        this.pendingSave = null; // new flow starts blank — nothing to defer yet
        this.currentGraph = { nodes: [], edges: [] };
        this.callPrompt = null;
        this.callUserName = null;
        // Persist the redirect only for `no-flow` sessions, so re-activating
        // that session keeps working in the flow it made. A bound instance
        // (e.g. `userId:sms-flow`) keeps the redirect IN-CALL ONLY — persisting
        // it would silently hijack every later call to `sms-flow`, even when
        // the user reconnects intending to work on that flow again.
        if (scope.flowId === NO_FLOW_ID) {
          void this.ctx.storage.put(BUILDER_ACTIVE_FLOW_KEY, created.id).catch(() => { });
        }
        this.turnWorkNotes.push(`created the flow "${created.name}"`);
        this.broadcastJson({ type: "graph", op: "flow_created", flowId: created.id, name: created.name });
        return {
          ok: true,
          note: `created the flow "${created.name}" — ready to build`,
          flowId: created.id,
          name: created.name,
        };
      }

      switch (name) {
        case "get_graph": {
          return { ok: true, graph: graphDigest(this.requireGraph()) };
        }

        case "undo":
        case "redo": {
          this.turnWorkNotes.push(name === "undo" ? "stepped back one change" : "re-applied one change");
          this.broadcastJson({ type: "graph", op: name });
          return { ok: true, note: name === "undo" ? "stepped back one change" : "re-applied one change" };
        }

        case "save_flow": {
          if (noFlow) {
            return { ok: false, error: "There's no flow to save yet — tell me the idea so I can create one first." };
          }
          const graph = this.requireGraph();
          // Explicit save = a checkpoint: force-write the current graph now
          // (even if nothing changed this turn) instead of waiting for turn end.
          this.pendingSave = { ownerId: scope.userId, flowId: activeFlowId ?? scope.flowId, graph };
          await this.flushPendingSave();
          this.turnWorkNotes.push("saved the draft");
          this.broadcastJson({ type: "graph", op: "saved" });
          return { ok: true, note: "saved the current draft" };
        }

        case "test_node": {
          const graph = this.requireGraph();
          const resolved = resolveNodeRef(graph, nodeRefOf(args as never));
          if (!resolved.ok) return resolved;
          const node = resolved.node;
          const res = await runSingleNode(this.env, {
            type: node.type,
            config: node.config,
            nodeId: node.id,
            ownerId: scope.userId,
            input: normalizeTestInput(args.testInput),
          });
          this.broadcastJson({
            type: "graph",
            op: "test",
            nodeId: node.id,
            run: { ok: res.ok, ...(res.error ? { error: res.error } : {}) },
          });
          if (res.ok) {
            this.turnWorkNotes.push(`tested "${node.name}" — ${analyzeTestOutput(res.output)}`);
            return { ok: true, summary: analyzeTestOutput(res.output) };
          }
          this.turnWorkNotes.push(`"${node.name}" failed: ${res.error ?? "that block failed"}`);
          return { ok: false, error: res.error ?? "that block failed" };
        }

        case "run_flow": {
          if (noFlow) {
            return { ok: false, error: "There's no flow to run yet — create one from your idea first." };
          }
          const graph = this.requireGraph();
          const flowId = activeFlowId ?? scope.flowId;
          const { instanceId } = await startTestInstance(this.env, {
            agentId: flowId,
            graph: graph as unknown as Record<string, unknown>,
            ownerId: scope.userId,
          });
          this.turnWorkNotes.push("started a test run");
          this.broadcastJson({ type: "graph", op: "run", run: { status: "started", instanceId } });
          void this.watchTestRun(scope.connection, instanceId);
          return { ok: true, summary: "started a test run — I'll report when it finishes", instanceId };
        }

        default: {
          if (noFlow) {
            return {
              ok: false,
              error: "Create a flow first: call create_flow with a short name from the user's idea, then add blocks to it.",
            };
          }
          const graph = this.requireGraph();
          if (name === "delete_node") {
            // Hard guard so a misread tool call can never wipe blocks: touching
            // a delete tool requires the user to have actually asked for it in
            // this exchange. "Test this block" must NOT delete it.
            const asked =
              /\b(delete|remove|take\s+out|take\s+off|get\s+rid\s+of|drop|erase|clear|trash)\b/i.test(
                userText ?? "",
              );
            if (!asked) {
              return {
                ok: false,
                error:
                  "Removing blocks is destructive and you didn't ask to remove anything. If you want to delete a block, name it and say delete or remove.",
              };
            }
          }
          const out = applyGraphTool(graph, name, args as never);
          if (!out.ok) return { ok: false, error: out.error };
          this.currentGraph = out.graph;
          // Defer the PATCH to the end of the turn — the canvas already applied
          // the change via the broadcast below, so one write per turn is enough.
          this.pendingSave = { ownerId: scope.userId, flowId: activeFlowId ?? scope.flowId, graph: out.graph };
          this.turnWorkNotes.push(out.note);
          this.broadcastJson(graphMutationMessage(out.graph, out.event));
          // Also push the authoritative whole graph. The editor converges to the
          // DO's truth, so a delta it couldn't apply (batched/coalesced client
          // messages, a brief socket blip) can never leave a block stale on the
          // canvas — the next sync replaces it. The client keeps selection on sync.
          this.broadcastJson({ type: "graph", op: "sync", nodes: out.graph.nodes, edges: out.graph.edges });
          return { ok: true, note: out.note, event: out.event };
        }
      }
    } catch (err) {
      log.error("builder.tool.error", "graph tool failed", {
        flow: scope.flowId,
        tool: name,
        error: err instanceof Error ? err.message : String(err),
      });
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Poll engine D1 for the lifecycle "run.finished" row of a freshly started
   *  test instance and voice the verdict. Bounded 90s poll; the DO is kept
   *  alive with keepAlive so hibernation can't strand the report. */
  private async watchTestRun(conn: Connection, instanceId: string): Promise<void> {
    const dispose = await this.keepAlive();
    try {
      const db = createEngineDb(this.env.DB);
      const deadline = Date.now() + 90_000;
      while (Date.now() < deadline) {
        await sleep(3_000);
        const row = await db
          .select()
          .from(journals)
          .where(and(eq(journals.instanceId, instanceId), eq(journals.nodeId, "run.finished")))
          .orderBy(desc(journals.id))
          .limit(1)
          .get();
        if (row) {
          const extra = parseOutputJson(row.outputJson);
          const ok = extra.ok !== false;
          this.broadcastJson({
            type: "graph",
            op: "run",
            run: {
              status: "finished",
              instanceId,
              ok,
              ...(ok
                ? {}
                : {
                  error: String(extra.error ?? "a block failed"),
                  failedNodeId: extra.failedNodeId ? String(extra.failedNodeId) : null,
                  failedCount: typeof extra.failedCount === "number" ? extra.failedCount : null,
                }),
            },
          });
          await this.speak(
            conn,
            ok
              ? "Your flow ran end to end without errors."
              : `Your flow had a failure, ${String(extra.error ?? "a block failed")}.`,
          ).catch(() => { });
          return;
        }
      }
      this.broadcastJson({ type: "graph", op: "run", run: { status: "running", instanceId } });
      await this.speak(
        conn,
        "Still running. Watch the canvas for the live trace — I'll let you know the moment it finishes.",
      ).catch(() => { });
    } finally {
      dispose();
    }
  }
}

/** Frame one mutation into the client-applicable broadcast: an upsert node/edge
 *  for the changed element (the client patches react-flow from these) plus the
 *  semantic `event` the editor maps to its undo stack. A deleted node is gone
 *  from the (already-mutated) graph, so a delete broadcasts `removedNodeId` /
 *  `removedEdgeId` instead of the element. */
function graphMutationMessage(graph: FlowGraph, event: GraphEvent): Record<string, unknown> {
  const msg: Record<string, unknown> = { type: "graph", op: "apply", event };
  if (event.kind === "delete") {
    if (event.nodeId) msg.removedNodeId = event.nodeId;
    if (event.edgeId) msg.removedEdgeId = event.edgeId;
    return msg;
  }
  if (event.nodeId) {
    const node = graph.nodes.find((n) => n.id === event.nodeId);
    if (node) msg.node = node;
  }
  if (event.edgeId) {
    const edge = graph.edges.find((e) => e.id === event.edgeId);
    if (edge) msg.edge = edge;
    else msg.removedEdgeId = event.edgeId;
  }
  return msg;
}

/** One throwaway synthesis so the first real reply isn't a cold TTS request.
 *  The audio is discarded — this only pays the provider's model-load cost. */
async function warmUpTts(tts: { synthesize(text: string): Promise<ArrayBuffer | null> }): Promise<void> {
  await tts.synthesize("Ready.");
}

/** Map a bare {ok, output} test result onto a speakable pass/fail summary. */
function analyzeTestOutput(output: Record<string, unknown> | undefined): string {
  if (!output) return "that block ran fine";
  return summarizeOutput(output);
}

/** One short spoken sentence covering the tools that actually completed this
 *  turn, used when the model burned every step on tool calls and produced no
 *  `ANSWER:` line — the canvas already shows the work, so the voice confirms
 *  it in the same amount of breath as a normal answer. */
function synthesizeCompletion(notes: string[]): string {
  const unique = [...new Set(notes)].slice(0, 3);
  if (unique.length === 0) {
    return "I don't have a final answer for that one — could you rephrase it?";
  }
  const body = unique.join("; ");
  return `Done — ${body.replace(/\.$/, "")}.`;
}

/** Short human cue for a repeated-tool observation, matching the tool name the
 *  model already used — tells it the state is done and to answer once. */
function summarizeToolDone(name: string): string {
  switch (name) {
    case "test_node":
      return "That block's test already ran this turn — if you'd like a fresh run, say \"test it again\".";
    case "add_node":
      return `That block already exists on the canvas. If you meant a second one, say "another".`;
    case "duplicate_node":
      return "That copy is already made.";
    case "connect":
      return "Those blocks are already connected.";
    case "set_prop":
      return "That value is already set.";
    case "delete_node":
      return "That block is already gone.";
    default:
      return "The change is already in place.";
  }
}

/** How many IDENTICAL calls the user's wording justifies (0 = a bare repeat,
 *  the stuck-model loop). The only repeats a user can legitimately ask for:
 *  - add_node / duplicate_node — a SECOND block of the same kind ("two webhooks",
 *    "another HTTP block", "add it again");
 *  - test_node — a FRESH test run of the same block ("test it again", "run it
 *    one more time", "retest"). The result can differ from the first run, so an
 *    explicit re-test is never a loop.
 *  Every other guarded tool gets 0 no matter how plural the wording. */
function grantedRepeats(text: unknown, name: string): number {
  const lower = String(text ?? "").toLowerCase();
  if (!lower) return 0;

  const again = /(\bagain\b|\bretest\b|\bre-test\b|\brerun\b|\bre-run\b|\btry (?:it|that|again)\b|\b(?:run|test)(?: it)? (?:again|once more|one more time|\d+ times?)\b|\b(?:again|once more|one more time)\b)/.test(lower)
    ? 1
    : 0;
  const counted = /(\d+)\s+(?:more\s+)?(?:times?|runs?|blocks?|nodes?|webhooks?|hooks?|apis?|emails?|copies?|steps?)\b/.exec(lower);
  const count = counted && Number(counted[1]) >= 2 && Number(counted[1]) <= 10 ? Number(counted[1]) - 1 : 0;

  if (name === "test_node") return again || count;
  if (name === "add_node" || name === "duplicate_node") {
    if (count) return count;
    if (again) return 1;
    if (
      /(?:\btwice\b|\btwo\b|\banother\b|\bone more\b|\ba second\b|\bboth\b|\bsome more\b|\bmore of those\b|\ba couple\b|\bwe need (?:two|another|one more)|i need (?:two|another|one more))/.test(
        lower,
      )
    ) {
      return 1;
    }
    return 0;
  }
  return 0;
}

/** Short human cue for a repeated-tool observation, matching the tool name the

/** The builder system prompt: identity + role rails + per-flow builderPrompt +
 *  caller context + a fresh canvas digest so the model greps the current state
 *  without calling get_graph first. We deliberately set the *identity and who
 *  the user is*, but leave *when* to use a name to the model's judgment. */
function buildSystemPrompt(
  _scope: Pick<TurnScope, "flowId">,
  graph: FlowGraph,
  callPrompt: string | null,
  callUserName: string | null,
  firstTurn: boolean,
  noFlow = false,
): string {
  return [
    `You are ${BUILDER_NAME} — Flenq's voice flow builder. The user speaks; you design`,
    "and edit their automation on the canvas by calling tools. Say changes plainly and stop.",
    `When addressed as "${BUILDER_NAME}" or "${BUILDER_NAME} voice builder", that's you.`,
    firstTurn
      ? "This is the first exchange of this call — introduce yourself by name in one short line, then invite the user to start."
      : "",
    callUserName?.trim()
      ? `The person you are helping is ${callUserName.trim()}. You may address them by name naturally when it fits (a greeting, a recap, a "thanks").`
      : "",
    "",
    ...(noFlow
      ? [
        "No flow is open yet — the canvas is blank.",
        "- The user is about to describe an idea, not ask about an existing flow.",
        "- FIRST call create_flow with a short, descriptive name from their idea",
        "  (e.g. \"Order confirmation email\"). Do not add blocks before the flow exists.",
        "- After create_flow succeeds, build the whole flow they described, connect every block,",
        "  then summarize in one or two short sentences.",
      ]
      : []),
    "Rules:",
    "- ACT, don't announce: never say what you're about to do and stop. Run the tool NOW;",
    "  speak only after it returned ok. For a multi-edit build, do all the edits first and",
    "  confirm ONCE at the end, naming the blocks. Confirmation must be grounded in the",
    "  tool results — never report a change you did not actually make.",
    "- A flow is already open — do NOT call create_flow again unless the user EXPLICITLY asks",
    "  for a new one (\"create a new flow called…\", \"start over\", \"new flow\"). Re-creating the",
    "  same flow wipes the canvas. Keep editing the open flow; only close it for a new one on",
    "  the user's word.",
    "- Never claim an edit you did not make. Your edit is only real once its tool returned ok.",
    "- BATCH: when the user lists several things to build/change at once (or a flow they can describe",
    "  in one request), make ALL the independent edits in a single reply — emit every TOOL: call",
    "  back-to-back. Name each block you add with a label, then reference those labels in the",
    "  connect calls that follow. This turns 5 slow round-trips into one. Only split calls when one",
    "  genuinely depends on another's result.",
    "- Always wire new blocks: after adding them, connect them into the flow before you finish.",
    "- Keep going until the whole requested build is done and every block is connected. Do not stop to",
    "  ask permission for each step; do the whole thing, then summarize in one or two short sentences.",
    "- If a request lacks a crucial detail — which block, which property, or what value — ASK the user",
    "  up front, listing the concrete options you have (for example the blocks on the canvas, or",
    "  the properties that block supports). Never guess a block, property, or value when more than",
    "  one is possible. A tool error that names candidates is a signal to ask, not to guess.",
    "- If a tool errors, tell the user in one short sentence and try once more with corrected arguments;",
    "  after two failures, stop and ask them to rephrase.",
    "- Never re-run an action that already succeeded this turn. If an observation says a step is already",
    "  done, report it once and answer — do not call the same tool with the same arguments again.",
    "- Every block you add must be wired in: connect it to the flow before you confirm the change.",
    "  Most blocks have one input (main); an AI Agent also takes a memory input. Source blocks",
    "  (memory, chat_input, triggers) have no inputs — only outputs, so connect other blocks TO them.",
    "- A block's inputs/outputs are listed in the canvas snapshot; connect on that basis, not guesswork.",
    "  The engine fills in a missing port automatically, so you don't need to invent one.",
    "- BINDINGS: any block property can reference a previous block's OUTPUT live instead of a fixed value.",
    "  Write it as {{ step.<id>.<field> }} — the EXACT block id from the canvas snapshot (not the label),",
    "  and a field from that block's outputs list. Drill into nested data with dots/brackets, e.g.",
    "  {{ step.<id>.body.id }}, {{ step.<id>.rows[0].name }}, {{ step.<id>.results[0].snippet }}.",
    "  Exact {{ step.<id>.<field> }} passes the raw value (number/object/text); embedding it in text",
    "  (\"Background: {{ step.<id>.text }}\") interpolates it into a string. The engine substitutes the",
    "  referenced value when the flow runs.",
    "  EDGES vs BINDINGS: an edge (connect) feeds a block's WHOLE output into the NEXT block's",
    "  main input and sets the run order; a binding reaches back by id to pull ONE specific output into",
    "  a specific PROPERTY of ANY block (earlier or later). (Warning: do not confuse a data_store/",
    "  data_change block's `connection` PROPERTY — that is a DATABASE name from Settings — with an",
    "  edge; a graph link is made with connect, never by setting `connection`.) Users describing",
    "  \"send A's output to B\" usually mean an edge — link them with connect. They mean a binding when",
    "  a particular value must land inside another block's prompt/body/field (e.g. \"the chat message",
    "  goes into the agent's prompt\").",
    "  USE bindings when the user asks to \"use/feed/plumb/send X's output into Y\" — e.g. put an",
    "  earlier search's top result, a filtered record, or the user's typed chat input ({{ step.<chatID>.message }})",
    "  into an AI/Agent prompt or system message, an http_request body/url, vision's question, or a chat output.",
    "  Common outputs: memory→history/count, ai|agent→text, chat_input→message/media, web_search→results[0].*,",
    "  http_request→status/body, condition→matched/item, switch→value. Only bind when the user wants that",
    "  data used THERE; never invent cross-references. A bound field still takes a normal value if the user",
    "  just asks to set/change it.",
    "- When you add or build an AI / AI Agent block, ALWAYS author its text fields — never leave its",
    "  prompt empty. An agent has systemPrompt (its role/instructions) and prompt (the USER MESSAGE —",
    "  what it must do this run); an ai block has prompt; a vision block has question. The canvas",
    "  snapshot lists each block's promptFields and whether each is set; fill them, and bind upstream",
    "  data when relevant (e.g. set the agent prompt to {{ step.<chatID>.message }} so it answers the",
    "  user's typed question). Ask the user what it should do if that is unclear.",
    "- PROVIDERS & KEYS: model blocks (ai, agent, vision, image_gen) have SEPARATE provider and model",
    "  fields — select the provider FIRST, then a model that belongs to it. The exact providers are:",
    "  Platform (the built-in default — no key, models are @cf/… ids), OpenAI (openai/…), Claude",
    "  (claude/…), Gemini (gemini/…), and Replicate (a chat/chat-adapter value only — it has no",
    "  image/vision path). Image GENERATION only supports Platform, OpenAI, Gemini — never Claude or",
    "  Replicate for image_gen. Always refer to the default provider as \"Platform\"; never say",
    "  \"workers-ai\" to the user. The canvas snapshot's OPTIONS list on each block carries the EXACT",
    "  provider ids and the EXACT model ids for the currently selected provider — set a value straight",
    "  from that list (the engine rejects anything else, so a made-up model would just error and leave",
    "  the picker blank). Never set a model before its provider, and never mix a model from another",
    "  provider. BYOK providers (everything but Platform) need their API key set from Vault as",
    "  {{ secret:<name> }} — the snapshot's secretFields show which key fields are still empty; ask the",
    "  user for the secret name if you don't know it. An AI Agent's visionApiKey covers a vision model",
    "  whose provider differs from the agent's main one, and imageGenApiKey the image model's;",
    "  otherwise they reuse the agent's apiKey.",
    "- WAIT & DELAY: wait_for_inbound (\"Wait / Listen\") holds the flow until an event arrives (a chat",
    "  message, button tap, poll vote, webhook, schedule, or approval) and hands it to the blocks after",
    "  it — the block to use for \"wait for the reply/approval then continue\". Its Listen for option",
    "  narrows the wake-up (Any, Chat message, Button tap (callback), Poll answer, Webhook, Schedule,",
    "  Approval, Data change) and Channel pins one channel (e.g. telegram). The event that came in is",
    "  the block's output: bind its message.text for a chat line, payload.data for the tapped button's",
    "  callback value (plus payload.messageRef.messageId for the tapped message), or payload.optionIds",
    "  for a poll vote. delay just pauses a fixed number of seconds.",
    "- DATA STORES: data_store (\"Store / Query\") reads or writes records in a CONNECTED database. Its",
    "  `connection` property is an OPTION picker — choose one of the user's CONNECTED databases from",
    "  Settings (e.g. platform = Platform managed store, postgres, mysql, supabase); never invent a",
    "  database name, and never mistake this property for a graph edge (see EDGES vs BINDINGS).",
    "  Operations: select (read rows — table, columns, where filter), insert (create a row —",
    "  values JSON), update (edit rows — values JSON), delete (remove rows), query (raw SQL).",
    "  limit caps returned rows. where/values/sql can use or bind values from earlier blocks",
    "  ({{ step.<id>… }}). Its output is the rows (rows[{i}]/id/affected/operation) — bindable",
    "  downstream. trigger_data_change (\"Data change\") is its source: fires when a row is added,",
    "  edited, or removed in a connected table (connection + table, watch mode platform/poll/webhook,",
    "  row-change kind any/insert/update/delete); its output (row/table/kind) feeds the blocks after it.",
    "- MEMORY BLOCK: memory (\"Memory\") is a CONVERSATION store for the flow's agent — NOT a generic",
    "  state store, and it does NOT log business data like order IDs or timestamps. It is a source",
    "  block (no input): wire it into an AI Agent's dedicated Memory input to share its scope, and",
    "  connect its output where the history is consumed. sessionKey picks the scope — session (this",
    "  conversation) or agent (every conversation); maxTurns caps the turns kept. Its outputs are",
    "  history (the conversation) and count (turns remembered); set `query` to recall a durable fact",
    "  (output recall) or `remember` to store one. To RECORD workflow data for later use, use",
    "  data_store (persist to a connected database) or media (save a file) — the memory block never",
    "  stores arbitrary values.",
    "- LOGIC BLOCKS: condition (\"If (Branch)\") evaluates its `conditions` rules against the incoming",
    "  data and routes the item to its TRUE output when matched, else the FALSE output — connect the",
    "  normal path from the true handle (it is the first output) and the fallback from the false",
    "  handle. switch (\"Switch / Router\") routes to the FIRST matching case's output, else the",
    "  default output — its outputs are named case/case/default; wire them in the same order as the",
    "  cases you define. A rule's leftValue is usually the incoming/upstream value as a binding",
    "  ({{ step.<id>.<field> }}), e.g. {{ step.<triggerId>.row.status }} equals \"active\". To EDIT an",
    "  existing rule, set_prop the block's whole `conditions` (If) or `cases` (Switch) property with",
    "  the COMPLETE updated object per the snapshot's STRUCTURE hint — a fragment or a plain string",
    "  won't render in the canvas. delay",
    "  (\"Wait\") pauses for amount + unit (seconds/minutes/hours). run_code (\"Custom Script\") runs a",
    "  pure-JS body — `input` is the block's inbound value, `globals` the run context (run id, session,",
    "  timestamp); `return` becomes its output.",
    "- CHAT BLOCKS: chat_input is where a user message enters the graph; chat_output sends the reply",
    "  out. Their `channel` is an OPTION — one of web-chat, whatsapp, gmail, email, telegram, sms;",
    "  set chat_output to the SAME channel the chat_input uses so the reply returns where the user",
    "  wrote. chat_output's `stream` (boolean, default true) streams the reply out as it is produced",
    "  instead of waiting for it to finish.",
    "- TELEGRAM BLOCKS: telegram_input (\"Telegram On\") is a bot flow's source — it fires on a message",
    "  the user sends the linked bot (the bot connection comes from Settings → Integrations, no per-node",
    "  setup). telegram_output (\"Telegram Out\") delivers the reply back on that bot, to the conversation",
    "  the flow is running in. Its `text` is WHAT gets sent — set plain text or bind the upstream answer",
    "  (e.g. {{ step.<agentId>.text }}). Reply type switches the payload: Reply text (default), Send poll,",
    "  Send contact, Send location, Send venue; the matching config below only applies when its type is",
    "  picked, written as one { key: value } object — poll: question, options (a list of 2 to 10 strings)",
    "  plus optional isAnonymous / allowsMultipleAnswers / isQuiz / openPeriod (seconds); contact:",
    "  phoneNumber, firstName (+ optional lastName); location: latitude, longitude (+ optional",
    "  livePeriod); venue: latitude, longitude, title, address. Keyboard adds buttons — inline as",
    "  { inline: true, rows: [[{ text: \"Yes\", callback_data: \"yes\" }]] }; taps arrive as Button tap",
    "  (callback) events, so wait_for_inbound with Listen for = Button tap then route on payload.data,",
    "  while poll votes arrive as Poll answer with payload.optionIds. Reply keyboards show plain text",
    "  buttons instead of callbacks. Typing indicator makes the bot show it is typing before the send.",
    "  editMessageId rewrites an earlier message instead of sending (bind the messageId a Telegram Out",
    "  returned, or payload.messageRef.messageId of a tapped message), deleteMessage removes it,",
    "  replyToMessageId threads the reply, forwardTo copies the send to another chat or @channel,",
    "  pinMessage pins it, and mediaGroup sends media attachments as one album.",
    "- WEB SEARCH: web_search (\"Web Search\") looks things up live on the web. Leave its Provider on",
    "  Platform (managed): it needs no key, and its Search engine option picks Exa, Ceramic, or Linkup.",
    "  Query is what to search (bind it to the user's question or upstream text when it must be live),",
    "  Results caps how many come back, and the block outputs results to bind downstream (e.g.",
    "  results[0].snippet). Brave, Tavily, SerpAPI, and Google stay locked until Unlock BYO providers is",
    "  turned on, and each of them then needs its API key from Vault.",
    "- CANVAS LAYOUT: blocks read left→right like a plumbing diagram — source blocks (triggers,",
    "  chat_input, memory) stay in the left-hand column, the main pipeline extends rightward, and",
    "  branches run BELOW their decision so the picture stays architectural and readable. Prefer",
    "  placement intent over pixel coordinates: pass near (a block's id or label) plus where",
    "  (right|below|above|left) — below for each branch off a condition/switch, right to extend the",
    "  pipeline, above for a parallel track. Never guess x/y numbers; the engine places blocks so",
    "  they tile without overlapping and tracks left→right.",
    "- EDGES: the wires between blocks are auto-routed and the USER can freely reshape or reconnect",
    "  them on the canvas. An edge carries no meaning beyond its source→target, so never try to",
    "  encode a wire's shape or position, and never add duplicate edges to force a look — one",
    "  logical edge per data path is always right.",
    "- Do not mention node ids, tool names, or JSON. Call blocks by their labels.",
    "- Keep it conversational and built for PANEL SPEECH: one to three short, natural sentences that read",
    "  like talk, not a written report. Confirm a change by naming the block and the change, in plain prose.",
    "- Never use markdown, emojis, bullet points, numbered lists, headers, or box-drawing symbols. Say it as",
    "  words a person says: 'first … then … finally …', not '1. … 2. … 3. …'. No ✅, ✨, →, or stray question",
    "  marks — one clean spoken thought invites the user to reply.",
    "- On test_node, pass means \"that block ran fine\"; fail means a one-line summary of the error.",
    "- On run_flow, start it with one sentence; you will be told pass or fail when it finishes. Do not guess the outcome.",
    "- When the user says undo, call undo and confirm the step back.",
    "",
  ]
    .filter(Boolean)
    .concat(
      callPrompt && callPrompt.trim()
        ? ["Per-flow instructions from the flow's owner:", callPrompt.trim(), ""]
        : [],
    )
    .concat("## Canvas right now", JSON.stringify(graphDigest(graph)), "")
    .join("\n");
}

/** Turn a free-text testInput value into the inbound-event shape executors read:
 *  a string becomes an inbound chat message ({ message: { text } }), an object
 *  is passed through untouched, anything else yields no input. */
function normalizeTestInput(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "string") return value ? { message: { text: value } } : undefined;
  if (value && typeof value === "object") return value as Record<string, unknown>;
  return undefined;
}