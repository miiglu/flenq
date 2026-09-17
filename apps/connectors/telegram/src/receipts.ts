/**
 * Outbound message receipts (production note §1 — engine/keyboard lifecycle).
 * Every `/send` that produces a deliverable Telegram message is receipted under
 * the engine's `correlationId` so a later edit/delete can target it without the
 * user tapping it (the callback path already carries `messageRef.messageId`).
 *
 * Stored in ROOT_STORAGE under `outbox/<correlationId>` — the shared R2 bucket
 * is already provisioned in every env, so no new binding is needed. Receipts are
 * small, low-volume, pruned on read past `expiresAt`, and best-effort: a missed
 * receipt degrades to "no such message", which the engine turns into a no-op
 * edit rather than an error.
 */
import { createLogger } from "@flenq/shared";
import { z } from "zod";
import type { Env } from "./env";

const log = createLogger({ service: "connector-telegram" });

/** How long a receipt stays resolvable after the send that created it. */
export const SEND_RECEIPT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const SendReceipt = z.object({
  correlationId: z.string(),
  telegramMessageId: z.number(),
  chatId: z.string(),
  connectionId: z.string(),
  outcome: z.string(),
  sentAt: z.string(),
  expiresAt: z.string(),
});
export type SendReceipt = z.infer<typeof SendReceipt>;

export function receiptKey(correlationId: string): string {
  return `outbox/${correlationId}`;
}

/** Best-effort: a failed receipt write must never fail the send's ack. */
export async function storeSendReceipt(env: Env, receipt: Omit<SendReceipt, "expiresAt">): Promise<void> {
  if (!env.ROOT_STORAGE) return;
  const full: SendReceipt = { ...receipt, expiresAt: new Date(Date.now() + SEND_RECEIPT_TTL_MS).toISOString() };
  try {
    await env.ROOT_STORAGE.put(receiptKey(full.correlationId), JSON.stringify(full), {
      httpMetadata: { contentType: "application/json" },
    });
  } catch (err) {
    log.warn("tg.out.receipt.store.failed", "failed to store outbound receipt", {
      correlationId: full.correlationId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Best-effort cleanup (e.g. the receipted message was deleted). */
export async function clearSendReceipt(env: Env, correlationId: string): Promise<void> {
  if (!env.ROOT_STORAGE) return;
  try {
    await env.ROOT_STORAGE.delete(receiptKey(correlationId));
  } catch (err) {
    log.warn("tg.out.receipt.clear.failed", "failed to clear outbound receipt", {
      correlationId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Resolves a receipt, pruning it if expired. Null when missing/unparseable. */
export async function resolveSendReceipt(env: Env, correlationId: string): Promise<SendReceipt | null> {
  if (!env.ROOT_STORAGE) return null;
  let obj;
  try {
    obj = await env.ROOT_STORAGE.get(receiptKey(correlationId));
  } catch (err) {
    log.warn("tg.out.receipt.get.failed", "failed to read outbound receipt", {
      correlationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
  if (!obj) return null;
  let parsed;
  try {
    parsed = SendReceipt.safeParse(JSON.parse(await obj.text()));
  } catch {
    return null;
  }
  if (!parsed.success) return null;
  const receipt = parsed.data;
  if (new Date(receipt.expiresAt).getTime() < Date.now()) {
    await clearSendReceipt(env, correlationId);
    return null;
  }
  return receipt;
}