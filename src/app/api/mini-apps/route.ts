import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { createMiniApp, listMiniApps } from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  return setBrowserSessionCookie(
    Response.json({ apps: listMiniApps(ownerId) }),
    session.id,
  );
}

export async function POST(req: NextRequest) {
  let body: {
    title?: string;
    source?: string;
    state?: Record<string, unknown>;
    sourceMessageId?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  const source = (body.source ?? "").trim();
  if (!source) {
    return Response.json(
      { error: { message: "Kode OpenUI (source) wajib diisi." } },
      { status: 400 },
    );
  }

  const session = getBrowserSession(req);
  try {
    const app = createMiniApp({
      ownerId: session.id,
      title: (typeof body.title === "string" ? body.title : "Mini-App OpenUI").trim() || "Mini-App OpenUI",
      source,
      state:
        body.state && typeof body.state === "object" && !Array.isArray(body.state) ? body.state : {},
      sourceMessageId: typeof body.sourceMessageId === "string" ? body.sourceMessageId : undefined,
    });
    return setBrowserSessionCookie(Response.json({ app }, { status: 201 }), session.id);
  } catch (err) {
    return Response.json(
      { error: { message: err instanceof Error ? err.message : "Gagal membuat Mini-App." } },
      { status: 413 },
    );
  }
}
