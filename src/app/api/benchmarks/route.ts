import { isLoopbackRequest } from "@/lib/browser-session";
import { clearBenchmarkRuns, listBenchmarkRuns, saveBenchmarkRun } from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

/** Mengambil riwayat leaderboard benchmark model lokal dari SQLite. */
export async function GET() {
  return Response.json({ runs: listBenchmarkRuns(30) });
}

/** Menyimpan hasil pengukuran TTFT, tokens/sec, dan skor kualitas satu model lokal. */
export async function POST(req: NextRequest) {
  let body: {
    model?: string;
    suite?: string;
    ttftMs?: number | null;
    tokensPerSec?: number;
    totalMs?: number;
    qualityScore?: number;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }
  const model = typeof body?.model === "string" ? body.model.trim() : "";
  if (!model) {
    return Response.json({ error: { message: "Nama model wajib diisi." } }, { status: 400 });
  }
  const safeFinite = (val: unknown, fallback = 0): number => {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };
  const run = saveBenchmarkRun({
    model,
    suite: typeof body.suite === "string" && body.suite.trim() ? body.suite.trim() : "standard",
    ttftMs: typeof body.ttftMs === "number" && Number.isFinite(body.ttftMs) ? body.ttftMs : null,
    tokensPerSec: safeFinite(body.tokensPerSec, 0),
    totalMs: safeFinite(body.totalMs, 0),
    qualityScore: safeFinite(body.qualityScore, 0),
  });
  return Response.json({ run }, { status: 201 });
}

/** Menghapus seluruh riwayat benchmark dari SQLite (dibatasi khusus host localhost). */
export async function DELETE(req: NextRequest) {
  if (!isLoopbackRequest(req)) {
    return Response.json(
      { error: { message: "Hanya komputer host (localhost) yang dapat menghapus histori benchmark." } },
      { status: 403 },
    );
  }
  clearBenchmarkRuns();
  return Response.json({ ok: true });
}
