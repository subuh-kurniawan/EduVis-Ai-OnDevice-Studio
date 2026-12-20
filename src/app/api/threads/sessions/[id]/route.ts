import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { deleteThreadSession, listThreads, renameThreadSession } from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  if (!isNativeAdmin(req)) {
    return Response.json({ error: { message: "Fitur ini hanya tersedia di aplikasi natif." } }, { status: 403 });
  }
  const { id } = await params;
  return setBrowserSessionCookie(
    Response.json({ threads: listThreads(undefined, id) }),
    session.id,
  );
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  if (!isNativeAdmin(req)) {
    return Response.json({ error: { message: "Fitur ini hanya tersedia di aplikasi natif." } }, { status: 403 });
  }
  const { id } = await params;
  let body: { customLabel?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }
  const customLabel = typeof body.customLabel === "string" ? body.customLabel : "";
  const ok = renameThreadSession(id, customLabel);
  if (!ok) {
    return Response.json({ error: { message: "Sesi tidak ditemukan." } }, { status: 404 });
  }
  return setBrowserSessionCookie(Response.json({ ok: true, customLabel: customLabel.trim().slice(0, 60) }), session.id);
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  if (!isNativeAdmin(req)) {
    return Response.json({ error: { message: "Fitur ini hanya tersedia di aplikasi natif." } }, { status: 403 });
  }
  const { id } = await params;
  if (id === session.id) {
    return Response.json(
      {
        error: {
          message:
            "Sesi Aplikasi Natif yang sedang aktif tidak dapat dihapus dari sini. Gunakan Reset Database bila ingin menghapus semua data.",
        },
      },
      { status: 400 },
    );
  }
  const removed = deleteThreadSession(id);
  return setBrowserSessionCookie(Response.json({ removed }), session.id);
}
