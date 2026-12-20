import { deleteThread, getThreadDetail, updateThread } from "@/lib/db";
import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { publishSyncEvent } from "@/lib/sync-bus";
import type { ChatMode, ThreadFolder } from "@/lib/types";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await params;
  const thread = getThreadDetail(id, ownerId);
  if (!thread) {
    return Response.json({ error: { message: "Percakapan tidak ditemukan." } }, { status: 404 });
  }
  return setBrowserSessionCookie(Response.json({ thread }), session.id);
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await params;
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  const mode: ChatMode | undefined =
    body.mode === "genui" || body.mode === "chat" || body.mode === "agent" || body.mode === "council"
      ? body.mode
      : undefined;

  const folder: ThreadFolder | undefined =
    body.folder === "umum" ||
    body.folder === "kerja" ||
    body.folder === "riset" ||
    body.folder === "coding" ||
    body.folder === "kreatif"
      ? body.folder
      : undefined;

  const existing = getThreadDetail(id, ownerId);
  if (!existing) {
    return Response.json({ error: { message: "Percakapan tidak ditemukan." } }, { status: 404 });
  }
  const updated = updateThread(id, {
    title: typeof body.title === "string" ? body.title : undefined,
    pinned: typeof body.pinned === "boolean" ? body.pinned : undefined,
    folder,
    model: typeof body.model === "string" ? body.model : undefined,
    mode,
    personaId: typeof body.personaId === "string" ? body.personaId : undefined,
    systemPrompt: typeof body.systemPrompt === "string" ? body.systemPrompt : undefined,
    temperature: typeof body.temperature === "number" && Number.isFinite(body.temperature) ? body.temperature : undefined,
    maxTokens: typeof body.maxTokens === "number" && Number.isFinite(body.maxTokens) ? body.maxTokens : undefined,
    topP: typeof body.topP === "number" && Number.isFinite(body.topP) ? body.topP : undefined,
    useLocalRag: typeof body.useLocalRag === "boolean" ? body.useLocalRag : undefined,
    useLocalTools: typeof body.useLocalTools === "boolean" ? body.useLocalTools : undefined,
  }, ownerId);

  if (!updated) {
    return Response.json({ error: { message: "Percakapan tidak ditemukan." } }, { status: 404 });
  }
  publishSyncEvent({ type: "threads-changed", ownerId: existing.ownerId || session.id, threadId: id });
  return setBrowserSessionCookie(Response.json({ thread: updated }), session.id);
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const { id } = await params;
  const existing = getThreadDetail(id, ownerId);
  const deleted = deleteThread(id, ownerId);
  if (!deleted) {
    return Response.json({ error: { message: "Percakapan tidak ditemukan." } }, { status: 404 });
  }
  publishSyncEvent({ type: "threads-changed", ownerId: existing?.ownerId || session.id, threadId: id });
  return setBrowserSessionCookie(Response.json({ ok: true }), session.id);
}
