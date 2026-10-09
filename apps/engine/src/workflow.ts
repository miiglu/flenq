/**
 * The installed agent (spec §5.4). One live Workflow instance per installed
 * agent. Each canvas node maps to a durable `step.do`; the instance parks in
 * `step.waitForEvent` and is resumed by the queue consumer via `sendEvent`.
 *
 *   turn 1   run(graph, input=initial) → journal → waitForEvent("flenq_inbound")
 *   resumed  run(graph, input=message) → journal → waitForEvent(...)  …
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { buildRegistry, Interpreter } from "@flenq/engine";
import type { DataAdapter, NodeResult, Step } from "@flenq/engine";
import { fireAlert } from "@flenq/observability";
import type { FlowGraph } from "@flenq/shared";
import { WorkflowEntrypoint, type WorkflowStep, type WorkflowEvent, type WorkflowStepEvent, type WorkflowSleepDuration } from "cloudflare:workers";
import { workflowsStep } from "./step";
import { workersAiAdapter, r2MediaResolver } from "./adapters/ai";
import { stagehandBrowserAdapter } from "./adapters/browser";
import { storageAdapter } from "./adapters/storage";
import { dataAdapter, apiSecretsResolver } from "./adapters/data";
import { apiAgentGraphResolver, apiFlowResolver } from "./adapters/flow";
import { apiScriptResolver } from "./adapters/script";
import { fetchSecrets } from "./adapters/secrets";
import { memoryStore } from "./adapters/memory";
import { searchAdapter } from "./adapters/search";
import { chatAdapter } from "./adapters/chat";
import { codeRunnerAdapter } from "./adapters/codeRunner";
import { collectSecretNames, eventPassesDataChangeGate, eventPassesListenGate, waitListenHold } from "@flenq/shared";
import { createEngineDb, type EngineDb } from "./db/client";
import { journals } from "./db/schema";
import { recordRun } from "./runs";
import type { AgentParams } from "./params";
import type { Env } from "./env";

// Event type that resumes an installed agent. Cloudflare validates waitForEvent
// types against /^[a-zA-Z0-9_][a-zA-Z0-9-_]*$/ (no dots), hence the underscore.
import { INBOUND_EVENT_TYPE } from "./inbound";
export { INBOUND_EVENT_TYPE };

const DEFAULT_PARK_TIMEOUT = "24 hours";

/**
 * Resolve whether live streaming is enabled for a flow by scanning its
 * `chat_output` nodes' `stream` config (defaults to true when unset, matching
 * the catalog default). Used to gate the agent's progressive status/stream emits.
 */
function flowStreamingEnabled(graph: Record<string, unknown>): boolean {
  const nodes = (graph as { nodes?: Array<Record<string, unknown>> })?.nodes ?? [];
  for (const n of nodes) {
    if (n?.type !== "chat_output") continue;
    const cfg = (n.config as Record<string, unknown> | undefined) ?? {};
    const s = cfg.stream;
    if (typeof s === "boolean") return s;
  }
  return true;
}

/**
 * Resume payload. Two producers send it, with different shapes that `run()`
 * must tell apart:
 *
 *  1. `/instances` deploy/resume delivery: `{ event_id, channel: "resume",
 *     payload: <initialInput>, timestamp }` — the actual run input lives under
 *     `payload`.
 *  2. The inbound queue consumer: the FULL event envelope it built from an
 *     InboundEvent, e.g. `{ event_id, type, channel, message, payload,
 *     connectionId, timestamp }` — here `payload` is the connector's *inner*
 *     callback/webhook payload, and the whole envelope IS the run input.
 */
interface InboundResume {
  event_id?: string;
  channel?: string;
  type?: string;
  message?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  connectionId?: string;
  timestamp?: string;
}

/**
 * Resolve the run input for a turn from the resume envelope parked by
 * `collect-inbound`. Two producers send different shapes (see InboundResume):
 * a deploy `/instances` delivery wraps the actual input under `payload` with
 * `channel: "resume"`, while the queue consumer delivers the FULL event
 * envelope directly — where `payload` is only the connector's inner
 * callback/webhook payload. Unwrapping `.payload` blindly flattens
 * `callback_query` events into `{callbackQueryId, data, messageRef, userId}`,
 * which drops `type`, `channel`, `message`, and `connectionId` from every
 * downstream node and template. Detect the wrapper explicitly instead.
 */
export function resolveRunInput(resumed: InboundResume | undefined): Record<string, unknown> {
  if (!resumed) return {};
  return resumed.channel === "resume" ? (resumed.payload ?? {}) : (resumed as unknown as Record<string, unknown>);
}

export class AgentWorkflow extends WorkflowEntrypoint<Env, AgentParams> {
  async run(event: WorkflowEvent<AgentParams>, step: WorkflowStep): Promise<void> {
    const { graph: stampedGraph, initialInput } = event.payload;

    const registry = buildRegistry({
      ai: workersAiAdapter(this.env.AI, this.env.FLENQ_AI_GATEWAY, { mediaResolver: this.env.ROOT_STORAGE ? r2MediaResolver(this.env.ROOT_STORAGE) : undefined }),
      browser: stagehandBrowserAdapter(this.env, { gatewayId: this.env.FLENQ_AI_GATEWAY, media: storageAdapter(this.env.ROOT_STORAGE) }),
      media: storageAdapter(this.env.ROOT_STORAGE),
      data: this.buildDataAdapter(event.payload.ownerId),
      memory: memoryStore(this.env, event.payload.agentId),
      chat: chatAdapter(this.env),
      search: searchAdapter(this.env),
      codeRunner: codeRunnerAdapter(this.env.CODE_RUNNER),
      resolveScript: apiScriptResolver(this.env, event.payload.ownerId),
    });

      const durableStep = workflowsStep(step);
    const db = createEngineDb(this.env.DB);
    const instanceId = event.payload.instanceId;

    // Park duration: per-instance `parkTimeout` wins, then the engine binding,
    // then "24 hours". A Wait / Listen block's `hold` override wins over all of
    // these (computed each turn below). The timeout only controls the re-park
    // cadence, not the liveness policy — deployed instances loop and re-park
    // forever, so the flow still answers every inbound regardless of this value.
    let parkTimeout = (event.payload.parkTimeout ?? this.env.PARK_TIMEOUT ?? DEFAULT_PARK_TIMEOUT) as WorkflowSleepDuration;

    // Edit-flow propagation (deploy): re-read the agent's CURRENT canvas from
    // the API before every turn so edits saved in the editor reach live (parked)
    // instances immediately — not just on the next deploy/revive. Falls back to
    // the provisioning snapshot when the API is unavailable or the agent is gone.
    const resolveAgentGraph = apiAgentGraphResolver(this.env, event.payload.ownerId);
    const currentGraph = async (): Promise<Record<string, unknown>> => {
      if (!event.payload.agentId) return stampedGraph as Record<string, unknown>;
      try {
        const live = await resolveAgentGraph(event.payload.agentId, event.payload.ownerId);
        return (live as unknown as Record<string, unknown>) ?? (stampedGraph as Record<string, unknown>);
      } catch (err) {
        console.error(`[workflow] live graph resolve failed agent=${event.payload.agentId}`, err);
        return stampedGraph as Record<string, unknown>;
      }
    };

    let pending: Record<string, unknown> | undefined = initialInput;
    let turn = 0;
    let first = true;

    // Liveness policy. Editor canvas runs (`instanceMode: "test"`) are one-shot:
    // the instance completes after its single turn, never parks (no leaks from
    // the builder's Run button). EVERYTHING deployed (`deploy`) parks: the graph
    // runs once per inbound — chat message or webhook/trigger — then the instance
    // re-parks at the tail listener instead of completing. Parking is what makes
    // a deployed flow stay alive forever (fast sendEvent resume, no 24h expiry,
    // and no unreachable-terminal state, since Cloudflare never lets us re-use a
    // completed instance id). Idle parked instances are free (waiting state).
    const oneShot = event.payload.instanceMode === "test";

    while (true) {
      const resumed = (await (step.do as unknown as (name: string, cb: () => Promise<unknown>) => Promise<unknown>)(
        "collect-inbound",
        async () => {
          const value = pending;
          pending = undefined;
          return value as unknown;
        },
      )) as InboundResume | undefined;

      // Run the graph for the initial deploy turn and for every resumed inbound
      // that passes the listen gate. Idle re-parks (timeout) skip the turn.
      const input = resolveRunInput(resumed);
      if (first || resumed) {
        const graph = await currentGraph();
        // The Wait / Listen block's `hold` overrides the internal park timeout
        // (per-instance parkTimeout → engine binding → "24 hours").
        const hold = waitListenHold(graph);
        if (hold) parkTimeout = hold as WorkflowSleepDuration;

        if (first) {
          // The initial deploy turn always runs — its input is the deploy
          // config, not a real inbound event, so no listener gate applies.
          await this.runTurn(graph, input, durableStep, registry, db, instanceId, event.payload.ownerId, event.payload.agentId, turn);
          turn += 1;
          first = false;
        } else {
          // Listen gate (spec §5): when the graph has Wait / Listen blocks, a
          // deployed flow is only woken when the inbound matches at least one
          // block's filter (Listen for / Channel / When). Non-matching events
          // are dropped here — the flow re-parks and keeps waiting.
          const gate = eventPassesListenGate(graph, input);
          // Data-change kind gate: Webhook pushes can't be changeType-filtered
          // at ingest, so a trigger_data_change block's "Row change" selector
          // is enforced here too (Platform/Poll already filter upstream).
          const changeGate = eventPassesDataChangeGate(graph, input);
          if (gate.passes && changeGate.passes) {
            await this.runTurn(graph, input, durableStep, registry, db, instanceId, event.payload.ownerId, event.payload.agentId, turn);
            turn += 1;
          } else {
            console.log(
              `[workflow] listen gate idle instance=${instanceId} listeners=${gate.listeners} type=${String(input.type)} channel=${String(input.channel)} changeTriggers=${changeGate.triggers}`,
            );
          }
        }
      }

      // One-shot test runs finish; deployed flows park and stay alive.
      if (oneShot) {
        return;
      }

      let next: WorkflowStepEvent<unknown> | undefined;
      try {
        next = (await step.waitForEvent("wait-for-inbound", {
          type: INBOUND_EVENT_TYPE,
          timeout: parkTimeout,
        })) as WorkflowStepEvent<unknown>;
      } catch (err) {
        // Idle timer elapsed (waitForEvent throws on timeout) — this is NOT an
        // error: loop back and re-park so a deployed flow never dies from idleness.
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("timeout") || msg.includes("Timed out")) continue;
        throw err;
      }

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
    turn = 0,
  ): Promise<void> {
    const fg = graph as unknown as FlowGraph;
    const secretNames = collectSecretNames(fg as never);
    const secrets = await fetchSecrets(this.env, ownerId, secretNames);
    const chat = chatAdapter(this.env);
    // Send→Stop (spec §8): the chat client's Stop sends a cancel control frame
    // to the ChatSession DO, which flags `cancel_requested`. The agent executor
    // polls this between ReAct iterations and stops cooperatively, keeping the
    // partial streamed text and flagging the reply `stoppedByUser`. Only wired
    // for web-chat runs (the DO binding exists and the emit sink is live).
    const chatSession = this.env.CHAT_SESSION;
    const cancelCheck =
      chat.sendEvent && chatSession
        ? async () => {
            try {
              return await chatSession.get(chatSession.idFromName(instanceId)).cancelRequested();
            } catch (err) {
              console.error(`[workflow] cancelRequested poll failed instance=${instanceId}`, err);
              return false;
            }
          }
        : undefined;
    // Retried attempts this run (sum across nodes) — stamped onto the runs spine.
    // Single retry system: the durable step (Cloudflare step.do) executes the
    // block's policy, and this wrapper journals each REAL attempt from inside
    // the step callback — using CF's own ctx.attempt — before rethrowing.
    // Nested (guarded/inline) step calls never reach it, so each attempt of
    // each top-level node journales exactly once.
    const countedStep: Step = (id, fn, opts) =>
      step(
        id,
        async (ctx) => {
          try {
            return await fn(ctx);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            const attempt = ctx?.attempt ?? 1;
            const retryLimit = opts?.retries?.limit ?? ctx?.retryLimit ?? 0;
            await this.journalStepAttempt(db, instanceId, turn, opts?.nodeId ?? id, attempt, retryLimit, message);
            throw err;
          }
        },
        opts,
      );
    const interpreter = new Interpreter({
      registry,
      step: countedStep,
      resolveFlow: apiFlowResolver(this.env, ownerId),
      resolveScript: apiScriptResolver(this.env, ownerId),
      secrets,
      turn,
      cancelCheck,
      log: (msg) => console.log(`[interpret] ${msg}`),
      onNodeStart: (info) => void this.journalStart(info, db, instanceId, turn),
      onNode: (r) => void this.journal(r, db, instanceId),
      // Live streaming sink: progressive events (thinking status, stream deltas)
      // are pushed to the ChatSession DO for broadcast to the connected client.
      emit: chat.sendEvent
        ? (evt) => {
            void chat.sendEvent?.({ sessionId: instanceId, ...evt }).catch((err) => {
              console.error(`[workflow] emit failed instance=${instanceId}`, err);
            });
          }
        : undefined,
    });
    console.log(`[workflow] runTurn turn=${turn} instance=${instanceId} inputKeys=${Object.keys(input).join(",")}`);
    await this.journalLifecycle(db, instanceId, turn, "run.started");
    const runStartedAt = Date.now();
    // Channel-scoped session routing: exterior connectors stamp the inbound
    // event's `message.session_id` with the address the reply must target
    // (`tg:<chat.id>` for telegram). Web-chat inbound messages carry
    // `session_id == instanceId`, so this is a no-op there — but connector
    // channels must address the *chat*, not the instance, or the reply drops
    // in the connector's session-id gate.
    const inboundMessage = input?.message as { session_id?: unknown } | undefined;
    const turnSessionId =
      typeof inboundMessage?.session_id === "string" && inboundMessage.session_id
        ? inboundMessage.session_id
        : instanceId;
    try {
      const journal = await interpreter.run({
        graph: fg,
        input,
        globals: {
          agent_id: this.env.FLENQ_ENV,
          agentId,
          instanceId,
          sessionId: turnSessionId,
          // Channel connection that owns this turn — set by the connector on the
          // inbound event (`telegramUpdateToInbound` → InboundEvent.connectionId)
          // so a generic chat_output can address its reply on the same bot that
          // received the message. Pinned per-node config still wins (executor
          // prefers config.connectionId).
          ...((input as { connectionId?: unknown }).connectionId
            ? { connectionId: (input as { connectionId?: unknown }).connectionId }
            : {}),
          ts: Date.now(),
          // Streaming toggle from the flow's chat_output "Stream response" config
          // (default true). The agent executor reads this to decide whether to emit
          // live status/stream deltas or deliver the full reply at once.
          streaming: flowStreamingEnabled(graph),
        },
        secrets,
      });
      const failed = journal.find((r) => !r.success);
      if (failed) {
        const error = failed.error ?? `Node ${failed.nodeId} failed`;
        // The REAL retry count: journal attempt rows stamped with CF's ctx.attempt.
        const retries = await this.countStepRetries(db, instanceId, turn);
        await this.journalLifecycle(db, instanceId, turn, "run.finished", {
          ok: false,
          error,
          failedNodeId: failed.nodeId,
          failedCount: journal.filter((r) => !r.success).length,
          retries,
        });
        recordRun(db, {
          instanceId,
          agentId,
          ownerId,
          status: "error",
          error,
          failedNode: failed.nodeId,
          retries,
          turn,
          durationMs: Date.now() - runStartedAt,
          startedAt: new Date(runStartedAt).toISOString(),
        });
        // Platform alert (fire-and-forget, throttled, never throws) — docs/observability-v1.md.
        fireAlert(this.env, { kind: "run", source: "engine", error, instanceId, agentId, ownerId, turn, node: failed.nodeId });
      } else {
        const retries = await this.countStepRetries(db, instanceId, turn);
        await this.journalLifecycle(db, instanceId, turn, "run.finished", { ok: true, retries });
        recordRun(db, {
          instanceId,
          agentId,
          ownerId,
          status: "success",
          retries,
          turn,
          durationMs: Date.now() - runStartedAt,
          startedAt: new Date(runStartedAt).toISOString(),
        });
      }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const retries = await this.countStepRetries(db, instanceId, turn);
      await this.journalLifecycle(db, instanceId, turn, "run.finished", { ok: false, error, retries });
      recordRun(db, {
        instanceId,
        agentId,
        ownerId,
        status: "error",
        error,
        retries,
        turn,
        durationMs: Date.now() - runStartedAt,
        startedAt: new Date(runStartedAt).toISOString(),
      });
      fireAlert(this.env, { kind: "run", source: "engine", error, instanceId, agentId, ownerId, turn });
      throw err;
    } finally {
      // The turn is over (stopped or completed) — the cancel flag has served its
      // purpose. Clearing it here means any of the agent's polls that saw it are
      // done, and a fresh turn starts clean (ingest also clears it).
      if (cancelCheck && chatSession) {
        await chatSession
          .get(chatSession.idFromName(instanceId))
          .clearCancelRequested()
          .catch(() => {});
      }
    }
  }

  /** Journal a node-start (running) row so the UI can show live pulses. */
  private async journalStart(
    info: { nodeId: string; fromEdge?: string },
    db: EngineDb,
    instanceId: string,
    turn: number,
  ): Promise<void> {
    try {
      await db
        .insert(journals)
        .values({
          instanceId,
          nodeId: info.nodeId,
          success: 0,
          status: "running",
          fromEdge: info.fromEdge ?? null,
          turn,
          outputJson: "{}",
          startedAt: new Date().toISOString(),
        })
        .run();
    } catch {
      // Journaling must never break the run.
    }
  }

  /** One row per failed step attempt, written from inside the step callback
   *  (before the error is rethrown) so the timeline shows retries live and the
   *  rows persist across CF step retries. `retrying: attempt <= limit` marks
   *  the attempts the durable layer WILL retry — exactly Cloudflare's counter.
   *  Never throws (same discipline as journal()). */
  private async journalStepAttempt(
    db: EngineDb,
    instanceId: string,
    turn: number,
    nodeId: string,
    attempt: number,
    retryLimit: number,
    error: string,
  ): Promise<void> {
    try {
      await db
        .insert(journals)
        .values({
          instanceId,
          nodeId,
          success: 0,
          status: "error",
          error: `Attempt ${attempt}/${retryLimit + 1} failed: ${error}`,
          outputJson: JSON.stringify({ attempt, maxAttempts: retryLimit + 1, retrying: attempt <= retryLimit }),
          fromEdge: null,
          turn,
        })
        .run();
    } catch {
      // Journaling must never break the run.
    }
  }

  /** The real retry count for a turn: how many step attempts CF re-ran
   *  (rows stamped `retrying: true`). Read at run.finished and stamped onto
   *  the runs spine — one source of truth, matching the CF dashboard. */
  private async countStepRetries(db: EngineDb, instanceId: string, turn: number): Promise<number> {
    try {
      const rows = await db
        .select({ n: sql<number>`count(*)` })
        .from(journals)
        .where(
          and(
            eq(journals.instanceId, instanceId),
            eq(journals.turn, turn),
            sql`${journals.outputJson} LIKE '%"retrying":true%'`,
          ),
        );
      return Number(rows[0]?.n ?? 0);
    } catch {
      return 0;
    }
  }

  /** Journal run lifecycle rows (run.started / run.finished) as pseudo-nodes. */
  private async journalLifecycle(
    db: EngineDb,
    instanceId: string,
    turn: number,
    phase: "run.started" | "run.finished",
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      await db
        .insert(journals)
        .values({
          instanceId,
          nodeId: phase,
          success: phase === "run.finished" && extra.ok === false ? 0 : 1,
          status: phase === "run.started" ? "running" : "success",
          turn,
          outputJson: JSON.stringify(extra),
        })
        .run();
    } catch {
      // Journaling must never break the run.
    }
  }

  private async journal(result: NodeResult, db: EngineDb, instanceId: string): Promise<void> {
    try {
      // Failed rows always carry an error string — the same fallback the
      // run-level banner/alert use, so every surface shows one message.
      const error = result.success ? (result.error ?? null) : result.error || `Node ${result.nodeId} failed`;
      // Insert a completion row (new id) so the SSE tail (`id > lastId`) sees it.
      // Keep the original `running` row for live pulse; completion carries same startedAt.
      const pending = await db
        .select({ id: journals.id, startedAt: journals.startedAt })
        .from(journals)
        .where(
          and(
            eq(journals.instanceId, instanceId),
            eq(journals.nodeId, result.nodeId),
            eq(journals.status, "running"),
          ),
        )
        .orderBy(desc(journals.id))
        .limit(1);
      if (pending.length > 0) {
        await db
          .insert(journals)
          .values({
            instanceId,
            nodeId: result.nodeId,
            success: result.success ? 1 : 0,
            status: result.success ? "success" : "error",
            error,
            outputJson: JSON.stringify(result.output),
            fromEdge: result.fromEdge ?? null,
            turn: result.turn ?? 0,
            startedAt: pending[0].startedAt,
          })
          .run();
        return;
      }
      // No pending running row (e.g. legacy/manual insert) — append as completed.
      await db
        .insert(journals)
        .values({
          instanceId,
          nodeId: result.nodeId,
          success: result.success ? 1 : 0,
          status: result.success ? "success" : "error",
          error,
          outputJson: JSON.stringify(result.output),
          fromEdge: result.fromEdge ?? null,
          turn: result.turn ?? 0,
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
