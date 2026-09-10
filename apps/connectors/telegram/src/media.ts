/**
 * Inbound Telegram media → R2 (`connector-telegram-v1.md` §5.4). Best-effort:
 * a download failure degrades gracefully to a text-only message. Keys follow
 * `telegram/<connectionId>/<file_unique_id>.<ext>` so re-delivered updates
 * overwrite the same object (update_id idempotency is the engine's dedupe).
 * URLs are the engine's relative `/media/{key}` proxy path — the engine worker
 * serves this bucket, so both surfaces share one addressing scheme.
 */
import { createLogger, type MediaAttachment, type MediaKind } from "@flenq/shared";
import type { TelegramClient } from "@flenq/connectors";
import type { PendingTelegramMedia } from "@flenq/connectors";
import type { Env } from "./env";
import { mediaMaxBytes } from "./env";
import type { TelegramConnection } from "./connection";

const log = createLogger({ service: "connector-telegram" });

const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/mp3": "mp3",
  "video/mp4": "mp4",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/zip": "zip",
};

/** Pick a safe file extension from the file name, then the content type. */
export function extensionFor(mimeType?: string, name?: string): string {
  const fromName = (name ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (fromName && /^[a-z0-9]{1,8}$/.test(fromName)) return fromName;
  const key = (mimeType ?? "").toLowerCase();
  return MIME_EXT[key] ?? "bin";
}

/** R2 key for an inbound Telegram file. file_unique_id is stable per file. */
export function telegramMediaKey(connectionId: string, fileUniqueId: string, mimeType?: string, name?: string): string {
  const ext = extensionFor(mimeType, name);
  return `telegram/${connectionId}/${fileUniqueId}.${ext}`;
}

async function storeOne(env: Env, connectionId: string, pending: PendingTelegramMedia, client: TelegramClient): Promise<MediaAttachment | null> {
  const maxBytes = mediaMaxBytes(env);
  let file;
  try {
    file = await client.getFile(pending.fileId);
  } catch (err) {
    log.warn("media.getFile.failed", "getFile failed for inbound media", {
      fileId: pending.fileId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
  if (!file.file_path) return null; // Telegram may omit for a brief window
  try {
    const res = await client.downloadFile(file.file_path);
    if (res.data.byteLength > maxBytes) {
      log.warn("media.oversized", "skipping inbound media over cap", {
        bytes: res.data.byteLength,
        cap: maxBytes,
      });
      return null;
    }
    const key = telegramMediaKey(connectionId, pending.fileUniqueId ?? file.file_unique_id, pending.mimeType, pending.name);
    const contentType = pending.mimeType ?? res.contentType;
    await env.ROOT_STORAGE.put(key, res.data, {
      httpMetadata: { contentType },
    });
    return {
      kind: pending.kind,
      url: `/media/${key}`,
      key,
      contentType,
      size: res.data.byteLength,
      name: pending.name,
    };
  } catch (err) {
    log.warn("media.download.failed", "download/store failed for inbound media", {
      filePath: file.file_path,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Downloads + stores every pending media item (best-effort, sequenced so a
 * failing item never blocks its siblings). Returns `undefined` when there was
 * nothing to resolve or download, so the mapper attaches no `media` field at
 * all and the engine treats the update as text-only.
 */
export async function resolveInboundMedia(
  env: Env,
  conn: TelegramConnection,
  pending: PendingTelegramMedia[],
  client: TelegramClient,
): Promise<MediaAttachment[] | undefined> {
  if (pending.length === 0) return undefined;
  if (!env.ROOT_STORAGE) {
    log.warn("media.no-storage", "ROOT_STORAGE binding missing — dropping inbound media");
    return undefined;
  }
  const out: MediaAttachment[] = [];
  for (const item of pending) {
    const stored = await storeOne(env, conn.connectionId, item, client);
    if (stored) out.push(stored);
  }
  return out.length > 0 ? out : undefined;
}

export type { MediaKind };