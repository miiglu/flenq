export function parsePagination(url: URL): { limit: number; offset: number } {
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "20"), 1), 100);
  const offset = Math.max(Number(url.searchParams.get("offset") ?? "0"), 0);
  return { limit: Number.isNaN(limit) ? 20 : limit, offset: Number.isNaN(offset) ? 0 : offset };
}
