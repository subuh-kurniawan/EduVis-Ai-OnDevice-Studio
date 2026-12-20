import { getBrowserSession, isLoopbackRequest, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { getThreadDetail } from "@/lib/db";
import { executeLocalTool } from "@/lib/local-tools";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  let body: { name?: unknown; args?: unknown; threadId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  if (typeof body.name !== "string" || !body.name.trim()) {
    return Response.json({ error: { message: "Nama tool wajib diisi." } }, { status: 400 });
  }

  const session = getBrowserSession(req);
  const nativeAdmin = isNativeAdmin(req);
  const allowWorkspaceTools = isLoopbackRequest(req);
  const args =
    body.args && typeof body.args === "object" && !Array.isArray(body.args)
      ? (body.args as Record<string, unknown>)
      : {};
  const rawThreadId = typeof body.threadId === "string" && body.threadId.trim() ? body.threadId.trim() : null;
  const inspectedThread = rawThreadId
    ? getThreadDetail(rawThreadId, nativeAdmin ? undefined : session.id)
    : null;
  const scopedThreadId = inspectedThread ? rawThreadId : null;
  const effectiveOwnerId = inspectedThread?.ownerId ?? (nativeAdmin ? undefined : session.id);

  try {
    const result = await executeLocalTool(body.name.trim(), args, {
      threadId: scopedThreadId,
      ownerId: effectiveOwnerId,
      allowWorkspaceTools,
    });
    const res = Response.json({ result });
    return session.isNew ? setBrowserSessionCookie(res, session.id) : res;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal menjalankan tool lokal.";
    return Response.json({ error: { message } }, { status: 400 });
  }
}
