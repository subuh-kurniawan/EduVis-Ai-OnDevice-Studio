import { EventEmitter } from "node:events";

/** Event sinkronisasi real-time antar tab/perangkat pada sesi yang sama. */
export interface WorkspaceSyncEvent {
  type: "threads-changed" | "messages-changed" | "memories-changed" | "presence";
  ownerId: string | null;
  threadId?: string;
  at: number;
  /** Payload spesifik untuk event presence */
  payload?: {
    cursorX?: number;
    cursorY?: number;
    userName?: string;
    lastSeenAt?: number;
  };
}

declare global {
  var __litertSyncBus: EventEmitter | undefined;
}

/**
 * Menggunakan singleton di `globalThis` agar bus event tetap berbagi instance
 * di seluruh route handler Next.js (termasuk saat hot-reload dev).
 */
function getBus(): EventEmitter {
  if (!globalThis.__litertSyncBus) {
    const emitter = new EventEmitter();
    // Naikkan batas listener agar banyak perangkat LAN dapat tersambung bersamaan tanpa warning.
    emitter.setMaxListeners(100);
    globalThis.__litertSyncBus = emitter;
  }
  return globalThis.__litertSyncBus;
}

/** Menyiarkan event perubahan ke seluruh klien SSE aktif. */
export function publishSyncEvent(event: Omit<WorkspaceSyncEvent, "at">): void {
  getBus().emit("sync", { ...event, at: Date.now() } satisfies WorkspaceSyncEvent);
}

/** Mendaftarkan listener SSE dan mengembalikan fungsi cleanup untuk unmount/disconnect. */
export function subscribeSyncEvents(listener: (event: WorkspaceSyncEvent) => void): () => void {
  const bus = getBus();
  bus.on("sync", listener);
  return () => {
    bus.off("sync", listener);
  };
}
