import {
  parseFlowGraph,
  incomingEdgeIndex,
  outgoingEdgeIndex,
  resolveNodeConfig,
  type ValueMap,
} from "@flenq/shared";
import type { ExecutorRegistry, Journal, NodeResult, RunContext, Step } from "./types";

const DEFAULT_MAX_STEPS = 200;

export interface InterpreterOptions {
  registry: ExecutorRegistry;
  /** Durable step; default = run inline (tests, lightweight local). */
  step?: Step;
  maxSteps?: number;
  signal?: AbortSignal;
  onNode?: (result: NodeResult) => void;
  log?: (msg: string) => void;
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
  private onNode?: (r: NodeResult) => void;
  private log: (msg: string) => void;

  constructor(options: InterpreterOptions) {
    this.registry = options.registry;
    this.step = options.step ?? inlineStep;
    this.maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
    const fallback = new AbortController();
    this.signal = options.signal ?? fallback.signal;
    this.onNode = options.onNode;
    this.log = options.log ?? (() => {});
  }

  /** Runs another block type inline as a tool (used by the agent executor). */
  private async runTool(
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
      step: this.step,
      log: this.log,
      signal: this.signal,
    });
  }

  async run(context: RunContext): Promise<Journal> {
    const graph = parseFlowGraph(context.graph as unknown as Record<string, unknown>);
    const outputs: ValueMap = {};
    const journal: Journal = [];
    const incoming = incomingEdgeIndex(graph);
    const outgoing = outgoingEdgeIndex(graph);

    // Entry nodes = those the trigger reaches, i.e. no incoming edge.
    const queue: string[] = graph.nodes
      .filter((n) => (incoming.get(n.id)?.length ?? 0) === 0)
      .map((n) => n.id);

    const visited = new Set<string>();
    let steps = 0;

    while (queue.length > 0) {
      if (steps >= this.maxSteps) {
        this.log("Step budget exceeded; halting run");
        break;
      }
      if (this.signal.aborted) {
        this.log("Run aborted");
        break;
      }
      const nodeId = queue.shift()!;
      if (visited.has(nodeId)) continue;
      visited.add(nodeId);
      steps += 1;

      const node = graph.nodes.find((n) => n.id === nodeId);
      if (!node) continue;

      const executor = this.registry[node.type];
      if (!executor) {
        const result: NodeResult = { nodeId, success: false, output: {}, error: `No executor for block type "${node.type}"` };
        journal.push(result);
        this.onNode?.(result);
        continue;
      }

      // Merge install-time config, then resolve bindings against prior outputs.
      const merged = { ...(node.config ?? {}), ...(context.instanceConfig?.[node.id] ?? {}) };
      const resolved = resolveNodeConfig(merged, { outputs, globals: context.globals });

      // An agent gets its memory from a wired Memory node (incoming edge on the
      // "memory" input). Resolve that node's session key so agent + memory share
      // the same store; default the key to the run's session id when unset.
      if (node.type === "agent") {
        const memEdge = (incoming.get(node.id) ?? []).find((e) => e.targetHandle === "memory");
        if (memEdge) {
          const memNode = graph.nodes.find((n) => n.id === memEdge.source);
          if (memNode) {
            const memMerged = { ...(memNode.config ?? {}), ...(context.instanceConfig?.[memNode.id] ?? {}) };
            const memResolved = resolveNodeConfig(memMerged, { outputs, globals: context.globals });
            resolved.memoryKey =
              typeof memResolved.sessionKey === "string" && memResolved.sessionKey
                ? memResolved.sessionKey
                : (context.globals?.sessionId as string | undefined) ?? memNode.id;
          }
        }
      }

      const start = Date.now();
      let result: NodeResult;
      try {
        const output = await executor({
          nodeId,
          nodeType: node.type,
          config: resolved,
          outputs,
          step: this.step,
          log: this.log,
          signal: this.signal,
          toolRunner: (blockType, cfg) => this.runTool(blockType, cfg, outputs),
        });
        outputs[nodeId] = output;
        result = { nodeId, success: true, output, durationMs: Date.now() - start };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.log(`Node ${node.type} failed: ${message}`);
        result = { nodeId, success: false, output: {}, error: message, durationMs: Date.now() - start };
      }
      journal.push(result);
      this.onNode?.(result);

      if (!result.success) continue;

      // Route to successors.
      const edges = outgoing.get(nodeId) ?? [];
      const isCondition = typeof result.output.result === "boolean";
      const isSwitch = typeof result.output.match === "string";

      for (const edge of edges) {
        const take = isCondition
          ? takesConditionalHandle(edge.sourceHandle, result)
          : isSwitch
            ? takesNamedHandle(edge.sourceHandle, result)
            : true; // non-conditional nodes fan out to every successor
        if (take) queue.push(edge.target);
      }
    }

    return journal;
  }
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
