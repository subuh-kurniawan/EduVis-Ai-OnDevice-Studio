import {
  createAgentPrepareStep,
  createAgentStopConditions,
  createToolCallRepairer,
  parseTextualToolCall,
  selectActiveToolNames,
} from "@/lib/agent-runtime";
import { getBrowserSession, isLoopbackRequest, isNativeAdmin } from "@/lib/browser-session";
import { createMemory, getActiveMemoriesBlock, getThreadDetail, searchLocalDocuments } from "@/lib/db";
import { getLiteRTInferenceQueue, getLiteRTProbeCache } from "@/lib/litert-queue";
import { tolerantLocalFetch } from "@/lib/tolerant-fetch";
import { createLocalTools, executeLocalTool } from "@/lib/local-tools";
import { extractCandidateMemories } from "@/lib/memory-extractor";
import { buildModelMessages, type IncomingMessage } from "@/lib/model-messages";
import { AUTO_MODEL_ID, selectAutoModel } from "@/lib/model-router";
import { validateOpenUISource } from "@/lib/openui-validator";
import { PERSONA_PRESETS } from "@/lib/personas";
import {
  allocateSystemPromptBudget,
  buildCompactOpenUISystemPrompt,
  detectModelInputBudget,
  isTrivialGreeting,
  stripThoughtBlocks,
} from "@/lib/prompt-budget";
import { expandContextualQuery } from "@/lib/rag";
import type { ChatMode, LiteRTStatus, StreamEvent } from "@/lib/types";
import { createOpenAI } from "@ai-sdk/openai";
import {
  extractReasoningMiddleware,
  generateText,
  smoothStream,
  streamText,
  wrapLanguageModel,
  type ModelMessage,
} from "ai";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

const baseURL = (process.env.LITERTLM_BASE_URL || "http://127.0.0.1:1235/v1").replace(/\/+$/, "");
const apiKey = process.env.LITERTLM_API_KEY || "local";

const openai = createOpenAI({
  baseURL,
  apiKey,
  fetch: tolerantLocalFetch,
});

function createLiteRTModel(modelId: string) {
  return wrapLanguageModel({
    model: openai.chat(modelId),
    middleware: [
      extractReasoningMiddleware({ tagName: "thought", startWithReasoning: false }),
      extractReasoningMiddleware({ tagName: "think", startWithReasoning: false }),
    ],
  });
}

export async function GET(req: NextRequest) {
  const checkedAt = Date.now();
  const queue = getLiteRTInferenceQueue();
  const probeCache = getLiteRTProbeCache();
  const stats = queue.getStats();
  const forceRefresh = req.nextUrl.searchParams.get("refresh") === "1";

  try {
    const { models, latencyMs } = await probeCache.probe(baseURL, apiKey, {
      busy: stats.busy,
      forceRefresh,
    });
    const configuredModel = process.env.LITERTLM_MODEL?.trim();
    const defaultModel =
      configuredModel && models.includes(configuredModel) ? configuredModel : models[0]!;
    const status: LiteRTStatus = {
      online: true,
      baseURL,
      latencyMs,
      models,
      defaultModel,
      busy: stats.busy,
      queueLength: stats.queueLength,
      checkedAt,
    };
    return Response.json(status);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal menghubungi server LiteRT-LM lokal.";
    const status: LiteRTStatus = {
      online: false,
      baseURL,
      latencyMs: null,
      models: [],
      defaultModel: "",
      busy: stats.busy,
      queueLength: stats.queueLength,
      error: message,
      checkedAt,
    };
    return Response.json(status, { status: 200 });
  }
}

interface ChatPostPayload {
  threadId?: string;
  messages?: IncomingMessage[];
  model?: string;
  mode?: ChatMode;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  useLocalRag?: boolean;
  ragTopK?: number;
  ragScope?: "thread" | "all";
  useLocalTools?: boolean;
  useLocalMemory?: boolean;
}

function detectStrictVisualizationDirective(prompt: string): {
  wantsChartJs: boolean;
  wantsMermaid: boolean;
} {
  const p = prompt.trim();
  const wantsChartJs =
    /\b(chart\.?js|grafik|chart|bar\s+chart|line\s+chart|pie\s+chart|doughnut|diagram\s+batang|diagram\s+garis|diagram\s+lingkaran|visualisasi(?:kan)?\s+(?:ke\s+|dalam\s+)?(?:grafik|chart))\b/i.test(
      p,
    );
  const wantsMermaid =
    /\b(mermaid|flowchart|diagram\s+alur|sequence\s+diagram|class\s+diagram|er\s+diagram|erd|mindmap|gantt|diagram\s+arsitektur)\b/i.test(
      p,
    );
  return { wantsChartJs, wantsMermaid };
}

function composeSystemPrompt(options: {
  mode: ChatMode;
  customSystemPrompt: string;
  ragContext: string;
  memoryContext: string;
  useLocalTools: boolean;
  allowWorkspaceTools: boolean;
  hasActiveImages: boolean;
  maxSystemChars: number;
  userPrompt?: string;
}): string {
  const baseCustom = options.customSystemPrompt.trim() || PERSONA_PRESETS[0]!.systemPrompt;
  const viz = detectStrictVisualizationDirective(options.userPrompt ?? "");
  const forceChartOverGenui =
    options.mode === "genui" &&
    !options.hasActiveImages &&
    viz.wantsChartJs &&
    !/\b(dashboard|form|kuis|quiz|flashcard|aplikasi|halaman|openui)\b/i.test(
      options.userPrompt ?? "",
    );
  const effectivePromptMode: ChatMode = forceChartOverGenui ? "chat" : options.mode;
  let coreSpec = "";
  if (effectivePromptMode === "genui" && !options.hasActiveImages) {
    coreSpec = buildCompactOpenUISystemPrompt(options.allowWorkspaceTools);
  } else if (options.hasActiveImages) {
    coreSpec =
      "Anda menerima input gambar langsung melalui vision encoder LiteRT-LM. Deskripsikan, baca teks (OCR), atau analisis konten visual pada gambar secara akurat menggunakan Markdown yang rapi. Jangan menyatakan tidak bisa mengakses file path karena gambar sudah diberikan langsung.";
  } else if (effectivePromptMode === "agent") {
    const toolList = options.allowWorkspaceTools
      ? "calculate, run_local_js, search_knowledge, list_knowledge_documents, read_document_chunks, analyze_dataset, inspect_workspace, search_workspace, validate_code_block, save_memory, recall_memory, get_local_datetime"
      : "calculate, run_local_js, search_knowledge, list_knowledge_documents, read_document_chunks, analyze_dataset, validate_code_block, save_memory, recall_memory, get_local_datetime";
    coreSpec = options.useLocalTools
      ? `Anda berada dalam Mode Agent Lokal. Gunakan tools yang tersedia (${toolList}) bila relevan untuk menghasilkan jawaban faktual dan terverifikasi. Gunakan save_memory bila pengguna meminta Anda mengingat fakta/preferensi jangka panjang. Jangan gunakan inspect_workspace untuk membuka gambar lampiran pengguna. Sajikan hasil akhir dengan Markdown yang bersih dan terstruktur.`
      : "Anda berada dalam Mode Agent Lokal. Berikan analisis terstruktur dan faktual.";
  } else {
    coreSpec =
      "Gunakan Markdown yang rapi (heading, daftar, tabel, rumus LaTeX `$...$`/`$$...$$`). Untuk visualisasi otomatis di layar pengguna, Anda dapat langsung menulis blok ```mermaid (WAJIB kutip label yang punya spasi/tanda kurung, mis. `subgraph fe[\\\"Frontend (Klien)\\\"]`; pakai `([\\\"Mulai\\\"])` untuk awal/akhir, `(\\\"Tahap\\\")` untuk kartu langkah membulat, `{\\\"Cek?\\\"}` HANYA untuk percabangan Ya/Tidak, `[(\\\"Data\\\")]` untuk database, `flowchart LR` untuk alur paralel/pipeline atau kelompokkan fase memakai `subgraph` + `classDef` berwarna lembut agar dinamis dan tidak kaku), ```html (halaman interaktif lengkap), ```svg, ```chartjs (JSON konfigurasi Chart.js), atau ```javascript / ```ts / ```python.";
  }
  const tailParts: string[] = [];
  if (viz.wantsChartJs || effectivePromptMode !== "genui" || options.hasActiveImages) {
    if (viz.wantsChartJs) {
      tailParts.push(
        `ATURAN KETAT GRAFIK CHART.JS (WAJIB DIPATUHI):
1. WAJIB gunakan tag pembuka blok kode tepat \`\`\`chartjs (DILARANG KERAS memakai \`\`\`json, \`\`\`js, \`\`\`javascript, atau tabel teks saja).
2. Isi blok \`\`\`chartjs HANYA berupa JSON murni yang valid: DILARANG komentar //, DILARANG trailing comma, DILARANG fungsi JS, dan DILARANG membungkus dengan \`new Chart(...)\`.
3. Struktur wajib: {"type":"bar"|"line"|"pie"|"doughnut"|"radar","data":{"labels":["A","B"],"datasets":[{"label":"Seri","data":[10,20]}]}}.
4. Gunakan hanya angka nyata yang tersedia tanpa mengarang data.`,
      );
    } else {
      tailParts.push(
        "Jika pengguna meminta grafik atau visualisasi data, keluarkan blok ```chartjs berisi JSON Chart.js yang valid (dengan type dan data) agar dapat dirender otomatis. Gunakan hanya data yang tersedia tanpa mengarang angka.",
      );
    }
  }
  if (viz.wantsMermaid) {
    tailParts.push(
      "ATURAN KETAT DIAGRAM MERMAID: WAJIB gunakan tag pembuka ```mermaid, gunakan ID node ASCII tanpa spasi, dan WAJIB kutip label yang berisi spasi atau tanda kurung (contoh: `fe[\\\"Frontend (Klien)\\\"]`).",
    );
  }
  const tailRules = tailParts.join("\n\n");
  return allocateSystemPromptBudget({
    coreSpec,
    persona: baseCustom,
    memory: options.memoryContext,
    rag: options.ragContext,
    tailRules,
    maxChars: options.maxSystemChars,
  });
}

function runCouncilDeterministicPreAudit(draftText: string): string {
  const issues: string[] = [];
  const openUiMatches = Array.from(
    draftText.matchAll(/```(?:openui-lang|openui)\s*\n?([\s\S]*?)```/gi),
  );
  for (const m of openUiMatches) {
    const res = validateOpenUISource(m[1] ?? "");
    if (!res.valid) {
      issues.push(`Blok OpenUI gagal validasi: ${res.errors.join("; ")}`);
    }
  }
  const chartMatches = Array.from(
    draftText.matchAll(/```(?:chartjs|chart\.js|chart)\s*\n?([\s\S]*?)```/gi),
  );
  for (const m of chartMatches) {
    try {
      const parsed = JSON.parse((m[1] ?? "").trim()) as Record<string, unknown>;
      if (!parsed.type || !parsed.data) {
        issues.push("Blok Chart.js wajib memiliki properti 'type' dan 'data'.");
      }
    } catch {
      issues.push("Blok Chart.js bukan JSON valid.");
    }
  }
  const mermaidMatches = Array.from(
    draftText.matchAll(/```mermaid\s*\n?([\s\S]*?)```/gi),
  );
  for (const m of mermaidMatches) {
    const code = (m[1] ?? "").trim();
    if (!/^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|mindmap|timeline|gitGraph)\b/i.test(code)) {
      issues.push("Blok Mermaid tidak diawali header diagram yang valid.");
    }
  }
  return issues.length > 0 ? issues.join("\n- ") : "";
}

function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 3.8));
}

function resolveDynamicMaxTokens(
  prompt: string,
  mode: ChatMode,
  requested?: number,
): number {
  const clamped =
    typeof requested === "number" && Number.isFinite(requested)
      ? Math.min(8192, Math.max(128, Math.round(requested)))
      : 4096;
  if (typeof requested === "number" && clamped !== 2048 && clamped !== 4096) {
    return clamped;
  }
  const p = prompt.trim();
  const wantsFullApp =
    /\b(lengkap|full|production|semua\s+file|keseluruhan|aplikasi\s+web|dashboard\s+interaktif|html\s+lengkap|refactor\s+semua)\b/i.test(
      p,
    );
  const wantsCodeOrUi =
    /\b(kode|code|html|css|javascript|typescript|python|swift|react|nextjs|komponen|script|fungsi|function|class|sql|mermaid|diagram|flowchart|buatkan|implementasi|refactor|debug|perbaiki)\b/i.test(
      p,
    ) ||
    mode === "genui" ||
    mode === "council";
  if (wantsFullApp) return 8192;
  if (wantsCodeOrUi && (p.length > 180 || mode === "council")) return 6144;
  if (wantsCodeOrUi) return 4096;
  if (mode === "chat" && p.length < 80 && !p.includes("\n")) return 2048;
  return 4096;
}

export async function POST(req: NextRequest) {
  const session = getBrowserSession(req);
  const nativeAdmin = isNativeAdmin(req);
  const allowWorkspaceTools = isLoopbackRequest(req);

  let payload: ChatPostPayload;
  try {
    payload = (await req.json()) as ChatPostPayload;
  } catch {
    return Response.json({ error: { message: "Request body harus berupa JSON valid." } }, { status: 400 });
  }

  if (!payload || typeof payload !== "object" || !Array.isArray(payload.messages) || payload.messages.length === 0) {
    return Response.json({ error: { message: "messages tidak boleh kosong." } }, { status: 400 });
  }

  const incomingMessages = payload.messages;
  const lastMessage = incomingMessages.at(-1);
  if (lastMessage?.role !== "user" || typeof lastMessage.content !== "string") {
    return Response.json(
      { error: { message: "Pesan terakhir harus berasal dari pengguna dengan konten teks." } },
      { status: 400 },
    );
  }

  const queue = getLiteRTInferenceQueue();
  const probeCache = getLiteRTProbeCache();
  let models: string[];
  try {
    const probe = await probeCache.probe(baseURL, apiKey, {
      busy: queue.getStats().busy,
    });
    models = probe.models;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Server LiteRT-LM tidak dapat dijangkau.";
    return Response.json({ error: { message } }, { status: 503 });
  }

  const mode: ChatMode =
    payload.mode === "chat" ||
    payload.mode === "agent" ||
    payload.mode === "genui" ||
    payload.mode === "council"
      ? payload.mode
      : "genui";

  const hasActiveImages = Boolean(
    lastMessage.attachments?.some((att) => att.kind === "image" && Boolean(att.dataUrl)),
  );

  const headerModel = req.headers.get("x-litertlm-model")?.trim();
  const bodyModel = payload.model?.trim();
  const configuredModel = process.env.LITERTLM_MODEL?.trim();
  const wantsAutoModel = bodyModel === AUTO_MODEL_ID || headerModel === AUTO_MODEL_ID;
  const fallbackDefaultModel =
    (configuredModel && models.includes(configuredModel) && configuredModel) || models[0]!;
  const autoModelDecision = wantsAutoModel
    ? selectAutoModel({
        models,
        defaultModel: fallbackDefaultModel,
        mode,
        prompt: lastMessage.content,
        hasActiveImages,
      })
    : null;
  const model = autoModelDecision
    ? autoModelDecision.model
    : (bodyModel && models.includes(bodyModel) && bodyModel) ||
      (headerModel && models.includes(headerModel) && headerModel) ||
      fallbackDefaultModel;
  const temperature =
    typeof payload.temperature === "number"
      ? Math.min(2, Math.max(0, payload.temperature))
      : 0.6;
  const maxTokens = resolveDynamicMaxTokens(lastMessage.content, mode, payload.maxTokens);
  const topP =
    typeof payload.topP === "number" ? Math.min(1, Math.max(0.05, payload.topP)) : 0.9;
  const useLocalRag = payload.useLocalRag !== false;
  const ragTopK =
    typeof payload.ragTopK === "number"
      ? Math.min(10, Math.max(2, Math.round(payload.ragTopK)))
      : 4;
  const ragScope = payload.ragScope === "all" ? "all" : "thread";
  const useLocalTools = payload.useLocalTools !== false;
  const useLocalMemory = payload.useLocalMemory !== false;

  const rawThreadId =
    typeof payload.threadId === "string" && payload.threadId.trim() ? payload.threadId.trim() : null;
  const inspectedThread = rawThreadId
    ? getThreadDetail(rawThreadId, nativeAdmin ? undefined : session.id)
    : null;
  const scopedThreadId = inspectedThread ? rawThreadId : null;
  const effectiveOwnerId = inspectedThread?.ownerId || session.id;

  const trivialGreeting = isTrivialGreeting(lastMessage.content);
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
    useLocalMemory && !trivialGreeting
      ? getActiveMemoriesBlock(effectiveOwnerId, lastMessage.content)
      : "";

  if (useLocalMemory && !trivialGreeting) {
    try {
      const candidates = extractCandidateMemories(lastMessage.content);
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

  const maxModelInputChars = detectModelInputBudget(model);
  const maxSystemChars = mode === "genui" && !hasActiveImages ? 6_800 : 5_600;
  const activePersona = PERSONA_PRESETS.find((p) => p.systemPrompt.trim() === (payload.systemPrompt ?? "").trim());

  const systemPrompt = composeSystemPrompt({
    mode,
    customSystemPrompt: payload.systemPrompt ?? "",
    ragContext,
    memoryContext,
    useLocalTools: mode === "agent" && useLocalTools,
    allowWorkspaceTools,
    hasActiveImages,
    maxSystemChars,
    userPrompt: lastMessage.content,
  });
  const historyCharLimit = Math.max(
    1_400,
    maxModelInputChars - systemPrompt.length,
  );
  const { modelMessages } = buildModelMessages(incomingMessages, historyCharLimit);

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: StreamEvent) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          // Stream already closed by client abort
        }
      };

      const startedAt = Date.now();
      let perfStart = performance.now();
      let ttftMs: number | null = null;
      let fullText = "";
      let fullReasoning = "";
      let reportedOutputTokens = 0;
      let lastFinishReason = "";

      let inThoughtTag = false;
      let pendingTagBuf = "";

      const routeTextDelta = (delta: string) => {
        if (!delta) return;
        queue.heartbeat();
        pendingTagBuf += delta;

        while (pendingTagBuf.length > 0) {
          if (!inThoughtTag) {
            const openIdx = pendingTagBuf.search(/<(thought|think)>/i);
            if (openIdx !== -1) {
              const before = pendingTagBuf.slice(0, openIdx);
              if (before) {
                fullText += before;
                send({ type: "text", delta: before });
              }
              const tagMatch = pendingTagBuf.slice(openIdx).match(/^<(thought|think)>/i);
              pendingTagBuf = pendingTagBuf.slice(openIdx + (tagMatch?.[0].length ?? 9));
              inThoughtTag = true;
              continue;
            }
            const partialIdx = pendingTagBuf.lastIndexOf("<");
            if (partialIdx !== -1 && pendingTagBuf.length - partialIdx < 10) {
              const safe = pendingTagBuf.slice(0, partialIdx);
              if (safe) {
                fullText += safe;
                send({ type: "text", delta: safe });
              }
              pendingTagBuf = pendingTagBuf.slice(partialIdx);
              break;
            }
            fullText += pendingTagBuf;
            send({ type: "text", delta: pendingTagBuf });
            pendingTagBuf = "";
          } else {
            const closeIdx = pendingTagBuf.search(/<\/(thought|think)>/i);
            if (closeIdx !== -1) {
              const thoughtChunk = pendingTagBuf.slice(0, closeIdx);
              if (thoughtChunk) {
                fullReasoning += thoughtChunk;
                send({ type: "reasoning", delta: thoughtChunk });
              }
              const tagMatch = pendingTagBuf.slice(closeIdx).match(/^<\/(thought|think)>/i);
              pendingTagBuf = pendingTagBuf.slice(closeIdx + (tagMatch?.[0].length ?? 10));
              inThoughtTag = false;
              continue;
            }
            const partialIdx = pendingTagBuf.lastIndexOf("<");
            if (partialIdx !== -1 && pendingTagBuf.length - partialIdx < 11) {
              const safe = pendingTagBuf.slice(0, partialIdx);
              if (safe) {
                fullReasoning += safe;
                send({ type: "reasoning", delta: safe });
              }
              pendingTagBuf = pendingTagBuf.slice(partialIdx);
              break;
            }
            fullReasoning += pendingTagBuf;
            send({ type: "reasoning", delta: pendingTagBuf });
            pendingTagBuf = "";
          }
        }
      };

      const flushPendingTags = () => {
        if (!pendingTagBuf) return;
        if (inThoughtTag) {
          fullReasoning += pendingTagBuf;
          send({ type: "reasoning", delta: pendingTagBuf });
        } else {
          fullText += pendingTagBuf;
          send({ type: "text", delta: pendingTagBuf });
        }
        pendingTagBuf = "";
      };

      const formattedRagHits = ragHits.map((h, idx) => ({
        index: idx + 1,
        docId: h.docId,
        docName: h.docName,
        ...(h.section ? { section: h.section } : {}),
        chunkIndex: h.chunkIndex,
        score: h.score,
        excerpt: h.snippet.slice(0, 240),
      }));

      send({
        type: "meta",
        model,
        ...(autoModelDecision ? { autoModelReason: autoModelDecision.reason } : {}),
        mode,
        startedAt,
        ragHits: formattedRagHits,
      });

      const buildScopedTools = (includeWorkspace: boolean) => {
        const all = createLocalTools({
          threadId: scopedThreadId,
          ownerId: effectiveOwnerId,
          allowWorkspaceTools: includeWorkspace,
        });
        if (includeWorkspace) return all;
        const { inspect_workspace: _iw, search_workspace: _sw, ...safeTools } = all;
        void _iw;
        void _sw;
        return safeTools;
      };

      const runInference = async (
        enableTools: boolean,
        customMessages = modelMessages,
        customSystem = systemPrompt,
      ) => {
        const toolTimers = new Map<string, number>();
        const tools = enableTools ? buildScopedTools(allowWorkspaceTools) : undefined;
        const maxSteps = 6;
        const activeToolNames = tools
          ? selectActiveToolNames(lastMessage.content, tools, activePersona?.preferredTools)
          : undefined;

        const result = streamText({
          model: createLiteRTModel(model),
          system: customSystem,
          messages: customMessages,
          temperature,
          maxOutputTokens: maxTokens,
          topP,
          experimental_transform: smoothStream({ chunking: "word", delayInMs: 12 }),
          onStepFinish: () => {
            queue.heartbeat();
          },
          onAbort: () => {
            queue.heartbeat();
          },
          ...(tools && activeToolNames
            ? {
                tools,
                activeTools: activeToolNames,
                stopWhen: createAgentStopConditions(maxSteps),
                prepareStep: createAgentPrepareStep(tools, maxSteps, activeToolNames),
                experimental_repairToolCall: createToolCallRepairer(tools),
              }
            : {}),
          abortSignal: req.signal,
        });

        for await (const part of result.fullStream) {
          queue.heartbeat();
          if (part.type === "text-delta") {
            if (ttftMs === null) ttftMs = Math.round(performance.now() - perfStart);
            routeTextDelta(part.text);
          } else if (part.type === "reasoning-delta") {
            if (ttftMs === null) ttftMs = Math.round(performance.now() - perfStart);
            fullReasoning += part.text;
            send({ type: "reasoning", delta: part.text });
          } else if (part.type === "tool-call") {
            toolTimers.set(part.toolCallId, performance.now());
            send({
              type: "tool-call",
              id: part.toolCallId,
              name: part.toolName,
              args:
                part.input && typeof part.input === "object"
                  ? (part.input as Record<string, unknown>)
                  : {},
            });
          } else if (part.type === "tool-result") {
            const t0 = toolTimers.get(part.toolCallId) ?? performance.now();
            send({
              type: "tool-result",
              id: part.toolCallId,
              name: part.toolName,
              result: part.output,
              durationMs: Math.max(1, Math.round(performance.now() - t0)),
            });
          } else if (part.type === "tool-error") {
            const t0 = toolTimers.get(part.toolCallId) ?? performance.now();
            send({
              type: "tool-result",
              id: part.toolCallId,
              name: part.toolName,
              error: part.error instanceof Error ? part.error.message : String(part.error),
              durationMs: Math.max(1, Math.round(performance.now() - t0)),
            });
          } else if (part.type === "finish") {
            if (typeof part.finishReason === "string") {
              lastFinishReason = part.finishReason;
            }
            if (part.totalUsage?.outputTokens && part.totalUsage.outputTokens > 0) {
              reportedOutputTokens += part.totalUsage.outputTokens;
            }
          } else if (part.type === "error") {
            throw part.error instanceof Error ? part.error : new Error(String(part.error));
          }
        }
      };

      const runWithOverflowRetry = async (enableTools: boolean) => {
        try {
          await runInference(enableTools);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isOverflow = /input token ids are too long|maximum number of tokens allowed/i.test(msg);
          if (isOverflow && !fullText && !req.signal.aborted) {
            const compactRag = ragHits
              .slice(0, 2)
              .map((h, idx) => `[${idx + 1}] ${h.docName}\n${h.snippet.slice(0, 450)}`)
              .join("\n\n");
            const compactSys = composeSystemPrompt({
              mode,
              customSystemPrompt: payload.systemPrompt ?? "",
              ragContext: compactRag,
              memoryContext: memoryContext.slice(0, 400),
              useLocalTools: enableTools,
              allowWorkspaceTools,
              hasActiveImages,
              maxSystemChars: Math.round(maxSystemChars * 0.72),
            });
            const compactMsgs = buildModelMessages(
              incomingMessages,
              Math.max(900, Math.floor(historyCharLimit * 0.5)),
            ).modelMessages;

            const cId = `compact-${Date.now()}`;
            send({
              type: "tool-call",
              id: cId,
              name: "context_compaction",
              args: { status: "Memadatkan riwayat & konteks agar muat di jendela model lokal..." },
            });
            send({
              type: "tool-result",
              id: cId,
              name: "context_compaction",
              result: { ok: true },
              durationMs: 1,
            });
            await runInference(enableTools, compactMsgs, compactSys);
          } else {
            throw err;
          }
        }
      };

      let releaseSlot: (() => void) | null = null;
      try {
        releaseSlot = await queue.acquire(req.signal, (position) => {
          send({ type: "queue", position });
        });
        perfStart = performance.now();

        if (mode === "council" && !hasActiveImages) {
          const userPromptText = lastMessage.content;

          const pId = `council-planner-${Date.now()}`;
          const pStart = performance.now();
          send({
            type: "tool-call",
            id: pId,
            name: "Agen 1 · Perencana & Arsitek",
            args: { tugas: "Menyusun rencana kerja & memilih format visual terbaik" },
          });
          const plannerRes = await generateText({
            model: createLiteRTModel(model),
            system:
              "Anda adalah Agen Perencana & Arsitek. Buat rencana singkat 3-5 poin konkret untuk menjawab permintaan pengguna secara tuntas. Sebutkan apakah cocok memakai tool/data, diagram ```mermaid, ```html interaktif, ```chartjs, atau tabel. Jawab sangat ringkas dalam bahasa Indonesia.",
            messages: modelMessages,
            temperature: Math.min(0.28, temperature),
            maxOutputTokens: 280,
            abortSignal: req.signal,
          });
          queue.heartbeat();
          const planText = stripThoughtBlocks(plannerRes.text);
          reportedOutputTokens += plannerRes.usage?.outputTokens ?? 0;
          send({
            type: "tool-result",
            id: pId,
            name: "Agen 1 · Perencana & Arsitek",
            result: { rencana: planText },
            durationMs: Math.max(1, Math.round(performance.now() - pStart)),
          });

          const bId = `council-builder-${Date.now()}`;
          const bStart = performance.now();
          send({
            type: "tool-call",
            id: bId,
            name: "Agen 2 · Eksekutor & Pembangun",
            args: { tugas: "Membangun draf solusi faktual berdasarkan rencana arsitek" },
          });
          const builderHistoryCharLimit = Math.max(
            1_200,
            historyCharLimit - planText.length - 120,
          );
          const builderMessages = buildModelMessages(
            incomingMessages,
            builderHistoryCharLimit,
          ).modelMessages;

          const builderTools = useLocalTools ? buildScopedTools(allowWorkspaceTools) : undefined;
          const builderActiveTools = builderTools
            ? selectActiveToolNames(userPromptText, builderTools, activePersona?.preferredTools)
            : undefined;

          const runBuilder = async (withTools: boolean) =>
            generateText({
              model: createLiteRTModel(model),
              system: `${systemPrompt}\n\nAnda adalah Agen Eksekutor. Ikuti rencana berikut secara lengkap dan faktual:\n${planText}`,
              messages: builderMessages,
              temperature,
              maxOutputTokens: Math.min(2048, maxTokens),
              onStepFinish: () => {
                queue.heartbeat();
              },
              ...(withTools && builderTools && builderActiveTools
                ? {
                    tools: builderTools,
                    activeTools: builderActiveTools,
                    stopWhen: createAgentStopConditions(3),
                    prepareStep: createAgentPrepareStep(builderTools, 3, builderActiveTools),
                    experimental_repairToolCall: createToolCallRepairer(builderTools),
                  }
                : {}),
              abortSignal: req.signal,
            });

          let builderRes;
          try {
            builderRes = await runBuilder(Boolean(builderTools));
          } catch (err) {
            if (!builderTools || req.signal.aborted) {
              throw err;
            }
            builderRes = await runBuilder(false);
          }
          queue.heartbeat();
          const draftText = stripThoughtBlocks(builderRes.text);
          reportedOutputTokens += builderRes.usage?.outputTokens ?? 0;
          send({
            type: "tool-result",
            id: bId,
            name: "Agen 2 · Eksekutor & Pembangun",
            result: { panjangDraf: `${draftText.length} karakter`, cuplikan: draftText.slice(0, 320) },
            durationMs: Math.max(1, Math.round(performance.now() - bStart)),
          });

          const preAuditIssues = runCouncilDeterministicPreAudit(draftText);

          const rId = `council-reviewer-${Date.now()}`;
          const rStart = performance.now();
          send({
            type: "tool-call",
            id: rId,
            name: "Agen 3 · Peninjau & Penyempurna",
            args: {
              tugas: preAuditIssues
                ? "Memperbaiki temuan sintaks & menyusun jawaban akhir"
                : "Mengaudit akurasi, kelengkapan kode/diagram, dan menyusun jawaban akhir",
            },
          });

          const totalReviewerBudget = Math.max(
            2_000,
            maxModelInputChars - systemPrompt.length - 500,
          );
          const reservedForDraft = Math.max(
            Math.min(draftText.length, Math.round(totalReviewerBudget * 0.7)),
            totalReviewerBudget - userPromptText.length - 600,
          );
          const compactPlan = planText.slice(0, Math.max(300, totalReviewerBudget - reservedForDraft - userPromptText.length - 350));
          const priorContextLines =
            modelMessages.length > 1
              ? modelMessages
                  .slice(0, -1)
                  .slice(-6)
                  .map((m) => {
                    const txt =
                      typeof m.content === "string"
                        ? m.content
                        : Array.isArray(m.content)
                          ? m.content
                              .filter((p) => p && typeof p === "object" && "text" in p && typeof p.text === "string")
                              .map((p) => (p as { text: string }).text)
                              .join(" ")
                          : "";
                    return `${m.role === "user" ? "User" : "Asisten"}: ${stripThoughtBlocks(txt).replace(/\s+/g, " ").trim().slice(0, 200)}`;
                  })
                  .filter(Boolean)
                  .join("\n")
              : "";
          const priorContextBlock = priorContextLines
            ? `Konteks Percakapan Sebelumnya:\n${priorContextLines}\n\n`
            : "";
          const auditBlock = preAuditIssues
            ? `\n\nTemuan Validasi Sintaks Otomatis (WAJIB DIPERBAIKI):\n- ${preAuditIssues}`
            : "";
          const reviewerTask = `${priorContextBlock}Permintaan pengguna terbaru:\n${userPromptText.slice(0, 1_200)}\n\nRencana Ringkas:\n${compactPlan}\n\nDraf Pembangun:\n${draftText.slice(0, reservedForDraft)}${auditBlock}\n\nTuliskan langsung jawaban final terbaik untuk pengguna dengan menjaga kesinambungan konteks percakapan sebelumnya (tanpa komentar peninjauan):`;

          const reviewStream = streamText({
            model: createLiteRTModel(model),
            system: `${systemPrompt}\n\nTUGAS AKHIR: Gabungkan dan sempurnakan draf berikut menjadi SATU jawaban final yang sangat rapi, akurat, dan bebas bug sintaks (Mermaid, HTML, JSON, Markdown tabel, angka yang konsisten).
ATURAN WAJIB:
- DILARANG menulis pembukaan atau meta-komentar seperti "Tentu, sebagai Agen Peninjau...", "Saya telah meninjau draf...", "Kekurangan/perbaikan minor:", atau "Berikut versi final:".
- Mulai jawaban LANGSUNG pada judul atau isi jawaban untuk pengguna.`,
            messages: [
              {
                role: "user",
                content: reviewerTask,
              },
            ],
            temperature: Math.min(0.4, temperature),
            maxOutputTokens: maxTokens,
            experimental_transform: smoothStream({ chunking: "word", delayInMs: 12 }),
            onStepFinish: () => {
              queue.heartbeat();
            },
            onAbort: () => {
              queue.heartbeat();
            },
            abortSignal: req.signal,
          });

          for await (const part of reviewStream.fullStream) {
            queue.heartbeat();
            if (part.type === "text-delta") {
              if (ttftMs === null) ttftMs = Math.round(performance.now() - perfStart);
              routeTextDelta(part.text);
            } else if (part.type === "reasoning-delta") {
              if (ttftMs === null) ttftMs = Math.round(performance.now() - perfStart);
              fullReasoning += part.text;
              send({ type: "reasoning", delta: part.text });
            } else if (part.type === "finish") {
              if (typeof part.finishReason === "string") {
                lastFinishReason = part.finishReason;
              }
              if (part.totalUsage?.outputTokens && part.totalUsage.outputTokens > 0) {
                reportedOutputTokens += part.totalUsage.outputTokens;
              }
            } else if (part.type === "error") {
              throw part.error instanceof Error ? part.error : new Error(String(part.error));
            }
          }

          send({
            type: "tool-result",
            id: rId,
            name: "Agen 3 · Peninjau & Penyempurna",
            result: {
              status: "Selesai disempurnakan",
              ...(preAuditIssues ? { autoAudit: "Temuan sintaks ditangani" } : {}),
            },
            durationMs: Math.max(1, Math.round(performance.now() - rStart)),
          });
        } else {
          const shouldUseTools = mode === "agent" && useLocalTools;
          try {
            await runWithOverflowRetry(shouldUseTools);
          } catch (firstError) {
            if (shouldUseTools && !fullText && !req.signal.aborted) {
              const tools = buildScopedTools(allowWorkspaceTools);
              const toolNames = Object.keys(tools);
              const reactHint = `\n\n[Fallback Tool ReAct] Jika Anda perlu memanggil tool lokal (${toolNames.join(", ")}), balas PERTAMA dengan tepat satu blok:\n<tool_call>{"name":"nama_tool","arguments":{...}}</tool_call>\nJika tidak perlu tool, langsung jawab pengguna.`;
              const probeRes = await generateText({
                model: createLiteRTModel(model),
                system: `${systemPrompt}${reactHint}`,
                messages: modelMessages,
                temperature: Math.min(0.4, temperature),
                maxOutputTokens: Math.min(1024, maxTokens),
                abortSignal: req.signal,
              });
              queue.heartbeat();
              const cleanProbe = stripThoughtBlocks(probeRes.text);
              const textualCall = parseTextualToolCall(cleanProbe, toolNames);

              if (textualCall) {
                const tId = `react-${Date.now()}`;
                const t0 = performance.now();
                send({ type: "tool-call", id: tId, name: textualCall.name, args: textualCall.args });
                try {
                  const toolOut = await executeLocalTool(textualCall.name, textualCall.args, {
                    threadId: scopedThreadId,
                    ownerId: effectiveOwnerId,
                    allowWorkspaceTools,
                  });
                  send({
                    type: "tool-result",
                    id: tId,
                    name: textualCall.name,
                    result: toolOut,
                    durationMs: Math.max(1, Math.round(performance.now() - t0)),
                  });
                  const followMessages: ModelMessage[] = [
                    ...modelMessages,
                    { role: "assistant", content: cleanProbe },
                    {
                      role: "user",
                      content: `Hasil tool ${textualCall.name}:\n${JSON.stringify(toolOut).slice(0, 2000)}\n\nSekarang berikan jawaban akhir yang lengkap untuk pengguna:`,
                    },
                  ];
                  await runInference(false, followMessages, systemPrompt);
                } catch (toolErr) {
                  send({
                    type: "tool-result",
                    id: tId,
                    name: textualCall.name,
                    error: toolErr instanceof Error ? toolErr.message : String(toolErr),
                    durationMs: Math.max(1, Math.round(performance.now() - t0)),
                  });
                  await runInference(false);
                }
              } else {
                await runInference(false);
              }
            } else {
              throw firstError;
            }
          }
        }

        flushPendingTags();
        probeCache.touch();

        const totalMs = Math.max(1, Math.round(performance.now() - perfStart));
        const outputTokens =
          reportedOutputTokens > 0
            ? reportedOutputTokens
            : estimateTokens(fullText + fullReasoning);
        send({
          type: "done",
          metrics: {
            model,
            mode,
            ttftMs,
            totalMs,
            outputTokens,
            tokensPerSec: Number(((outputTokens / totalMs) * 1000).toFixed(1)),
            ...(autoModelDecision ? { autoModelReason: autoModelDecision.reason } : {}),
            ...(formattedRagHits.length > 0 ? { ragHits: formattedRagHits } : {}),
          },
          content: fullText,
          ...(fullReasoning ? { reasoning: fullReasoning } : {}),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Kesalahan inferensi lokal.";
        send({ type: "error", message });
      } finally {
        try {
          releaseSlot?.();
        } catch {
          // ignore
        }
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
