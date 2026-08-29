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
}

/** What the engine should do to make a node durable/retryable (Workflows step). */
export interface Step {
  <T>(id: string, fn: () => Promise<T>): Promise<T>;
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
  /** Lets an executor invoke another block as a sub-step (agent tools). */
  toolRunner?: ToolRunner;
}

export interface Executor {
  /** Dispatch executor key from a node type (defaults to type). */
  (input: ExecutorInput): Promise<NodeOutput>;
}

export type ExecutorRegistry = Record<string, Executor>;

export type { FlowGraph, ValueMap };
