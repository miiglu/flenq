import { isbot } from "isbot";
import { renderToReadableStream } from "react-dom/server";
import { ServerRouter } from "react-router";
import type { EntryContext } from "react-router";

export default async function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  routerContext: EntryContext,
) {
  // Official Carbon SSR theming: resolve the saved theme from the cookie so the
  // server-rendered HTML (html attribute + <Theme> wrappers) matches the client.
  const cookie = request.headers.get("cookie") ?? "";
  const match = /flenq-theme=(white|g100)/.exec(cookie);
  (globalThis as Record<string, unknown>).__FLENQ_SSR_THEME__ = match?.[1] ?? "white";

  // Chrome DevTools well-known probe — return 204, not 500 (no route)
  if (new URL(request.url).pathname.startsWith("/.well-known/")) {
    return new Response(null, { status: 204 });
  }
  const userAgent = request.headers.get("user-agent");
  const isBot = isbot(userAgent ?? "");

  // For Cloudflare Workers (edge runtime) use ReadableStream, not Node PipeableStream.
  // This avoids "renderToPipeableStream is not a function" / CJS named export issues
  // when Vite's dev server runs inside workerd (see remix-run/react-router#12660).
  const stream = await renderToReadableStream(
    <ServerRouter context={routerContext} url={request.url} />,
    {
      onError(error: unknown) {
        console.error(error);
        responseStatusCode = 500;
      },
    },
  );

  if (isBot) {
    await stream.allReady;
  }

  responseHeaders.set("Content-Type", "text/html");

  return new Response(stream, {
    headers: responseHeaders,
    status: responseStatusCode,
  });
}
