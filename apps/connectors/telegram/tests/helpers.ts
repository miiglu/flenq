import { vi } from "vitest";
import type { Env } from "../src/env";
import type { SendEnvelope, WebhookEnqueue } from "../src/schemas";

const ORIGIN_DEV = `https://worker.local:8787`;

/** Minimal, dependency-free fake of the connector Worker binding surface. */
export function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    FLENQ_ENV: "development",
    INTERNAL_TOKEN: "dev-flenq-internal-token",
    TELEGRAM_API_BASE: "https://api.telegram.org",
    MEDIA_MAX_BYTES: "20971520",
    WEBHOOK_ORIGIN: ORIGIN_DEV,
    TG_IN: { send: vi.fn().mockResolvedValue(undefined) },
    TG_OUT: { send: vi.fn().mockResolvedValue(undefined) },
    CHAT_QUEUE: { send: vi.fn().mockResolvedValue(undefined) },
    ROOT_STORAGE: {
      put: vi.fn().mockResolvedValue(undefined),
      get: vi.fn().mockResolvedValue(null),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    API: {
      fetch: vi.fn().mockResolvedValue(new Response(JSON.stringify({ connectionId: "c1" }), { status: 200 })),
    },
    ...overrides,
  };
}

/** A single batched message whose retry/ack decisions we can assert on. */
export function makeMessage<T>(body: T) {
  const retry = vi.fn();
  const msg = { body, retry } as unknown as import("@cloudflare/workers-types").Message<T>;
  return { msg, retry };
}

export function makeBatch<T>(queue: string, bodies: T[]) {
  const messages = bodies.map((body) => makeMessage(body).msg);
  return { batch: { queue, messages } as unknown as import("@cloudflare/workers-types").MessageBatch<unknown>, messages };
}

/** Standard text-only Telegram update, tweakable per test. */
export function textUpdate(overrides: { update_id?: number; message?: Record<string, unknown> } = {}) {
  return {
    update_id: overrides.update_id ?? 777,
    message: {
      message_id: 11,
      date: 1_600_000_000,
      chat: { id: 42, type: "private", first_name: "Alex" },
      from: { id: 11, is_bot: false, first_name: "Alex" },
      text: "hello",
      ...(overrides.message ?? {}),
    },
  };
}

/** Valid TG_IN envelope body the inbound consumer expects. */
export function enqueue(update: unknown, connectionId = "c1"): WebhookEnqueue {
  return { connectionId, update, receivedAt: new Date().toISOString() } as WebhookEnqueue;
}

/** Valid /send request the engine-facing contract defines. */
export function sendBody(overrides: Record<string, unknown> = {}) {
  return {
    chat: { connectionId: "c1", sessionId: "tg:42" },
    message: { text: "reply" },
    ...overrides,
  };
}

export function sendEnvelope(overrides: Record<string, unknown> = {}): SendEnvelope {
  return { request: sendBody(overrides.request), attempt: 0, enqueuedAt: new Date().toISOString() } as SendEnvelope;
}

export { ORIGIN_DEV };