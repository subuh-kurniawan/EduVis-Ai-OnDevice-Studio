import os from "node:os";
import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { getLocalDbTelemetry } from "@/lib/db";
import type { SystemTelemetry } from "@/lib/types";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const cpus = os.cpus();
  const cpuModel = cpus[0]?.model?.trim() || "Apple Silicon / Local CPU";
  const totalMemBytes = os.totalmem();
  const freeMemBytes = os.freemem();
  const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
  const totalMemGB = Number((totalMemBytes / 1024 ** 3).toFixed(1));
  const usedMemGB = Number((usedMemBytes / 1024 ** 3).toFixed(1));
  const memUsedPct = totalMemBytes > 0 ? Math.round((usedMemBytes / totalMemBytes) * 100) : 0;
  const loadAvg1m = Number((os.loadavg()[0] ?? 0).toFixed(2));

  const dbStats = getLocalDbTelemetry(ownerId);

  const payload: SystemTelemetry = {
    platform: os.platform(),
    arch: os.arch(),
    cpuModel,
    cpuCores: cpus.length || 1,
    loadAvg1m,
    totalMemGB,
    usedMemGB,
    memUsedPct,
    dbSizeBytes: dbStats.dbSizeBytes,
    counts: dbStats.counts,
  };

  return setBrowserSessionCookie(Response.json(payload), session.id);
}
