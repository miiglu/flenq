import { defineConfig } from "drizzle-kit";

/**
 * Generates D1 migration `.sql` from `src/db/schema.ts`.
 *
 * For D1 we only `generate` — migrations are applied in CI via
 * `wrangler d1 migrations apply`. The dbCredentials url is a placeholder for
 * the sqlite dialect; it is never connected to (no `push`/`studio` for D1).
 */
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./migrations",
  dbCredentials: {
    url: "file:./sqlite.db",
  },
});
