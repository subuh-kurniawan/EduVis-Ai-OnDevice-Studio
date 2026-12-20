import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { searchMessagesAcrossThreads } from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

/** Mencari isi pesan lintas seluruh percakapan SQLite milik sesi aktif (dipakai Command Palette ⌘K). */
export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) {
    return setBrowserSessionCookie(Response.json({ hits: [] }), session.id);
  }
  const hits = searchMessagesAcrossThreads(q, ownerId, 8);
  return setBrowserSessionCookie(Response.json({ hits }), session.id);
}
