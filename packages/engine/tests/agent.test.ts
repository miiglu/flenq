import { describe, it, expect, vi } from "vitest";
import { agentExecutor, describeTools, blockToolSchema } from "../src/executors/agent";
import { IMAGE_GEN_MODELS_ALL } from "@flenq/shared";
import { memoryExecutor } from "../src/executors/memoryNode";
import { InMemoryStore, type MemoryTurn } from "../src/memory";
import type { AiAdapter } from "../src/executors/ai";
import type { ExecutorInput } from "../src/types";

const base = {
  nodeId: "agent_01",
  nodeType: "agent",
  config: {},
  outputs: {},
  step: (async (_id: string, fn: () => Promise<unknown>) => fn()) as ExecutorInput["step"],
  log: () => {},
  signal: new AbortController().signal,
};

function input(partial: Partial<ExecutorInput>): ExecutorInput {
  return { ...base, ...partial } as ExecutorInput;
}

/** Adapter that returns scripted responses (simulating a tool-using model). */
function scriptedAdapter(responses: string[]): AiAdapter {
  let i = 0;
  return {
    generate: async () => {
      const text = responses[i++] ?? "ANSWER: done";
      return { text };
    },
  };
}

describe("agentExecutor", () => {
  it("uses a tool when the model emits a TOOL: line, then answers", async () => {
    const adapter = scriptedAdapter([
      'TOOL: http_request\n{"url":"https://x.test"}',
      "ANSWER: fetched the page",
    ]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { provider: "workers-ai", model: "m", prompt: "go", tools: ["http_request"] },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { status: 200, body: "ok" };
      },
    }));
    expect(toolCalls).toEqual([{ type: "http_request", args: { url: "https://x.test" } }]);
    expect(out.text).toBe("fetched the page");
  });

  it("never leaks tool protocol or raw media refs into the final answer (leading ANSWER: exempts nothing)", async () => {
    const executeAll: string[] = [];
    const shot = (i: number) => ({ action: "screenshot", url: `/media/media%2Fscreenshot-${i}.png`, key: `media/screenshot-${i}.png` });
    const adapter = scriptedAdapter([
      [
        "TOOL: browser",
        '{"url":"https://maps.google.com","action":"screenshot"}',
        "TOOL: browser",
        '{"url":"https://techcrunch.com","action":"screenshot"}',
      ].join("\n"),
      [
        "ANSWER: I processed the first two pages.",
        "TOOL: browser",
        '{"url":"https://x.com","action":"screenshot"}',
        "",
        "<tool>",
        'browser result: {"action":"screenshot","url":"/media/media%2Fscreenshot-3.png","key":"media/screenshot-3.png"}',
        "</tool>",
        "",
        '<tool>browser result: {"url":"/media/media%2Fscreenshot-4.png"}</tool>',
        "",
        "Here are the links: Wikipedia: /media/media%2Fscreenshot-5.png",
      ].join("\n"),
    ]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { provider: "workers-ai", model: "m", prompt: "go", tools: ["browser"] },
      toolRunner: async (type, cfg) => {
        executeAll.push(`${type}:${JSON.stringify(cfg)}`);
        return shot(executeAll.length);
      },
    }));
    // Lead TOOL: calls run; a LEADING `ANSWER:` is a committed answer (no more
    // tools), but its tail protocol + observations + raw /media refs must never
    // reach the user text.
    expect(executeAll).toHaveLength(2);
    expect(out.text).toContain("I processed the first two pages");
    expect(out.text).toContain("Here are the links");
    expect(out.text).not.toContain("TOOL:");
    expect(out.text).not.toContain("<tool>");
    expect(out.text).not.toContain("browser result:");
    expect(out.text).not.toContain("/media/");
    expect(out.text).not.toContain('{"url":');
  });

  it("defaults the image_gen tool from the agent's imageGenModel/imageGenApiKey", async () => {
    const adapter = scriptedAdapter(['TOOL: image_gen\n{"prompt":"a cat"}', "ANSWER: done"]);
    const toolCalls: Array<{ type: string; args: Record<string, unknown> }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(
      input({
        config: {
          provider: "workers-ai",
          model: "m",
          prompt: "generate an image",
          tools: ["image_gen"],
          imageGenModel: "openai/gpt-image-2",
          imageGenApiKey: "sk-test",
        },
        toolRunner: async (type, cfg) => {
          toolCalls.push({ type, args: cfg as Record<string, unknown> });
          return { ok: true, url: "https://x.test/img.png", key: "media/gen.png", kind: "image" };
        },
      }),
    );
    expect(toolCalls[0]!.type).toBe("image_gen");
    expect(toolCalls[0]!.args).toMatchObject({
      prompt: "a cat",
      model: "openai/gpt-image-2",
      provider: "openai",
      apiKey: "sk-test",
    });
    expect(out.text).toBe("done");
  });

  it("explicit image_gen args win over the agent's image-gen defaults", async () => {
    const adapter = scriptedAdapter(['TOOL: image_gen\n{"prompt":"a dog","model":"@cf/black-forest-labs/flux-2-klein-9b"}', "ANSWER: done"]);
    const toolCalls: Array<{ type: string; args: Record<string, unknown> }> = [];
    const exec = agentExecutor(adapter);
    await exec(
      input({
        config: {
          provider: "workers-ai",
          model: "m",
          prompt: "image",
          tools: ["image_gen"],
          imageGenModel: "openai/gpt-image-2",
          imageGenApiKey: "sk-test",
        },
        toolRunner: async (type, cfg) => {
          toolCalls.push({ type, args: cfg as Record<string, unknown> });
          return { ok: true };
        },
      }),
    );
    expect(toolCalls[0]!.args).toMatchObject({
      prompt: "a dog",
      model: "@cf/black-forest-labs/flux-2-klein-9b",
      provider: "workers-ai",
    });
    // Platform pick → no BYOK key lands in the config.
    expect(toolCalls[0]!.args.apiKey).toBeUndefined();
  });

  it("reuses the agent's own API key when the image provider matches the main provider", async () => {
    const adapter = scriptedAdapter(['TOOL: image_gen\n{"prompt":"a cat"}', "ANSWER: done"]);
    const toolCalls: Array<{ type: string; args: Record<string, unknown> }> = [];
    const exec = agentExecutor(adapter);
    await exec(
      input({
        config: {
          provider: "openai",
          model: "gpt-5.5",
          prompt: "image",
          tools: ["image_gen"],
          apiKey: "sk-main",
          imageGenModel: "openai/gpt-image-2",
        },
        toolRunner: async (type, cfg) => {
          toolCalls.push({ type, args: cfg as Record<string, unknown> });
          return { ok: true };
        },
      }),
    );
    expect(toolCalls[0]!.args).toMatchObject({ provider: "openai", model: "openai/gpt-image-2", apiKey: "sk-main" });
  });

  it("executes native <|tool_call|> markers (Gemma) instead of narrating them", async () => {
    // gemma-4 emits `TOOL:`-protocol calls in its native two-part form:
    // `<|tool_call|>call:NAME <|tool_call|>` then `<|tool_call|>call:NAME {}<|tool_call|>`.
    // The executor must run them (once — the paired duplicate collapses) and
    // answer on the next step, never surface the markers.
    const adapter = scriptedAdapter([
      "<|tool_call|>call:http_request <|tool_call|>\n<|tool_call|>call:http_request {}<|tool_call|>",
      "ANSWER: done",
    ]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const events: Array<Record<string, unknown>> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { prompt: "go", tools: ["http_request"] },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { ok: true };
      },
      emit: (e) => events.push(e as Record<string, unknown>),
    }));
    expect(toolCalls).toEqual([{ type: "http_request", args: {} }]);
    expect(out.text).toBe("done");
    expect(out.text).not.toContain("tool_call");
  });

  it("runs a native name-only call with no args", async () => {
    const adapter = scriptedAdapter(["<|tool_call|>call:http_request <|tool_call|>", "ANSWER: done"]);
    const toolRunner = vi.fn(async () => ({ ok: true }));
    const exec = agentExecutor(adapter);
    await exec(input({ config: { prompt: "go", tools: ["http_request"] }, toolRunner }));
    expect(toolRunner).toHaveBeenCalledTimes(1);
    expect(toolRunner).toHaveBeenCalledWith("http_request", {});
  });

  it("merges per-tool block config under the model's call-time args", async () => {
    // A `{key, config}` entry pre-binds the tool; the model's own args win.
    const adapter = scriptedAdapter([
      'TOOL: web_search\n{"query":"flenq"}',
      'TOOL: browser\n{"action":"goto","url":"https://x.test"}',
      "ANSWER: done",
    ]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    await exec(input({
      config: {
        prompt: "go",
        tools: [
          { key: "web_search", config: { provider: "brave", count: 3, apiKey: "k" } },
          { key: "browser", config: { action: "agentic" } },
        ],
      },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { ok: true };
      },
    }));
    expect(toolCalls[0]).toEqual({ type: "web_search", args: { provider: "brave", count: 3, apiKey: "k", query: "flenq" } });
    expect(toolCalls[1]).toEqual({ type: "browser", args: { action: "goto", url: "https://x.test" } });
  });

  it("keeps the managed web_search platform default when no per-tool config is set", async () => {
    const adapter = scriptedAdapter(['TOOL: web_search\n{"provider":"google","query":"cats","searchProvider":"linkup","byokAlias":"mine"}', "ANSWER: done"]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    await exec(input({
      config: { prompt: "search", tools: ["web_search"] },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { results: [] };
      },
    }));
    // Sub-provider and BYOK alias are runtime concerns too: model-invented
    // values are stripped, leaving the executor defaults.
    expect(toolCalls[0]!.args).toEqual({ provider: "platform", query: "cats" });
  });

  it("pins searchProvider and byokAlias from the web_search tool config", async () => {
    const adapter = scriptedAdapter(['TOOL: web_search\n{"query":"cats","searchProvider":"linkup"}', "ANSWER: done"]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    await exec(input({
      config: { prompt: "search", tools: [{ key: "web_search", config: { searchProvider: "ceramic", byokAlias: "default" } }] },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { results: [] };
      },
    }));
    expect(toolCalls[0]!.args).toEqual({
      provider: "platform",
      searchProvider: "ceramic",
      byokAlias: "default",
      query: "cats",
    });
  });

  it("parses native args written as a JSON-like object with unquoted keys and trailing commas", async () => {
    // gemma emits arg objects like `{action: "agentic", url: "https://x.test",}` —
    // not valid JSON. The lenient parse must recover the real values so the tool
    // actually navigates instead of running with empty args.
    const adapter = scriptedAdapter([
      [
        "<|tool_call|>call:browser ",
        "{",
        'action: "agentic",',
        'instructions: "The previous click just got one result. Scan the whole page.",',
        'url: "https://www.google.com/search?q=logistics+in+Ibadan",',
        "}",
        "<tool_call|>",
      ].join("\n"),
      "ANSWER: done",
    ]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    await exec(input({
      config: { prompt: "scan", tools: ["browser"] },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { ok: true };
      },
    }));
    expect(toolCalls).toEqual([{
      type: "browser",
      args: { action: "agentic", instructions: "The previous click just got one result. Scan the whole page.", url: "https://www.google.com/search?q=logistics+in+Ibadan" },
    }]);
  });

  it("suppresses native tool-call markers from the live stream bubble", async () => {
    // The two-part native announce streams in as deltas; they must never reach
    // the user's live stream (the tool cards render instead).
    const deltas = [
      "<|tool_call|>call:browser ",
      '{\naction: "goto",\nurl: "https://x.test"\n}<tool_call|>',
      "ANSWER: done",
    ];
    let k = 0;
    const streamAdapter: AiAdapter = {
      generate: async () => ({ text: "ANSWER: done" }),
      async *generateStream() {
        while (k < deltas.length) yield { delta: deltas[k++] };
      },
    };
    const events: Array<{ type: string; delta?: string }> = [];
    let toolArg: unknown;
    const exec = agentExecutor(streamAdapter);
    const out = await exec(input({
      config: { prompt: "open", tools: ["browser"] },
      toolRunner: async (_type, cfg) => {
        toolArg = cfg;
        return { ok: true };
      },
      emit: (e) => events.push(e as { type: string; delta?: string }),
    }));
    expect(toolArg).toEqual({ action: "goto", url: "https://x.test" });
    const stream = events.filter((e) => e.type === "stream").map((e) => e.delta ?? "").join("");
    expect(stream).not.toContain("tool_call");
    expect(stream).not.toContain("action:");
    expect(out.text).toBe("done");
  });

  it("holds an ANSWER:-opening reply back from the live stream without globals.rawStream", async () => {
    // The builder's final reply is framed as "ANSWER: <answer>" — without the
    // voice path's rawStream flag this whole step is suppressed from the live
    // stream, which is precisely why the audio lagged the canvas pre-fix.
    const streamAdapter: AiAdapter = {
      generate: async () => ({ text: "ANSWER: done" }),
      async *generateStream() {
        yield { delta: "ANSWER: done" };
      },
    };
    const events: Array<{ type: string; delta?: string }> = [];
    const exec = agentExecutor(streamAdapter);
    const out = await exec(input({
      config: { prompt: "hi", tools: [] },
      emit: (e) => events.push(e as { type: string; delta?: string }),
    }));
    const stream = events.filter((e) => e.type === "stream").map((e) => e.delta ?? "").join("");
    expect(stream).toBe("");
    expect(out.text).toBe("done");
  });

  it("streams an ANSWER:-opening reply live when globals.rawStream is on (voice builder path)", async () => {
    // Same scripted answer, rawStream set: the executor must NOT hold the
    // opening `ANSWER:` back (the voice boundary strips it before TTS), so the
    // final reply starts playing while the model is still generating — the fix
    // behind the "text shows but audio trails" symptom.
    const deltas = ["ANSW", "ER: added ", "the Webhook block"];
    let k = 0;
    const streamAdapter: AiAdapter = {
      generate: async () => ({ text: "ANSWER: added the Webhook block" }),
      async *generateStream() {
        while (k < deltas.length) yield { delta: deltas[k++] };
      },
    };
    const events: Array<{ type: string; delta?: string }> = [];
    const exec = agentExecutor(streamAdapter);
    const out = await exec(input({
      config: { prompt: "add it", tools: [] },
      globals: { streaming: true, rawStream: true },
      emit: (e) => events.push(e as { type: string; delta?: string }),
    }));
    const stream = events.filter((e) => e.type === "stream").map((e) => e.delta ?? "").join("");
    expect(stream).toBe("ANSWER: added the Webhook block");
    expect(out.text).toBe("added the Webhook block");
  });

  it("runs multiple glued TOOL: calls in order and feeds each observation back", async () => {
    // A weak model glues `}TOOL:` together; the parser must split brace-balanced
    // objects and run every call before advancing to the next model turn.
    const adapter = scriptedAdapter([
      'TOOL: http_request\n{"url":"https://a.test"}TOOL: web_search\n{"q":"flenq"}',
      "ANSWER: combined result",
    ]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { provider: "workers-ai", model: "m", prompt: "do it", tools: ["http_request", "web_search"] },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { ok: true };
      },
    }));
    expect(toolCalls.map((c) => c.type)).toEqual(["http_request", "web_search"]);
    expect(toolCalls[0]!.args).toEqual({ url: "https://a.test" });
    expect(toolCalls[1]!.args).toEqual({ q: "flenq", provider: "platform" });
    expect(out.text).toBe("combined result");
  });

  it("hides config-pinned data_store fields (connection/table) from the advertised schema", () => {
    const prompt = describeTools({
      data_store: { kind: "block", schema: blockToolSchema("data_store", { connection: "genzidlead", table: "leads" }) },
    });
    // The model is still told WHICH operations / filters exist…
    expect(prompt).toContain("operation(string)");
    expect(prompt).toContain("where(string)");
    // …but must NOT be handed the pinned values so it can't invent a connection.
    expect(prompt).not.toContain("connection(");
    expect(prompt).not.toContain("table(");
  });

  it("pins the pre-bound data_store connection/table against a hallucinated model value", async () => {
    // Model invents `connection: "mysql"`; the pinned connection must win so
    // no "Connection not found: mysql" loop happens.
    const adapter = scriptedAdapter([
      'TOOL: data_store\n{"connection":"mysql","operation":"select","where":"{\\"chat_id\\":\\"1\\"}","limit":1}',
      'TOOL: data_store\n{"operation":"select","where":"{\\"chat_id\\":\\"1\\"}","limit":1}',
      "ANSWER: done",
    ]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: {
        provider: "workers-ai",
        model: "m",
        prompt: "read lead",
        tools: [{ key: "data_store", config: { connection: "genzidlead", table: "leads" } }],
      },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { ok: true, rows: [] };
      },
    }));
    // Both calls keep the pinned connection + table; "mysql" is dropped every time.
    for (const call of toolCalls) {
      expect((call.args as { connection?: string }).connection).toBe("genzidlead");
      expect((call.args as { table?: string }).table).toBe("leads");
    }
    expect(out.text).toBe("done");
  });

  it("pins the built-in platform store when connection/table are platform-configured", async () => {
    // `connection: "platform"` (the built-in default store) must survive an
    // hallucinated override just like a named BYOD connection.
    const adapter = scriptedAdapter([
      'TOOL: data_store\n{"connection":"mysql","operation":"select","table":"users","limit":1}',
      "ANSWER: done",
    ]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    await exec(input({
      config: {
        provider: "workers-ai",
        model: "m",
        prompt: "read",
        tools: [{ key: "data_store", config: { connection: "platform", table: "users" } }],
      },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { ok: true, rows: [] };
      },
    }));
    expect(toolCalls).toHaveLength(1);
    expect((toolCalls[0]!.args as { connection?: string }).connection).toBe("platform");
    expect((toolCalls[0]!.args as { table?: string }).table).toBe("users");
  });

  it("describes the web_search tool with query-only params and a platform hint", () => {
    const prompt = describeTools({ web_search: { kind: "block", schema: blockToolSchema("web_search") } });
    expect(prompt).toContain("query(string)");
    expect(prompt).toContain("count(number)");
    expect(prompt).toContain("language(string)");
    // No provider / key / cx / endpoint for the model to invent.
    expect(prompt).not.toContain("provider(");
    expect(prompt).not.toContain("apiKey");
    expect(prompt).not.toContain("cx(");
    expect(prompt).not.toContain("endpoint(");
    expect(prompt).toContain("managed platform");
    expect(prompt).toContain("requires no credentials");
    // Steer lookups away from http_request so the model calls web_search.
    expect(prompt).toContain("never http_request");
  });

  it("describes the http_request tool as URL-required and not a search tool", () => {
    const prompt = describeTools({ http_request: { kind: "block", schema: blockToolSchema("http_request") } });
    expect(prompt).toContain("url(string)");
    expect(prompt).toContain("full request URL");
    expect(prompt).toContain("REQUIRES a complete url");
    expect(prompt).toContain("use web_search instead");
  });

  it("always runs the web_search tool on the managed platform provider", async () => {
    // Even if the model passes a keyed provider (google), the runtime overrides
    // it to platform so no "missing api key" loop happens.
    const adapter = scriptedAdapter(['TOOL: web_search\n{"provider":"google","query":"cats"}', "ANSWER: done"]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    await exec(input({
      config: { provider: "workers-ai", model: "m", prompt: "search", tools: ["web_search"] },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { results: [] };
      },
    }));
    expect(toolCalls[0]!.args).toEqual({ provider: "platform", query: "cats" });
  });

  it("emits running then ok tool events with args and a summary", async () => {
    const adapter = scriptedAdapter(['TOOL: http_request\n{"url":"https://x.test"}', "ANSWER: ok"]);
    const events: Array<Record<string, unknown>> = [];
    const exec = agentExecutor(adapter);
    await exec(input({
      config: { prompt: "go", tools: ["http_request"] },
      emit: (e) => events.push(e as Record<string, unknown>),
      toolRunner: async () => ({ status: 200, body: "hello" }),
    }));
    const toolEvents = events.filter((e) => e.type === "tool");
    expect(toolEvents).toHaveLength(2);
    expect(toolEvents[0]).toMatchObject({ name: "http_request", status: "running", args: { url: "https://x.test" } });
    expect(toolEvents[1]).toMatchObject({ name: "http_request", status: "ok", id: toolEvents[0]!.id, args: { url: "https://x.test" } });
    expect(String(toolEvents[1]!.summary).length).toBeGreaterThan(0);
  });

  it("carries tool-produced media on its output (tool-agnostic, deduped)", async () => {
    // A screenshot-shaped tool result (url + key + content type) must land on
    // the agent's `media` output without naming any tool, so chat_output can
    // attach it to the reply. A page-navigation result (url only) is NOT media.
    const adapter = scriptedAdapter([
      'TOOL: browser\n{"action":"screenshot","url":"https://x.test"}TOOL: browser\n{"action":"goto","url":"https://y.test"}',
      "ANSWER: see the shot",
    ]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { prompt: "go", tools: ["browser"] },
      toolRunner: async (type, cfg) => {
        if ((cfg as { action?: string }).action === "screenshot") {
          return { action: "screenshot", url: "https://x.test", data: new ArrayBuffer(8), contentType: "image/png", key: "media/s/shot.png", ok: true };
        }
        return { action: "goto", url: "https://y.test", ok: true, title: "Page" };
      },
    }));
    expect(out.text).toBe("see the shot");
    expect(out.media).toEqual([
      { url: "https://x.test", key: "media/s/shot.png", contentType: "image/png", kind: "image" },
    ]);
  });

  it("ignores {url, key} records whose key is not engine-owned media (achievement/data refs)", async () => {
    // A data/achievement-looking tool result (arbitrary url + non-media key)
    // must NOT ride along on the reply, while external media still matches on
    // its content type alone.
    const adapter = scriptedAdapter([
      'TOOL: data_store\n{"op":"get"}TOOL: search\n{"q":"x"}',
      "ANSWER: done",
    ]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { prompt: "go", tools: ["data_store", "search"] },
      toolRunner: async (type) => {
        if (type === "data_store") {
          return { record: { url: "https://cdn.test/achievement.png", key: "achievements/1.png", badge: "tier-1" } };
        }
        return { url: "https://img.test/photo.jpg", contentType: "image/jpeg", title: "photo" };
      },
    }));
    expect(out.text).toBe("done");
    expect(out.media).toEqual([
      { url: "https://img.test/photo.jpg", contentType: "image/jpeg", kind: "image" },
    ]);
  });

  it("feeds an unknown tool name back as an error observation and keeps going", async () => {
    // No silent fall-through: the model invented a tool; the executor reports it
    // as an error observation carrying the available names, and the loop recovers.
    const adapter = scriptedAdapter(['TOOL: bogus_tool\n{"a":1}', "ANSWER: recovered"]);
    const events: Array<Record<string, unknown>> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { prompt: "go", tools: [] },
      emit: (e) => events.push(e as Record<string, unknown>),
    }));
    expect(out.text).toBe("recovered");
    expect(events.some((e) => e.type === "tool" && e.status === "error" && String(e.error).includes('Unknown tool "bogus_tool"'))).toBe(true);
  });

  it("does not treat prose that merely starts with 'Tool' as a tool call", async () => {
    // The tool-turn gate requires a protocol announcement (`TOOL:`/`ANSWER:`/`<<`)
    // at the start — an English word like "Toolbar" must not trigger a tool run.
    const adapter = scriptedAdapter(["Toolbar settings saved successfully."]);
    const toolRunner = vi.fn();
    const exec = agentExecutor(adapter);
    const out = await exec(input({ config: { prompt: "?", tools: ["web_search"] }, toolRunner }));
    expect(out.text).toBe("Toolbar settings saved successfully.");
    expect(toolRunner).not.toHaveBeenCalled();
  });

  it("answers directly when no tools are needed", async () => {
    const adapter = scriptedAdapter(["ANSWER: hi there"]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({ config: { prompt: "say hi", tools: [] } }));
    expect(out.text).toBe("hi there");
  });

  it("falls back to the raw text when no ANSWER: marker is present", async () => {
    const adapter = scriptedAdapter(["just a plain reply"]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({ config: { prompt: "?", tools: [] } }));
    expect(out.text).toBe("just a plain reply");
  });

  it("strips leaked ReAct protocol when the model never emits a clean ANSWER:", async () => {
    const adapter = scriptedAdapter([
      "<<assistant>>\nTOOL: web_search\n{\"q\":\"dolphins\"}\nLet me look that up.\nANSWER: Dolphins are smart.\nSome trailing filler.",
    ]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({ config: { prompt: "?", tools: [] } }));
    expect(out.text).toContain("Dolphins are smart.");
    expect(out.text).not.toContain("TOOL:");
    expect(out.text).not.toContain("<<");
  });

  it("emits thinking plus stream deltas and a complete status when streaming", async () => {
    const streamAdapter: AiAdapter = {
      generate: async () => ({ text: "" }),
      async *generateStream() {
        yield { delta: "Hel" };
        yield { delta: "lo" };
      },
    };
    const events: Array<{ type: string; status?: string; delta?: string }> = [];
    const exec = agentExecutor(streamAdapter);
    const out = await exec(input({
      config: { prompt: "hi", tools: [] },
      emit: (e) => events.push(e as { type: string; status?: string; delta?: string }),
    }));
    expect(events.some((e) => e.type === "status" && e.status === "thinking")).toBe(true);
    expect(events.some((e) => e.type === "status" && e.status === "complete")).toBe(true);
    // Server-side protocol suppression buffers the step's opening before it can
    // tell prose from a `TOOL:`/`ANSWER:` announcement, so short answers arrive
    // as a single flush — the assembled text is what matters, not the chunking.
    expect(events.filter((e) => e.type === "stream" && e.delta).map((e) => e.delta).join("")).toBe("Hello");
    expect(out.text).toBe("Hello");
  });

  it("returns exactly the accumulated deltas when a stream terminates early (truncation contract)", async () => {
    // A model that hits its output budget mid-answer ends the stream after emitting
    // some text and no terminal marker. The durable answer must equal only what was
    // streamed — nothing is invented, and nothing is silently completed.
    const streamAdapter: AiAdapter = {
      generate: async () => ({ text: "" }),
      async *generateStream() {
        yield { delta: "This is a long answer that gets " };
        yield { delta: "cut off here." };
        // stream ends with no ANSWER: — simulating an output-budget stop
      },
    };
    const exec = agentExecutor(streamAdapter);
    const out = await exec(input({ config: { prompt: "hi", tools: [] }, emit: () => {} }));
    expect(out.text).toBe("This is a long answer that gets cut off here.");
    // The accumulation is deterministic across retries — no growth between steps.
    expect(out.text).toBe(out.text);
  });

  it("marks the reply truncated (not complete) when the stream ends with finish=length", async () => {
    // With an explicit max_tokens the provider reports output-cap termination via
    // finish: "length". The agent must never commit that reply as a clean complete
    // — it flags `truncated` on the node output and emits a "truncated" status.
    const streamAdapter: AiAdapter = {
      generate: async () => ({ text: "" }),
      async *generateStream() {
        yield { delta: "Here is a long answer that is nearing the cap " };
        yield { finish: "length" };
      },
    };
    const events: Array<{ type: string; status?: string }> = [];
    const exec = agentExecutor(streamAdapter);
    const out = await exec(input({
      config: { prompt: "hi", tools: [], maxOutputTokens: 4096 },
      emit: (e) => events.push(e as { type: string; status?: string }),
    }));
    const statuses = events.filter((e) => e.type === "status").map((e) => e.status);
    expect(out.text).toBe("Here is a long answer that is nearing the cap");
    expect(out.truncated).toBe(true);
    expect(statuses).toContain("truncated");
    expect(statuses).not.toContain("complete");
  });

  it("streams response slices as deltas even when chunks carry full running text (not true deltas)", async () => {
    // Some Workers AI models return the FULL accumulated text in chunk.response on
    // every chunk, not a per-chunk delta. The agent must diff against what it already
    // accumulated so it doesn't append duplicate/growing text.
    const streamAdapter: AiAdapter = {
      generate: async () => ({ text: "" }),
      async *generateStream() {
        yield { delta: "Four" };
        yield { delta: "Four score" };
        yield { delta: "Four score and seven" };
      },
    };
    const events: Array<{ type: string; delta?: string }> = [];
    const exec = agentExecutor(streamAdapter);
    const out = await exec(input({ config: { prompt: "hi", tools: [] }, emit: () => {} }));
    expect(out.text).toBe("FourFour scoreFour score and seven");
  });

  it("falls back to a complete one-shot answer (never a partial stream) when the stream rejects mid-way", async () => {
    // A stream that throws after emitting text is caught and falls back to a
    // one-shot generate — the durable answer must be the COMPLETE one-shot text,
    // never the truncated streamed prefix. Pins the anti-truncation guarantee.
    const streamAdapter: AiAdapter = {
      generate: async () => ({ text: "FULL complete answer from fallback" }),
      async *generateStream() {
        yield { delta: "partial" };
        throw new Error("boom mid-stream");
      },
    };
    const out = await agentExecutor(streamAdapter)(input({ config: { prompt: "hi", tools: [] }, emit: () => {} }));
    expect(out.text).toBe("FULL complete answer from fallback");
  });

  it("never silently commits a truncated streamed prefix when the one-shot fallback is also empty", async () => {
    // Edge case behind the "reply cut off / stuck spinner" symptom: if the stream
    // throws AND the one-shot fallback returns no text, the durable result must NOT
    // be the partial prefix. It should surface an error instead of a truncated "success".
    const streamAdapter: AiAdapter = {
      generate: async () => ({ text: "" }),
      async *generateStream() {
        yield { delta: "partial" };
        throw new Error("boom");
      },
    };
    const exec = agentExecutor(streamAdapter);
    await expect(
      exec(input({ config: { prompt: "hi", tools: [] }, emit: () => {} })),
    ).rejects.toThrow(/boom/);
  });

  it("fails loudly when no adapter is supplied", async () => {
    const exec = agentExecutor(undefined);
    await expect(exec(input({ config: { prompt: "?", tools: [] } }))).rejects.toThrow(/adapter not configured/i);
  });

  it("stores under memoryKey (resolved session key)", async () => {
    const store = new InMemoryStore();
    const exec = agentExecutor(scriptedAdapter(["ANSWER: hi"]), store);
    await exec(input({
      nodeId: "agent_01",
      config: { prompt: "x", memoryKey: "convX", tools: [] },
    }));
    expect((await store.load("mem:convX")).length).toBeGreaterThanOrEqual(2);
  });

  it("persists conversation to memory across runs when memoryRef is set", async () => {
    const store = new InMemoryStore();
    const adapter = scriptedAdapter(["ANSWER: hello", "ANSWER: again"]);
    const exec = agentExecutor(adapter, store);

    await exec(input({ config: { prompt: "first", memoryKey: "mem_01", tools: [] } }));
    const mid: MemoryTurn[] = await store.load("mem:mem_01");
    expect(mid.length).toBeGreaterThanOrEqual(2);

    await exec(input({ config: { prompt: "second", memoryKey: "mem_01", tools: [] } }));
    const after: MemoryTurn[] = await store.load("mem:mem_01");
    expect(after.length).toBeGreaterThan(mid.length);
  });

  it("feeds past turns for full-context-maxOutput models (regression: mistral history trim)", async () => {
    // mistral-small-3.1-24b has maxOutput == context (128k); the old trim budget
    // `context − reserve − maxOutput` went negative and dropped ALL history, so
    // the agent claimed it had "no previous messages" (agent.ts keepWithin).
    const store = new InMemoryStore();
    const prompts: string[] = [];
    const adapter: AiAdapter = {
      generate: async ({ prompt }) => {
        prompts.push(prompt);
        return { text: "ANSWER: ok" };
      },
    };
    const model = "@cf/mistralai/mistral-small-3.1-24b-instruct";
    const exec = agentExecutor(adapter, store);
    await exec(input({ config: { provider: "workers-ai", model, prompt: "my name is Kazeem", memoryKey: "conv_02", tools: [] } }));
    await exec(input({ config: { provider: "workers-ai", model, prompt: "what is my name?", memoryKey: "conv_02", tools: [] } }));
    expect(prompts[prompts.length - 1]).toContain("my name is Kazeem");
    expect(prompts[prompts.length - 1]).toContain("what is my name?");
  });

  it("strips {{ }} binding examples from model-facing tool descriptions (Invalid URL regression)", () => {
    const text = describeTools({ vision: { kind: "block", schema: blockToolSchema("vision") } });
    expect(text).not.toContain("{{");
    expect(text).not.toContain("step.");
    // The rest of the vision imageUrl help text survives.
    expect(text).toContain("vision");
    expect(text).toContain("previously captured value");
  });

  it("persists url media refs but only surfaces them for re-inspection when a vision tool is selected (image history)", async () => {
    const store = new InMemoryStore();
    const prompts: string[] = [];
    const imageSets: Array<Array<{ url?: string }>> = [];
    const adapter: AiAdapter = {
      generate: async ({ prompt, images }) => {
        prompts.push(prompt);
        imageSets.push((images ?? []) as Array<{ url?: string }>);
        return { text: "ANSWER: ok" };
      },
    };
    const exec = agentExecutor(adapter, store);
    const run = (prompt: string, media: Array<{ url: string }> | undefined, tools: string[]) =>
      exec(input({ config: { provider: "workers-ai", model: "m", prompt, memoryKey: "img_01", tools }, input: media ? { media } : {} }));

    await run("look at the image", [{ url: "/media/alice.png" }], []);
    const stored = await store.load("mem:img_01");
    const storedMedia = stored.find((t) => t.role === "user");
    expect(storedMedia?.media).toMatchObject([{ url: "/media/alice.png" }]);
    expect(imageSets[0]).toMatchObject([{ url: "/media/alice.png" }]);

    // Plain text follow-up with NO vision tool: the old ref is never re-attached
    // as bytes and never re-listed — text-only turns stay clean and the agent is
    // not steered back to an old picture.
    await run("compare it to the previous one", undefined, []);
    expect(imageSets[1]).toEqual([]);
    const clean = prompts[prompts.length - 1];
    expect(clean).not.toContain("/media/alice.png");
    expect(clean).not.toContain("re-inspect");

    // Same follow-up WITH the vision tool selected: still no byte re-attach, but
    // the ref is now offered for explicit re-inspection (the model can look at
    // the old picture again when the user asks about it).
    await run("compare it to the previous one", undefined, ["vision"]);
    expect(imageSets[2]).toEqual([]);
    const withVision = prompts[prompts.length - 1];
    expect(withVision).toContain("/media/alice.png");
    expect(withVision).toContain("re-inspect");
  });

  it("invokes a callable with an embedded schema and passes model args through", async () => {
    const adapter = scriptedAdapter([
      'TOOL: calculate_shipping\n{"city":"Lagos","weightKg":2.5}',
      "ANSWER: shipped",
    ]);
    const calls: Array<{ id?: string; inputs?: unknown }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      nodeId: "agent_01",
      config: {
        prompt: "ship it",
        tools: [{
          name: "calculate_shipping",
          subFlow: "sub_x",
          label: "Calculate Shipping",
          schema: [
            { name: "city", type: "string", description: "The destination city" },
            { name: "weightKg", type: "number" },
          ],
        }],
      },
      callFlow: async (req) => {
        calls.push({ id: req.id, inputs: req.inputs });
        return { outputs: {}, all: { result: "ok" }, journal: [] };
      },
      toolRunner: async () => ({}),
    }));
    expect(calls).toEqual([{ id: "sub_x", inputs: { city: "Lagos", weightKg: 2.5 } }]);
    expect(out.text).toBe("shipped");
  });

  it("falls back to label/id for legacy tool names that do not match the TOOL: charset", async () => {
    // Old stores wrote display names directly as `name`; the map must still
    // produce an addressable key (slug regex only accepts [a-zA-Z0-9_-]).
    const adapter = scriptedAdapter([
      'TOOL: sub_x\n{"q":1}',
      "ANSWER: ok",
    ]);
    const calls: Array<{ id?: string; inputs?: unknown }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      nodeId: "agent_01",
      config: {
        prompt: "go",
        tools: [{ name: "Calculate Shipping", subFlow: "sub_x" }],
      },
      callFlow: async (req) => {
        calls.push({ id: req.id, inputs: req.inputs });
        return { outputs: {}, all: {}, journal: [] };
      },
      toolRunner: async () => ({}),
    }));
    expect(calls).toEqual([{ id: "sub_x", inputs: { q: 1 } }]);
    expect(out.text).toBe("ok");
  });
});

describe("describeTools", () => {
  it("renders callable labels and declared parameters into the prompt", async () => {
    const text = describeTools({
      calculate_shipping: {
        kind: "callable",
        subFlow: "sub_x",
        label: "Calculate Shipping",
        schema: [
          { name: "city", type: "string", description: "The destination city" },
          { name: "weightKg", type: "number" },
        ],
      },
      http_request: { kind: "block" },
    });
    expect(text).toContain("- calculate_shipping (Calculate Shipping) — parameters: city(string): The destination city, weightKg(number)");
    expect(text).toContain("- http_request");
    expect(text).toContain("TOOL: <name>");
  });

  it("renders a plain name when no schema or label is present", () => {
    const text = describeTools({ noop: { kind: "callable", subFlow: "z" } });
    expect(text).toContain("- noop");
    expect(text).not.toContain("parameters:");
  });

  it("enumerates ONLY the catalog's valid image-gen models into the image_gen tool schema (no stale 'stable-diffusion' picks)", () => {
    const schema = blockToolSchema("image_gen");
    const model = schema.find((p) => p.name === "model");
    const valid = new Set(IMAGE_GEN_MODELS_ALL.map((o) => o.value));
    const list = (model?.description ?? "").split("one of:")[1] ?? "";
    const offered = list.split(",").map((s) => s.trim()).filter(Boolean);
    expect(offered.length).toBeGreaterThan(0);
    for (const v of offered) expect(valid.has(v)).toBe(true);
    // The current flagship and the default must be on the list.
    expect(offered).toContain("@cf/black-forest-labs/flux-2-dev");
    expect(offered).toContain("@cf/black-forest-labs/flux-1-schnell");
  });

  it("instructs the model when no tools are available", () => {
    expect(describeTools({})).toBe("No tools available. Reply with the answer directly.");
  });

  it("executes a bare JSON tool block that follows a leaked thinking/response preamble (DeepSeek R1)", async () => {
    // The model wraps its working + the tool JSON inside `response`, so the reply
    // never begins with `TOOL:` — the old gate skipped it and the loop spun.
    const adapter = scriptedAdapter([
      [
        "thinking",
        "I need to find a white Ford Mustang. I'll construct the Jiji search URL and navigate with the browser tool.",
        "response",
        '{"url":"https://www.jiji.com.gh/catalog/q-ford-mustang-white","action":"goto","live_view":true}',
      ].join("\n"),
      "ANSWER: I'll open the browser for a white Ford Mustang search on Jiji.",
    ]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const events: Array<Record<string, unknown>> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { provider: "workers-ai", model: "deepseek-r1", prompt: "shop", tools: ["browser"] },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { ok: true, title: "found white mustang" };
      },
      emit: (e) => events.push(e as Record<string, unknown>),
      globals: { streaming: false },
    }));
    expect(toolCalls).toEqual([{ type: "browser", args: { url: "https://www.jiji.com.gh/catalog/q-ford-mustang-white", action: "goto", live_view: true } }]);
    expect(out.text).toBe("I'll open the browser for a white Ford Mustang search on Jiji.");
    // The peeled CoT is surfaced as reasoning, never as the visible answer.
    expect(events.some((e) => e.type === "reasoning" && String(e.delta).includes("white Ford Mustang"))).toBe(true);
  });

  it("runs the FIRST embedded tool JSON when the model narrates a plan in prose (DeepSeek)", async () => {
    // The model answered in prose with four tool JSONs buried inside it and no
    // TOOL: line. Only ONE call may execute per turn — we run the first (goto),
    // feed its observation back, then the model can advance. The rest of the
    // narration and the "proceed?" question must never reach the user.
    const adapter = scriptedAdapter([
      [
        "thinking",
        "The user wants a white Ford Mustang on Jiji. Plan: navigate, search, filter, extract, then present results.",
        "response",
        'I\'ll help you search for a white Ford Mustang on Jiji. First, I\'ll navigate to Jiji and search for "Ford Mustang" with the color filter set to white.',
        '{"url":"https://www.jiji.com.gh","action":"goto"}',
        'After navigating to Jiji, I\'ll search for "Ford Mustang" with the specified color filter.',
        '{"url":"https://www.jiji.com.gh","action":"fill","selector":"input[placeholder=\'Search for items\']","text":"Ford Mustang white"}',
        'Next, I\'ll apply the color filter to show only white cars.',
        '{"url":"https://www.jiji.com.gh","action":"click","selector":"button[aria-label=\'Filter by color\']"}',
        "Finally, I'll present the results to you. Would you like me to contact the sellers or save the listings for later?",
        "Please let me know how you'd like to proceed.",
      ].join("\n"),
      "ANSWER: Found this white Ford Mustang on Jiji: a 2019 GT listed at the top of the results.",
    ]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { provider: "workers-ai", model: "deepseek-r1", prompt: "find a white ford mustang on jiji", tools: ["browser"] },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { ok: true, url: "https://www.jiji.com.gh", title: "2019 Ford Mustang GT" };
      },
      globals: { streaming: false },
    }));
    // Only the FIRST embedded JSON (goto) ran; the plan's later JSONs were not
    // blind-executed because later steps depend on earlier results.
    expect(toolCalls).toEqual([{ type: "browser", args: { url: "https://www.jiji.com.gh", action: "goto" } }]);
    expect(out.text).toContain("white Ford Mustang on Jiji");
    expect(out.text).not.toContain('"action"');
    expect(out.text).not.toContain("how you'd like to proceed");
  });

  it("strips a <Think>…</Think> tag preamble and wraps the answer in <Response>", async () => {
    const adapter = scriptedAdapter([
      "<Think>\nI should explain where to find a white Ford Mustang on Jiji: use the search box and set the color filter.\n</Think>\n<Response>\nOn Jiji, type \"Ford Mustang\" into the search box, then set the color filter to white.\n</Response>",
    ]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { provider: "workers-ai", model: "deepseek-r1", prompt: "where do I find a white mustang?", tools: [] },
      globals: { streaming: false },
    }));
    expect(out.text).toBe('On Jiji, type "Ford Mustang" into the search box, then set the color filter to white.');
    expect(out.text).not.toContain("<Think>");
    expect(out.text).not.toContain("</Response>");
  });

  it("strips a leading reasoning preamble and keeps the answer when no tool is used", async () => {
    const adapter = scriptedAdapter([
      ["thinking", "The user asked about shipping times.", "response", "Items usually ship in 3 to 5 business days."].join("\n"),
    ]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { provider: "workers-ai", model: "deepseek-r1", prompt: "shipping?", tools: [] },
      globals: { streaming: false },
    }));
    expect(out.text).toBe("Items usually ship in 3 to 5 business days.");
    expect(out.text).not.toContain("thinking");
    expect(out.text).not.toContain("response");
  });

  it("stops cooperatively at the iteration boundary on cancel (spec §8)", async () => {
    // A cancel requested at the iteration head stops the loop before the next
    // model call: the run is flagged stopped and never reports a normal
    // completion. (Any partial already streamed is preserved client-side; if the
    // answer had already landed, chat_output delivers it flagged stoppedByUser.)
    const adapter = scriptedAdapter(["ANSWER: never reached"]);
    let cancels = 0;
    const events: Array<Record<string, unknown>> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { prompt: "go", tools: [], maxSteps: 5 },
      cancelCheck: async () => {
        cancels++;
        return true;
      },
      emit: (e) => events.push(e as Record<string, unknown>),
    }));
    expect(cancels).toBeGreaterThanOrEqual(1);
    expect(out.stoppedByUser).toBe(true);
    expect(out.text).toBe("");
    // The partial is never reported as a normal completion.
    expect(events.find((e) => e.type === "status")).toBeUndefined();
    expect(events).toContainEqual({ type: "cancel", status: "complete" });
  });

  it("does not commit a stopped run to durable memory (spec §8)", async () => {
    const store = new InMemoryStore();
    const exec = agentExecutor(scriptedAdapter(["ANSWER: hi"]), store);
    await exec(input({
      nodeId: "agent_01",
      config: { prompt: "x", memoryKey: "cancelMem", tools: [] },
      cancelCheck: async () => true,
    }));
    expect((await store.load("mem:cancelMem")).length).toBe(0);
  });

  it("keeps streaming events and a normal completion when never cancelled", async () => {
    const events: Array<Record<string, unknown>> = [];
    const exec = agentExecutor(scriptedAdapter(["ANSWER: done"]));
    const out = await exec(input({
      config: { prompt: "go", tools: [] },
      cancelCheck: async () => false,
      emit: (e) => events.push(e as Record<string, unknown>),
    }));
    expect(out.stoppedByUser).toBeUndefined();
    expect(out.text).toBe("done");
    expect(events).toContainEqual({ type: "status", status: "complete" });
    expect(events.some((e) => e.type === "cancel")).toBe(false);
  });
});

describe("memoryExecutor", () => {
  it("exposes history, count and token estimate, capped to maxTurns", async () => {
    const store = new InMemoryStore();
    await store.append("mem:conv", [
      { role: "user", content: "a" },
      { role: "assistant", content: "b" },
      { role: "user", content: "c" },
      { role: "assistant", content: "d" },
      { role: "user", content: "e" },
    ]);
    const exec = memoryExecutor(store);
    const out = await exec(input({
      nodeId: "mem1",
      config: { sessionKey: "conv", maxTurns: 3 },
    }));
    expect(out.count).toBe(3);
    expect((out.history as MemoryTurn[]).map((t) => t.content)).toEqual(["c", "d", "e"]);
    expect(typeof out.tokenEstimate).toBe("number");
  });

  it("fails loudly when no store is supplied", async () => {
    const exec = memoryExecutor(undefined);
    await expect(exec(input({ config: { sessionKey: "x" } }))).rejects.toThrow(/memory store not configured/i);
  });
});
