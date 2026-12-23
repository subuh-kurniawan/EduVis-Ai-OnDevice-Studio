import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { deletePromptTemplate, updatePromptTemplate } from "@/lib/db";
import type { ChatMode } from "@/lib/types";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  let body: {
    title?: string;
    shortcut?: string;
    category?: string;
    mode?: ChatMode;
    personaId?: string;
    template?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }
  const title = (body.title ?? "").trim();
  const shortcut = (body.shortcut ?? "").trim();
  const template = (body.template ?? "").trim();
  if (!title || !shortcut || !template) {
    return Response.json(
      { error: { message: "Judul, shortcut (/nama), dan isi template wajib diisi." } },
      { status: 400 },
    );
  }
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await context.params;
  const prompt = updatePromptTemplate(id, {
    ownerId,
    title,
    shortcut,
    category: typeof body.category === "string" ? body.category : "Umum",
    mode: body.mode,
    personaId: typeof body.personaId === "string" ? body.personaId : undefined,
    template,
  });
  if (!prompt) {
    return Response.json({ error: { message: "Template prompt tidak ditemukan." } }, { status: 404 });
  }
  return setBrowserSessionCookie(Response.json({ prompt }), session.id);
}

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
