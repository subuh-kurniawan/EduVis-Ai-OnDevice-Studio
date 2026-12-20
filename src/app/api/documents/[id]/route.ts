import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { deleteDocument, getDocumentContent } from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await params;
  const doc = getDocumentContent(id, ownerId);
  if (!doc) {
    return Response.json({ error: { message: "Dokumen tidak ditemukan." } }, { status: 404 });
  }
  const res = Response.json({ document: doc });
  return session.isNew ? setBrowserSessionCookie(res, session.id) : res;
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await params;
  const deleted = deleteDocument(id, ownerId);
  if (!deleted) {
    return Response.json({ error: { message: "Dokumen tidak ditemukan." } }, { status: 404 });
  }
  const res = Response.json({ ok: true });
  return session.isNew ? setBrowserSessionCookie(res, session.id) : res;
}
