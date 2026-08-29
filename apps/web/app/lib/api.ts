const env = import.meta.env as Record<string, string | undefined>;
const API_URL = env["VITE_API_URL"] ?? "http://localhost:8789";

import { currentUser } from "./auth";

async function apiFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const user = currentUser();
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  headers.set("x-user-id", user.id);
  headers.set("x-user-role", user.role);

  const res = await fetch(`${API_URL}${path}`, { ...init, headers });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`API ${res.status}: ${text || res.statusText}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface AgentPayload {
  name: string;
  description?: string | null;
  flowGraph: unknown;
  defaultConfig?: Record<string, unknown>;
  published?: boolean;
}

export interface AgentRecord {
  id: string;
  ownerId: string;
  name: string;
  description?: string | null;
  flowGraph?: unknown;
  defaultConfig?: Record<string, unknown>;
  published?: boolean;
  createdAt: string;
  updatedAt: string;
}

export function getAgent(id: string) {
  return apiFetch<AgentRecord>(`/agents/${id}`);
}
export function createAgent(payload: AgentPayload) {
  return apiFetch<AgentRecord>(`/agents`, { method: "POST", body: JSON.stringify(payload) });
}
export function updateAgent(id: string, payload: Partial<AgentPayload>) {
  return apiFetch<AgentRecord>(`/agents/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
}
export function listAgents() {
  return apiFetch<AgentRecord[]>(`/agents`);
}

export interface ConnectionRecord {
  id: string;
  ownerId: string;
  name: string;
  type: string;
  config?: unknown;
  createdAt: string;
  updatedAt: string;
}

export function listConnections() {
  return apiFetch<ConnectionRecord[]>(`/connections`);
}
