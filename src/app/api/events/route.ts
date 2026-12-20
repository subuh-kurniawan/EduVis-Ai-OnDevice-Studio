import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { subscribeSyncEvents, type WorkspaceSyncEvent } from "@/lib/sync-bus";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Endpoint Server-Sent Events (SSE) untuk sinkronisasi real-time antar tab & perangkat LAN.
 * Event dibatasi per `session.id` (kecuali admin natif) dan mengirim heartbeat tiap 25 detik
 * agar koneksi tidak diputus oleh proxy/browser idle timeout.
 */
export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const nativeAdmin = isNativeAdmin(req);
  const encoder = new TextEncoder();

  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (eventName: string, payload: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`),
          );
        } catch {
          // stream already closed
        }
      };

      if (req.signal.aborted) {
        closed = true;
        try {
          controller.close();
        } catch {
          // ignore
        }
        return;
      }

      send("ready", { connectedAt: Date.now() });

      const unsubscribe = subscribeSyncEvents((ev: WorkspaceSyncEvent) => {
        // Scope events to the same browser session owner (or all for native admin)
        if (!nativeAdmin && ev.ownerId && ev.ownerId !== session.id) {
          return;
        }
        send("sync", ev);
      });

      const heartbeat = setInterval(() => {
        send("ping", { t: Date.now() });
      }, 25_000);

      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // ignore
        }
      };

      req.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() {
      cleanup?.();
    },
  });

  const response = new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
  return setBrowserSessionCookie(response, session.id);
}
