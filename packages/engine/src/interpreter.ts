import {
  parseFlowGraph,
  incomingEdgeIndex,
  outgoingEdgeIndex,
  resolveNodeConfig,
  type FlowEdge,
  type ValueMap,
} from "@flenq/shared";
import type {
  CallFlowContext,
  CallFlowFn,
  CallFlowRequest,
  CallFlowResult,
  ExecutorRegistry,
  Journal,
  NodeAttemptInfo,
  NodeResult,
  NodeStartInfo,
  RunContext,
  Step,
} from "./types";

const DEFAULT_MAX_STEPS = 200;
const DEFAULT_CALLFLOW_DEPTH = 8;

export interface InterpreterOptions {
  registry: ExecutorRegistry;
  /** Durable step; default = run inline (tests, lightweight local). */
  step?: Step;
  maxSteps?: number;
  signal?: AbortSignal;
  /** Cooperative cancellation (spec §8): resolved between iterations/operations. */
  cancelCheck?: () => Promise<boolean>;
  onNode?: (result: NodeResult) => void;
  /** Fired just before a node starts (live execution tracing). */
  onNodeStart?: (info: NodeStartInfo) => void;
  /** Fired for each failed attempt that will be retried (attempts are journaled
   *  by the host so retry behavior shows up in run timelines). */
  onNodeAttempt?: (info: NodeAttemptInfo) => void;
  /** 0-based turn counter (0 = initial run, 1..n = event resumes). */
  turn?: number;
  log?: (msg: string) => void;
  /** Resolves a saved sub-flow by id for `callFlow`. */
  resolveFlow?: (id: string) => Promise<import("@flenq/shared").FlowGraph | null> | import("@flenq/shared").FlowGraph | null;
  /** Resolves a saved custom-script by id for `run_code` (`scriptId`). */
  resolveScript?: import("./types").ScriptResolver;
  /** Vault secrets resolved for this run (name → value). */
  secrets?: Record<string, unknown>;
  /** Ancestor sub-flow ids currently on the call stack (cycle detection). */
  callStack?: string[];
  /** Remaining nesting depth for `callFlow` (decremented per nested call). */
  depth?: number;
  /** Live event sink for streaming deliverables passed down to executors. */
  emit?: (evt: { type: string; [k: string]: unknown }) => void;
}

/** Default step surface: run inline (used in tests and lightweight local runs). */
function inlineStep<T>(_id: string, fn: () => Promise<T>): Promise<T> {
  return fn();
}

/**
 * Interpret a flow graph (spec §6). Entry points are nodes with no incoming
 * edge. The walk follows each node's produced output handle — condition nodes
 * pick the `true`/`false` edge; all other nodes fan out to every successor.
 * Runs until no reachable successor remains or the step budget is exhausted.
 * Returns the run journal (each node's result, in execution order).
 */
export class Interpreter {
  private registry: ExecutorRegistry;
  private step: Step;
  private maxSteps: number;
  private signal: AbortSignal;
  private cancelCheck?: () => Promise<boolean>;
  private onNode?: (r: NodeResult) => void;
  private onNodeStart?: (info: NodeStartInfo) => void;
  private onNodeAttempt?: (info: NodeAttemptInfo) => void;
  private turn: number;
  private log: (msg: string) => void;
  private resolveFlow?: (id: string) => Promise<import("@flenq/shared").FlowGraph | null> | import("@flenq/shared").FlowGraph | null;
  private resolveScript?: import("./types").ScriptResolver;
  private secrets: Record<string, unknown>;
  private callStack: string[];
  private depth: number;
  private emit?: (evt: { type: string; [k: string]: unknown }) => void;

  constructor(options: InterpreterOptions) {
    this.registry = options.registry;
    this.step = options.step ?? inlineStep;
    this.maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
    const fallback = new AbortController();
    this.signal = options.signal ?? fallback.signal;
    this.cancelCheck = options.cancelCheck;
    this.onNode = options.onNode;
    this.onNodeStart = options.onNodeStart;
    this.onNodeAttempt = options.onNodeAttempt;
    this.turn = options.turn ?? 0;
    this.log = options.log ?? (() => {});
    this.resolveFlow = options.resolveFlow;
    this.resolveScript = options.resolveScript;
    this.secrets = options.secrets ?? {};
    this.callStack = options.callStack ?? [];
    this.depth = options.depth ?? DEFAULT_CALLFLOW_DEPTH;
    this.emit = options.emit;
  }

  /** Runs another block type inline as a tool (used by the agent executor). */
  private async runTool(
    step: Step,
    blockType: string,
    config: Record<string, unknown>,
    outputs: ValueMap,
  ): Promise<Record<string, unknown>> {
    const executor = this.registry[blockType];
    if (!executor) return { error: `unknown tool "${blockType}"` };
    return executor({
      nodeId: `tool:${blockType}`,
      nodeType: blockType,
      config,
      outputs,
      step,
      log: this.log,
      signal: this.signal,
      cancelCheck: this.cancelCheck,
      emit: this.emit,
    });
  }

  async run(context: RunContext): Promise<Journal> {
    const graph = parseFlowGraph(context.graph as unknown as Record<string, unknown>);
    const outputs: ValueMap = {};
    const journal: Journal = [];
    const incoming = incomingEdgeIndex(graph);
    const outgoing = outgoingEdgeIndex(graph);

    const secrets = { ...this.secrets, ...(context.secrets ?? {}) };
    // Build the `callFlow` primitive so executors (custom block + agent callable)
    // can run saved/inline sub-flows in an isolated, cycle/depth-guarded scope.
    // The step is bound per executing node so a sub-flow spawned inside a node's
    // own step stays nested/inline while parallel sibling nodes stay independent.
    const buildCallFlow = (step: Step): CallFlowFn => (req) =>
      callFlowImpl(
        {
          registry: this.registry,
          step,
          signal: this.signal,
          log: this.log,
          globals: context.globals,
          secrets,
          resolveFlow: this.resolveFlow,
          resolveScript: this.resolveScript,
          emit: this.emit,
          cancelCheck: this.cancelCheck,
        },
        req,
        this.callStack,
        this.depth,
      );

    // Entry nodes = those the trigger reaches, i.e. no incoming edge.
    const queue: Array<{ nodeId: string; fromEdge?: string }> = graph.nodes
      .filter((n) => (incoming.get(n.id)?.length ?? 0) === 0)
      .map((n) => ({ nodeId: n.id }));

    const visited = new Set<string>();
    let steps = 0;

    // Execute a single node (durable step + retry + journal) and return its
    // routed, unvisited successors so the caller can schedule or parallelize
    // them. Everything that touches shared run state (outputs, journal, the
    // visited set, the step budget) lives here so a node can be launched
    // concurrently with its siblings.
    const executeNode = async (
      nodeId: string,
      fromEdge?: string,
    ): Promise<Array<{ nodeId: string; fromEdge?: string }>> => {
      if (visited.has(nodeId)) return [];
      if (steps >= this.maxSteps) {
        this.log("Step budget exceeded; halting run");
        return [];
      }
      if (this.signal.aborted) {
        this.log("Run aborted");
        return [];
      }
      visited.add(nodeId);
      steps += 1;

      const node = graph.nodes.find((n) => n.id === nodeId);
      if (!node) return [];

      const nodeType = node.type;
      this.onNodeStart?.({ nodeId, nodeType, fromEdge, turn: this.turn });

      const executor = this.registry[nodeType];
      if (!executor) {
        const result: NodeResult = { nodeId, success: false, output: {}, error: `No executor for block type "${nodeType}"`, fromEdge, turn: this.turn };
        journal.push(result);
        this.onNode?.(result);
        return [];
      }

      // Per-node guarded step: nested `input.step` calls made from inside this
      // node's own executor (agent tools, callFlow sub-flows, custom blocks)
      // run inline rather than parking a step inside a step — Workflows forbids
      // nesting and the durability for that work lives in this node's step. Each
      // node gets its own guard so parallel fan-out siblings each emit a REAL
      // `step.do` instead of being inlined behind one another's flag.
      const nodeStep = guardedStep(this.step);
      const callFlow = buildCallFlow(nodeStep);

      // Merge install-time config, then resolve bindings against prior outputs.
      const merged = { ...(node.config ?? {}), ...(context.instanceConfig?.[node.id] ?? {}) };
      const resolved = resolveNodeConfig(merged, { outputs, globals: context.globals, secrets });
      // run_code resolves its own bindings inside the executor with JS-literal
      // interpolation (strings get quoted, objects/arrays via JSON). Skipping
      // that field here keeps inline and saved-script bodies consistent.
      if (node.type === "run_code") resolved.code = merged.code as string | undefined;

      // An agent gets its memory from a wired Memory node (incoming edge on the
      // "memory" input). Resolve that node's session key so agent + memory share
      // the same store; default the key to the run's session id when unset.
      if (node.type === "agent") {
        const memEdge = (incoming.get(node.id) ?? []).find((e) => e.targetHandle === "memory");
        if (memEdge) {
          const memNode = graph.nodes.find((n) => n.id === memEdge.source);
          if (memNode) {
            const memMerged = { ...(memNode.config ?? {}), ...(context.instanceConfig?.[memNode.id] ?? {}) };
            const memResolved = resolveNodeConfig(memMerged, { outputs, globals: context.globals, secrets });
            resolved.memoryKey =
              typeof memResolved.sessionKey === "string" && memResolved.sessionKey
                ? memResolved.sessionKey
                : (context.globals?.sessionId as string | undefined) ?? memNode.id;
          }
        }
      }

      const retryCount = Math.max(0, Math.min(5, Number((resolved as Record<string, unknown>).retryCount ?? 0) || 0));
      const retryBackoff = (resolved as Record<string, unknown>).retryBackoff === "exponential" ? "exponential" : "fixed";
      const start = Date.now();
      let result: NodeResult | null = null;
      for (let attempt = 0; attempt <= retryCount; attempt++) {
        try {
          const output = await executor({
            nodeId,
            nodeType,
            config: resolved,
            outputs,
            step: nodeStep,
            log: this.log,
            signal: this.signal,
            cancelCheck: this.cancelCheck,
            toolRunner: (blockType, cfg) => this.runTool(nodeStep, blockType, cfg, outputs),
            callFlow,
            resolveScript: this.resolveScript,
            globals: context.globals,
            secrets: this.secrets,
            input: context.input,
            emit: this.emit,
          });
          outputs[nodeId] = output;
          result = { nodeId, success: true, output, durationMs: Date.now() - start, fromEdge, turn: this.turn };
          break;
        } catch (err) {
          if (attempt < retryCount) {
            const message = err instanceof Error ? err.message : String(err);
            const delayMs = retryBackoff === "exponential" ? 1000 * Math.pow(2, attempt) : 1000;
            this.log(`Node ${node.type} attempt ${attempt + 1}/${retryCount + 1} failed, retrying in ${delayMs}ms: ${message}`);
            this.onNodeAttempt?.({ nodeId, nodeType, attempt, maxAttempts: retryCount + 1, error: message, fromEdge, turn: this.turn });
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          const message = err instanceof Error ? err.message : String(err);
          this.log(`Node ${node.type} failed after ${retryCount + 1} attempts: ${message}`);
          result = { nodeId, success: false, output: {}, error: message, durationMs: Date.now() - start, fromEdge, turn: this.turn };
        }
      }
      // result is always set after loop
      result = result!;
      journal.push(result);
      this.onNode?.(result);

      if (!result.success) return [];

      // Route to successors.
      const edges = outgoing.get(nodeId) ?? [];
      const isCondition = typeof result.output.result === "boolean";
      const isSwitch = typeof result.output.match === "string";
      const children: Array<{ nodeId: string; fromEdge?: string }> = [];
      for (const edge of edges) {
        const take = isCondition
          ? takesConditionalHandle(edge.sourceHandle, result)
          : isSwitch
            ? takesNamedHandle(edge.sourceHandle, result)
            : true; // non-conditional nodes fan out to every successor
        if (take) children.push({ nodeId: edge.target, fromEdge: edge.id });
      }
      return children;
    };

    while (queue.length > 0) {
      const item = queue.shift()!;
      const children = await executeNode(item.nodeId, item.fromEdge);

      // Parallel fan-out: when a node produced several successors that have NO
      // dependency on each other, run them concurrently (Cloudflare Workflows
      // coexists the steps via the concurrent step.do calls). Each branch's own
      // successors still go back on the queue, so BFS continues sequentially.
      // Diamond shapes (one group member reachable from another) are detected
      // and fall back to sequential scheduling to avoid reading a sibling's
      // output before it is written.
      if (children.length >= 2 && !interdependentChildren(children, outgoing)) {
        await Promise.all(
          children.map(async (c) => {
            const sub = await executeNode(c.nodeId, c.fromEdge);
            for (const s of sub) queue.push(s);
          }),
        );
      } else {
        for (const c of children) queue.push(c);
      }
    }

    return journal;
  }
}

/**
 * Wraps a durable `Step` so that a single node execution owns its own "am I
 * inside my step's callback right now?" flag. Nested calls on the same wrapper
 * (agent tools, callFlow sub-flows, custom blocks) run inline — they already
 * live inside the node's own durable step, and Workflows forbids parking one
 * step inside another. Distinct wrappers (one per node) keep parallel fan-out
 * siblings independent, so each of them emits a real top-level `step.do`.
 */
export function guardedStep(base: Step): Step {
  let inside = false;
  return <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    if (inside) return fn();
    inside = true;
    try {
      return base(id, () => fn()) as Promise<T>;
    } finally {
      inside = false;
    }
  };
}

/**
 * Whether any node in a fan-out group is reachable from another member of the
 * same group (a diamond, e.g. A→B→C and A→C where the parent fanned out to
 * both B and C). True means the group must NOT run concurrently: C could read
 * B's output before B has written it.
 */
function interdependentChildren<T extends { nodeId: string }>(children: T[], outgoing: Map<string, FlowEdge[]>): boolean {
  for (const a of children) {
    for (const b of children) {
      if (a.nodeId === b.nodeId) continue;
      if (reaches(a.nodeId, b.nodeId, outgoing)) return true;
    }
  }
  return false;
}

/** BFS reachability over outgoing edges (DAG, so no revisit guards beyond seen). */
function reaches(src: string, target: string, outgoing: Map<string, FlowEdge[]>): boolean {
  const stack = [src];
  const seen = new Set<string>([src]);
  while (stack.length > 0) {
    const n = stack.pop()!;
    for (const e of outgoing.get(n) ?? []) {
      if (e.target === target) return true;
      if (!seen.has(e.target)) {
        seen.add(e.target);
        stack.push(e.target);
      }
    }
  }
  return false;
}

function takesConditionalHandle(sourceHandle: string | undefined, result: NodeResult): boolean {
  const value = result.output.result as boolean | undefined;
  // Only follow the edge matching the produced boolean.
  if (value === true) return sourceHandle === "true";
  if (value === false) return sourceHandle === "false";
  // Non-boolean result: don't traverse conditional outputs.
  return false;
}

/** Switch node: follow the edge whose handle equals the matched case name. */
function takesNamedHandle(sourceHandle: string | undefined, result: NodeResult): boolean {
  const match = result.output.match as string | undefined;
  if (!match) return false;
  return sourceHandle === match;
}

/**
 * Runs a sub-flow in an isolated scope — the shared primitive behind the custom
 * block (wired node, run by the interpreter) and the callable function (agent
 * tool, model-called by name). They are separate surfaces; this is the single
 * execution mechanism they both delegate to.
 *
 * Safety: `depth` caps nesting (a sub-flow calling a sub-flow too deep throws);
 * `callStack` detects direct/indirect cycles (a sub-flow invoking itself in its
 * own ancestry throws). Inputs are surfaced to the sub-flow via `globals._input`
 * (bindings read globals), and only the requested `outputNodes` are returned.
 */
export async function callFlowImpl(
  ctx: CallFlowContext,
  req: CallFlowRequest,
  stack: string[],
  depth: number,
): Promise<CallFlowResult> {
  if (depth <= 0) throw new Error("callFlow: max nesting depth exceeded");
  const id = req.id;
  if (id) {
    if (stack.includes(id)) throw new Error(`callFlow: cycle detected for sub-flow "${id}"`);
    stack = [...stack, id];
  }
  const childDepth = depth - 1;

  const flow = req.flow ?? (id && ctx.resolveFlow ? await ctx.resolveFlow(id) : undefined);
  if (!flow) throw new Error(`callFlow: no flow resolved for ${id ?? "(inline)"}`);

  // Inputs are surfaced to the sub-flow via `globals._input` (bindings read globals).
  const globals: Record<string, unknown> = {
    ...ctx.globals,
    ...(req.inputs !== undefined ? { _input: req.inputs } : {}),
  };

  const interpreter = new Interpreter({
    registry: ctx.registry,
    step: ctx.step,
    signal: ctx.signal,
    cancelCheck: ctx.cancelCheck,
    log: ctx.log,
    maxSteps: req.maxNodes ?? DEFAULT_MAX_STEPS,
    resolveFlow: ctx.resolveFlow,
    resolveScript: ctx.resolveScript,
    secrets: ctx.secrets,
    callStack: stack,
    depth: childDepth,
    emit: ctx.emit,
  });

  const journal = await interpreter.run({ graph: flow, globals, secrets: ctx.secrets });
  const all: Record<string, unknown> = {};
  for (const r of journal) if (r.success) all[r.nodeId] = r.output;

  const outputs: Record<string, unknown> = {};
  for (const k of req.outputNodes ?? []) if (k in all) outputs[k] = all[k];

  return { outputs, all, journal };
}
