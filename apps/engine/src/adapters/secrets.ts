import type { Fetcher } from "@cloudflare/workers-types";

export async function fetchSecrets(
  env: { API?: Fetcher; INTERNAL_TOKEN?: string },
  ownerId: string | undefined,
  names: string[],
): Promise<Record<string, string>> {
  if (!env.API || !ownerId || names.length === 0) return {};
  const out: Record<string, string> = {};
  await Promise.all(
    names.map(async (name) => {
      const headers: Record<string, string> = { "x-owner-id": ownerId };
      if ((env as Record<string, unknown>)["INTERNAL_TOKEN"]) headers["x-flenq-internal-token"] = String((env as Record<string, unknown>)["INTERNAL_TOKEN"]);
      // Use binding name host to match other resolvers
      const res = await env.API!.fetch(`https://api/internal/secrets/${encodeURIComponent(name)}`, { headers });
      if (res.status === 404) return;
      if (!res.ok) return;
      const data = (await res.json()) as { value: string };
      if (typeof data.value === "string") out[name] = data.value;
    }),
  );
  return out;
}
