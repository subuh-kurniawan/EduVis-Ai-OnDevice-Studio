import { getBrowserSession, setBrowserSessionCookie } from "@/lib/browser-session";
import { createMemory, listMemories } from "@/lib/db";
import type { MemoryCategory } from "@/lib/types";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const memories = listMemories(session.id);
  return setBrowserSessionCookie(Response.json({ memories }), session.id);
}

export async function POST(req: NextRequest) {
  const session = getBrowserSession(req);
  let body: { content?: string; category?: MemoryCategory; enabled?: boolean };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  const content = (body.content ?? "").trim();
  if (!content) {
    return Response.json({ error: { message: "Isi memori tidak boleh kosong." } }, { status: 400 });
  }

  const memory = createMemory({
    ownerId: session.id,
    content: content.slice(0, 600),
    category: body.category,
    enabled: body.enabled,
  });
  return setBrowserSessionCookie(Response.json({ memory }, { status: 201 }), session.id);
}
