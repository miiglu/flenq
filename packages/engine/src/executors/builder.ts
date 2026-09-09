/**
 * Builder agent loop (docs/voice-builder-v1.md §3.3) — the "understand → mend → edit"
 * turn runner for the live-voice canvas builder. Reuses the production agent
 * ReAct loop (`agentExecutor`) verbatim: same TOOL:/ANSWER: protocol, same
 * streaming + protocol-suppression, same step budget trims. What differs is the
 * *input surface* — this runs the loop on a synthetic `ExecutorInput` whose
 * `toolRunner` dispatches GRAPH tools (add/connect/set_prop/…) instead of block
 * tools, whose `history` is the voice call's persisted transcript
 * (`context.messages`), and whose prompt carries the builder rails.
 *
 * Keeping the loop here (not in the DO) means the routing/prompting is unit-
 * testable without a voice pipeline; the DO just supplies an AI adapter +
 * callbacks.
 */
import type { AiAdapter } from "./ai";
import { agentExecutor } from "./agent";
import type { MemoryStore, MemoryTurn } from "../memory";
import type { FunctionToolParam } from "@flenq/shared";
import type { ExecutorInput, NodeOutput } from "../types";

/** One tool the builder model can call. `schema` mirrors `FunctionToolParam[]`. */
export interface BuilderToolDef {
  name: string;
  /** Short description — rendered into the model's prompt by `describeTools`. */
  description: string;
  schema: FunctionToolParam[];
}

export interface RunBuilderOptions {
  /** Workers AI model id (e.g. `@cf/meta/llama-3.3-70b-instruct-fp8-fast`). */
  model: string;
  /** Full system prompt (default rails + per-flow user builderPrompt). */
  systemPrompt: string;
  /** This turn's user utterance (voice transcript). */
  transcript: string;
  /** Prior turns from the voice call's persisted transcript (context.messages). */
  history: MemoryTurn[];
  tools: BuilderToolDef[];
  maxSteps?: number;
  /** Dispatches a graph tool; returns an observation object (errors → `{ error }`). */
  runTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  signal?: AbortSignal;
  cancelCheck?: () => Promise<boolean>;
  /** Live relay for the loop's streaming + tool events (`{ type: "stream", delta }`…). */
  onEvent?: (evt: Record<string, unknown>) => void;
}

export interface RunBuilderResult {
  /** Final assistant text (trimmed). Also streamed live via `onEvent` when available. */
  text: string;
  stoppedByUser?: boolean;
  truncated?: boolean;
  /** True when the loop never yielded a final answer (all steps spent on tools). */
  inconclusive?: boolean;
}

export async function runBuilderAgent(adapter: AiAdapter, opts: RunBuilderOptions): Promise<RunBuilderResult> {
  // Conversation history is owned by the voice layer (SQLite context.messages) —
  // the builder does not need durable memory of its own; the model just needs the
  // prior turns each time. `append` is a no-op so the executor never persists a
  // second transcript copy, and `recall` is left off (no semantic recall here).
  const store: MemoryStore = {
    load: async () => opts.history,
    append: async () => {},
  };

  const input = {
    nodeId: "builder",
    nodeType: "agent",
    config: {
      provider: "workers-ai",
      model: opts.model,
      systemPrompt: opts.systemPrompt,
      prompt: opts.transcript,
      maxSteps: opts.maxSteps ?? 8,
      tools: opts.tools.map((t) => ({ name: t.name, label: t.description, schema: t.schema })),
      memoryKey: "builder",
      retryCount: 1,
      // Text-only channel: never swap to a vision model on the voice path.
      visionModel: "none",
    },
    outputs: {},
    step: async (_id: string, fn: () => Promise<unknown>) => fn(),
    log: () => {},
    signal: opts.signal ?? new AbortController().signal,
    cancelCheck: opts.cancelCheck,
    toolRunner: async (name: string, args: Record<string, unknown>): Promise<NodeOutput> => {
      const result = await opts.runTool(name, args);
      return { text: "", fallback: false, ...(result as Record<string, unknown>) } as NodeOutput;
    },
    // Stream live for TTS. `rawStream` disables the executor's own protocol
    // suppression: the voice path strips `ANSWER:`/`TOOL:`/`<<role>>` + JSON at
    // its boundary, so an opening `ANSWER:` must NOT be held back (it would
    // silence the final answer until every step completes and lag the audio).
    // `nativeTools` asks the adapter to advertise the same graph tools as native
    // function calls (spec §5.8) so function-calling models RETURN typed
    // `tool_calls` instead of narrating edits.
    globals: { streaming: true, rawStream: true, nativeTools: true },
    input: {},
    emit: opts.onEvent as (evt: { type: string; [k: string]: unknown }) => void,
  } as unknown as ExecutorInput;

  const exec = agentExecutor(adapter, store);
  const out = await exec(input);
  const text = typeof out.text === "string" ? out.text.trim() : "";
  return {
    text,
    ...(out.stoppedByUser ? { stoppedByUser: true } : {}),
    ...(out.truncated ? { truncated: true } : {}),
    ...(!text ? { inconclusive: true } : {}),
  };
}