import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import {
  createAutomation,
  getAutomationById,
  listAutomationRuns,
  listAutomations,
  recordAutomationRun,
} from "@/lib/db";
import type { ChatMode } from "@/lib/types";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

/** Mengambil daftar tugas automasi berkala lokal beserta riwayat Inbox hasilnya. */
export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  return setBrowserSessionCookie(
    Response.json({
      automations: listAutomations(ownerId),
      runs: listAutomationRuns(20, ownerId),
    }),
    session.id,
  );
}

/** Membuat tugas automasi baru atau mencatat hasil eksekusinya (`action: "record-run"`) ke Inbox SQLite. */
export async function POST(req: NextRequest) {
  const session = getBrowserSession(req);
  let body: {
    action?: "create" | "record-run";
    title?: string;
    prompt?: string;
    mode?: ChatMode;
    intervalMinutes?: number;
    automationId?: string;
    automationTitle?: string;
    status?: "ok" | "error";
    output?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  if (body.action === "record-run") {
    if (!body.automationId || !body.automationTitle) {
      return Response.json({ error: { message: "automationId dan automationTitle wajib." } }, { status: 400 });
    }
    const ownerId = isNativeAdmin(req) ? undefined : session.id;
    const owned = getAutomationById(body.automationId, ownerId);
    if (!owned) {
      return Response.json({ error: { message: "Automasi tidak ditemukan." } }, { status: 404 });
    }
    const run = recordAutomationRun({
      automationId: body.automationId,
      automationTitle: body.automationTitle,
      status: body.status === "error" ? "error" : "ok",
      output: typeof body.output === "string" ? body.output : "",
    });
    return setBrowserSessionCookie(Response.json({ run }, { status: 201 }), session.id);
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!title || !prompt) {
    return Response.json(
      { error: { message: "Judul dan prompt automasi wajib diisi." } },
      { status: 400 },
    );
  }
  const intervalMinutes =
    typeof body.intervalMinutes === "number" && Number.isFinite(body.intervalMinutes)
      ? body.intervalMinutes
      : undefined;
  const automation = createAutomation({
    ownerId: session.id,
    title,
    prompt,
    mode: body.mode,
    intervalMinutes,
  });
  return setBrowserSessionCookie(Response.json({ automation }, { status: 201 }), session.id);
}
