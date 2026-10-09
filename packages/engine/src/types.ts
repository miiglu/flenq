/**
 * Execution types — the interpreter's contract, kept free of any Cloudflare
 * dependency so it can run standalone (unit tests) or inside Workflows.
 */
import type { FlowGraph, ValueMap } from "@flenq/shared";

/** A single node's execution output, keyed by field name downstream nodes bind to. */
export type NodeOutput = Record<string, unknown>;

/** Result of executing one node. */
export interface NodeResult {
  nodeId: string;
  success: boolean;
  output: NodeOutput;
  /** Which outgoing edge/handle was taken (condition nodes route "true"/"false"). */
  tookHandle?: string;
  error?: string;
  /** Execution duration for observability. */
  durationMs?: number;
  /** Edge (source→target) that carried execution into this node; absent for entry nodes. */
  fromEdge?: string;
  /** 0-based turn: 0 = initial run, 1..n = each event resume. */
  turn?: number;
}

/** Fired just before a node starts executing (for live execution tracing). */
export interface NodeStartInfo {
  nodeId: string;
  nodeType: string;
  fromEdge?: string;
  turn?: number;
}

/** Step attempt context surfaced by the durable layer (CF `ctx.attempt`).
 *  The durable layer executes the retries; hosts journal them for the timeline. */
export interface StepAttemptContext {
  /** 1-indexed attempt: 1 = first try, 2 = first retry, … */
  attempt: number;
  /** Resolved retry limit for this step (undefined = durable-layer default). */
  retryLimit?: number;
}

/** Retry/timeout policy for a durable step — executed by the durable layer
 *  (Cloudflare Workflows `StepConfig`), built from the block's config. */
export interface StepOptions {
  /** Owning node — attribution for per-attempt journaling by the host. */
  nodeId?: string;
  retries?: { limit: number; delay: number; backoff?: "constant" | "linear" | "exponential" };
  /** Per-attempt timeout (CF duration string or milliseconds). */
  timeout?: string | number;
}

/** What the engine should do to make a node durable/retryable (Workflows step). */
export interface Step {
  <T>(id: string, fn: (ctx?: StepAttemptContext) => Promise<T>, opts?: StepOptions): Promise<T>;
}

/** The interpreter's runtime. */
export interface Runtime {
  /** True when the run has been externally paused/aborted (e.g. max steps). */
  aborted: boolean;
}

/** The whole run's journal (each node's result, processed in order). */
export type Journal = NodeResult[];

/**
 * Context handed to a run: the graph + per-instance config to resolve bindings.
 * `instanceConfig` augments node configs with install-time user values.
 */
export interface RunContext {
  graph: FlowGraph;
  /** Per-node install-time overrides merged into node config before resolution. */
  instanceConfig?: Record<string, Record<string, unknown>>;
  /** Inputs injected at run start (e.g. inbound webhook body / chat message). */
  input?: Record<string, unknown>;
  /** Global run data exposed to bindings (e.g. run id, timestamp). */
  globals?: Record<string, unknown>;
  /** Vault secrets resolved for this run (name → value). */
  secrets?: Record<string, unknown>;
  /** Resolves a saved sub-flow by id for `callFlow` (engine-provided). May return
   *  null when the id is unknown/unauthorized; `callFlow` treats that as an error. */
  resolveFlow?: (id: string) => Promise<FlowGraph | null> | FlowGraph | null;
}

/**
 * Request to run a saved/inline sub-flow in an isolated scope. This is the
 * single seam behind both the **custom block** (wired node, run by the
 * interpreter) and the **callable function** (agent tool, model-called by name).
 * They are separate surfaces; `callFlow` is the shared execution primitive.
 */
export interface CallFlowRequest {
  /** Saved sub-flow id, resolved via `RunContext.resolveFlow`. */
  id?: string;
  /** Inline flow definition (used when `id` is absent). */
  flow?: FlowGraph;
  /** Inputs exposed to the sub-flow under `globals._input` (bindings read them). */
  inputs?: Record<string, unknown>;
  /** Node ids whose outputs are returned. When omitted, `all` is returned empty. */
  outputNodes?: string[];
  /** Hard cap on nodes executed within this sub-flow (safety). */
  maxNodes?: number;
}

/** Result of a `callFlow` invocation. */
export interface CallFlowResult {
  /** Outputs of the requested `outputNodes`, keyed by node id. */
  outputs: Record<string, unknown>;
  /** Every successful node's output from the sub-flow, keyed by node id. */
  all: Record<string, unknown>;
  journal: Journal;
}

/** Runs a sub-flow in a scoped context (the `callFlow` primitive). */
export type CallFlowFn = (req: CallFlowRequest) => Promise<CallFlowResult>;

/** A resolved saved custom-script (`run_code`) body. */
export interface ResolvedScript {
  id: string;
  name: string;
  code: string;
  timeoutMs: number;
}

/** Resolves a saved custom-script by id (spec §3.15). Returns null when unknown/unauthorized. */
export type ScriptResolver = (id: string) => Promise<ResolvedScript | null> | ResolvedScript | null;

/** Engine context a `callFlow` needs to execute a sub-flow. */
export interface CallFlowContext {
  registry: ExecutorRegistry;
  step: Step;
  signal: AbortSignal;
  log: (msg: string) => void;
  globals?: Record<string, unknown>;
  secrets?: Record<string, unknown>;
  resolveFlow?: (id: string) => Promise<FlowGraph | null> | FlowGraph | null;
  /** Resolves a saved custom-script by id for nested `run_code` blocks. */
  resolveScript?: ScriptResolver;
  /** Live event sink propagated into nested sub-flows. */
  emit?: (evt: { type: string; [k: string]: unknown }) => void;
  /** Cooperative cancellation propagated into nested sub-flows. */
  cancelCheck?: () => Promise<boolean>;
}

/** Runs another block type inline as a tool (used by the agent executor). */
export type ToolRunner = (
  blockType: string,
  config: Record<string, unknown>,
) => Promise<NodeOutput>;

/** The gap the interpreter must cross: an async executor per block type. */
export interface ExecutorInput {
  nodeId: string;
  nodeType: string;
  /** Node config with bindings already resolved against prior outputs. */
  config: Record<string, unknown>;
  /** Outputs of all previously executed nodes (bindings target). */
  outputs: ValueMap;
  /** The runtime gate (Workflows or a lightweight mock). */
  step: Step;
  /** Logger output accumulator (for diagnostics/tests). */
  log: (msg: string) => void;
  /** Abort signal honoring external cancellation. */
  signal: AbortSignal;
  /**
   * Cooperative cancellation (spec §8 — Send→Stop): resolved between long
   * operations (ReAct iterations, TTS, tool runs) so the turn can gracefully
   * stop while the run keeps its partial streamed text. The engine host wires
   * it to the chat cancellation flag (e.g. the ChatSession DO). `true` means
   * "stop at the next safe boundary" — never throw, just stop and mark.
   */
  cancelCheck?: () => Promise<boolean>;
  /** Lets an executor invoke another block as a sub-step (agent tools). */
  toolRunner?: ToolRunner;
  /** Runs a saved/inline sub-flow in an isolated scope (custom block + callable). */
  callFlow?: CallFlowFn;
  /** Resolves a saved custom-script by id (`run_code` block `scriptId`). */
  resolveScript?: ScriptResolver;
  /** Run-level globals (agent id, instance/session id, etc.) — read-only context. */
  globals?: Record<string, unknown>;
  /** Vault secrets resolved for this run (name → value). */
  secrets?: Record<string, unknown>;
  /** The run's inbound payload (e.g. chat message / webhook body this turn). */
  input?: Record<string, unknown>;
  /** Live event sink for streaming deliverables (chat status/deltas) — optional
   *  side-channel that pushes progressive events to the end-user channel without
   *  blocking the durable step. Fire-and-forget; not part of the durable result. */
  emit?: (evt: { type: string; [k: string]: unknown }) => void;
}

export interface Executor {
  /** Dispatch executor key from a node type (defaults to type). */
  (input: ExecutorInput): Promise<NodeOutput>;
}

export type ExecutorRegistry = Record<string, Executor>;

export type { FlowGraph, ValueMap };
