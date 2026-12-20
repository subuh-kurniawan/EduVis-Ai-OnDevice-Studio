import {
  getBrowserSession,
  getClientIp,
  isNativeAdmin,
  setBrowserSessionCookie,
} from "@/lib/browser-session";
import { listThreadSessions, registerThreadSession } from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  if (!isNativeAdmin(req)) {
    return Response.json({ error: { message: "Fitur ini hanya tersedia di aplikasi natif." } }, { status: 403 });
  }
  registerThreadSession(session.id, "Aplikasi Natif", getClientIp(req));
  return setBrowserSessionCookie(
    Response.json({ sessions: listThreadSessions(session.id), currentSessionId: session.id }),
    session.id,
  );
}
