import { getBrowserSession, isNativeAdmin } from "@/lib/browser-session";
import { deleteMiniApp, updateMiniApp } from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  let body: {
    title?: string;
    source?: string;
    state?: Record<string, unknown>;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  try {
    const app = updateMiniApp(
      id,
      {
        title: typeof body?.title === "string" ? body.title : undefined,
        source: typeof body?.source === "string" ? body.source : undefined,
        state:
          body?.state && typeof body.state === "object" && !Array.isArray(body.state)
            ? body.state
            : undefined,
      },
      ownerId,
    );

    if (!app) {
      return Response.json({ error: { message: "Mini-App tidak ditemukan." } }, { status: 404 });
    }
    return Response.json({ app });
  } catch (err) {
    return Response.json(
      { error: { message: err instanceof Error ? err.message : "Gagal memperbarui Mini-App." } },
      { status: 413 },
    );
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const ok = deleteMiniApp(id, ownerId);
  if (!ok) {
    return Response.json({ error: { message: "Mini-App tidak ditemukan." } }, { status: 404 });
  }
  return Response.json({ ok: true });
}
