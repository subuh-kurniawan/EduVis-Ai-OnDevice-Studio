import {
  detectSessionLabel,
  getBrowserSession,
  getClientIp,
  isLoopbackRequest,
  isNativeAdmin,
  setBrowserSessionCookie,
} from "@/lib/browser-session";
import {
  claimLegacyThreads,
  createThread,
  deleteAllThreads,
  deleteThreadsForOwner,
  listThreads,
  registerThreadSession,
} from "@/lib/db";
import { publishSyncEvent } from "@/lib/sync-bus";
import type { ChatMode } from "@/lib/types";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const nativeAdmin = isNativeAdmin(req);
  if (nativeAdmin || (session.isNew && isLoopbackRequest(req))) {
    claimLegacyThreads(session.id);
  }
  registerThreadSession(session.id, detectSessionLabel(req, nativeAdmin), getClientIp(req));
  const q = req.nextUrl.searchParams.get("q") ?? undefined;
  // Scope main sidebar to the current session so other devices stay cleanly in Session Manager
  const threads = listThreads(q, session.id);
  return setBrowserSessionCookie(Response.json({ threads }), session.id);
}

export async function POST(req: NextRequest) {
  const session = getBrowserSession(req);
  const nativeAdmin = isNativeAdmin(req);
  registerThreadSession(session.id, detectSessionLabel(req, nativeAdmin), getClientIp(req));
  let body: Record<string, unknown> = {};
  try {
    const text = await req.text();
    if (text.trim()) {
      body = JSON.parse(text) as Record<string, unknown>;
    }
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  const mode: ChatMode | undefined =
    body.mode === "genui" || body.mode === "chat" || body.mode === "agent" || body.mode === "council"
      ? body.mode
      : undefined;

  const thread = createThread({
    ownerId: session.id,
    title: typeof body.title === "string" ? body.title : undefined,
    model: typeof body.model === "string" ? body.model : undefined,
    mode,
    personaId: typeof body.personaId === "string" ? body.personaId : undefined,
    systemPrompt: typeof body.systemPrompt === "string" ? body.systemPrompt : undefined,
    temperature: typeof body.temperature === "number" ? body.temperature : undefined,
    maxTokens: typeof body.maxTokens === "number" ? body.maxTokens : undefined,
    topP: typeof body.topP === "number" ? body.topP : undefined,
    useLocalRag: typeof body.useLocalRag === "boolean" ? body.useLocalRag : undefined,
    useLocalTools: typeof body.useLocalTools === "boolean" ? body.useLocalTools : undefined,
  });

  publishSyncEvent({ type: "threads-changed", ownerId: session.id, threadId: thread.id });
  return setBrowserSessionCookie(Response.json({ thread }, { status: 201 }), session.id);
}

export async function DELETE(req: NextRequest) {
  const session = getBrowserSession(req);
  const nativeAdmin = isNativeAdmin(req);
  const removed = nativeAdmin
    ? deleteAllThreads()
    : deleteThreadsForOwner(session.id);
  publishSyncEvent({ type: "threads-changed", ownerId: nativeAdmin ? null : session.id });
  return setBrowserSessionCookie(Response.json({ removed }), session.id);
}
