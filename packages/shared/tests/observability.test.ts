import { describe, it, expect } from "vitest";
import { createLogger, errorFields, type LogLine } from "../src/observability/logger";

describe("shared structured logger", () => {
  it("emits structured lines with ts/level/event and binds service + trace", () => {
    const lines: LogLine[] = [];
    const log = createLogger({ service: "engine", level: "debug", trace: "ev-1", sink: (l) => lines.push(l) });
    log.info("instance.created", "instance created", { instanceId: "i-1", ownerId: "o-1" });
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    expect(line.level).toBe("info");
    expect(line.event).toBe("instance.created");
    expect(line.message).toBe("instance created");
    expect(line.service).toBe("engine");
    expect(line.trace).toBe("ev-1");
    expect(line.instanceId).toBe("i-1");
    expect(typeof line.ts).toBe("string");
    expect(JSON.parse(JSON.stringify(line))).toEqual(line);
  });

  it("filters below the configured level threshold", () => {
    const lines: LogLine[] = [];
    const log = createLogger({ level: "warn", sink: (l) => lines.push(l) });
    log.debug("a", "ignored");
    log.info("b", "ignored");
    log.warn("c");
    log.error("d");
    expect(lines.map((l) => l.event)).toEqual(["c", "d"]);
  });

  it("child merges context fields and withTrace rebinds the correlation id", () => {
    const lines: LogLine[] = [];
    const log = createLogger({ service: "api", sink: (l) => lines.push(l) });
    const scoped = log.child({ instanceId: "i-9" }).withTrace("ev-9");
    scoped.warn("webhook.forward.failed", "forward failed", { status: 502 });
    expect(lines).toHaveLength(1);
    expect(lines[0]!.instanceId).toBe("i-9");
    expect(lines[0]!.trace).toBe("ev-9");
    expect(lines[0]!.status).toBe(502);
  });

  it("errorFields strings an Error into serializable safe fields", () => {
    const log = createLogger({ level: "error", sink: () => undefined });
    expect(() => log.error("test", undefined, errorFields(new Error("boom")))).not.toThrow();
    const err = new Error("boom");
    const fields = errorFields(err);
    expect(fields.err).toBe("boom");
    expect(fields.name).toBe("Error");
    expect(typeof fields.stack).toBe("string");
    expect(JSON.stringify(errorFields({ raw: 1 }))).toBe('{"err":{"raw":1}}');
  });
});