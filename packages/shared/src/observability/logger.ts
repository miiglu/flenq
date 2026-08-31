export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogFields {
  [key: string]: unknown;
}

/** A single structured log record (serialized to one JSON line at emit time). */
export interface LogLine {
  ts: string;
  level: LogLevel;
  /** Machine-readable event name, e.g. "instance.created", "poll.alarm.failed". */
  event: string;
  message?: string;
  /** Worker/service tag, e.g. "engine", "api". */
  service?: string;
  /** Correlation id — inbound event_id, instance_id, or request trace. */
  trace?: string;
  [key: string]: unknown;
}

export interface LoggerOptions {
  service?: string;
  level?: LogLevel;
  trace?: string;
  /** Fields merged into every emitted line. */
  context?: LogFields;
  /** Alternate sink (tests substitute a capture array; default is console). */
  sink?: (line: LogLine) => void;
}

export interface Logger {
  /** Bind extra fields to every line from here on. */
  child(context: LogFields): Logger;
  /** Bind a correlation id for this branch of work. */
  withTrace(trace: string): Logger;
  debug(event: string, message?: string, fields?: LogFields): void;
  info(event: string, message?: string, fields?: LogFields): void;
  warn(event: string, message?: string, fields?: LogFields): void;
  error(event: string, message?: string, fields?: LogFields): void;
}

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const DEFAULT_LEVEL: LogLevel = "info";

/** Minimal console shape — the host runtime (Workers, node) provides it. */
interface SinkConsole {
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

/** Shape `unknown` (usually an Error) as safe, serializable log fields. */
export function errorFields(err: unknown): LogFields {
  if (err instanceof Error) {
    return { err: err.message, name: err.name, stack: err.stack };
  }
  return { err };
}

function defaultSink(line: LogLine): void {
  const sink = (globalThis as unknown as { console?: SinkConsole }).console;
  if (!sink) return;
  const payload = JSON.stringify(line);
  switch (line.level) {
    case "error":
      sink.error(payload);
      break;
    case "warn":
      sink.warn(payload);
      break;
    case "debug":
      sink.debug(payload);
      break;
    default:
      sink.info(payload);
  }
}

function write(sink: ((line: LogLine) => void) | undefined, line: LogLine): void {
  if (sink) {
    sink(line);
    return;
  }
  defaultSink(line);
}

export function createLogger(opts: LoggerOptions = {}): Logger {
  const level = opts.level ?? DEFAULT_LEVEL;
  const threshold = LEVEL_ORDER[level];
  const service = opts.service;
  const trace = opts.trace;
  const context = opts.context ?? {};
  const sink = opts.sink;

  const emit = (lvl: LogLevel, event: string, message: string | undefined, fields: LogFields): void => {
    if (LEVEL_ORDER[lvl] < threshold) return;
    const line: LogLine = { ts: new Date().toISOString(), level: lvl, event, ...context, ...fields };
    if (message) line.message = message;
    if (service) line.service = service;
    if (trace) line.trace = trace;
    write(sink, line);
  };

  const base: LoggerOptions = { service, level, trace, context, sink };

  return {
    child(extra: LogFields): Logger {
      return createLogger({ ...base, context: { ...context, ...extra } });
    },
    withTrace(t: string): Logger {
      return createLogger({ ...base, trace: t });
    },
    debug: (event, message?, fields?) => emit("debug", event, message, fields ?? {}),
    info: (event, message?, fields?) => emit("info", event, message, fields ?? {}),
    warn: (event, message?, fields?) => emit("warn", event, message, fields ?? {}),
    error: (event, message?, fields?) => emit("error", event, message, fields ?? {}),
  };
}