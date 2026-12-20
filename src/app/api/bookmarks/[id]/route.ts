import { deleteBookmark } from "@/lib/db";
import { getBrowserSession, isNativeAdmin } from "@/lib/browser-session";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const ok = deleteBookmark(id, ownerId);
  if (!ok) {
    return Response.json({ error: { message: "Bookmark tidak ditemukan." } }, { status: 404 });
  }
  return Response.json({ ok: true });
}
