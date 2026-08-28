import { it, expect } from "vitest";
import { sql } from "drizzle-orm";
it("inspect", () => {
  const s = sql`${"amountOwed"} + ${700}` as any;
  const reveal = (c:any):any => {
    if (typeof c === 'string') return c;
    if (c && typeof c === 'object') {
      if (c.chunks) return c.chunks.map((x:any)=>reveal(x)).join('');
      if (c.value !== undefined) return `[param:${c.value}]`;
      return `OBJ{${Object.keys(c).join(',')}}`;
    }
    return String(c);
  };
  const info = { keys: Object.keys(s), revealed: s.queryChunks.map((c:any)=>reveal(c)).join(''), params: Array.isArray(s.params)?s.params.length:typeof s.params };
  expect(JSON.stringify(info)).toBe("__show__");
});
