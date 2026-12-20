import { appendMessage, deleteMessagesFrom, getThreadDetail } from "@/lib/db";
import { getBrowserSession, isNativeAdmin } from "@/lib/browser-session";
import { publishSyncEvent } from "@/lib/sync-bus";
import type { AttachmentItem, MessageMetrics, ToolCallRecord } from "@/lib/types";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const thread = getThreadDetail(id, ownerId);
  if (!thread) {
    return Response.json({ error: { message: "Percakapan tidak ditemukan." } }, { status: 404 });
  }

  let body: {
    id?: string;
    role?: "user" | "assistant";
    content?: string;
    reasoning?: string;
    attachments?: AttachmentItem[];
    toolCalls?: ToolCallRecord[];
    metrics?: MessageMetrics;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  if (body?.role !== "user" && body?.role !== "assistant") {
    return Response.json({ error: { message: "Role pesan harus 'user' atau 'assistant'." } }, { status: 400 });
  }

  let message;
  try {
    message = appendMessage({
      id: typeof body.id === "string" && body.id.trim() ? body.id.trim() : undefined,
      threadId: id,
      role: body.role,
      content: typeof body.content === "string" ? body.content : "",
      reasoning: typeof body.reasoning === "string" ? body.reasoning : undefined,
      attachments: Array.isArray(body.attachments) ? body.attachments : [],
      toolCalls: Array.isArray(body.toolCalls) ? body.toolCalls : [],
      metrics: body.metrics,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menyimpan pesan.";
    const status = /UNIQUE constraint/i.test(msg) ? 409 : 400;
    return Response.json({ error: { message: msg } }, { status });
  }

  const refreshed = getThreadDetail(id);
  publishSyncEvent({
    type: "messages-changed",
    ownerId: thread.ownerId ?? session.id,
    threadId: id,
  });
  return Response.json({ message, threadTitle: refreshed?.title ?? thread.title }, { status: 201 });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const targetThread = getThreadDetail(id, ownerId);
  if (!targetThread) {
    return Response.json({ error: { message: "Percakapan tidak ditemukan." } }, { status: 404 });
  }
  const url = new URL(req.url);
  const fromMessageId = url.searchParams.get("fromMessageId");
  if (!fromMessageId) {
    return Response.json({ error: { message: "fromMessageId diperlukan." } }, { status: 400 });
  }
  const removed = deleteMessagesFrom(id, fromMessageId);
  publishSyncEvent({
    type: "messages-changed",
    ownerId: targetThread.ownerId || session.id,
    threadId: id,
  });
  return Response.json({ removed });
}
