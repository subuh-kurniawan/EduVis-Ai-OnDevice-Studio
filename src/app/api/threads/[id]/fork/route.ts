import { appendMessage, createThread, getThreadDetail } from "@/lib/db";
import { getBrowserSession, isNativeAdmin } from "@/lib/browser-session";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  const source = getThreadDetail(id, ownerId);
  if (!source) {
    return Response.json({ error: { message: "Percakapan sumber tidak ditemukan." } }, { status: 404 });
  }

  let body: { upToMessageId?: string } = {};
  try {
    const raw = await req.text();
    if (raw.trim()) body = JSON.parse(raw) as typeof body;
  } catch {
    // default: fork entire thread
  }

  const forked = createThread({
    ownerId: session.id,
    title: `${source.title} (Cabang)`,
    model: source.model,
    mode: source.mode,
    personaId: source.personaId,
    systemPrompt: source.systemPrompt,
    temperature: source.temperature,
    maxTokens: source.maxTokens,
    topP: source.topP,
    useLocalRag: source.useLocalRag,
    useLocalTools: source.useLocalTools,
  });

  for (const msg of source.messages) {
    appendMessage({
      threadId: forked.id,
      role: msg.role,
      content: msg.content,
      reasoning: msg.reasoning,
      attachments: msg.attachments,
      toolCalls: msg.toolCalls,
      metrics: msg.metrics,
    });
    if (body.upToMessageId && msg.id === body.upToMessageId) {
      break;
    }
  }

  const detail = getThreadDetail(forked.id);
  return Response.json({ thread: detail }, { status: 201 });
}
