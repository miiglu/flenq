import type { D1Database, KVNamespace, Fetcher } from "@cloudflare/workers-types";

export interface Env {
  DB: D1Database;
  SESSION_STATE: KVNamespace;
  ENGINE: Fetcher; // service binding to flenq-engine
  FLENQ_ENV: string;
  FLENQ_FLUTTERWAVE_SECRET?: string;
  FLENQ_FLUTTERWAVE_HASH?: string; // webhook verification hash
  INTERNAL_TOKEN?: string; // shared secret for /internal resolver bridge (engine → api)
  SECRETS_KEY?: string; // master key for AES-GCM per-owner secret encryption
}
