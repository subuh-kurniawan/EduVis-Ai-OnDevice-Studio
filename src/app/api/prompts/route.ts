import { getBrowserSession, setBrowserSessionCookie } from "@/lib/browser-session";
import { createPromptTemplate, listPromptTemplates } from "@/lib/db";
import type { ChatMode } from "@/lib/types";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const prompts = listPromptTemplates(session.id);
  return setBrowserSessionCookie(Response.json({ prompts }), session.id);
}

export async function POST(req: NextRequest) {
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

  const validMode: ChatMode | undefined =
    body.mode === "genui" || body.mode === "chat" || body.mode === "agent" || body.mode === "council"
      ? body.mode
      : undefined;
  const prompt = createPromptTemplate({
    ownerId: session.id,
    title: title.slice(0, 80),
    shortcut: shortcut.slice(0, 32),
    category: typeof body.category === "string" ? body.category.slice(0, 32) : undefined,
    mode: validMode,
    personaId: typeof body.personaId === "string" ? body.personaId : undefined,
    template: template.slice(0, 2000),
  });
  return setBrowserSessionCookie(Response.json({ prompt }, { status: 201 }), session.id);
}
