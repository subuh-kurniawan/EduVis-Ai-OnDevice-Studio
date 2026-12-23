import { getBrowserSession, isLoopbackRequest, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { createMemory, getActiveMemoriesBlock, getThreadDetail, searchLocalDocuments } from "@/lib/db";
import { extractCandidateMemories } from "@/lib/memory-extractor";
import type { IncomingMessage } from "@/lib/model-messages";
import { expandContextualQuery } from "@/lib/rag";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

function isTrivialGreeting(text: string): boolean {
  const cleaned = text.trim().toLowerCase().replace(/[!?.,\s]+/g, " ").trim();
  return /^(halo|hai|hi|hello|hey|tes|test|ping|pagi|siang|sore|malam|apa kabar|makasih|terima kasih|ok|oke|siap)$/.test(
    cleaned,
  );
}

export async function POST(req: NextRequest) {
  let payload: {
    threadId?: string | null;
    messages?: IncomingMessage[];
    useLocalRag?: boolean;
    ragTopK?: number;
    ragScope?: "thread" | "all";
    useLocalMemory?: boolean;
  };
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  const session = getBrowserSession(req);
  const nativeAdmin = isNativeAdmin(req);
  const allowWorkspaceTools = isLoopbackRequest(req);

  const incomingMessages = Array.isArray(payload.messages) ? payload.messages : [];
  const lastUserMsg = [...incomingMessages].reverse().find((m) => m.role === "user");
  const lastContent = typeof lastUserMsg?.content === "string" ? lastUserMsg.content : "";

  const useLocalRag = payload.useLocalRag !== false;
  const ragTopK =
    typeof payload.ragTopK === "number"
      ? Math.min(10, Math.max(2, Math.round(payload.ragTopK)))
      : 4;
  const ragScope = payload.ragScope === "all" ? "all" : "thread";
  const useLocalMemory = payload.useLocalMemory !== false;

  const rawThreadId =
    typeof payload.threadId === "string" && payload.threadId.trim() ? payload.threadId.trim() : null;
  const inspectedThread = rawThreadId
    ? getThreadDetail(rawThreadId, nativeAdmin ? undefined : session.id)
    : null;
  const scopedThreadId = inspectedThread ? rawThreadId : null;
  const effectiveOwnerId = inspectedThread?.ownerId || session.id;

  const trivialGreeting = isTrivialGreeting(lastContent);
  const ragQuery = trivialGreeting ? "" : expandContextualQuery(incomingMessages);
  const ragHits =
    useLocalRag && ragQuery
      ? searchLocalDocuments(
          ragQuery,
          ragScope === "all" ? null : scopedThreadId,
          ragTopK,
          effectiveOwnerId,
        )
      : [];

  const ragContext = ragHits
    .map(
      (hit, idx) =>
        `[${idx + 1}] ${hit.docName}${hit.section ? ` (${hit.section})` : ""}\n${hit.snippet}`,
    )
    .join("\n\n");

  const memoryContext =
    useLocalMemory && !trivialGreeting && lastContent
      ? getActiveMemoriesBlock(effectiveOwnerId, lastContent)
      : "";

  if (useLocalMemory && !trivialGreeting && lastContent) {
    try {
      const candidates = extractCandidateMemories(lastContent);
      for (const c of candidates) {
        createMemory({
          ownerId: effectiveOwnerId,
          content: c.content,
          category: c.category,
          enabled: true,
        });
      }
    } catch {
      // Non-critical auto-memory extraction failure should never block inference
    }
  }

  const formattedRagHits = ragHits.map((h, idx) => ({
    index: idx + 1,
    docName: h.docName,
    section: h.section,
    score: Number(h.score.toFixed(3)),
    snippet: h.snippet,
  }));

  const res = Response.json({
    allowWorkspaceTools,
    scopedThreadId,
    ragContext,
    memoryContext,
    ragHits: formattedRagHits,
  });
  return session.isNew ? setBrowserSessionCookie(res, session.id) : res;
}
