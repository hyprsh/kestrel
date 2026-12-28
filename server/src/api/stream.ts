import type { Resource } from "./contract/route.ts";

export interface StreamOptions {
  /** How often the snapshots are compared with what was sent. */
  snapshotMs?: number;
  /** The gap after which an idle stream writes a comment line, so proxies keep it open. */
  heartbeatMs?: number;
}

/** What the open streams are told: `changed` hints, one-off frames and the live states that have snapshot frames. */
export function createStream({
  snapshotMs = 2000,
  heartbeatMs = 15_000,
}: StreamOptions = {}) {
  const listeners = new Set<(event: string, data: string) => void>();
  const closers = new Set<() => void>();
  const snapshots = new Map<string, () => unknown>();

  function send(event: string, data: unknown): void {
    if (!listeners.size) return;
    const text = JSON.stringify(data);
    for (const listener of listeners) listener(event, text);
  }

  // A pack's Import records an event per episode: the same hint goes out once.
  const hints = new Set<string>();
  function changed(resource: Resource, id: number | null = null): void {
    if (!hints.size) {
      queueMicrotask(() => {
        for (const hint of hints) send("changed", JSON.parse(hint));
        hints.clear();
      });
    }
    hints.add(JSON.stringify({ resource, id }));
  }

  return {
    send,
    changed,
    /** `read` gives the state now; it is sent on connect and whenever it changes. */
    snapshot(event: string, read: () => unknown): void {
      snapshots.set(event, read);
    },

    response(request: Request): Response {
      const encoder = new TextEncoder();
      const sent = new Map<string, string>();
      let close = () => {};
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          let last = Date.now();
          const write = (text: string) => {
            last = Date.now();
            controller.enqueue(encoder.encode(text));
          };
          const frame = (event: string, data: string) =>
            write(`event: ${event}\ndata: ${data}\n\n`);
          const tick = () => {
            for (const [event, read] of snapshots) {
              try {
                const data = JSON.stringify(read());
                if (sent.get(event) === data) continue;
                sent.set(event, data);
                frame(event, data);
              } catch (error) {
                console.error(`stream: reading ${event} failed:`, error);
              }
            }
            if (Date.now() - last >= heartbeatMs) write(": heartbeat\n\n");
          };
          listeners.add(frame);
          const timer = setInterval(tick, Math.min(snapshotMs, heartbeatMs));
          close = () => {
            clearInterval(timer);
            listeners.delete(frame);
            closers.delete(end);
            request.signal.removeEventListener("abort", close);
          };
          const end = () => {
            close();
            controller.close();
          };
          closers.add(end);
          request.signal.addEventListener("abort", close);
          write(": open\n\n");
          tick();
        },
        cancel: () => close(),
      });
      return new Response(body, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          "X-Accel-Buffering": "no",
        },
      });
    },

    /** Ends every open stream, so the server can stop. */
    close(): void {
      for (const end of [...closers]) end();
    },
  };
}

export type Stream = ReturnType<typeof createStream>;
