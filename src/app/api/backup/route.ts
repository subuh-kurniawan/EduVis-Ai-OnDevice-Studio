import {
  getBrowserSession,
  isLoopbackRequest,
  isNativeAdmin,
  setBrowserSessionCookie,
} from "@/lib/browser-session";
import {
  exportWorkspaceBackup,
  importWorkspaceBackup,
  type WorkspaceBackupPayload,
} from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

/** Mengekspor seluruh memori, prompt, workflow, server MCP, dan riwayat chat sesi ini sebagai JSON. */
export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const backup = exportWorkspaceBackup(ownerId);
  if (!isLoopbackRequest(req)) {
    backup.mcpServers = [];
  }
  return setBrowserSessionCookie(
    new Response(JSON.stringify(backup, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="eduvis-litert-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    }),
    session.id,
  );
}

/** Memulihkan data workspace dari file backup JSON ke sesi SQLite aktif secara idempoten. */
export async function POST(req: NextRequest) {
  const session = getBrowserSession(req);
  let body: Partial<WorkspaceBackupPayload>;
  try {
    body = (await req.json()) as Partial<WorkspaceBackupPayload>;
  } catch {
    return Response.json({ error: { message: "File backup JSON tidak valid." } }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return Response.json({ error: { message: "Struktur backup tidak dikenali." } }, { status: 400 });
  }
  const imported = importWorkspaceBackup(body, session.id, {
    allowMcpImport: isLoopbackRequest(req),
  });
  return setBrowserSessionCookie(Response.json({ ok: true, imported }), session.id);
}
