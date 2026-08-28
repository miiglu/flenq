import type { Context, Next } from "hono";
import type { ZodSchema } from "zod";

export function zValidator<T>(target: "json" | "query" | "param", schema: ZodSchema<T>) {
  return async (c: Context, next: Next) => {
    let data: unknown;
    if (target === "json") data = await c.req.json().catch(() => ({}));
    else if (target === "query") {
      const sp = new URL(c.req.url).searchParams;
      const entries: [string, string][] = [];
      sp.forEach((value, key) => entries.push([key, value]));
      data = Object.fromEntries(entries);
    }
    else data = c.req.param() as unknown;

    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      return c.json({ error: "Validation failed", details: parsed.error.flatten() }, 400);
    }
    c.set(`validated_${target}` as never, parsed.data as never);
    // hono's c.req.valid is set via c.set; we also monkey-patch for convenience
    (c.req as unknown as { valid: (t: string) => T }).valid = ((t: string) => (t === target ? parsed.data : undefined)) as never;
    await next();
  };
}
