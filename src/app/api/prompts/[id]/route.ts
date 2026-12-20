import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { deletePromptTemplate } from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await context.params;
  const ok = deletePromptTemplate(id, ownerId);
  if (!ok) {
    return Response.json({ error: { message: "Template prompt tidak ditemukan." } }, { status: 404 });
  }
  const res = Response.json({ ok: true });
  return session.isNew ? setBrowserSessionCookie(res, session.id) : res;
}
