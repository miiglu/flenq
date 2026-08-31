/**
 * The installed agent (spec §5.4). One live Workflow instance per installed
 * agent. Each canvas node maps to a durable `step.do`; the instance parks in
 * `step.waitForEvent` and is resumed by the queue consumer via `sendEvent`.
 *
 *   turn 1   run(graph, input=initial) → journal → waitForEvent("flenq_inbound")
 *   resumed  run(graph, input=message) → journal → waitForEvent(...)  …
 */
import { buildRegistry, Interpreter } from "@flenq/engine";
import type { DataAdapter, NodeResult, Step } from "@flenq/engine";
import type { FlowGraph } from "@flenq/shared";
import { WorkflowEntrypoint, type WorkflowStep, type WorkflowEvent, type WorkflowStepEvent } from "cloudflare:workers";
import { workflowsStep } from "./step";
import { workersAiAdapter } from "./adapters/ai";
import { stagehandBrowserAdapter } from "./adapters/browser";
import { storageAdapter } from "./adapters/storage";
import { dataAdapter, apiSecretsResolver } from "./adapters/data";
import { apiFlowResolver } from "./adapters/flow";
import { memoryStore } from "./adapters/memory";
import { chatAdapter } from "./adapters/chat";
import { createEngineDb, type EngineDb } from "./db/client";
import { journals } from "./db/schema";
import type { AgentParams } from "./params";
import type { Env } from "./env";

// Event type that resumes an installed agent. Cloudflare validates waitForEvent
// types against /^[a-zA-Z0-9_][a-zA-Z0-9-_]*$/ (no dots), hence the underscore.
import { INBOUND_EVENT_TYPE } from "./inbound";
export { INBOUND_EVENT_TYPE };
const WAIT_TIMEOUT = "24 hours";

/** Message payload sent by the queue consumer to resume an instance. */
interface InboundResume {
  event_id?: string;
  payload?: Record<string, unknown>;
}

export class AgentWorkflow extends WorkflowEntrypoint<Env, AgentParams> {
  async run(event: WorkflowEvent<AgentParams>, step: WorkflowStep): Promise<void> {
    const { graph, initialInput } = event.payload;

    const registry = buildRegistry({
      ai: workersAiAdapter(this.env.AI, this.env.FLENQ_AI_GATEWAY),
      browser: stagehandBrowserAdapter(this.env, { gatewayId: this.env.FLENQ_AI_GATEWAY, media: storageAdapter(this.env.ROOT_STORAGE) }),
      media: storageAdapter(this.env.ROOT_STORAGE),
      data: this.buildDataAdapter(event.payload.ownerId),
      memory: memoryStore(this.env, event.payload.agentId),
      chat: chatAdapter(this.env),
    });

      const durableStep = workflowsStep(step);
    const db = createEngineDb(this.env.DB);
    const instanceId = event.payload.instanceId;

    let pending: Record<string, unknown> | undefined = initialInput;

    while (true) {
      const resumed = (await (step.do as unknown as (name: string, cb: () => Promise<unknown>) => Promise<unknown>)(
        "collect-inbound",
        async () => {
          const value = pending;
          pending = undefined;
          return value as unknown;
        },
      )) as InboundResume | undefined;

      const input = (resumed?.payload ?? resumed ?? {}) as Record<string, unknown>;
      await step.do("run-turn", async () => {
        await this.runTurn(graph, input, durableStep, registry, db, instanceId, event.payload.ownerId, event.payload.agentId);
      });

      const next = (await step.waitForEvent("wait-for-inbound", {
        type: INBOUND_EVENT_TYPE,
        timeout: WAIT_TIMEOUT,
      })) as WorkflowStepEvent<unknown>;

      pending = (next?.payload ?? {}) as Record<string, unknown>;
    }
  }

  private async runTurn(
    graph: Record<string, unknown>,
    input: Record<string, unknown>,
    step: Step,
    registry: ReturnType<typeof buildRegistry>,
    db: EngineDb,
    instanceId: string,
    ownerId?: string,
    agentId?: string,
  ): Promise<void> {
    const interpreter = new Interpreter({
      registry,
      step,
      resolveFlow: apiFlowResolver(this.env, ownerId),
      onNode: (r) => void this.journal(r, db, instanceId),
    });
    await interpreter.run({
      graph: graph as unknown as FlowGraph,
      input,
      globals: {
        agent_id: this.env.FLENQ_ENV,
        agentId,
        instanceId,
        sessionId: instanceId,
        ts: Date.now(),
      },
    });
  }

  private async journal(result: NodeResult, db: EngineDb, instanceId: string): Promise<void> {
    try {
      await db
        .insert(journals)
        .values({
          instanceId,
          nodeId: result.nodeId,
          success: result.success ? 1 : 0,
          error: result.error ?? null,
          outputJson: JSON.stringify(result.output),
        })
        .run();
    } catch {
      // Journaling must never break the run.
    }
  }

  /**
   * Builds the runtime `DataAdapter` for this run, scoped to the instance owner.
   * The resolver is bound to `ownerId` (sent to the API's internal endpoint for
   * BYOD credential scoping) and `ownerId` is injected into every store/query so
   * platform data isolation is by real owner, not just `sessionId`.
   */
  private buildDataAdapter(ownerId?: string): DataAdapter {
    const base = dataAdapter({
      db: this.env.DB,
      dataStore: this.env.DATA_STORE,
      secretsResolver: apiSecretsResolver(this.env, this.env.DB, ownerId),
    });
    if (!ownerId) return base;
    return {
      store: (p) => base.store({ ...p, ownerId: p.ownerId ?? ownerId }),
      query: (p) => base.query({ ...p, ownerId: p.ownerId ?? ownerId }),
    };
  }
}
