import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field, requireField } from "./util";

/**
 * Media boundary (the "storage" block type). Storage is a connector domain:
 * R2 is the built-in default MediaAdapter implementation (`StorageAdapter` in
 * apps/engine/src/adapters/storage.ts), and a future third-party storage
 * connector (S3, Google Drive, …) is just another adapter behind this same
 * interface — no engine rewrite.
 *
 * Operations:
 *   put    — write bytes to a key, return { key, url }. Url is a relative
 *            engine proxy path (`/media/{key}`) so the chat UI can fetch
 *            without exposing control-plane auth.
 *   get    — read bytes for a key (typically used mid-graph, e.g. to feed a
 *            later block).
 *   delete — remove an object.
 *
 * Keys are namespaced media/{instanceId}/{sessionId}/{n}.{ext} at the adapter
 * layer (see StorageAdapter) so no two installed agents collide.
 */
export interface MediaAdapter {
  put(params: {
    key: string;
    data: ArrayBuffer | Uint8Array | string;
    contentType: string;
    instanceId?: string;
    sessionId?: string;
    /** Per-object byte cap override (defaults to the adapter's configured cap). */
    maxObjectBytes?: number;
  }): Promise<{ key: string; url: string; contentType: string; size: number }>;
  get(params: { key: string }): Promise<{ key: string; data: ArrayBuffer; contentType?: string } | null>;
  delete(params: { key: string }): Promise<{ ok: true }>;
}

/**
 * Media executor (media_block: `media.put` / `media.get` / `media.delete`).
 * Returns { key, url } on write so downstream nodes (e.g. chat_output) can
 * attach the media to the conversation. Falls back gracefully when no adapter
 * is wired.
 */
export const mediaExecutor = (adapter: MediaAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      const operation = field<string>(config, "operation", "put");
      const key = field<string | undefined>(config, "key", undefined);
      const contentType = field<string>(config, "contentType", "application/octet-stream");
      const fileName = field<string | undefined>(config, "fileName", undefined);
      const { instanceId, sessionId } = contextOf(input);

      if (!adapter) {
        throw new Error(`Media adapter not configured — bind R2 (ROOT_STORAGE) before using "${operation}"`);
      }
      if (operation === "put") {
        return step<Record<string, unknown>>("media:put", async () => {
          const data = resolveData(config);
          const objectKey = buildPutKey(key, fileName);
          const out = await adapter.put({ key: objectKey, data, contentType, instanceId, sessionId });
          return { operation, key: out.key, url: out.url, contentType: out.contentType, size: out.size, ok: true };
        });
      }
      if (operation === "get") {
        requireField(config, "key");
        const getKey = key as string;
        return step<Record<string, unknown>>("media:get", async () => {
          const out = await adapter.get({ key: getKey });
          if (!out) return { operation, ok: false, found: false };
          const text = new TextDecoder().decode(out.data);
          return { operation, key: out.key, contentType: out.contentType ?? null, ok: true, found: true, data: tryJson(text) ?? text };
        });
      }
      // delete
      requireField(config, "key");
      const delKey = key as string;
      await step(`media:delete`, async () => {
        await adapter.delete({ key: delKey });
        return {};
      });
      return { operation, key, ok: true };
    });
  };
};

/** Pull instance/session scope from the run input so media keys stay namespaced. */
function contextOf(input: ExecutorInput): { instanceId?: string; sessionId?: string } {
  const g = input.globals ?? {};
  return {
    instanceId: typeof g.instanceId === "string" ? g.instanceId : undefined,
    sessionId: typeof g.sessionId === "string" ? g.sessionId : undefined,
  };
}

/** Bytes from config: `data` (base64 or JSON string/object) or raw bytes. */
function resolveData(config: Record<string, unknown>): ArrayBuffer | Uint8Array | string {
  const data = config.data ?? config.payload;
  if (data === undefined || data === null) return "";
  if (data instanceof ArrayBuffer) return data;
  if (data instanceof Uint8Array) return data;
  if (typeof data === "string") {
    // base64 data URLs (e.g. from an image block) into raw bytes
    if (data.startsWith("data:")) {
      const b64 = data.split(",")[1] ?? "";
      return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    }
    return data;
  }
  return JSON.stringify(data);
}

/**
 * Derive the object key for a `put`. Prefers an explicit `key`; otherwise falls
 * back to `fileName`. When `key` has no extension but `fileName` carries one
 * (`report`, `report.txt`), join them so the extension is preserved.
 */
function buildPutKey(key: string | undefined, fileName: string | undefined): string {
  if (key && fileName) {
    const hasExt = /\.[^./\\]+$/.test(key);
    if (!hasExt) return `${key}${fileName}`;
    return fileName;
  }
  return key ?? fileName ?? "blob";
}

function tryJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
