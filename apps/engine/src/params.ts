/**
 * Params used to start one installed agent's Workflow instance (spec §5.4).
 * 1:1 with the instance id so the queue consumer can `sendEvent` the same agent.
 */
export interface AgentParams {
  agentId: string;
  /** The serialized flow graph to interpret. */
  graph: Record<string, unknown>;
  instanceId: string;
  /** Owner of the agent/instance — used to scope data storage and BYOD connection
   *  resolution at runtime (never trusted from the client beyond the initial
   *  provisioning call, which the API authorizes). */
  ownerId?: string;
  /** Initial inbound payload the very first turn should process. */
  initialInput?: Record<string, unknown>;
}
