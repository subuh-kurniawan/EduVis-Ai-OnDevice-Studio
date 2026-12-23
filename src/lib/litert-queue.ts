export class LiteRTLMUnavailableError extends Error {}
import { tolerantLocalFetch } from "./tolerant-fetch";

export class LiteRTQueueFullError extends Error {}

interface QueueWaiter {
  resolve: (release: () => void) => void;
  reject: (err: unknown) => void;
  onPositionChange?: (position: number) => void;
  cleanupAbort?: () => void;
}

function createAbortError(): Error {
  const err = new Error("Permintaan dibatalkan oleh klien.");
  err.name = "AbortError";
  return err;
}

/**
 * FIFO serialization queue for single-threaded `litert-lm serve` instances so
 * concurrent multi-device requests wait cleanly instead of colliding or timing out.
 */
export class LiteRTInferenceQueue {
  private active = false;
  private activeToken = 0;
  private activeStartedAt: number | null = null;
  private lastHeartbeatAt = 0;
  private waiters: QueueWaiter[] = [];
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private readonly maxQueueSize: number;
  private readonly maxIdleMs: number;

  constructor(options: { maxQueueSize?: number; maxIdleMs?: number } = {}) {
    this.maxQueueSize = Math.max(1, options.maxQueueSize ?? 12);
    this.maxIdleMs = Math.max(5_000, options.maxIdleMs ?? 180_000);
  }

  getStats(): { busy: boolean; queueLength: number; activeStartedAt: number | null } {
    return {
      busy: this.active,
      queueLength: this.waiters.length,
      activeStartedAt: this.activeStartedAt,
    };
  }

  heartbeat(): void {
    if (this.active) {
      this.lastHeartbeatAt = Date.now();
    }
  }

  private ensureWatchdog(): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      if (!this.active) {
        this.stopWatchdog();
        return;
      }
      if (Date.now() - this.lastHeartbeatAt > this.maxIdleMs) {
        this.dispatchNext();
      }
    }, Math.min(15_000, Math.max(1_000, Math.floor(this.maxIdleMs / 3))));
    this.watchdogTimer.unref?.();
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private createRelease(token: number): () => void {
    let released = false;
    return () => {
      if (released || token !== this.activeToken) return;
      released = true;
      this.dispatchNext();
    };
  }

  private notifyPositions(): void {
    for (let i = 0; i < this.waiters.length; i++) {
      this.waiters[i]!.onPositionChange?.(i + 1);
    }
  }

  private dispatchNext(): void {
    const next = this.waiters.shift();
    if (!next) {
      this.active = false;
      this.activeStartedAt = null;
      this.lastHeartbeatAt = 0;
      this.stopWatchdog();
      return;
    }
    this.activeToken += 1;
    const now = Date.now();
    this.activeStartedAt = now;
    this.lastHeartbeatAt = now;
    this.ensureWatchdog();
    next.cleanupAbort?.();
    this.notifyPositions();
    try {
      next.onPositionChange?.(0);
    } catch {
      // Ignore callback errors so the queue slot is never wedged
    }
    next.resolve(this.createRelease(this.activeToken));
  }

  acquire(
    signal?: AbortSignal,
    onPositionChange?: (position: number) => void,
  ): Promise<() => void> {
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    if (!this.active) {
      this.active = true;
      this.activeToken += 1;
      const now = Date.now();
      this.activeStartedAt = now;
      this.lastHeartbeatAt = now;
      this.ensureWatchdog();
      return Promise.resolve(this.createRelease(this.activeToken));
    }

    if (this.waiters.length >= this.maxQueueSize) {
      return Promise.reject(
        new LiteRTQueueFullError(
          `Antrean inferensi lokal penuh (${this.maxQueueSize} permintaan menunggu). Tunggu sebentar lalu coba lagi.`,
        ),
      );
    }

    return new Promise<() => void>((resolve, reject) => {
      const waiter: QueueWaiter = {
        resolve,
        reject,
        onPositionChange,
      };

      if (signal) {
        const onAbort = () => {
          const idx = this.waiters.indexOf(waiter);
          if (idx !== -1) {
            this.waiters.splice(idx, 1);
            this.notifyPositions();
          }
          waiter.cleanupAbort?.();
          reject(createAbortError());
        };
        signal.addEventListener("abort", onAbort, { once: true });
        waiter.cleanupAbort = () => {
          signal.removeEventListener("abort", onAbort);
        };
      }

      this.waiters.push(waiter);
      onPositionChange?.(this.waiters.length);
    });
  }
}

interface ProbeCacheEntry {
  baseURL: string;
  models: string[];
  latencyMs: number;
  checkedAt: number;
}

const DEFAULT_PROBE_TTL_MS = 30_000;

/**
 * Caches `/v1/models` responses and deduplicates concurrent probes so status checks
 * and queued requests do not fail with false 503/offline while another device is streaming.
 */
export class LiteRTModelProbeCache {
  private entry: ProbeCacheEntry | null = null;
  private inFlight = new Map<string, Promise<{ models: string[]; latencyMs: number }>>();
  private readonly ttlMs: number;

  constructor(ttlMs = DEFAULT_PROBE_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  touch(): void {
    if (this.entry) {
      this.entry.checkedAt = Date.now();
    }
  }

  invalidate(): void {
    this.entry = null;
  }

  async probe(
    baseURL: string,
    apiKey: string,
    options: {
      busy?: boolean;
      forceRefresh?: boolean;
      fetchImpl?: typeof fetch;
    } = {},
  ): Promise<{ models: string[]; latencyMs: number }> {
    const cleanBase = baseURL.replace(/\/+$/, "");
    const now = Date.now();
    const hasMatchingCache = this.entry !== null && this.entry.baseURL === cleanBase;

    if (hasMatchingCache && options.busy && !options.forceRefresh) {
      return {
        models: this.entry!.models,
        latencyMs: this.entry!.latencyMs,
      };
    }

    if (
      hasMatchingCache &&
      !options.forceRefresh &&
      now - this.entry!.checkedAt < this.ttlMs
    ) {
      return {
        models: this.entry!.models,
        latencyMs: this.entry!.latencyMs,
      };
    }

    const existingInFlight = this.inFlight.get(cleanBase);
    if (existingInFlight) {
      return existingInFlight;
    }

    const fetchFn = options.fetchImpl ?? tolerantLocalFetch;
    const runProbe = async (): Promise<{ models: string[]; latencyMs: number }> => {
      const start = performance.now();
      let response: Response;
      try {
        response = await fetchFn(`${cleanBase}/models`, {
          headers: { Authorization: `Bearer ${apiKey}` },
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        });
      } catch (error) {
        if (error instanceof TypeError || error instanceof DOMException) {
          this.invalidate();
          throw new LiteRTLMUnavailableError(
            "LiteRT-LM tidak dapat dijangkau. Jalankan `npm run dev:local` atau aktifkan server lokal LiteRT-LM.",
          );
        }
        throw error;
      }

      const latencyMs = Math.round(performance.now() - start);
      if (!response.ok) {
        this.invalidate();
        throw new LiteRTLMUnavailableError(
          `LiteRT-LM mengembalikan HTTP ${response.status} saat memeriksa model.`,
        );
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        this.invalidate();
        throw new LiteRTLMUnavailableError("LiteRT-LM mengembalikan daftar model yang tidak valid.");
      }

      const data =
        payload && typeof payload === "object" && "data" in payload ? payload.data : null;
      const models = Array.isArray(data)
        ? data.flatMap((item) =>
            item && typeof item === "object" && "id" in item && typeof item.id === "string"
              ? [item.id]
              : [],
          )
        : [];

      if (models.length === 0) {
        this.invalidate();
        throw new LiteRTLMUnavailableError(
          "LiteRT-LM aktif tetapi belum melaporkan model melalui /v1/models.",
        );
      }

      this.entry = {
        baseURL: cleanBase,
        models,
        latencyMs,
        checkedAt: Date.now(),
      };
      return { models, latencyMs };
    };

    const promise = runProbe().finally(() => {
      if (this.inFlight.get(cleanBase) === promise) {
        this.inFlight.delete(cleanBase);
      }
    });
    this.inFlight.set(cleanBase, promise);
    return promise;
  }
}

declare global {
  var __litertInferenceQueue: LiteRTInferenceQueue | undefined;
  var __litertProbeCache: LiteRTModelProbeCache | undefined;
}

export function getLiteRTInferenceQueue(): LiteRTInferenceQueue {
  if (!globalThis.__litertInferenceQueue) {
    globalThis.__litertInferenceQueue = new LiteRTInferenceQueue();
  }
  return globalThis.__litertInferenceQueue;
}

export function getLiteRTProbeCache(): LiteRTModelProbeCache {
  if (!globalThis.__litertProbeCache) {
    globalThis.__litertProbeCache = new LiteRTModelProbeCache();
  }
  return globalThis.__litertProbeCache;
}
