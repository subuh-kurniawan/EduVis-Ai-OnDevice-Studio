import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { deleteAutomation, toggleAutomation } from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await context.params;
  let body: { enabled?: boolean };
  try {
    body = (await req.json()) as { enabled?: boolean };
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }
  if (!toggleAutomation(id, Boolean(body?.enabled), ownerId)) {
    return Response.json({ error: { message: "Automasi tidak ditemukan." } }, { status: 404 });
  }
  return setBrowserSessionCookie(Response.json({ ok: true }), session.id);
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await context.params;
  if (!deleteAutomation(id, ownerId)) {
    return Response.json({ error: { message: "Automasi tidak ditemukan." } }, { status: 404 });
  }
  return setBrowserSessionCookie(Response.json({ ok: true }), session.id);
}
