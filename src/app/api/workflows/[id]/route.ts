import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { deleteCustomWorkflow } from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await context.params;
  const ok = deleteCustomWorkflow(id, ownerId);
  if (!ok) {
    return Response.json({ error: { message: "Workflow tidak ditemukan." } }, { status: 404 });
  }
  return setBrowserSessionCookie(Response.json({ ok: true }), session.id);
}
