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
import { withVoice, WorkersAIFluxSTT, WorkersAITTS } from "@cloudflare/voice";
import type { VoiceTurnContext } from "@cloudflare/voice";
import { and, desc, eq } from "drizzle-orm";
import { createLogger } from "@flenq/shared";
import type { FlowGraph } from "@flenq/shared";

import { runBuilderAgent } from "@flenq/engine";
import { workersAiAdapter } from "../adapters/ai";
import { createFlowBridge } from "../builder-bridge";
import { applyGraphTool, BUILDER_TOOL_DEFS, graphDigest, nodeRefOf, resolveNodeRef } from "../builder-tools";
import type { GraphEvent } from "../builder-tools";
import { runSingleNode, startTestInstance } from "../node-run";
import { createEngineDb } from "../db/client";
import { journals } from "../db/schema";
import type { Env } from "../env";

const log = createLogger({ service: "engine" });

/** Largest Workers AI chat model currently offered (pick: `@cf/meta/…` family;
 *  the free default model is the 3b — too small for reliable tool-calling). */
const BUILDER_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

/** The builder's persona name — what it introduces itself as and recognizes
 *  when the user addresses it ("Flenq", "Flenq voice builder"). */
const BUILDER_NAME = "Flenq";

/** Deepgram Aura-1 (Workers AI `@cf/deepgram/aura-1`) speaker ids the voice can
 *  be set to — the full 12-voice enum from Cloudflare's model reference:
 *  angus, asteria, arcas, orion, orpheus, athena, luna, zeus, perseus, helios,
 *  hera, stella. */
const BUILDER_SPEAKERS = [
  "asteria",
  "luna",
  "stella",
  "athena",
  "hera",
  "orion",
  "arcas",
  "perseus",
  "angus",
  "orpheus",
  "helios",
  "zeus",
] as const;

/** DO-storage key that mirrors the current flow's voice across hibernation
 *  wakes (class fields reset, so the speaker must come back from storage). */
const VOICE_SPEAKER_KEY = "voice.speaker";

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

  /** Terminate the stream; `tail` is appended first unless already covered. */
  finish(tail: string): void {
    if (this.closedAt) return;
    if (tail && this.emitted.length < 20_000 && !this.coveredTail(tail)) this.chunks.push(tail);
    this.closedAt = "done";
    this.wake();
  }

  private coveredTail(tail: string): boolean {
    const e = this.emitted.replace(/\s+/g, " ").trim();
    const t = tail.replace(/\s+/g, " ").trim();
    if (!e || !t) return false;
    return e.endsWith(t.length <= 24 ? t : t.slice(-24));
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
    if (cleaned) out(cleaned);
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
  transcriber = new WorkersAIFluxSTT(this.env.AI);
  tts = new WorkersAITTS(this.env.AI);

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

  /** Per-flow instructions from `agents.builder_prompt` (usually empty). */
  private callPrompt: string | null = null;

  /** The owner's display name (`users.name`) — context for natural greetings;
   *  the model decides when to actually mention it. */
  private callUserName: string | null = null;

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

  private bridgeFor(scope: Pick<TurnScope, "userId" | "flowId">) {
    return createFlowBridge(this.env, scope.userId, scope.flowId);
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

  async beforeCallStart(conn: Connection): Promise<boolean> {
    const identity = this.parseIdentity();
    if (!identity) {
      log.warn("builder.auth.no-identity", "call refused: instance name not <userId>:<flowId>");
      return false;
    }
    try {
      const bridge = this.bridgeFor(identity);
      if (!bridge.connected) {
        log.error("builder.auth.no-bridge", "call refused: no API service binding", identity);
        return false;
      }
      const row = await bridge.load();
      if (!row || row.ownerId !== identity.userId) {
        log.warn("builder.auth.denied", "call refused: caller is not the flow owner", identity);
        return false;
      }
      this.currentGraph = row.flowGraph;
      this.callPrompt = row.builderPrompt ?? null;
      this.callUserName = row.ownerName ?? null;
      conn.setState({ builder: { userId: identity.userId, flowId: identity.flowId, name: row.name } });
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
   *  query and swap the flow's TTS voice to match (Deepgram Aura-1 id). */
  onConnect(conn: Connection): void {
    try {
      const speaker = conn.uri ? new URL(conn.uri).searchParams.get("speaker") : null;
      if (speaker && (BUILDER_SPEAKERS as readonly string[]).includes(speaker)) {
        this.activeTtsSpeaker = speaker;
        this.commitTtsSpeaker(speaker);
        // Persisted so the choice survives hibernation (onConnect won't rerun).
        void this.ctx.storage.put(VOICE_SPEAKER_KEY, speaker).catch(() => {});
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
    this.tts = speaker ? new WorkersAITTS(this.env.AI, { speaker }) : new WorkersAITTS(this.env.AI);
    this.ttsSpeakerApplied = speaker;
  }

  async onCallStart(_conn: Connection): Promise<void> {
    this.broadcastJson({ type: "builder", status: "live" });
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
    pipe.push(text);
    pipe.finish(text);
    return pipe;
  }

  private async runTurn(
    identity: Pick<TurnScope, "userId" | "flowId">,
    transcript: string,
    context: VoiceTurnContext,
    pipe: NarrationPipe,
  ) {
    const scope: TurnScope = { userId: identity.userId, flowId: identity.flowId, connection: context.connection };
    try {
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
      }
      const firstTurn = (context.messages ?? []).length === 0;
      const systemPrompt = buildSystemPrompt(scope, graph, this.callPrompt, this.callUserName, firstTurn);
      const history = (context.messages ?? []).map((m) => {
        const role = m.role === "assistant" ? ("assistant" as const) : ("user" as const);
        return { role, content: m.content };
      });
      const adapter = workersAiAdapter(this.env.AI, this.env.FLENQ_AI_GATEWAY);
      const filter = new ProtocolSpeechFilter();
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
          if (evt.type === "stream" && typeof evt.delta === "string") filter.push(evt.delta, (s) => pipe.push(s));
        },
        runTool: (name, args) => this.runGraphTool(name, args, scope, transcript),
      });
      filter.flush((s) => pipe.push(s));
      if (context.signal.aborted) pipe.finish("");
      else pipe.finish(result?.text ?? "");
    } catch (err) {
      log.error("builder.turn.error", "builder turn failed", {
        flow: scope.flowId,
        error: err instanceof Error ? err.message : String(err),
      });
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
   *  so keep them short and name concrete outcomes (block label, run status). */
  private async runGraphTool(
    name: string,
    args: Record<string, unknown>,
    scope: TurnScope,
    userText?: string,
  ): Promise<unknown> {
    try {
      switch (name) {
        case "get_graph": {
          return { ok: true, graph: graphDigest(this.requireGraph()) };
        }

        case "undo":
        case "redo": {
          this.broadcastJson({ type: "graph", op: name });
          return { ok: true, note: name === "undo" ? "stepped back one change" : "re-applied one change" };
        }

        case "save_flow": {
          const graph = this.requireGraph();
          await this.bridgeFor(scope).save(graph);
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
            return { ok: true, summary: analyzeTestOutput(res.output) };
          }
          return { ok: false, error: res.error ?? "that block failed" };
        }

        case "run_flow": {
          const graph = this.requireGraph();
          const flowId = scope.flowId;
          const { instanceId } = await startTestInstance(this.env, {
            agentId: flowId,
            graph: graph as unknown as Record<string, unknown>,
            ownerId: scope.userId,
          });
          this.broadcastJson({ type: "graph", op: "run", run: { status: "started", instanceId } });
          void this.watchTestRun(scope.connection, instanceId);
          return { ok: true, summary: "started a test run — I'll report when it finishes", instanceId };
        }

        default: {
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
          await this.bridgeFor(scope).save(out.graph);
          this.broadcastJson(graphMutationMessage(out.graph, out.event));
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
 *  semantic `event` the editor maps to its undo stack. */
function graphMutationMessage(graph: FlowGraph, event: GraphEvent): Record<string, unknown> {
  const msg: Record<string, unknown> = { type: "graph", op: "apply", event };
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

/** Map a bare {ok, output} test result onto a speakable pass/fail summary. */
function analyzeTestOutput(output: Record<string, unknown> | undefined): string {
  if (!output) return "that block ran fine";
  return summarizeOutput(output);
}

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
    "Rules:",
    "- Never claim an edit you did not make. Your edit is only real once its tool returned ok.",
    "- If a request lacks a crucial detail — which block, which property, or what value — ASK the user",
    "  up front, listing the concrete options you have (for example the blocks on the canvas, or",
    "  the properties that block supports). Never guess a block, property, or value when more than",
    "  one is possible. A tool error that names candidates is a signal to ask, not to guess.",
    "- If a tool errors, tell the user in one short sentence and try once more with corrected arguments;",
    "  after two failures, stop and ask them to rephrase.",
    "- Do not mention node ids, tool names, or JSON. Call blocks by their labels.",
    "- Keep it conversational: one to three short sentences. Confirm a change by naming the block and the change.",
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