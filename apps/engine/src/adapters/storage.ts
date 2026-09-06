/**
 * R2-backed storage adapter — the built-in default `MediaAdapter` (spec §5.7).
 *
 * "Storage" is a connector domain: this is the first-party R2 implementation
 * behind the `MediaAdapter` interface defined in `@flenq/engine`. A future
 * third-party storage connector (S3, Google Drive, …) simply provides another
 * `MediaAdapter` — no core rewrite.
 *
 * Responsibilities:
 *   - namespace keys as media/{instanceId}/{sessionId}/{counter}.{ext}
 *   - validate content-type whitelist, max object size, and per-instance quota
 *   - write bytes to R2 and return a relative `/media/{key}` URL that the
 *     engine's proxied read route serves (no control-plane auth leaked to end
 *     users; the URL is instance-scoped).
 */
import type { MediaAdapter } from "@flenq/engine";

/** Only these content types are accepted for engine-produced media. */
const ALLOWED_CONTENT_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/json",
  "application/octet-stream",
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/ogg",
  "audio/webm",
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/flac",
  "video/mp4",
  "video/webm",
  "video/ogg",
  "video/quicktime",
  "video/x-msvideo",
]);

const MAX_OBJECT_BYTES = 5 * 1024 * 1024; // 5 MiB per object (default)
const MAX_INSTANCE_QUOTA_BYTES = 200 * 1024 * 1024; // 200 MiB per instance

/**
 * Per-kind object caps for USER uploads (§2). Heavier kinds (audio/video/voice)
 * get headroom beyond the 5 MiB engine-default cap so product photos, voice notes
 * and recorded videos actually fit.
 */
export const MAX_BYTES_BY_KIND: Record<string, number> = {
  image: 10 * 1024 * 1024, // 10 MiB (product photos)
  audio: 10 * 1024 * 1024, // 10 MiB (voice memos, music)
  voice: 10 * 1024 * 1024, // 10 MiB (voice notes)
  video: 50 * 1024 * 1024, // 50 MiB (recorded/video)
  file: 5 * 1024 * 1024, // 5 MiB (documents)
};

export const ALLOWED_CONTENT_TYPES_SET: ReadonlySet<string> = ALLOWED_CONTENT_TYPES;

/** Per-kind cap for a content type (defaults to the 5 MiB file cap). */
export function maxBytesForContentType(contentType: string): number {
  if (contentType.startsWith("image/")) return MAX_BYTES_BY_KIND.image;
  if (contentType.startsWith("video/")) return MAX_BYTES_BY_KIND.video;
  if (contentType.startsWith("audio/")) return MAX_BYTES_BY_KIND.audio;
  return MAX_BYTES_BY_KIND.file;
}

const EXT_BY_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/json": "json",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "audio/webm": "webm",
  "audio/wav": "wav",
  "audio/wave": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/ogg": "ogv",
  "video/quicktime": "mov",
  "video/x-msvideo": "avi",
};

function extFor(contentType: string): string {
  return EXT_BY_TYPE[contentType] ?? "bin";
}

function toBytes(data: ArrayBuffer | Uint8Array | string): Uint8Array {
  if (typeof data === "string") return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  return new Uint8Array(data);
}

/** Sanitize a user-supplied filename fragment into an R2-safe key segment. */
function sanitize(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "blob";
}

export interface StorageAdapterOptions {
  maxObjectBytes?: number;
  maxInstanceQuotaBytes?: number;
  /** External base for media URLs; defaults to a relative engine proxy path. */
  publicBaseUrl?: string;
}

export function storageAdapter(bucket: R2Bucket, options: StorageAdapterOptions = {}): MediaAdapter {
  const maxObject = options.maxObjectBytes ?? MAX_OBJECT_BYTES;
  const maxQuota = options.maxInstanceQuotaBytes ?? MAX_INSTANCE_QUOTA_BYTES;
  const base = options.publicBaseUrl ? options.publicBaseUrl.replace(/\/$/, "") : "";

  return {
    async put({ key, data, contentType, instanceId, sessionId, maxObjectBytes }) {
      if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
        throw new Error(`Unsupported content type "${contentType}" for engine media`);
      }
      const bytes = toBytes(data);
      const cap = maxObjectBytes ?? maxObject;
      if (bytes.byteLength > cap) {
        throw new Error(`Media object exceeds ${cap} byte limit`);
      }
      // instance quota guard (best-effort; R2 list is eventually consistent, so
      // this is a soft cap — a hard cap needs a counter in D1/KV).
      if (instanceId) {
        const prefix = `media/${sanitize(instanceId)}/`;
        const listed = await bucket.list({ prefix, limit: 1000 });
        const used = listed.objects.reduce((n, o) => n + (o.size ?? 0), 0);
        if (used + bytes.byteLength > maxQuota) {
          throw new Error(`Instance "${instanceId}" exceeds media quota`);
        }
      }

      const ext = extFor(contentType);
      const objectKey =
        `media/${instanceId ? sanitize(instanceId) + "/" : ""}` +
        `${sessionId ? sanitize(sessionId) + "/" : ""}${sanitize(key)}${ext === "bin" ? "" : "." + ext}`;

      await bucket.put(objectKey, bytes, { httpMetadata: { contentType } });
      return { key: objectKey, url: `${base}/media/${encodeURIComponent(objectKey)}`, contentType, size: bytes.byteLength };
    },

    async get({ key }) {
      const object = await bucket.get(key);
      if (!object) return null;
      return {
        key,
        data: await object.arrayBuffer(),
        contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
      };
    },

    async delete({ key }) {
      await bucket.delete(key);
      return { ok: true as const };
    },
  };
}
