/**
 * `GET /api/events` — the one live stream (Server-Sent Events).
 *
 * Each open stream is one subscriber on the event bus. Bun 1.3.11 cuts a connection that is
 * silent for longer than its idle timeout (measured: about 4 s at `idleTimeout: 1`, 10 s by
 * default), so the stream turns the timeout off for its own request with
 * `server.timeout(req, 0)` and still sends a comment heartbeat, which keeps proxies and the
 * browser's own watchdog happy.
 */
import { LIVE_EVENT_TYPES } from "../../../../apps/studio/src/lib/contract.ts";
import { baseHeaders, type RouteContext } from "./http.ts";

export const DEFAULT_HEARTBEAT_MS = 15_000;

/** How long the browser waits before reconnecting a dropped stream. */
const RETRY_MS = 2000;

const KNOWN = new Set<string>(LIVE_EVENT_TYPES);

export function serveEvents({ req, app, server }: RouteContext): Response {
  const headers = baseHeaders({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
  });
  if (req.method === "HEAD") return new Response(null, { headers });

  server.timeout(req, 0);

  const encoder = new TextEncoder();
  let close = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          close();
        }
      };

      const unsubscribe = app.bus.subscribe((event) => {
        if (KNOWN.has(event.type)) send(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
      });
      const heartbeat = setInterval(() => send(": ping\n\n"), app.heartbeatMs);

      close = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        clearInterval(heartbeat);
        app.streams.delete(close);
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      };
      app.streams.add(close);
      req.signal.addEventListener("abort", close, { once: true });

      // First bytes flush the headers, so EventSource fires `open` at once.
      send(`retry: ${RETRY_MS}\n: connected\n\n`);
    },
    cancel() {
      close();
    },
  });

  return new Response(stream, { headers });
}
