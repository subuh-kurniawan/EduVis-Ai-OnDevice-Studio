import type { NextRequest } from "next/server";

export const runtime = "nodejs";

interface RelayJob {
  id: string;
  bodyText: string;
  createdAt: number;
  status: "pending" | "running" | "done" | "error";
  chunks: string[];
  listeners: Set<() => void>;
}

interface RelayStore {
  hostLastSeen: number;
  hostModels: string[];
  jobs: Map<string, RelayJob>;
}

const g = globalThis as unknown as { __openuiLanRelay?: RelayStore };
const store: RelayStore =
  g.__openuiLanRelay ??
  (g.__openuiLanRelay = {
    hostLastSeen: 0,
    hostModels: [],
    jobs: new Map(),
  });

function cleanupOldJobs() {
  const cutoff = Date.now() - 5 * 60 * 1000;
  for (const [id, job] of store.jobs.entries()) {
    if (job.createdAt < cutoff) {
      store.jobs.delete(id);
    }
  }
}

export async function GET(req: NextRequest) {
  cleanupOldJobs();
  const role = req.nextUrl.searchParams.get("role") || "status";

  if (role === "status") {
    const hostOnline = Date.now() - store.hostLastSeen < 15_000;
    return Response.json({
      hostOnline,
      models: hostOnline ? store.hostModels : [],
      hostLastSeen: store.hostLastSeen,
    });
  }

  if (role === "host") {
    const modelsParam = req.nextUrl.searchParams.get("models");
    store.hostLastSeen = Date.now();
    if (modelsParam) {
      store.hostModels = modelsParam.split(",").map((s) => s.trim()).filter(Boolean);
    }

    for (const job of store.jobs.values()) {
      if (job.status === "pending") {
        job.status = "running";
        return Response.json({ job: { id: job.id, bodyText: job.bodyText } });
      }
    }
    return Response.json({ job: null });
  }

  return Response.json({ error: "Invalid role" }, { status: 400 });
}

export async function POST(req: NextRequest) {
  cleanupOldJobs();
  const role = req.nextUrl.searchParams.get("role") || "client";

  if (role === "host") {
    const jobId = req.nextUrl.searchParams.get("jobId") || "";
    const job = store.jobs.get(jobId);
    if (!job) {
      return Response.json({ error: "Job not found" }, { status: 404 });
    }
    const data = (await req.json().catch(() => ({}))) as {
      chunk?: string;
      done?: boolean;
      error?: string;
    };
    if (typeof data.chunk === "string" && data.chunk.length > 0) {
      job.chunks.push(data.chunk);
    }
    if (data.error) {
      job.chunks.push(JSON.stringify({ type: "error", message: data.error }) + "\n");
      job.status = "error";
    } else if (data.done) {
      job.status = "done";
    }
    for (const notify of job.listeners) notify();
    return Response.json({ ok: true });
  }

  // role === "client": antrekan request ke Chrome Host lalu stream hasilnya ke client
  if (Date.now() - store.hostLastSeen > 15_000) {
    return Response.json(
      {
        error: {
          message: "Host Chrome On-Device AI tidak aktif. Buka OpenUi-Ondevice di Chrome Mac Host terlebih dahulu.",
        },
      },
      { status: 503 },
    );
  }

  const bodyText = await req.text();
  const jobId = `lan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const job: RelayJob = {
    id: jobId,
    bodyText,
    createdAt: Date.now(),
    status: "pending",
    chunks: [],
    listeners: new Set(),
  };
  store.jobs.set(jobId, job);

  const encoder = new TextEncoder();
  let sentIndex = 0;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const flush = () => {
        while (sentIndex < job.chunks.length) {
          controller.enqueue(encoder.encode(job.chunks[sentIndex]!));
          sentIndex++;
        }
        if (job.status === "done" || job.status === "error") {
          job.listeners.delete(flush);
          controller.close();
        }
      };
      job.listeners.add(flush);
      flush();
    },
    cancel() {
      job.listeners.delete(() => {});
      store.jobs.delete(jobId);
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
