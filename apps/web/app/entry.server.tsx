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
