import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { deleteMemory, updateMemory } from "@/lib/db";
import type { MemoryCategory } from "@/lib/types";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await context.params;
  let body: { content?: string; category?: MemoryCategory; enabled?: boolean };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  const safeContent =
    typeof body?.content === "string" && body.content.trim() ? body.content.trim() : undefined;
  const safeCategory: MemoryCategory | undefined =
    body?.category === "profil" ||
    body?.category === "preferensi" ||
    body?.category === "proyek" ||
    body?.category === "fakta"
      ? body.category
      : undefined;
  const safeEnabled = typeof body?.enabled === "boolean" ? body.enabled : undefined;

  const updated = updateMemory(
    id,
    { content: safeContent, category: safeCategory, enabled: safeEnabled },
    ownerId,
  );
  if (!updated) {
    return Response.json({ error: { message: "Memori tidak ditemukan." } }, { status: 404 });
  }
  const res = Response.json({ memory: updated });
  return session.isNew ? setBrowserSessionCookie(res, session.id) : res;
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await context.params;
  const ok = deleteMemory(id, ownerId);
  if (!ok) {
    return Response.json({ error: { message: "Memori tidak ditemukan." } }, { status: 404 });
  }
  const res = Response.json({ ok: true });
  return session.isNew ? setBrowserSessionCookie(res, session.id) : res;
}
