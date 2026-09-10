/**
 * Webhook secret verification (`connector-telegram-v1.md` §5.1). Telegram echoes
 * the `secret_token` from `setWebhook` as the `X-Telegram-Bot-Api-Secret-Token`
 * header on every webhook POST. Compare constant-time; nothing provider-shaped
 * ever reaches the mapper on mismatch.
 */

const SECRET_TOKEN_RE = /^[A-Za-z0-9_-]{1,256}$/;

/** Constant-time equality over UTF-8 bytes (timing-safe for same-length keys). */
export function constantTimeEqual(a: string, b: string): boolean {
  const A = new TextEncoder().encode(a);
  const B = new TextEncoder().encode(b);
  if (A.byteLength !== B.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < A.byteLength; i++) {
    diff |= (A[i] ?? 0) ^ (B[i] ?? 0);
  }
  return diff === 0;
}

/** True when the echoed header matches the stored webhook secret. */
export function verifyTelegramSecret(secret?: string | null, header?: string | null): boolean {
  if (!secret || !header) return false;
  return constantTimeEqual(secret, header);
}

/** Validates a `secret_token` value before it is sent to `setWebhook`. */
export function isValidSecretToken(value: string): boolean {
  return SECRET_TOKEN_RE.test(value);
}