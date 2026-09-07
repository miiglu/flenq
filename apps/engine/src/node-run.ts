/**
 * Live runtime context builders — shared by the engine HTTP routes (handlers.ts)
 * and the voice builder DO. `runSingleNode` powers the builder's `test_node`
 * tool (same semantics as POST /test-node); `startTestInstance` starts a fresh
 * test instance for `run_flow` (same create path as POST /instances mode:create).
 *
 * Dynamic imports mirror handlers.ts's pattern: the base handler/DO path stays
 * free of the interpreter + adapter bundle until a node actually runs.
 */
import type { Env } from "./env";
import type { AgentParams } from "./params";

export async function createLiveContext(env: Env, ownerId: string | undefined, signal: AbortSignal) {
  const { buildRegistry, callFlowImpl } = await import("@flenq/engine");
  const { dataAdapter, apiSecretsResolver } = await import("./adapters/data");
  const { apiFlowResolver } = await import("./adapters/flow");
  const { workersAiAdapter, r2MediaResolver } = await import("./adapters/ai");
  const { memoryStore } = await import("./adapters/memory");
  const { codeRunnerAdapter } = await import("./adapters/codeRunner");
  const { apiScriptResolver } = await import("./adapters/script");
  const { storageAdapter } = await import("./adapters/storage");

  const registry = buildRegistry({
    ai: env.AI
      ? workersAiAdapter(env.AI, env.FLENQ_AI_GATEWAY, {
          mediaResolver: env.ROOT_STORAGE ? r2MediaResolver(env.ROOT_STORAGE) : undefined,
        })
      : undefined,
    media: env.ROOT_STORAGE ? storageAdapter(env.ROOT_STORAGE) : undefined,
    data: dataAdapter({
      db: env.DB,
      dataStore: env.DATA_STORE,
      secretsResolver: apiSecretsResolver(env, env.DB, ownerId),
    }),
    memory: memoryStore(env, ownerId),
    search:
      env.SEARCH_API_KEY && env.SEARCH_CX
        ? { managedGoogle: { key: env.SEARCH_API_KEY, cx: env.SEARCH_CX } }
        : undefined,
    codeRunner: codeRunnerAdapter(env.CODE_RUNNER),
    resolveScript: apiScriptResolver(env, ownerId),
  } as never);

  const resolveFlow = apiFlowResolver(env, ownerId);
  const inlineStep: unknown = async (_id: string, fn: () => Promise<unknown>) => fn();
  const callFlow = (req: import("@flenq/engine").CallFlowRequest) =>
    callFlowImpl({ registry, step: inlineStep as never, signal, log: () => {}, resolveFlow }, req, [], 8);

  return { registry, callFlow, inlineStep };
}

export interface SingleNodeRequest {
  type: string;
  config?: Record<string, unknown>;
  nodeId?: string;
  ownerId?: string;
  /** Sample inbound payload for the block to run on (test_node testInput). */
  input?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface SingleNodeResult {
  ok: boolean;
  output?: Record<string, unknown>;
  error?: string;
}

/** Run one node executor directly (builder `test_node` / POST /test-node). */
export async function runSingleNode(env: Env, req: SingleNodeRequest): Promise<SingleNodeResult> {
  const controller = new AbortController();
  const signal = req.signal ?? controller.signal;
  const { registry, callFlow, inlineStep } = await createLiveContext(env, req.ownerId, signal);
  const exec = (registry as Record<string, unknown>)[req.type] as
    | ((i: unknown) => Promise<Record<string, unknown>>)
    | undefined;
  if (!exec) return { ok: false, error: `No executor for ${req.type}` };
  try {
    const output = await exec({
      nodeId: req.nodeId ?? "test",
      nodeType: req.type,
      config: req.config ?? {},
      outputs: {},
      step: inlineStep,
      callFlow,
      globals: req.ownerId ? { ownerId: req.ownerId } : {},
      input: req.input,
      log: () => {},
      signal,
    } as never);
    return { ok: true, output };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface StartTestInstanceRequest {
  agentId: string;
  graph: Record<string, unknown>;
  ownerId?: string;
  initialInput?: Record<string, unknown>;
}

/** Create a fresh test instance (workflow + trigger wiring) for the builder's
 *  `run_flow`. Mirror of POST /instances mode:create — the DO never proxies the
 *  engine's own HTTP routes. */
export async function startTestInstance(env: Env, req: StartTestInstanceRequest): Promise<{ instanceId: string }> {
  const instanceId = crypto.randomUUID();
  const params: AgentParams = {
    agentId: req.agentId,
    instanceId,
    graph: req.graph,
    ...(req.ownerId ? { ownerId: req.ownerId } : {}),
    ...(req.initialInput ? { initialInput: req.initialInput } : {}),
  };
  try {
    await env.AGENT_WORKFLOW.create({ id: instanceId, params });
  } catch (err) {
    // A concurrent create raced us (already_exists) — reuse the surviving id.
    if (!(err instanceof Error && err.message.includes("already_exists"))) throw err;
  }
  if (req.ownerId) {
    const { provisionTriggers } = await import("./triggers");
    await provisionTriggers(
      req.graph,
      env,
      { instanceId, agentId: req.agentId, ownerId: req.ownerId },
      { instanceMode: "test" },
    );
  }
  return { instanceId };
}