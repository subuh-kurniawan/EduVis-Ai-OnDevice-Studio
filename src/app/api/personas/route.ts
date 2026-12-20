import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { createCustomPersona, listCustomPersonas } from "@/lib/db";
import type { ChatMode } from "@/lib/types";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

/** Mengambil daftar persona/agen kustom milik sesi aktif dari SQLite. */
export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  return setBrowserSessionCookie(
    Response.json({ personas: listCustomPersonas(ownerId) }),
    session.id,
  );
}

/** Membuat persona/agen atau karakter roleplay kustom baru di SQLite. */
export async function POST(req: NextRequest) {
  const session = getBrowserSession(req);
  let body: {
    name?: string;
    shortName?: string;
    description?: string;
    recommendedMode?: ChatMode;
    temperature?: number;
    systemPrompt?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const systemPrompt = typeof body?.systemPrompt === "string" ? body.systemPrompt.trim() : "";
  if (!name || !systemPrompt) {
    return Response.json(
      { error: { message: "Nama persona dan instruksi sistem wajib diisi." } },
      { status: 400 },
    );
  }
  const temperature =
    typeof body.temperature === "number" && Number.isFinite(body.temperature)
      ? body.temperature
      : undefined;
  const persona = createCustomPersona({
    ownerId: session.id,
    name,
    shortName: typeof body.shortName === "string" ? body.shortName : undefined,
    description: typeof body.description === "string" ? body.description : undefined,
    recommendedMode: body.recommendedMode,
    temperature,
    systemPrompt,
  });
  return setBrowserSessionCookie(Response.json({ persona }, { status: 201 }), session.id);
}
