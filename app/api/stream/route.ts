import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// On Vercel the SSE response is capped at the function's max duration; the
// client EventSource reconnects transparently when the stream ends.
export const maxDuration = 300;

// Server-Sent Events: pushes a small {version, replay} payload whenever the
// store mutates (position entered, replay tick, settlement…). Clients re-fetch
// the resources they care about when the version changes.
export async function GET() {
  const store = getStore();
  const encoder = new TextEncoder();

  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      store.trackBrowserSse(1);
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };

      // Initial snapshot.
      send("state", { version: store.version, replay: store.replayState() });

      const unsubscribe = store.subscribe((version) => {
        send("state", { version, replay: store.replayState() });
      });

      const heartbeat = setInterval(() => {
        send("heartbeat", { ts: Date.now() });
      }, 15000);

      cleanup = () => {
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        store.trackBrowserSse(-1);
      };
    },
    cancel() {
      if (cleanup) cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
