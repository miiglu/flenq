/* CORS for the public chat page. Echoes the request origin + credentials (a
   wildcard is rejected for credentialed requests). Responses returned by the
   engine service binding have IMMUTABLE headers — setting on them throws
   "Can't modify immutable headers" and would 500 the proxy — so `withCorsHeaders`
   stamps in place when possible and otherwise clones into a fresh Response. */

export function corsOptionsResponse(origin: string): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Credentials": origin !== "*" ? "true" : "false",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "content-type, x-user-id, x-user-role, authorization",
      "Access-Control-Max-Age": "86400",
      ...(origin !== "*" ? { Vary: "Origin" } : {}),
    },
  });
}

/** Attach CORS headers to a response, cloning if its headers are immutable. */
export function withCorsHeaders(res: Response, origin: string | undefined): Response {
  const set = (h: Headers) => {
    if (origin) {
      h.set("Access-Control-Allow-Origin", origin);
      h.set("Access-Control-Allow-Credentials", "true");
      h.set("Vary", "Origin");
    } else {
      h.set("Access-Control-Allow-Origin", "*");
    }
    h.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    h.set("Access-Control-Allow-Headers", "content-type, x-user-id, x-user-role, authorization");
    h.set("Access-Control-Max-Age", "86400");
  };
  try {
    set(res.headers);
    return res;
  } catch {
    const headers = new Headers(res.headers);
    set(headers);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }
}