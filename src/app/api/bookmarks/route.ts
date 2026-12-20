import { createBookmark, getThreadDetail, listBookmarks } from "@/lib/db";
import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  return setBrowserSessionCookie(Response.json({ bookmarks: listBookmarks(session.id) }), session.id);
}

export async function POST(req: NextRequest) {
  let body: {
    threadId?: string;
    threadTitle?: string;
    messageId?: string;
    snippet?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  const snippet = (body.snippet ?? "").trim();
  if (!body.threadId || !body.messageId || !snippet) {
    return Response.json(
      { error: { message: "threadId, messageId, dan snippet wajib diisi." } },
      { status: 400 },
    );
  }

  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  if (!getThreadDetail(body.threadId, ownerId)) {
    return Response.json({ error: { message: "Percakapan tidak ditemukan." } }, { status: 404 });
  }

  const bookmark = createBookmark({
    threadId: body.threadId,
    threadTitle: (body.threadTitle ?? "Percakapan").slice(0, 80),
    messageId: body.messageId,
    snippet,
  });
  return setBrowserSessionCookie(Response.json({ bookmark }, { status: 201 }), session.id);
}
