import { describe, it, expect } from "vitest";
import { handleFetch } from "../src/handlers";
import { ALLOWED_CONTENT_TYPES_SET, maxBytesForContentType, storageAdapter } from "../src/adapters/storage";
import { r2MediaResolver } from "../src/adapters/ai";
import type { Env } from "../src/env";

/** Minimal R2-compatible bucket backed by an in-memory Map. */
class MapBucket {
  objects = new Map<string, { bytes: Uint8Array; contentType?: string }>();

  async put(key: string, value: ArrayBuffer | ArrayBufferView, opts?: { httpMetadata?: { contentType?: string } }): Promise<void> {
    this.objects.set(key, {
      bytes: value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBuffer),
      contentType: opts?.httpMetadata?.contentType,
    });
  }
  async get(key: string): Promise<unknown> {
    const hit = this.objects.get(key);
    if (!hit) return null;
    return {
      body: hit.bytes,
      size: hit.bytes.byteLength,
      httpMetadata: { contentType: hit.contentType },
      async arrayBuffer(): Promise<ArrayBuffer> {
        return hit.bytes.buffer.slice(0) as ArrayBuffer;
      },
    };
  }
  async list(opts: { prefix?: string; limit?: number }): Promise<{ objects: Array<{ key: string; size: number }> }> {
    const prefix = opts.prefix ?? "";
    const matches = [...this.objects.entries()]
      .filter(([k]) => k.startsWith(prefix))
      .map(([k, v]) => ({ key: k, size: v.bytes.byteLength }));
    return { objects: matches.slice(0, opts.limit ?? matches.length) };
  }
  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

function makeEnv(bucket: MapBucket) {
  return { ROOT_STORAGE: bucket } as unknown as Env;
}

describe("POST /media/upload (engine inbound media inlet)", () => {
  it("stores a raw image upload and returns a MediaAttachment with kind image", async () => {
    const bucket = new MapBucket();
    const res = await handleFetch(
      new Request("http://engine/media/upload?session=sess-1&instance=inst-1", {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: PNG,
      }),
      makeEnv(bucket),
    );
    expect(res.status).toBe(201);
    const att = (await res.json()) as Record<string, unknown>;
    expect(att.kind).toBe("image");
    expect(att.contentType).toBe("image/png");
    expect(att.size).toBe(PNG.byteLength);
    expect(String(att.key)).toMatch(/^media\/inst-1\/sess-1\//);
    expect(String(att.url)).toMatch(/^\/media\/media%2Finst-1%2Fsess-1%2F.+\.png$/);
    expect(bucket.objects.size).toBe(1);
  });

  it("stores a multipart voice/webm upload with kind voice (recorder hint)", async () => {
    const bucket = new MapBucket();
    const fd = new FormData();
    fd.append("session", "sess-1");
    fd.append("name", "voice-note");
    fd.append("kind", "voice");
    fd.append("file", new File([new Uint8Array([1, 2, 3])], "voice-note.webm", { type: "audio/webm" }));
    const res = await handleFetch(new Request("http://engine/media/upload", { method: "POST", body: fd }), makeEnv(bucket));
    expect(res.status).toBe(201);
    const att = (await res.json()) as Record<string, unknown>;
    expect(att.kind).toBe("voice");
    expect(att.contentType).toBe("audio/webm");
  });

  it("falls back to the infered kind (audio) when no kind hint is sent", async () => {
    const bucket = new MapBucket();
    const res = await handleFetch(
      new Request("http://engine/media/upload?session=sess-1", {
        method: "POST",
        headers: { "content-type": "audio/webm" },
        body: new Uint8Array([1, 2, 3]),
      }),
      makeEnv(bucket),
    );
    expect(res.status).toBe(201);
    const att = (await res.json()) as Record<string, unknown>;
    expect(att.kind).toBe("audio");
  });

  it("serves the uploaded object back over the /media/{key} proxy read", async () => {
    const bucket = new MapBucket();
    const up = await handleFetch(
      new Request("http://engine/media/upload?session=sess-1&instance=inst-1", {
        method: "POST",
        headers: { "content-type": "image/webp" },
        body: PNG,
      }),
      makeEnv(bucket),
    );
    const att = (await up.json()) as { url: string };
    const read = await handleFetch(new Request(`http://engine${att.url}`), makeEnv(bucket));
    expect(read.status).toBe(200);
    expect(read.headers.get("content-type")).toBe("image/webp");
    const body = new Uint8Array(await read.arrayBuffer());
    expect(body.length).toBe(PNG.byteLength);
  });

  it("rejects a disallowed content type", async () => {
    const res = await handleFetch(
      new Request("http://engine/media/upload", {
        method: "POST",
        headers: { "content-type": "application/x-msdownload" },
        body: new Uint8Array([1, 2, 3]),
      }),
      makeEnv(new MapBucket()),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("Unsupported content type");
  });

  it("rejects uploads above the per-kind cap (image 10 MiB)", async () => {
    const big = new Uint8Array(11 * 1024 * 1024);
    const res = await handleFetch(
      new Request("http://engine/media/upload?session=sess-1", {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: big,
      }),
      makeEnv(new MapBucket()),
    );
    expect(res.status).toBe(413);
  });

  it("rejects empty uploads", async () => {
    const res = await handleFetch(
      new Request("http://engine/media/upload", { method: "POST", headers: { "content-type": "image/png" }, body: new Uint8Array(0) }),
      makeEnv(new MapBucket()),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("empty");
  });
});

describe("connector media under the telegram/ namespace", () => {
  it("resolves a telegram/ key through r2MediaResolver (the vision/model path that threw Invalid URL)", async () => {
    const bucket = new MapBucket();
    await bucket.put("telegram/conn-1/ABC123.jpg", PNG, { httpMetadata: { contentType: "image/jpeg" } });
    const resolver = r2MediaResolver(bucket as never);
    const out = await resolver("/media/telegram/conn-1/ABC123.jpg");
    expect(out).not.toBeNull();
    expect(out!.mime).toBe("image/jpeg");
    expect(out!.b64).toBe(toBase64(PNG));
  });

  it("returns null for a telegram/ key with no backing object (toBase64 surfaces a clear error, not Invalid URL)", async () => {
    const resolver = r2MediaResolver(new MapBucket() as never);
    expect(await resolver("/media/telegram/conn-1/missing.jpg")).toBeNull();
  });

  it("serves a telegram/ object over the /media proxy read (chat UI fetch)", async () => {
    const bucket = new MapBucket();
    await bucket.put("telegram/conn-1/ABC123.jpg", PNG, { httpMetadata: { contentType: "image/jpeg" } });
    const res = await handleFetch(new Request("http://engine/media/telegram/conn-1/ABC123.jpg"), makeEnv(bucket));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await res.arrayBuffer()).length).toBe(PNG.byteLength);
  });

  it("keeps path-traversal protection on the media proxy", async () => {
    const res = await handleFetch(new Request("http://engine/media/..%2F..%2Fsecret"), makeEnv(new MapBucket()));
    expect(res.status).toBe(400);
  });
});

describe("storage adapter media caps", () => {
  it("allows audio/video/voice content types", () => {
    for (const ct of ["audio/webm", "audio/mpeg", "audio/ogg", "video/mp4", "video/webm", "video/quicktime"]) {
      expect(ALLOWED_CONTENT_TYPES_SET.has(ct), ct).toBe(true);
    }
  });

  it("returns kind-appropriate byte caps", () => {
    expect(maxBytesForContentType("image/png")).toBe(10 * 1024 * 1024);
    expect(maxBytesForContentType("audio/webm")).toBe(10 * 1024 * 1024);
    expect(maxBytesForContentType("video/mp4")).toBe(50 * 1024 * 1024);
    expect(maxBytesForContentType("application/pdf")).toBe(5 * 1024 * 1024);
  });

  it("honors the maxObjectBytes put override", async () => {
    const bucket = new MapBucket();
    const adapter = storageAdapter(bucket as never);
    const out = await adapter.put({
      key: "screenshot",
      data: new Uint8Array(1024),
      contentType: "image/png",
      instanceId: "inst-1",
      sessionId: "sess-1",
      maxObjectBytes: 2 * 1024 * 1024,
    });
    expect(out.key).toMatch(/^media\/inst-1\/sess-1\/screenshot\.png$/);
    await expect(
      adapter.put({ key: "huge", data: new Uint8Array(3 * 1024 * 1024), contentType: "image/png", maxObjectBytes: 2 * 1024 * 1024 }),
    ).rejects.toThrow(/byte limit/);
  });
});

describe("POST /test-node → image_gen (media adapter is wired into the test registry)", () => {
  const PNG_B64 = toBase64(PNG);

  it("runs an image_gen test against the fake AI binding and stores bytes in R2", async () => {
    const bucket = new MapBucket();
    const env = {
      ...makeEnv(bucket),
      AI: { run: async () => ({ image: `data:image/png;base64,${PNG_B64}` }) },
    } as unknown as Env;
    const res = await handleFetch(
      new Request("http://engine/test-node", {
        method: "POST",
        headers: { "x-owner-id": "owner-1", "content-type": "application/json" },
        body: JSON.stringify({ type: "image_gen", config: { prompt: "hello png", model: "@cf/black-forest-labs/flux-1-schnell" } }),
      }),
      env,
    );
    const body = (await res.json()) as { ok?: boolean; output?: { url?: string; contentType?: string }; error?: string };
    expect(body.ok, body.error ?? "").toBe(true);
    expect(body.output?.contentType).toBe("image/png");
    const stored = [...bucket.objects.entries()].map(([k, v]) => ({ k, size: v.bytes.byteLength }));
    expect(stored.length).toBe(1);
    expect(stored[0]!.k).toMatch(/^media\/.*gen\.png$/);
  });

  it("returns a clear error when ROOT_STORAGE is unbound", async () => {
    const env = { AI: { run: async () => ({ image: `data:image/png;base64,${PNG_B64}` }) } } as unknown as Env;
    const res = await handleFetch(
      new Request("http://engine/test-node", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "image_gen", config: { prompt: "x" } }),
      }),
      env,
    );
    const body = (await res.json()) as { ok?: boolean; error?: string };
    expect(body.ok).toBe(false);
    expect(body.error).toMatch(/Media adapter not configured/);
  });
});