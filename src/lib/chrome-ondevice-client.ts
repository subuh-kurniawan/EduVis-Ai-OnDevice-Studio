import { buildModelMessages, type IncomingMessage } from "./model-messages";
import { PERSONA_PRESETS } from "./personas";
import { allocateSystemPromptBudget, buildCompactOpenUISystemPrompt } from "./prompt-budget";
import type { AttachmentItem, ChatMode, LiteRTStatus, StreamEvent } from "./types";

interface ChromeAILanguageModelSession {
  prompt(input: unknown, options?: { signal?: AbortSignal }): Promise<string>;
  promptStreaming(input: unknown, options?: { signal?: AbortSignal }): AsyncIterable<string>;
  destroy?: () => void;
}

interface ChromeAILanguageModelStatic {
  availability?: (options?: Record<string, unknown>) => Promise<string>;
  capabilities?: () => Promise<{ available?: string }>;
  create(options?: Record<string, unknown>): Promise<ChromeAILanguageModelSession>;
}

interface ChromeTaskAPIStatic {
  availability?: (options?: Record<string, unknown>) => Promise<string>;
  create(options?: Record<string, unknown>): Promise<{
    summarize?: (text: string) => Promise<string>;
    summarizeStreaming?: (text: string) => AsyncIterable<string>;
    write?: (text: string) => Promise<string>;
    writeStreaming?: (text: string) => AsyncIterable<string>;
    rewrite?: (text: string) => Promise<string>;
    proofread?: (text: string) => Promise<unknown>;
    destroy?: () => void;
  }>;
}

interface ChromeLanguageDetectorStatic {
  availability?: (options?: Record<string, unknown>) => Promise<string>;
  create(options?: Record<string, unknown>): Promise<{
    detect(text: string): Promise<Array<{ detectedLanguage?: string; confidence?: number }>>;
    destroy?: () => void;
  }>;
}

type WinWithAI = Window & {
  LanguageModel?: ChromeAILanguageModelStatic;
  Summarizer?: ChromeTaskAPIStatic;
  Writer?: ChromeTaskAPIStatic;
  Rewriter?: ChromeTaskAPIStatic;
  Proofreader?: ChromeTaskAPIStatic;
  LanguageDetector?: ChromeLanguageDetectorStatic;
  ai?: {
    languageModel?: ChromeAILanguageModelStatic;
    assistant?: ChromeAILanguageModelStatic;
    summarizer?: ChromeTaskAPIStatic;
    writer?: ChromeTaskAPIStatic;
    rewriter?: ChromeTaskAPIStatic;
    languageDetector?: ChromeLanguageDetectorStatic;
  };
};

const READY_STATES = new Set(["available", "readily", "ready", "downloadable", "after-download", "downloading"]);

function getPromptAPI(): ChromeAILanguageModelStatic | null {
  if (typeof window === "undefined") return null;
  const w = window as WinWithAI;
  return w.LanguageModel || w.ai?.languageModel || w.ai?.assistant || null;
}

async function checkAvailability(
  api: { availability?: (opts?: Record<string, unknown>) => Promise<string>; capabilities?: () => Promise<{ available?: string }> } | null | undefined,
  options?: Record<string, unknown>,
): Promise<string> {
  if (!api) return "unavailable";
  try {
    if (typeof api.availability === "function") {
      return String(await (options ? api.availability(options) : api.availability())).toLowerCase();
    }
    if (typeof api.capabilities === "function") {
      const cap = await api.capabilities();
      return String(cap?.available ?? "unavailable").toLowerCase();
    }
  } catch {
    return "unavailable";
  }
  return "unavailable";
}

export async function probeChromeOnDeviceStatus(): Promise<LiteRTStatus> {
  const checkedAt = Date.now();
  const started = performance.now();
  if (typeof window === "undefined") {
    return {
      online: false,
      baseURL: "chrome://on-device-internals",
      latencyMs: null,
      models: [],
      defaultModel: "",
      busy: false,
      queueLength: 0,
      error: "Chrome On-Device AI hanya berjalan di browser.",
      checkedAt,
    };
  }

  const w = window as WinWithAI;
  const promptApi = getPromptAPI();
  const models: string[] = [];

  const textState = await checkAvailability(promptApi, { expectedInputs: [{ type: "text" }] });
  const fallbackState = textState === "unavailable" ? await checkAvailability(promptApi) : textState;
  if (READY_STATES.has(fallbackState)) {
    models.push("chrome-gemini-nano");
  }

  const mmState = await checkAvailability(promptApi, { expectedInputs: [{ type: "text" }, { type: "image" }] });
  if (READY_STATES.has(mmState)) {
    models.push("chrome-gemini-nano-multimodal");
  }

  const sumState = await checkAvailability(w.Summarizer || w.ai?.summarizer);
  if (READY_STATES.has(sumState)) {
    models.push("chrome-summarizer");
  }

  const writerState = await checkAvailability(w.Writer || w.ai?.writer);
  if (READY_STATES.has(writerState)) {
    models.push("chrome-writer");
  }

  const latencyMs = Math.round(performance.now() - started);
  const online = models.length > 0;

  if (!online) {
    try {
      const relayRes = await fetch("/api/lan-relay?role=status", { cache: "no-store" });
      if (relayRes.ok) {
        const relay = (await relayRes.json()) as { hostOnline?: boolean; models?: string[] };
        if (relay.hostOnline && Array.isArray(relay.models) && relay.models.length > 0) {
          const lanModels = relay.models.map((m) => `${m} (Host LAN)`);
          return {
            online: true,
            baseURL: "lan-host://chrome-on-device",
            latencyMs: Math.round(performance.now() - started),
            models: lanModels,
            defaultModel: lanModels[0]!,
            busy: false,
            queueLength: 0,
            checkedAt,
          };
        }
      }
    } catch {
      // ignore relay probe error
    }
  }

  return {
    online,
    baseURL: "chrome://on-device-internals",
    latencyMs,
    models,
    defaultModel: models[0] || "",
    busy: false,
    queueLength: 0,
    error: online
      ? undefined
      : `Chrome Built-in AI tidak tersedia (status: ${fallbackState}). Pastikan memakai Chrome 138+/Dev di localhost/HTTPS dan aktifkan flags di chrome://flags, atau buka di Chrome Host untuk berbagi via LAN.`,
    checkedAt,
  };
}

interface OutboundMsg {
  role: string;
  content: unknown;
  attachments?: AttachmentItem[];
  images?: Array<{ dataUrl?: string }>;
}

function base64ToBlob(base64: string, mediaType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mediaType });
}

function toIncomingMessages(messages: OutboundMsg[]): IncomingMessage[] {
  return messages.map((m, idx) => {
    const attachments: AttachmentItem[] = Array.isArray(m.attachments) ? [...m.attachments] : [];
    if (attachments.length === 0 && Array.isArray(m.images)) {
      m.images.forEach((img, imgIdx) => {
        if (img?.dataUrl) {
          attachments.push({
            id: `legacy-img-${idx}-${imgIdx}`,
            name: `image-${imgIdx + 1}.jpg`,
            mimeType: "image/jpeg",
            size: 0,
            kind: "image",
            dataUrl: img.dataUrl,
          });
        }
      });
    }
    return {
      role: m.role === "assistant" ? "assistant" : "user",
      content: extractTextFromContent(m.content),
      attachments: attachments.length > 0 ? attachments : undefined,
    };
  });
}

function extractPlainTextFromModelMessage(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((part): part is { type: "text"; text: string } =>
        Boolean(part && typeof part === "object" && (part as { type?: unknown }).type === "text"),
      )
      .map((part) => part.text)
      .join("\n");
  }
  return "";
}

function toChromePromptContent(
  content: unknown,
): string | Array<{ type: "text"; value: string } | { type: "image"; value: Blob }> {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  const parts: Array<{ type: "text"; value: string } | { type: "image"; value: Blob }> = [];
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const p = part as { type?: unknown; text?: unknown; data?: unknown; mediaType?: unknown };
    if (p.type === "text" && typeof p.text === "string" && p.text) {
      parts.push({ type: "text", value: p.text });
    } else if (p.type === "file" && typeof p.data === "string" && typeof p.mediaType === "string") {
      parts.push({ type: "image", value: base64ToBlob(p.data, p.mediaType) });
    }
  }
  return parts.length > 0 ? parts : "";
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

function composeChromeSystemPrompt(options: {
  mode: ChatMode;
  customSystemPrompt: string;
  hasActiveImages: boolean;
  userPrompt: string;
}): string {
  const baseCustom = options.customSystemPrompt.trim() || PERSONA_PRESETS[0]!.systemPrompt;
  const viz = detectStrictVisualizationDirective(options.userPrompt);
  const forceChartOverGenui =
    options.mode === "genui" &&
    !options.hasActiveImages &&
    viz.wantsChartJs &&
    !/\b(dashboard|form|kuis|quiz|flashcard|aplikasi|halaman|openui)\b/i.test(options.userPrompt);
  const effectivePromptMode: ChatMode = forceChartOverGenui ? "chat" : options.mode;

  let coreSpec = "";
  if (effectivePromptMode === "genui" && !options.hasActiveImages) {
    coreSpec = buildCompactOpenUISystemPrompt(false);
  } else if (options.hasActiveImages) {
    coreSpec =
      "Anda menerima input gambar langsung melalui kemampuan multimodal Chrome On-Device AI. Deskripsikan, baca teks (OCR), atau analisis konten visual pada gambar secara akurat menggunakan Markdown yang rapi.";
  } else {
    coreSpec =
      "Gunakan Markdown yang rapi (heading, daftar, tabel, rumus LaTeX `$...$`/`$$...$$`). Untuk visualisasi otomatis di layar pengguna, Anda dapat langsung menulis blok ```mermaid (WAJIB kutip label yang punya spasi/tanda kurung, mis. `subgraph fe[\"Frontend (Klien)\"]`; pakai `([\"Mulai\"])` untuk awal/akhir, `(\"Tahap\")` untuk kartu langkah membulat, `{\"Cek?\"}` HANYA untuk percabangan Ya/Tidak, `[(\"Data\")]` untuk database, `flowchart LR` untuk alur paralel/pipeline atau kelompokkan fase memakai `subgraph` + `classDef` berwarna lembut agar dinamis dan tidak kaku), ```html (halaman interaktif lengkap), ```svg, ```chartjs (JSON konfigurasi Chart.js), atau ```javascript / ```ts / ```python.";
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
      "ATURAN KETAT DIAGRAM MERMAID: WAJIB gunakan tag pembuka ```mermaid, gunakan ID node ASCII tanpa spasi, dan WAJIB kutip label yang berisi spasi atau tanda kurung (contoh: `fe[\"Frontend (Klien)\"]`).",
    );
  }

  return allocateSystemPromptBudget({
    coreSpec,
    persona: baseCustom,
    memory: "",
    rag: "",
    tailRules: tailParts.join("\n\n"),
    maxChars: 5_200,
  });
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) return String((part as { text?: unknown }).text || "");
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function formatConversationPrompt(messages: OutboundMsg[]): string {
  if (messages.length === 0) return "";
  if (messages.length === 1) return extractTextFromContent(messages[0]!.content);
  const history = messages
    .slice(-12, -1)
    .map((m) => `${m.role === "assistant" ? "Asisten" : "Pengguna"}: ${extractTextFromContent(m.content)}`)
    .join("\n\n");
  const last = extractTextFromContent(messages[messages.length - 1]!.content);
  return history ? `Riwayat percakapan:\n${history}\n\nPertanyaan terbaru Pengguna:\n${last}` : last;
}

export function streamChromeOnDeviceChat(bodyText: string, signal?: AbortSignal): Response {
  let payload: {
    messages?: OutboundMsg[];
    model?: string;
    mode?: ChatMode;
    systemPrompt?: string;
    temperature?: number;
  } = {};
  try {
    payload = JSON.parse(bodyText || "{}");
  } catch {
    payload = {};
  }

  const encoder = new TextEncoder();
  const mode: ChatMode = payload.mode || "chat";
  const model = payload.model && payload.model !== "auto" ? payload.model : "chrome-gemini-nano";
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  const incomingMessages = toIncomingMessages(messages);
  const { modelMessages, hasActiveImages } = buildModelMessages(incomingMessages);
  const lastModelMsg = modelMessages[modelMessages.length - 1];
  const lastPlainText = lastModelMsg ? extractPlainTextFromModelMessage(lastModelMsg.content) : "";

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: StreamEvent) => {
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };

      const startedAt = Date.now();
      const startedPerf = performance.now();
      let firstTokenPerf: number | null = null;
      let fullText = "";
      let session: { destroy?: () => void } | null = null;

      try {
        emit({
          type: "meta",
          model,
          mode,
          startedAt,
          autoModelReason: "Chrome On-Device AI",
        });

        const w = window as WinWithAI;

        if (model === "chrome-summarizer" && (w.Summarizer || w.ai?.summarizer)) {
          const sumApi = (w.Summarizer || w.ai?.summarizer)!;
          const sumSession = await sumApi.create({ type: "key-points", format: "markdown", length: "medium" });
          session = sumSession;
          const lastText = lastPlainText || extractTextFromContent(messages[messages.length - 1]?.content || "");
          if (typeof sumSession.summarizeStreaming === "function") {
            for await (const chunk of sumSession.summarizeStreaming(lastText)) {
              if (signal?.aborted) break;
              if (firstTokenPerf === null) firstTokenPerf = performance.now();
              const delta = chunk.startsWith(fullText) ? chunk.slice(fullText.length) : chunk;
              if (delta) {
                fullText += delta;
                emit({ type: "text", delta });
              }
            }
          } else if (typeof sumSession.summarize === "function") {
            const out = await sumSession.summarize(lastText);
            firstTokenPerf = performance.now();
            fullText = out;
            emit({ type: "text", delta: out });
          }
        } else if (model === "chrome-writer" && (w.Writer || w.ai?.writer)) {
          const writerApi = (w.Writer || w.ai?.writer)!;
          const wSession = await writerApi.create({ tone: "formal", format: "markdown", length: "medium" });
          session = wSession;
          const lastText = lastPlainText || extractTextFromContent(messages[messages.length - 1]?.content || "");
          if (typeof wSession.writeStreaming === "function") {
            for await (const chunk of wSession.writeStreaming(lastText)) {
              if (signal?.aborted) break;
              if (firstTokenPerf === null) firstTokenPerf = performance.now();
              const delta = chunk.startsWith(fullText) ? chunk.slice(fullText.length) : chunk;
              if (delta) {
                fullText += delta;
                emit({ type: "text", delta });
              }
            }
          } else if (typeof wSession.write === "function") {
            const out = await wSession.write(lastText);
            firstTokenPerf = performance.now();
            fullText = out;
            emit({ type: "text", delta: out });
          }
        } else {
          const promptApi = getPromptAPI();
          if (!promptApi || typeof promptApi.create !== "function") {
            throw new Error("Chrome Prompt API (window.LanguageModel) tidak tersedia di browser ini.");
          }

          const systemInstruction = composeChromeSystemPrompt({
            mode,
            customSystemPrompt: payload.systemPrompt || "",
            hasActiveImages,
            userPrompt: lastPlainText,
          });

          const expectedInputs = hasActiveImages ? [{ type: "text" }, { type: "image" }] : [{ type: "text" }];

          if (hasActiveImages && typeof promptApi.availability === "function") {
            try {
              const mmStatus = String(
                await promptApi.availability({ expectedInputs: [{ type: "text" }, { type: "image" }] }),
              ).toLowerCase();
              if (mmStatus === "unavailable" || mmStatus === "no") {
                throw new Error(
                  "Chrome Built-in AI di browser ini belum mendukung input gambar (PromptAPIMultimodalInput). Pastikan memakai Chrome Dev/Canary terbaru dan jalankan lewat Start OpenUi-Ondevice.command.",
                );
              }
            } catch (availErr) {
              if (availErr instanceof Error && availErr.message.includes("PromptAPIMultimodalInput")) {
                throw availErr;
              }
            }
          }

          const priorPrompts = modelMessages.slice(0, -1).map((m) => ({
            role: m.role === "assistant" ? "assistant" : "user",
            content: toChromePromptContent(m.content),
          }));

          let lmSession: ChromeAILanguageModelSession;
          try {
            lmSession = await promptApi.create({
              expectedInputs,
              initialPrompts: [{ role: "system", content: systemInstruction }, ...priorPrompts],
              temperature: typeof payload.temperature === "number" ? payload.temperature : 0.4,
              topK: 3,
              signal,
            });
          } catch (createErr) {
            if (hasActiveImages) {
              const reason = createErr instanceof Error ? createErr.message : String(createErr);
              throw new Error(
                `Gagal membuat sesi multimodal gambar di Chrome On-Device AI (${reason}). Pastikan flag PromptAPIMultimodalInput aktif.`,
              );
            }
            throw createErr;
          }
          session = lmSession;

          const latestContent = lastModelMsg ? toChromePromptContent(lastModelMsg.content) : lastPlainText;
          const promptInput = Array.isArray(latestContent)
            ? [{ role: "user", content: latestContent }]
            : latestContent;

          if (typeof lmSession.promptStreaming === "function") {
            for await (const chunk of lmSession.promptStreaming(promptInput, { signal })) {
              if (signal?.aborted) break;
              if (firstTokenPerf === null) firstTokenPerf = performance.now();
              const piece = String(chunk ?? "");
              const delta = piece.length >= fullText.length && piece.startsWith(fullText) ? piece.slice(fullText.length) : piece;
              if (delta) {
                fullText += delta;
                emit({ type: "text", delta });
              }
            }
          } else {
            const out = await lmSession.prompt(promptInput, { signal });
            firstTokenPerf = performance.now();
            fullText = String(out ?? "");
            emit({ type: "text", delta: fullText });
          }
        }

        const totalMs = Math.max(1, Math.round(performance.now() - startedPerf));
        const outputTokens = Math.max(1, Math.round(fullText.length / 4));

        emit({
          type: "done",
          content: fullText,
          metrics: {
            model,
            autoModelReason: "Chrome On-Device AI",
            mode,
            totalMs,
            ttftMs: firstTokenPerf !== null ? Math.round(firstTokenPerf - startedPerf) : totalMs,
            outputTokens,
            tokensPerSec: Number(((outputTokens / totalMs) * 1000).toFixed(1)),
          },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Gagal menjalankan Chrome On-Device AI.";
        emit({ type: "error", message });
      } finally {
        try {
          session?.destroy?.();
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

export async function chromeOnDeviceFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (url === "/api/chat" || url.startsWith("/api/chat?")) {
    const method = (init?.method || "GET").toUpperCase();
    if (method === "GET") {
      const status = await probeChromeOnDeviceStatus();
      return Response.json(status, { status: 200 });
    }
    if (method === "POST") {
      const bodyStr = typeof init?.body === "string" ? init.body : "";
      const promptApi = getPromptAPI();
      const cleanBody = bodyStr.replace(/\s*\(Host LAN\)/g, "");
      if (promptApi) {
        return streamChromeOnDeviceChat(cleanBody, init?.signal ?? undefined);
      }
      // Client device tanpa Chrome On-Device AI -> teruskan ke Host Chrome via LAN Relay
      return fetch("/api/lan-relay?role=client", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: cleanBody,
        signal: init?.signal,
      });
    }
  }
  return fetch(input, init);
}

/**
 * Mendeteksi bahasa teks hasil dikte menggunakan Chrome LanguageDetector API.
 */
export async function detectLanguageWithChromeAI(text: string): Promise<"id" | "en" | null> {
  if (typeof window === "undefined") return null;
  const trimmed = text.trim();
  if (trimmed.length < 3) return null;

  const w = window as WinWithAI;
  const api = w.LanguageDetector || w.ai?.languageDetector;
  if (!api || typeof api.create !== "function") return null;

  let detector: { detect(t: string): Promise<Array<{ detectedLanguage?: string; confidence?: number }>>; destroy?: () => void } | null = null;
  try {
    if (typeof api.availability === "function") {
      const avail = String(await api.availability()).toLowerCase();
      if (!READY_STATES.has(avail)) return null;
    }
    detector = await api.create();
    const results = await detector.detect(trimmed);
    const top = results?.[0];
    if (!top?.detectedLanguage) return null;
    if (typeof top.confidence === "number" && top.confidence < 0.45) return null;

    const code = top.detectedLanguage.toLowerCase();
    if (code === "en" || code.startsWith("en-")) return "en";
    if (code === "id" || code.startsWith("id-") || code === "ms" || code.startsWith("ms-")) return "id";
    return null;
  } catch {
    return null;
  } finally {
    try {
      detector?.destroy?.();
    } catch {
      // ignore
    }
  }
}

let hostWorkerRunning = false;

/**
 * Menjalankan worker di browser Chrome Host agar model on-device dapat dibagikan ke klien LAN.
 */
export function startChromeHostRelayWorker(): () => void {
  if (typeof window === "undefined" || hostWorkerRunning) return () => { };
  const promptApi = getPromptAPI();
  if (!promptApi) return () => { };

  hostWorkerRunning = true;
  let stopped = false;

  const loop = async () => {
    while (!stopped) {
      try {
        const status = await probeChromeOnDeviceStatus();
        const modelsCsv = status.models.join(",");
        const res = await fetch(`/api/lan-relay?role=host&models=${encodeURIComponent(modelsCsv)}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const data = (await res.json()) as { job?: { id: string; bodyText: string } | null };
          if (data.job) {
            const job = data.job;
            const aiRes = streamChromeOnDeviceChat(job.bodyText);
            if (aiRes.body) {
              const reader = aiRes.body.getReader();
              const decoder = new TextDecoder();
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = decoder.decode(value, { stream: true });
                if (chunk) {
                  await fetch(`/api/lan-relay?role=host&jobId=${encodeURIComponent(job.id)}`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ chunk }),
                  });
                }
              }
            }
            await fetch(`/api/lan-relay?role=host&jobId=${encodeURIComponent(job.id)}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ done: true }),
            });
            continue;
          }
        }
      } catch {
        // ignore transient polling errors
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
  };

  void loop();
  return () => {
    stopped = true;
    hostWorkerRunning = false;
  };
}
