import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { after, test } from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const requireFromTest = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadTypeScriptModule(relativePath, mocks = {}) {
  const filePath = path.join(__dirname, "..", relativePath);
  const source = fs.readFileSync(filePath, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const loadedModule = { exports: {} };
  const fakeRequire = (specifier) => {
    if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
    if (specifier === "@/lib/download" || specifier === "./download") {
      return { downloadText: () => {} };
    }
    if (specifier.startsWith("@/")) {
      const resolved = path.join(__dirname, "..", "src", specifier.slice(2));
      for (const candidate of [resolved, `${resolved}.ts`, `${resolved}.tsx`, `${resolved}.js`, path.join(resolved, "index.ts")]) {
        if (fs.existsSync(candidate)) return requireFromTest(candidate);
      }
      throw new Error(`Cannot resolve test alias: ${specifier}`);
    }
    if (specifier.startsWith(".")) {
      const resolved = path.resolve(path.dirname(filePath), specifier);
      for (const candidate of [resolved, `${resolved}.ts`, `${resolved}.tsx`, `${resolved}.js`, path.join(resolved, "index.ts")]) {
        if (fs.existsSync(candidate)) return requireFromTest(candidate);
      }
    }
    return requireFromTest(specifier);
  };

  new Function("require", "module", "exports", output)(
    fakeRequire,
    loadedModule,
    loadedModule.exports,
  );
  return loadedModule.exports;
}

const inertModule = new Proxy(
  {},
  {
    get: () => undefined,
  },
);
const { englishUiMessages } = loadTypeScriptModule("src/lib/localization-messages.ts");
const { translateUi } = loadTypeScriptModule("src/lib/localization.tsx", {
  "./localization-messages": { englishUiMessages },
});
const {
  buildChartDataTable,
  sanitizeMermaidSource,
  sanitizeChartJsConfig,
} = loadTypeScriptModule("src/components/smart-renderers.tsx", {
  "@/lib/clipboard": inertModule,
  "@/lib/localization": { translateUi },
  "@/lib/vendor-loader": inertModule,
  "./icons": inertModule,
});
const { ensureStylesheet, runMermaidTask } = loadTypeScriptModule("src/lib/vendor-loader.ts");
const { parseMarkdownBlocks } = loadTypeScriptModule("src/lib/markdown-block-parser.ts");
const { parseStreamEventLine } = loadTypeScriptModule("src/lib/stream-event.ts");
const {
  toOpenUIInspectRecord,
  upsertOpenUIInspectRecord,
} = loadTypeScriptModule("src/lib/openui-inspect.ts");
const {
  classifyVisualCodeBlock,
  extractArtifactsFromMessages,
  isChartCodeLanguage,
} = loadTypeScriptModule("src/lib/artifacts.ts");
const { parseGeminiTtsApiKeys } = loadTypeScriptModule("src/lib/gemini-tts-settings.ts");
const { GeminiTtsKeyRotator } = loadTypeScriptModule("src/lib/gemini-tts.ts", {
  "@/lib/gemini-tts-config": {
    GEMINI_TTS_MAX_API_KEYS: 20,
    GEMINI_TTS_MODEL: "gemini-3.8-flash-tts",
    GEMINI_TTS_VOICE_OPTIONS: [{ id: "Kore" }, { id: "Puck" }],
  },
});
const generatedOpenUISpec = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "src/generated/spec.json"), "utf8"),
);
const { mergeOpenUIPatch, validateOpenUISource } = loadTypeScriptModule("src/lib/openui-validator.ts", {
  "@/generated/spec.json": generatedOpenUISpec,
  "@openuidev/lang-core": requireFromTest("@openuidev/lang-core"),
});
const ragModule = loadTypeScriptModule("src/lib/rag.ts");
const dataProfilerModule = loadTypeScriptModule("src/lib/data-profiler.ts", {
  "./artifacts": { isChartCodeLanguage },
});
const conversationExportModule = loadTypeScriptModule("src/lib/conversation-export.ts");
const memoryExtractorModule = loadTypeScriptModule("src/lib/memory-extractor.ts", {
  "./rag": ragModule,
});
const promptBudgetModule = loadTypeScriptModule("src/lib/prompt-budget.ts");
const agentRuntimeModule = loadTypeScriptModule("src/lib/agent-runtime.ts", {
  ai: requireFromTest("ai"),
});
const modelRouterModule = loadTypeScriptModule("src/lib/model-router.ts");
const followupsModule = loadTypeScriptModule("src/lib/followups.ts");
const responseActionsModule = loadTypeScriptModule("src/lib/response-actions.ts");
const intentRouterModule = loadTypeScriptModule("src/lib/intent-router.ts");
const textDiffModule = loadTypeScriptModule("src/lib/text-diff.ts");
const personasModule = loadTypeScriptModule("src/lib/personas.ts");
const {
  LiteRTInferenceQueue,
  LiteRTModelProbeCache,
  LiteRTQueueFullError,
  getLiteRTInferenceQueue,
  getLiteRTProbeCache,
} = loadTypeScriptModule("src/lib/litert-queue.ts");
const { buildModelMessages } = loadTypeScriptModule("src/lib/model-messages.ts", {
  "./data-profiler": dataProfilerModule,
  "./prompt-budget": promptBudgetModule,
});
void modelRouterModule;
void getLiteRTInferenceQueue;
void getLiteRTProbeCache;
const {
  buildTtsRequestPayload,
  clampTtsSpeed,
} = loadTypeScriptModule("src/lib/tts-preferences.ts", {
  "@/lib/gemini-tts-settings": {
    loadGeminiTtsApiKeys: () => [],
  },
});
const {
  encodeMonoPcm16WavAtRate,
  getMediaCaptureErrorMessage,
  mergeWavBlobs,
  SpeechEndpointDetector,
  StreamingLocalTtsQueue,
} = loadTypeScriptModule("src/lib/local-audio.ts", {
  "./tts-preferences": {
    buildTtsRequestPayload,
    clampTtsSpeed,
  },
});

test("translates static UI copy and preserves unknown or Indonesian text", () => {
  assert.equal(translateUi("Batal", "en"), "Cancel");
  assert.equal(translateUi("Batal", "id"), "Batal");
  assert.equal(translateUi("Label baru", "en"), "Label baru");
  assert.equal(translateUi("Suara &amp; Engine TTS Global", "id"), "Suara & Engine TTS Global");
  assert.equal(translateUi(" (tambah API key di bawah)", "en"), " (add an API key below)");
  assert.equal(translateUi(" node)", "en"), " nodes)");
  assert.equal(translateUi("Pustaka Prompt &amp; Macro (/)", "en"), "Prompt Library & Macros (/)");
  assert.equal(translateUi("$variabel", "en"), "$variable");
  assert.equal(translateUi("Kerja", "en"), "Work");
  assert.equal(
    translateUi(
      "Memilih model LiteRT-LM lokal paling pas secara otomatis per pertanyaan (cepat, penalaran mendalam, atau Vision) dengan badge alasan transparan.",
      "en",
    ),
    "Automatically selects the best local LiteRT-LM model for each question—fast, deep reasoning, or vision—with a transparent reason badge.",
  );
  assert.equal(
    translateUi(
      "Mulai roleplay wawancara kerja untuk posisi Senior Product Engineer. Kamu berperan sebagai pewawancara HRD/Tech Lead yang profesional namun kritis. Ajukan 1 pertanyaan per giliran, tunggu jawaban saya, lalu beri tanggapan realistis.",
      "en",
    ),
    "Start a job interview roleplay for a Senior Product Engineer position. Act as a professional but critical HR or tech lead interviewer. Ask one question per turn, wait for my answer, then respond realistically.",
  );
});

const {
  ACTIVE_SESSION_RESPONSE_HEADER,
  BROWSER_SESSION_COOKIE,
  detectSessionLabel,
  getBrowserSession,
  getClientIp,
  isLoopbackRequest,
  isNativeAdmin,
  setBrowserSessionCookie,
} = loadTypeScriptModule("src/lib/browser-session.ts");
const tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), "litert-openui-test-"));
const tempDbPath = path.join(tempDbDir, "test.db");
const prevDbPath = process.env.LITERT_DB_PATH;
process.env.LITERT_DB_PATH = tempDbPath;
const mcpHubModule = loadTypeScriptModule("src/lib/mcp-hub.ts");
const dbModule = loadTypeScriptModule("src/lib/db.ts", {
  "./mcp-hub": mcpHubModule,
  "./personas": personasModule,
  "./rag": ragModule,
});
const {
  convertUnits,
  executeLocalTool,
  inspectLiteRTRuntime,
  resolveSafeWorkspacePath,
  runSafeLocalJs,
} = loadTypeScriptModule("src/lib/local-tools.ts", {
  "./data-profiler": dataProfilerModule,
  "./db": dbModule,
  "./mcp-hub": inertModule,
  "./litert-queue": { getLiteRTInferenceQueue, getLiteRTProbeCache },
  "./openui-validator": { validateOpenUISource },
  "./rag": ragModule,
});

after(() => {
  try {
    globalThis.__litertOpenUIDb?.close();
  } catch {
    // ignore
  }
  globalThis.__litertOpenUIDb = undefined;
  globalThis.__litertOpenUIDbPath = undefined;
  if (prevDbPath === undefined) {
    delete process.env.LITERT_DB_PATH;
  } else {
    process.env.LITERT_DB_PATH = prevDbPath;
  }
  fs.rmSync(tempDbDir, { recursive: true, force: true });
});

test("bounds retained chat history and keeps the latest user request", () => {
  const messages = [
    { role: "user", content: "a".repeat(5_000) },
    { role: "assistant", content: "b".repeat(5_000) },
    { role: "user", content: "c".repeat(5_000) },
    { role: "assistant", content: "d".repeat(5_000) },
    { role: "user", content: "latest request" },
  ];

  const { modelMessages } = buildModelMessages(messages);

  assert.equal(modelMessages.at(-1)?.content, "latest request");
  assert.ok(modelMessages.length < messages.length);
  assert.ok(modelMessages.reduce((total, message) => total + String(message.content).length, 0) <= 8_000);
});

test("truncates a single oversized latest request to the model-safe budget", () => {
  const { modelMessages } = buildModelMessages([
    { role: "user", content: "STEM ".repeat(2_000) },
  ]);

  assert.equal(modelMessages.length, 1);
  assert.ok(String(modelMessages[0]?.content).length <= 8_000);
});

test("loads a unique, trimmed Gemini TTS API key list", () => {
  assert.deepEqual(
    parseGeminiTtsApiKeys(JSON.stringify([" key-one ", "", "key-one", "key-two"])),
    ["key-one", "key-two"],
  );
  assert.deepEqual(parseGeminiTtsApiKeys("invalid"), []);
});

test("rotates Gemini TTS keys and fails over after a quota response", async () => {
  const rotator = new GeminiTtsKeyRotator();
  const wav = Buffer.alloc(44);
  wav.write("RIFF", 0);
  wav.write("WAVE", 8);
  const usedKeys = [];
  const requests = [];
  const fakeFetch = async (_url, init) => {
    const headers = init.headers;
    usedKeys.push(headers["x-goog-api-key"]);
    requests.push(JSON.parse(init.body));
    if (headers["x-goog-api-key"] === "key-one") {
      return new Response("quota", { status: 429 });
    }
    return new Response(
      JSON.stringify({
        steps: [{ type: "model_output", content: [{ type: "audio", data: wav.toString("base64") }] }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const input = {
    apiKeys: ["key-one", "key-two"],
    text: "Halo, selamat malam.",
    voiceId: "Kore",
    style: "natural",
    speed: 1.05,
  };

  const first = await rotator.synthesize(input, fakeFetch);
  await rotator.synthesize(input, fakeFetch);

  assert.deepEqual(usedKeys, ["key-one", "key-two", "key-two"]);
  assert.equal(first.audioBase64, wav.toString("base64"));
  assert.equal(requests[0].model, "gemini-3.8-flash-tts");
  assert.equal(requests[0].input[0].content[0].text, input.text);
  assert.equal(requests[0].generation_config.speech_config[0].voice, "Kore");
});

test("reserves different Gemini keys for concurrent synthesis requests", async () => {
  const rotator = new GeminiTtsKeyRotator();
  const wav = Buffer.alloc(44);
  wav.write("RIFF", 0);
  wav.write("WAVE", 8);
  const usedKeys = [];
  const fakeFetch = async (_url, init) => {
    usedKeys.push(init.headers["x-goog-api-key"]);
    await new Promise((resolve) => setTimeout(resolve, 2));
    return new Response(
      JSON.stringify({
        steps: [{ type: "model_output", content: [{ type: "audio", data: wav.toString("base64") }] }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const input = {
    apiKeys: ["key-one", "key-two"],
    text: "Halo.",
    voiceId: "Kore",
    style: "natural",
    speed: 1,
  };

  await Promise.all([
    rotator.synthesize(input, fakeFetch),
    rotator.synthesize(input, fakeFetch),
  ]);

  assert.deepEqual(usedKeys, ["key-one", "key-two"]);
});

test("repairs named children in OpenUI layout calls", () => {
  const result = validateOpenUISource(
    'root = Col(children: [Text("Selamat malam")])',
  );

  assert.equal(result.valid, true);
  assert.equal(result.repaired, true);
  assert.equal(result.source, 'root = Col([Text("Selamat malam")])');
});

test("does not rewrite named-argument examples inside OpenUI text", () => {
  const source = 'root = Col([Text("Contoh Col(children: [...])")])';
  const result = validateOpenUISource(source);

  assert.equal(result.valid, true);
  assert.equal(result.repaired, false);
  assert.equal(result.source, source);
});

test("repairs an inline end followed by a graph group title", () => {
  const source = [
    "graph LR",
    "    subgraph Pengguna & Frontend",
    "        A[Pengguna] --> D[Modul Autentikasi (Auth)]; end graph Layanan Bisnis",
    "        D --> E[Modul Katalog Produk]; end",
  ].join("\n");

  const repaired = sanitizeMermaidSource(source);

  assert.match(repaired, /end\s*\n\s*subgraph sg_2\["Layanan Bisnis"\]/);
  assert.doesNotMatch(repaired, /;\s*end\s+graph\s+/);
});

test("repairs generated flowcharts with semicolon separators and question decisions", () => {
  const source = [
    "graph TD",
    "A[Pelapor Siswa] -->|Laporan|B(Formulir Pelaporan Anonim);",
    "B --> C{Kategori Masalah?};",
    "C -->|Ya|D[Tag Lokasi & Waktu];",
    "C -->|Tidak|E[Selesai];",
    "G --> H{Bukti Ada?}; H -->|Ya|I[Dokumentasi Bukti Upload];",
    "J[Don't panic]; J --> K[Selesai];",
  ].join("\n");

  const repaired = sanitizeMermaidSource(source);

  assert.match(repaired, /C\{"Kategori Masalah\?"\}/);
  assert.match(repaired, /H\{"Bukti Ada\?"\}\n\s*I?\s*H? -->/);
  assert.doesNotMatch(repaired, /;\s/);
  assert.match(repaired, /H -->\|Ya\|I\[Dokumentasi Bukti Upload\]/);
  assert.match(repaired, /J\["Don't panic"\]\n\s*J --> K/);
});

test("removes repeated flowchart direction declarations from roadmap subgraphs", () => {
  const source = [
    "flowchart TD",
    'subgraph Fase1["Fase 1: Inisiasi & Penilaian"]',
    "A[Pemetaan Risiko] --> B[Pelatihan Aparat]",
    "end",
    "subgraph TD",
    "B --> C",
    'subgraph Fase2["Fase 2: Intervensi Intensif"]',
    "C[Tim Respons Cepat] --> D[Pendampingan]",
    "end",
    "graph TD",
    "D --> E",
  ].join("\n");

  const repaired = sanitizeMermaidSource(source);

  assert.doesNotMatch(repaired, /^\s*(?:subgraph|graph)\s+TD\s*$/m);
  assert.match(repaired, /^B --> C$/m);
  assert.match(repaired, /^D --> E$/m);
});

test("serializes Mermaid tasks and continues after a failed task", async () => {
  const events = [];
  const first = runMermaidTask(async () => {
    events.push("first:start");
    await new Promise((resolve) => setTimeout(resolve, 5));
    events.push("first:end");
  });
  const second = runMermaidTask(async () => {
    events.push("second:start");
    events.push("second:end");
  });

  await Promise.all([first, second]);
  assert.deepEqual(events, ["first:start", "first:end", "second:start", "second:end"]);

  await assert.rejects(runMermaidTask(async () => {
    throw new Error("render failed");
  }), /render failed/);
  assert.equal(await runMermaidTask(async () => "ready"), "ready");
});

test("ensureStylesheet waits for load, shares concurrent requests, and retries failures", async () => {
  const previousDocument = globalThis.document;
  const links = [];
  const document = {
    querySelector(selector) {
      const href = selector.match(/href="([^"]+)"/)?.[1];
      return links.find((link) => link.href === href) ?? null;
    },
    createElement() {
      const listeners = new Map();
      return {
        dataset: {},
        listeners,
        addEventListener(type, callback) {
          listeners.set(type, callback);
        },
        remove() {
          const index = links.indexOf(this);
          if (index !== -1) links.splice(index, 1);
        },
      };
    },
    head: {
      appendChild(link) {
        links.push(link);
      },
    },
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });

  try {
    const first = ensureStylesheet("/vendor/first.css");
    const concurrent = ensureStylesheet("/vendor/first.css");
    assert.equal(first, concurrent);
    let loaded = false;
    void first.then(() => {
      loaded = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(loaded, false);
    links[0].listeners.get("load")();
    await first;
    assert.equal(links[0].dataset.loaded, "true");

    const failed = ensureStylesheet("/vendor/retry.css");
    links[1].listeners.get("error")();
    await assert.rejects(failed, /Gagal memuat stylesheet/);
    const retried = ensureStylesheet("/vendor/retry.css");
    assert.equal(links.length, 2);
    links[1].listeners.get("load")();
    await retried;
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else Object.defineProperty(globalThis, "document", { configurable: true, value: previousDocument });
  }
});

test("normalizes branch linkStyle indices and removes references to missing edges", () => {
  const edges = Array.from({ length: 11 }, (_, index) => `N${index} --> N${index + 1}`);
  const styleIds = ["0", "1", "2", "3a", "3b", "4a", "4b", "4c", "5", "6", "7", "8", "9"];
  const source = [
    "graph LR",
    ...edges,
    ...styleIds.map((id) => `linkStyle ${id} stroke:#333`),
  ].join("\n");

  const repaired = sanitizeMermaidSource(source);
  const indices = [...repaired.matchAll(/^linkStyle\s+(\d+)/gm)].map((match) =>
    Number(match[1]),
  );

  assert.deepEqual(indices, Array.from({ length: 11 }, (_, index) => index));
});

test("preserves a valid simple flowchart", () => {
  const source = "flowchart LR\nA --> B";

  assert.equal(sanitizeMermaidSource(source), source);
});

test("parseMarkdownBlocks supports tilde and longer fences without parsing code math", () => {
  const blocks = parseMarkdownBlocks([
    "Intro `$$not math$$`.",
    "~~~chartjs title",
    "{ type: 'bar' }",
    "~~~~",
    "$$x^2$$",
    "````js",
    "const formula = `$$also not math$$`;",
    "```",
    "````",
    "End.",
  ].join("\n"));

  assert.deepEqual(blocks, [
    { type: "text", text: "Intro `$$not math$$`.\n" },
    { type: "code", lang: "chartjs", code: "{ type: 'bar' }", closed: true },
    { type: "text", text: "\n" },
    { type: "math", tex: "x^2" },
    { type: "text", text: "\n" },
    { type: "code", lang: "js", code: "const formula = `$$also not math$$`;\n```", closed: true },
    { type: "text", text: "\nEnd." },
  ]);
});

test("parseMarkdownBlocks keeps incomplete stream fences as unclosed code", () => {
  assert.deepEqual(parseMarkdownBlocks("Draft\n~~~mermaid\nA --> B"), [
    { type: "text", text: "Draft\n" },
    { type: "code", lang: "mermaid", code: "A --> B", closed: false },
  ]);
});

test("parses every declared NDJSON stream event shape", () => {
  const events = [
    { type: "meta", model: "local", mode: "chat", startedAt: 1, ragHits: [] },
    { type: "queue", position: 2 },
    { type: "reasoning", delta: "Berpikir" },
    { type: "tool-call", id: "tool-1", name: "calculator", args: { expression: "1+1" } },
    { type: "tool-result", id: "tool-1", name: "calculator", result: 2, durationMs: 1 },
    { type: "text", delta: "Halo" },
    {
      type: "done",
      metrics: {
        model: "local",
        mode: "chat",
        ttftMs: null,
        totalMs: 1,
        outputTokens: 1,
        tokensPerSec: 1,
      },
      content: "Halo",
    },
    { type: "error", message: "Gagal" },
  ];

  for (const event of events) {
    assert.deepEqual(parseStreamEventLine(JSON.stringify(event)), event);
  }
});

test("ignores blank NDJSON stream lines", () => {
  assert.equal(parseStreamEventLine(" \t"), null);
});

test("rejects malformed JSON and invalid stream event shapes", () => {
  assert.throws(() => parseStreamEventLine("{broken"), /JSON streaming yang tidak valid/);
  assert.throws(
    () => parseStreamEventLine('{"type":"text"}'),
    /format event streaming yang tidak dikenal atau tidak lengkap/,
  );
});

test("rejects spoofed native admin cookie from LAN and proxied requests", () => {
  const mkReq = (headers, adminCookie = "1") => ({
    headers: new Headers(headers),
    cookies: {
      get: (name) => (name === "litert_native_admin" ? { value: adminCookie } : undefined),
    },
  });

  const loopbackReq = mkReq({ host: "127.0.0.1:3000" });
  assert.equal(isLoopbackRequest(loopbackReq), true);
  assert.equal(isNativeAdmin(loopbackReq), true);

  const lanHttpReq = mkReq({ host: "192.168.1.2:3000" });
  assert.equal(isLoopbackRequest(lanHttpReq), false);
  assert.equal(isNativeAdmin(lanHttpReq), false);

  const lanProxiedReq = mkReq({
    host: "127.0.0.1:3000",
    "x-litert-lan-proxy": "1",
    "x-forwarded-for": "192.168.1.25",
    "x-forwarded-host": "192.168.1.2:3444",
  });
  assert.equal(isLoopbackRequest(lanProxiedReq), false);
  assert.equal(isNativeAdmin(lanProxiedReq), false);

  const foreignOriginReq = mkReq({
    host: "127.0.0.1:3000",
    origin: "https://192.168.1.2:3444",
  });
  assert.equal(isLoopbackRequest(foreignOriginReq), false);
  assert.equal(isNativeAdmin(foreignOriginReq), false);
});

test("blocks VM sandbox escape attempts in runSafeLocalJs while running valid JS", () => {
  const safe = runSafeLocalJs("const total = [10, 20, 30].reduce((a, b) => a + b, 0); console.log('sum', total); total * 2;");
  assert.equal(safe.ok, true);
  assert.equal(safe.result, 120);
  assert.deepEqual(safe.logs, ["sum 60"]);

  for (const exploit of [
    "Math.constructor.constructor('return process')()",
    "this.constructor.constructor('return process')()",
    "console.log.constructor('return process')()",
    "eval('1 + 1')",
    "new Function('return 1')()",
  ]) {
    const res = runSafeLocalJs(exploit);
    assert.equal(res.ok, false);
  }
});

test("converts supported units and rejects incompatible or impossible conversions", () => {
  assert.ok(Math.abs(convertUnits(10, "km", "mile").convertedValue - 6.2137119223733395) < 1e-12);
  assert.equal(convertUnits(32, "°F", "°C").convertedValue, 0);
  assert.ok(Math.abs(convertUnits(500, "ml", "cup").convertedValue - 2.113376418865187) < 1e-12);
  assert.throws(() => convertUnits(1, "km", "kg"), /Tidak bisa mengonversi/);
  assert.throws(() => convertUnits(-274, "°C", "K"), /nol mutlak/);
  assert.throws(() => convertUnits(1, "parsec", "km"), /tidak dikenal/);
});

test("executes convert_units through the local tool registry and validates its input", async () => {
  const result = await executeLocalTool(
    "convert_units",
    { value: 2, fromUnit: "km", toUnit: "m" },
    {},
  );
  assert.equal(result.convertedValue, 2000);
  await assert.rejects(
    executeLocalTool("convert_units", { value: "2", fromUnit: "km", toUnit: "m" }, {}),
    /Parameter tidak valid/,
  );
});

test("reports local LiteRT models and queue status without invoking inference", async () => {
  const diagnostic = await inspectLiteRTRuntime("gemma-4-E2B-it", {
    fetchImpl: async () => Response.json({
      data: [{ id: "gemma-4-E2B-it" }, { id: "gemma3-1b-it-int4" }],
    }),
    probeCache: new LiteRTModelProbeCache(0),
    queue: { getStats: () => ({ busy: true, queueLength: 2, activeStartedAt: Date.now() }) },
  });
  assert.equal(diagnostic.online, true);
  assert.deepEqual(diagnostic.modelIds, ["gemma-4-E2B-it", "gemma3-1b-it-int4"]);
  assert.equal(diagnostic.requestedModel.available, true);
  assert.deepEqual(diagnostic.queue, { busy: true, waiting: 2 });
});

test("reports offline LiteRT runtime failures explicitly", async () => {
  const diagnostic = await inspectLiteRTRuntime(undefined, {
    fetchImpl: async () => {
      throw new Error("backend tidak aktif");
    },
    probeCache: new LiteRTModelProbeCache(0),
    queue: { getStats: () => ({ busy: false, queueLength: 0, activeStartedAt: null }) },
  });
  assert.equal(diagnostic.online, false);
  assert.match(diagnostic.error, /backend tidak aktif/);
});

test("selects the unit conversion tool for conversion requests", () => {
  const active = agentRuntimeModule.selectActiveToolNames(
    "Konversi 10 km ke mile",
    { calculate: {}, convert_units: {}, search_knowledge: {} },
  );
  assert.ok(active.includes("convert_units"));
});

test("selects the LiteRT diagnostic tool for local runtime status questions", () => {
  const active = agentRuntimeModule.selectActiveToolNames(
    "Model apa saja yang tersedia di runtime LiteRT?",
    { inspect_litert_runtime: {}, search_knowledge: {} },
  );
  assert.ok(active.includes("inspect_litert_runtime"));
});

test("rejects sibling prefix bypass and .env paths in resolveSafeWorkspacePath", () => {
  const siblingName = `${path.basename(process.cwd())}-sibling`;
  assert.throws(() => resolveSafeWorkspacePath(`../${siblingName}/secret.txt`), /di luar folder workspace/);
  assert.throws(() => resolveSafeWorkspacePath(".env.local"), /dibatasi demi keamanan lokal/);
  assert.ok(resolveSafeWorkspacePath("src/lib/db.ts").endsWith(path.join("src", "lib", "db.ts")));
});

test("isolates documents, memories, prompt templates, and cascades bookmark deletion", () => {
  const docA = dbModule.createDocument({
    ownerId: "session-a",
    name: "rahasia-a.txt",
    mimeType: "text/plain",
    size: 20,
    content: "rahasia milik sesi A",
  });
  const docB = dbModule.createDocument({
    ownerId: "session-b",
    name: "rahasia-b.txt",
    mimeType: "text/plain",
    size: 20,
    content: "rahasia milik sesi B",
  });
  assert.equal(dbModule.listDocuments(null, "session-a").map((d) => d.id).includes(docA.id), true);
  assert.equal(dbModule.listDocuments(null, "session-a").map((d) => d.id).includes(docB.id), false);
  assert.equal(dbModule.getDocumentContent(docB.id, "session-a"), null);
  assert.equal(dbModule.deleteDocument(docB.id, "session-a"), false);
  assert.equal(dbModule.searchLocalDocuments("rahasia", null, 5, "session-a").every((h) => h.docName === "rahasia-a.txt"), true);

  const memA = dbModule.createMemory({ ownerId: "session-a", content: "User A suka kopi", category: "preferensi" });
  const memB = dbModule.createMemory({ ownerId: "session-b", content: "User B suka teh", category: "preferensi" });
  assert.equal(dbModule.listMemories("session-a").some((m) => m.id === memB.id), false);
  assert.equal(dbModule.updateMemory(memB.id, { enabled: false }, "session-a"), null);
  assert.equal(dbModule.deleteMemory(memB.id, "session-a"), false);
  assert.match(dbModule.getActiveMemoriesBlock("session-a"), /kopi/);
  assert.doesNotMatch(dbModule.getActiveMemoriesBlock("session-a"), /teh/);
  assert.ok(memA.id);

  const tplA = dbModule.createPromptTemplate({
    ownerId: "session-a",
    title: "Macro A",
    shortcut: "/macroa",
    template: "Halo {{topik}}",
  });
  const promptsB = dbModule.listPromptTemplates("session-b");
  assert.equal(promptsB.some((p) => p.id === tplA.id), false);
  assert.ok(promptsB.length >= 4); // seeded starter prompts remain visible
  const seedId = promptsB[0].id;
  assert.equal(dbModule.deletePromptTemplate(seedId, "session-b"), false);
  assert.equal(dbModule.deletePromptTemplate(tplA.id, "session-b"), false);

  const threadA = dbModule.createThread({ ownerId: "session-a", title: "Thread A" });
  const msgA = dbModule.appendMessage({ threadId: threadA.id, role: "user", content: "Pesan A" });
  dbModule.createBookmark({
    threadId: threadA.id,
    threadTitle: threadA.title,
    messageId: msgA.id,
    snippet: "Pesan A",
  });
  assert.equal(dbModule.listBookmarks("session-a").length, 1);
  assert.equal(dbModule.deleteThread(threadA.id, "session-a"), true);
  assert.equal(dbModule.listBookmarks("session-a").length, 0);
});

test("LiteRTInferenceQueue serializes concurrent requests FIFO and supports aborting queued waiters", async () => {
  const queue = new LiteRTInferenceQueue();
  let active = 0;
  let maxActive = 0;
  const order = [];

  const runJob = async (name, delayMs, signal, onPos) => {
    const release = await queue.acquire(signal, onPos);
    active++;
    maxActive = Math.max(maxActive, active);
    order.push(`start:${name}`);
    try {
      await new Promise((r) => setTimeout(r, delayMs));
      order.push(`end:${name}`);
    } finally {
      active--;
      release();
    }
  };

  const ac2 = new AbortController();
  const pos2 = [];
  const pos3 = [];

  const p1 = runJob("A", 20);
  const p2 = runJob("B", 10, ac2.signal, (p) => pos2.push(p));
  const p3 = runJob("C", 10, undefined, (p) => pos3.push(p));

  const midStats = queue.getStats();
  assert.equal(midStats.busy, true);
  assert.equal(midStats.queueLength, 2);
  assert.equal(typeof midStats.activeStartedAt, "number");
  assert.deepEqual(pos2, [1]);
  assert.deepEqual(pos3, [2]);

  ac2.abort();
  await assert.rejects(p2, (err) => err?.name === "AbortError");
  assert.deepEqual(pos3, [2, 1]);

  await Promise.all([p1, p3]);
  assert.equal(maxActive, 1);
  assert.deepEqual(order, ["start:A", "end:A", "start:C", "end:C"]);
  assert.deepEqual(queue.getStats(), { busy: false, queueLength: 0, activeStartedAt: null });
});

test("LiteRTModelProbeCache serves cached models while busy and deduplicates cold probes", async () => {
  const cache = new LiteRTModelProbeCache(30_000);
  let fetchCount = 0;
  const fakeFetch = async () => {
    fetchCount++;
    await new Promise((r) => setTimeout(r, 10));
    return new Response(JSON.stringify({ data: [{ id: "gemma4-e2b" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const [r1, r2] = await Promise.all([
    cache.probe("http://127.0.0.1:1235/v1", "local", { fetchImpl: fakeFetch }),
    cache.probe("http://127.0.0.1:1235/v1", "local", { fetchImpl: fakeFetch }),
  ]);
  assert.equal(fetchCount, 1);
  assert.deepEqual(r1.models, ["gemma4-e2b"]);
  assert.deepEqual(r2.models, ["gemma4-e2b"]);

  const busyRes = await cache.probe("http://127.0.0.1:1235/v1", "local", {
    busy: true,
    fetchImpl: fakeFetch,
  });
  assert.equal(fetchCount, 1);
  assert.deepEqual(busyRes.models, ["gemma4-e2b"]);

  const forcedRes = await cache.probe("http://127.0.0.1:1235/v1", "local", {
    busy: true,
    forceRefresh: true,
    fetchImpl: fakeFetch,
  });
  assert.equal(fetchCount, 2);
  assert.deepEqual(forcedRes.models, ["gemma4-e2b"]);
});

test("preserves cookie session across HTTP/HTTPS origins and detects iOS/mobile devices accurately", () => {
  const cookieId = "11111111-1111-4111-8111-111111111111";
  const headerId = "22222222-2222-4222-8222-222222222222";

  const reqWithBoth = {
    headers: new Headers({
      "x-litert-browser-session": headerId,
      "x-forwarded-for": "::ffff:192.168.1.44",
      "user-agent":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    }),
    cookies: {
      get: (name) => (name === BROWSER_SESSION_COOKIE ? { value: cookieId } : undefined),
    },
  };
  assert.deepEqual(getBrowserSession(reqWithBoth), { id: cookieId, isNew: false });
  assert.equal(detectSessionLabel(reqWithBoth, false), "Safari · iOS");
  assert.equal(getClientIp(reqWithBoth), "192.168.1.44");

  const reqHeaderOnly = {
    headers: new Headers({
      "x-litert-browser-session": headerId,
      "user-agent":
        "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/132.0 Mobile/15E148 Safari/605.1.15",
    }),
    cookies: { get: () => undefined },
  };
  assert.deepEqual(getBrowserSession(reqHeaderOnly), { id: headerId, isNew: false });
  assert.equal(detectSessionLabel(reqHeaderOnly, false), "Firefox · iOS");

  const res = setBrowserSessionCookie(new Response("ok"), cookieId);
  assert.equal(res.headers.get(ACTIVE_SESSION_RESPONSE_HEADER), cookieId);
});

test("tracks multi-session counts, custom labels, scoped telemetry, and clean resets", () => {
  const s1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const s2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  dbModule.registerThreadSession(s1, "Aplikasi Natif", "127.0.0.1");
  dbModule.registerThreadSession(s2, "Safari · iOS", "192.168.1.88");
  assert.equal(dbModule.renameThreadSession(s2, "iPhone Tamu"), true);

  const t2 = dbModule.createThread({ ownerId: s2, title: "Chat Tamu" });
  dbModule.appendMessage({ threadId: t2.id, role: "user", content: "Halo dari HP" });
  dbModule.createDocument({
    ownerId: s2,
    threadId: t2.id,
    name: "tamu.txt",
    mimeType: "text/plain",
    size: 12,
    content: "dokumen tamu",
  });
  dbModule.createMemory({ ownerId: s2, content: "Memori tamu" });

  const sessions = dbModule.listThreadSessions(s1);
  const foundS1 = sessions.find((s) => s.id === s1);
  const foundS2 = sessions.find((s) => s.id === s2);
  assert.equal(foundS1?.isCurrent, true);
  assert.equal(foundS2?.isCurrent, false);
  assert.equal(foundS2?.customLabel, "iPhone Tamu");
  assert.equal(foundS2?.clientIp, "192.168.1.88");
  assert.equal(foundS2?.threadCount, 1);
  assert.equal(foundS2?.messageCount, 1);
  assert.equal(foundS2?.documentCount, 1);
  assert.equal(foundS2?.memoryCount, 1);

  const t1Only = dbModule.getLocalDbTelemetry(s1);
  const t2Only = dbModule.getLocalDbTelemetry(s2);
  assert.equal(t1Only.counts.documents, 0);
  assert.equal(t2Only.counts.documents, 1);
  assert.equal(t2Only.counts.memories, 1);

  dbModule.deleteThreadsForOwner(s2);
  assert.equal(dbModule.listDocuments(null, s2).length, 0);
  assert.equal(dbModule.listMemories(s2).length, 0);

  dbModule.deleteAllThreads();
  assert.ok(dbModule.listPromptTemplates(s1).length >= 4);
  assert.equal(dbModule.listThreads(undefined, undefined).length, 0);
});

test("buildTtsRequestPayload resolves local, gemini online with keys, gemini fallback without keys, and speed clamp", () => {
  const localPayload = buildTtsRequestPayload({
    text: "Halo dunia",
    voiceId: "gemma4:piper-news",
    speed: 3.0,
    style: "cheerful",
  });
  assert.deepEqual(localPayload, {
    text: "Halo dunia",
    voiceId: "gemma4:piper-news",
    speed: 1.5,
    style: "cheerful",
  });

  const geminiWithKeys = buildTtsRequestPayload({
    text: "Selamat pagi",
    voiceId: "gemini:Kore",
    speed: 0.2,
    style: "formal",
    apiKeys: ["key-1", "key-2", "key-1"],
  });
  assert.deepEqual(geminiWithKeys, {
    text: "Selamat pagi",
    voiceId: "gemma4:piper-news",
    speed: 0.75,
    style: "formal",
    engine: "gemini-online",
    apiKeys: ["key-1", "key-2"],
    geminiVoiceId: "Kore",
  });

  const geminiNoKeys = buildTtsRequestPayload({
    text: "Fallback test",
    voiceId: "gemini:Puck",
    speed: 1.1,
    apiKeys: [],
    fallbackLocalVoiceId: "gemma4:citra",
  });
  assert.deepEqual(geminiNoKeys, {
    text: "Fallback test",
    voiceId: "gemma4:citra",
    speed: 1.1,
    style: "natural",
  });
});

test("mergeWavBlobs resamples and concatenates WAV segments with expected duration", async () => {
  const wavA = encodeMonoPcm16WavAtRate(new Float32Array(1600).fill(0.2), 16000); // 100ms @ 16kHz
  const wavB = encodeMonoPcm16WavAtRate(new Float32Array(2205).fill(-0.2), 22050); // 100ms @ 22.05kHz
  const merged = await mergeWavBlobs([wavA, wavB], 200); // 100 + 200 + 100 = 400ms @ 16kHz -> ~6400 samples
  const ab = await merged.arrayBuffer();
  const view = new DataView(ab);

  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11));
  assert.equal(riff, "RIFF");
  assert.equal(wave, "WAVE");
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // mono
  const outRate = view.getUint32(24, true);
  assert.equal(outRate, 16000);
  const dataBytes = view.getUint32(40, true);
  const durationMs = ((dataBytes / 2) / outRate) * 1000;
  assert.ok(Math.abs(durationMs - 400) <= 10, `expected ~400ms, got ${durationMs}ms`);
});

test("PCM capture worklet flushes the final partial chunk and keeps microphone output silent", () => {
  const registrations = [];
  const messages = [];
  class FakeAudioWorkletProcessor {
    constructor() {
      this.port = {
        onmessage: null,
        postMessage: (message) => messages.push(message),
      };
    }
  }
  const source = fs.readFileSync(
    path.join(__dirname, "..", "public/pcm-capture-worklet.js"),
    "utf8",
  );
  vm.runInNewContext(source, {
    AudioWorkletProcessor: FakeAudioWorkletProcessor,
    registerProcessor: (name, Processor) => registrations.push({ name, Processor }),
  });

  assert.equal(registrations[0]?.name, "offline-mic-capture");
  const processor = new registrations[0].Processor();
  const output = new Float32Array(128).fill(1);
  processor.process([[new Float32Array(128).fill(0.25)]], [[output]]);
  assert.ok(output.every((sample) => sample === 0));
  processor.port.onmessage({ data: { type: "flush" } });

  const captured = messages.find((message) => message.type === "samples");
  assert.ok(captured);
  assert.deepEqual(Array.from(new Float32Array(captured.samples)), Array(128).fill(0.25));
  assert.equal(messages.at(-1)?.type, "flushed");
});

test("media capture errors explain permission and missing-device recovery", () => {
  const permissionError = Object.assign(new Error("denied"), { name: "NotAllowedError" });
  const missingDeviceError = Object.assign(new Error("missing"), { name: "NotFoundError" });

  assert.match(getMediaCaptureErrorMessage(permissionError, "microphone"), /izin mikrofon ditolak/i);
  assert.match(getMediaCaptureErrorMessage(permissionError, "screen"), /ditolak atau dibatalkan/i);
  assert.match(getMediaCaptureErrorMessage(missingDeviceError, "camera"), /kamera tidak ditemukan/i);
});

test("local speech endpoint waits for real speech, tolerates pauses, then ends on silence", () => {
  const detector = new SpeechEndpointDetector(850, 300);
  for (let time = 0; time <= 500; time += 100) {
    assert.equal(detector.update(0.002, time), false);
  }
  for (let time = 600; time <= 1000; time += 100) {
    assert.equal(detector.update(0.007, time), false);
  }
  assert.equal(detector.hasSpeechStarted, true);
  for (let time = 1100; time <= 1800; time += 100) {
    assert.equal(detector.update(0.002, time), false);
  }

  assert.equal(detector.update(0.007, 1900), false);
  assert.equal(detector.update(0.007, 2000), false);
  for (let time = 2100; time <= 2800; time += 100) {
    assert.equal(detector.update(0.002, time), false);
  }
  assert.equal(detector.update(0.002, 2900), true);
  assert.equal(detector.hasSpeechStarted, false);
  assert.equal(detector.update(0.002, 3000), false);
});

test("local speech endpoint ignores quiet background noise", () => {
  const detector = new SpeechEndpointDetector();
  for (let time = 0; time <= 3000; time += 100) {
    assert.equal(detector.update(0.004, time), false);
  }
});

test("local speech endpoint accepts a short spoken turn", () => {
  const detector = new SpeechEndpointDetector();
  for (let time = 0; time <= 200; time += 100) detector.update(0.002, time);
  for (let time = 300; time <= 500; time += 100) detector.update(0.014, time);
  for (let time = 600; time < 1400; time += 100) {
    assert.equal(detector.update(0.002, time), false);
  }
  assert.equal(detector.update(0.002, 1400), true);
});

test("StreamingLocalTtsQueue batches multiple sentences per delta, prefetches next chunk, and aborts on stop", async () => {
  const originalFetch = globalThis.fetch;
  const seenBodies = [];
  const abortedSignals = [];

  globalThis.fetch = (_url, init) => {
    seenBodies.push(JSON.parse(init.body));
    const sig = init.signal;
    return new Promise((_resolve, reject) => {
      if (sig.aborted) {
        abortedSignals.push(true);
        reject(new Error("aborted"));
        return;
      }
      sig.addEventListener("abort", () => {
        abortedSignals.push(true);
        reject(new Error("aborted"));
      });
    });
  };

  try {
    const queue = new StreamingLocalTtsQueue("gemma4:piper-news", { speed: 1.1, style: "natural" });
    queue.pushDelta("Kalimat pertama cukup panjang untuk dibaca. Kalimat kedua juga ikut langsung dikirim! ");
    // Sentence 1 is popped by pump() and fetched; Sentence 2 stays in queue[0] and is prefetched right away.
    assert.equal(seenBodies.length, 2);
    assert.match(seenBodies[0].text, /Kalimat pertama/);
    assert.match(seenBodies[1].text, /Kalimat kedua/);
    assert.equal(seenBodies[0].speed, 1.1);

    queue.stop();
    assert.equal(abortedSignals.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("StreamingLocalTtsQueue reports completion only after a flushed queue drains", () => {
  let completed = 0;
  const queue = new StreamingLocalTtsQueue("gemma4:piper-news", {
    onQueueComplete: () => completed++,
  });

  queue.flush();
  queue.pushDelta("Ignored after the stream was flushed.");
  assert.equal(completed, 1);

  const stoppedQueue = new StreamingLocalTtsQueue("gemma4:piper-news", {
    onQueueComplete: () => completed++,
  });
  stoppedQueue.stop();
  stoppedQueue.flush();
  assert.equal(completed, 1);
});

test("extractArtifactsFromMessages aligns block IDs with dotted langs, skipped empty fences, and OpenUI", () => {
  const messages = [
    {
      id: "msg-1",
      threadId: "t-1",
      role: "assistant",
      mode: "chat",
      content: [
        "Ringkasan grafik:",
        "```chart.js",
        '{"type":"bar","data":{"labels":["A"],"datasets":[{"data":[10]}]}}',
        "```",
        "```js",
        "   ",
        "```",
        "```ts",
        "export const answer = 42;",
        "export function double(n: number) {",
        "  return n * 2;",
        "}",
        "",
        "```",
      ].join("\n"),
      createdAt: 1000,
    },
    {
      id: "msg-2",
      threadId: "t-1",
      role: "assistant",
      mode: "genui",
      content: [
        'root = Stack([Text("Halo")])',
        "",
        "```mermaid",
        "flowchart TD",
        "  A --> B",
        "```",
      ].join("\n"),
      createdAt: 2000,
    },
  ];

  const artifacts = extractArtifactsFromMessages(messages);
  assert.equal(artifacts.length, 4);

  assert.equal(artifacts[0].id, "msg-1-block-1");
  assert.equal(artifacts[0].kind, "chart");

  assert.equal(artifacts[1].id, "msg-1-block-2");
  assert.equal(artifacts[1].kind, "code");
  assert.equal(artifacts[1].language, "ts");
  assert.match(artifacts[1].content, /export const answer = 42;/);

  assert.equal(artifacts[2].id, "msg-2-openui");
  assert.equal(artifacts[2].kind, "openui");

  assert.equal(artifacts[3].id, "msg-2-block-1");
  assert.equal(artifacts[3].kind, "mermaid");
});

test("HTML chat rendering and Canvas use the same classification and source", () => {
  const html = "<!doctype html>\n<html>\n  <body>Preview</body>\n</html>\n  ";
  const messages = [
    {
      id: "html-msg",
      threadId: "t-1",
      role: "assistant",
      content: `\`\`\`\n${html}\n\`\`\``,
    },
  ];

  const artifacts = extractArtifactsFromMessages(messages);

  assert.equal(classifyVisualCodeBlock("", html), "html");
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].kind, "html");
  assert.equal(artifacts[0].content, html);
});

test("prompt-budget compacts OpenUI system prompt, strips thoughts, and detects greetings", () => {
  const {
    allocateSystemPromptBudget,
    buildCompactOpenUISystemPrompt,
    isTrivialGreeting,
    stripThoughtBlocks,
  } = promptBudgetModule;

  const openUiPrompt = buildCompactOpenUISystemPrompt({ hasTools: true });
  assert.ok(openUiPrompt.length > 500 && openUiPrompt.length < 5_000);
  assert.match(openUiPrompt, /StatCard/);
  assert.match(openUiPrompt, /search_knowledge/);

  const cleaned = stripThoughtBlocks("<thought>rahasia internal</thought>\nHalo dunia!");
  assert.equal(cleaned, "Halo dunia!");

  assert.equal(isTrivialGreeting("Halo!"), true);
  assert.equal(isTrivialGreeting("Buatkan grafik penjualan Q1 2025"), false);

  const allocated = allocateSystemPromptBudget({
    coreSpec: "Inti sistem wajib yang harus dipertahankan.",
    persona: "Selalu jawab terstruktur.",
    memory: "Preferensi user: " + "Ringkas padat. ".repeat(30),
    rag: "Dokumen penting. ".repeat(50),
    tailRules: "Akhiri dengan ringkasan.",
    maxChars: 900,
  });
  assert.ok(allocated.length <= 900);
  assert.match(allocated, /Inti sistem wajib/);
  assert.match(allocated, /Selalu jawab terstruktur/);
});

test("hybrid RAG stems ID/EN tokens, preserves structure in chunks, and diversifies ranked hits", () => {
  const { chunkText, rankChunks, stemToken } = ragModule;

  assert.equal(stemToken("mengoptimalkan"), stemToken("dioptimalkan"));
  assert.equal(stemToken("analyzing"), stemToken("analyzed"));

  const md = [
    "# Ringkasan Keuangan",
    "| Bulan | Omzet |",
    "|---|---|",
    "| Jan | 100 |",
    "| Feb | 150 |",
    "| Mar | 200 |",
    "",
    "# Catatan Operasional",
    "Pengiriman logistik ke Surabaya berjalan lancar dengan biaya bahan bakar terkendali setiap minggu.",
  ].join("\n");

  const chunks = chunkText(md, 140, 20);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.some((c) => c.section === "Ringkasan Keuangan"));

  const doc1Chunks = chunkText(
    [
      "Omzet keuangan naik di bulan Januari.",
      "",
      "Omzet keuangan stabil di kuartal dua.",
      "",
      "Omzet keuangan membaik untuk tim Surabaya.",
    ].join("\n"),
    60,
    0,
  );
  const doc2Chunks = chunkText("Laporan cabang Surabaya mencatat omzet sehat.", 200, 0);

  const hits = rankChunks(
    "omzet keuangan surabaya",
    [
      { id: "d1", name: "A.md", chunks: doc1Chunks },
      { id: "d2", name: "B.md", chunks: doc2Chunks },
    ],
    3,
  );
  assert.equal(hits.length, 3);
  const d1Count = hits.filter((h) => h.docId === "d1").length;
  assert.ok(d1Count <= 2, `Expected max 2 chunks from same doc, got ${d1Count}`);
  assert.ok(hits.some((h) => h.docId === "d2"));
});

test("data-profiler parses Excel [Sheet:] sections and Indonesian currency formats accurately", () => {
  const { parseLocalizedNumber, profileTabularText } = dataProfilerModule;

  assert.equal(parseLocalizedNumber("Rp 1.500.000,50"), 1_500_000.5);
  assert.equal(parseLocalizedNumber("-25,4%"), -25.4);

  const sheetCsv = [
    "[Sheet: Penjualan_Q1]",
    "Kota,Omzet,Tanggal",
    "Jakarta,Rp 1.200.000,2026-01-10",
    "Bandung,Rp 800.000,2026-01-11",
    "Jakarta,Rp 1.000.000,2026-01-12",
    "Medan,Rp 1.100.000,2026-01-13",
    "Surabaya,Rp 9.500.000,2026-01-14",
  ].join("\n");

  const profile = profileTabularText("laporan.csv", sheetCsv);
  assert.ok(profile);
  assert.equal(profile.rowCount, 5);
  const omzetCol = profile.columns.find((c) => c.name === "Omzet");
  assert.equal(omzetCol?.type, "number");
  assert.equal(omzetCol?.sum, 13_600_000);
  assert.ok((omzetCol?.outliers ?? 0) >= 1);
  assert.ok(profile.suggestedChartJson);
});

test("builds a Word-compatible conversation export with inline styles and rendered visuals", () => {
  const { buildWordCompatibleHtmlExport } = conversationExportModule;
  const html = buildWordCompatibleHtmlExport(
    'Chat <Diagram> & "Rumus"',
    '<article class="ws-msg"><svg aria-label="diagram"></svg></article>',
    ".ws-msg { color: #1d1d1f; }",
    "dark",
  );

  assert.match(html, /<meta name="ProgId" content="Word\.Document"/);
  assert.match(html, /Chat &lt;Diagram&gt; &amp; &quot;Rumus&quot;/);
  assert.match(html, /<meta name="color-scheme" content="dark"/);
  assert.match(html, /<svg aria-label="diagram"><\/svg>/);
  assert.match(html, /\.ws-msg \{ color: #1d1d1f; \}/);
  assert.match(html, /@page \{ size: A4; margin: 14mm; \}/);
  assert.doesNotMatch(html, /<script\b/i);
});

test("OpenUI Inspect keeps stream metadata private and replaces stream snapshots", () => {
  const first = toOpenUIInspectRecord({
    level: "info",
    timestamp: 100,
    detail: {
      id: "stream-1",
      kind: "react-lang:stream",
      phase: "streaming",
      response: "private generated UI source",
      responseLength: 25,
      parser: { statementCount: 2, unresolved: 0 },
    },
  });
  assert.ok(first);
  assert.equal(first.message, "GenUI sedang di-stream");
  assert.equal(first.responseLength, 25);
  assert.doesNotMatch(JSON.stringify(first), /private generated UI source/);

  const settled = toOpenUIInspectRecord({
    level: "error",
    timestamp: 200,
    detail: {
      id: "stream-1",
      kind: "react-lang:stream",
      phase: "settled",
      errors: [{ message: "private parser error detail" }],
      errorCount: 1,
      response: "private generated UI source",
      responseLength: 30,
    },
  });
  assert.ok(settled);
  assert.equal(settled.message, "GenUI selesai dengan 1 error");
  assert.doesNotMatch(JSON.stringify(settled), /private/);
  assert.equal(upsertOpenUIInspectRecord([first], settled).length, 1);
  assert.equal(upsertOpenUIInspectRecord([first], settled)[0].phase, "settled");

  const bounded = Array.from({ length: 61 }, (_, index) => ({
    ...settled,
    id: `stream-${index}`,
  })).reduce(upsertOpenUIInspectRecord, []);
  assert.equal(bounded.length, 60);
  assert.equal(bounded[0].id, "stream-60");

  assert.equal(
    toOpenUIInspectRecord({
      level: "info",
      timestamp: 300,
      detail: { kind: "unrelated:event" },
    }),
    null,
  );
});

test("openui-validator repairs smart quotes, aliases, missing root, and single-arg Table", () => {
  const repaired = validateOpenUISource(
    [
      "Stack([",
      "  MetricCard(“Omzet”, “Rp 12 Jt”, “+14%”)",
      '  Table([["Produk", "Unit"], ["Kopi", 40], ["Teh", 25]])',
      "])",
    ].join("\n"),
  );
  assert.equal(repaired.valid, true, `Expected valid repaired OpenUI, got: ${repaired.errors.join("; ")}`);
  assert.ok(repaired.repaired);
  assert.match(repaired.source, /root\s*=/);
  assert.match(repaired.source, /StatCard\(/);
});

test("openui-validator repairs invalid optional enums, skipped named args, numeric strings, and unwrapped children", () => {
  const invalidJustify = validateOpenUISource(
    'root = Col([Row([Button("A"), Button("B")], 12, "center", "10.5")])',
  );
  assert.equal(invalidJustify.valid, true, `Expected repaired Row justify, got: ${invalidJustify.errors.join("; ")}`);
  assert.equal(invalidJustify.repaired, true);

  const sparseNamed = validateOpenUISource(
    'root = Row(children: [Text("Kiri"), Text("Kanan")], justify: "space-between")',
  );
  assert.equal(sparseNamed.valid, true, `Expected repaired sparse named Row, got: ${sparseNamed.errors.join("; ")}`);
  assert.equal(sparseNamed.repaired, true);
  assert.match(sparseNamed.source, /"between"/);

  const unwrappedAndCoerced = validateOpenUISource(
    'root = Col([Title("Ringkasan", "large"), Grid(StatCard("A", "1"), StatCard("B", "2"), "2", null, "12px")])',
  );
  assert.equal(
    unwrappedAndCoerced.valid,
    true,
    `Expected repaired unwrapped children & coerced numbers, got: ${unwrappedAndCoerced.errors.join("; ")}`,
  );
  assert.equal(unwrappedAndCoerced.repaired, true);
  assert.match(unwrappedAndCoerced.source, /Title\("Ringkasan", "lg"\)/);

  const crudScreenshotCase = validateOpenUISource(
    [
      "root = Col([",
      '  Title("Flowchart Tahapan CRUD pada Database NoSQL", "lg", "blue"),',
      "  Divider(),",
      "  Grid([",
      "    // Kolom 1: CREATE",
      '    Card("1. CREATE (Membuat Data Baru)", "soft", gap=10, padding=15"),',
      "    // Kolom 2: READ (Membaca Data)",
      '    Card("2. READ (Membaca Data)", "soft", gap=0, padding=15")',
      "  ], columns=4, gap=5),",
      '  Text("Penjelasan Singkat:", "md", "gray"),',
      '  List([["CREATE: Mengirim data baru."], ["READ: Mengambil dokumen."]])',
      "])",
    ].join("\n"),
  );
  assert.equal(
    crudScreenshotCase.valid,
    true,
    `Expected repaired CRUD Card/List/equals output, got: ${crudScreenshotCase.errors.join("; ")}`,
  );
  assert.equal(crudScreenshotCase.repaired, true);

  const cardVariantScreenshotCase = validateOpenUISource(
    [
      "root = Col([",
      '  Card([Text("Uji Pemahaman Deskripsi Visual")], "Uji Pemahaman Deskripsi Visual"),',
      '  Card("Kontras dan elemen manusia", "outline")',
      "])",
    ].join("\n"),
  );
  assert.equal(
    cardVariantScreenshotCase.valid,
    true,
    `Expected repaired Card variant, got: ${cardVariantScreenshotCase.errors.join("; ")}`,
  );
  assert.equal(cardVariantScreenshotCase.repaired, true);
  assert.match(cardVariantScreenshotCase.source, /Card\(\[[\s\S]*\], "soft"\)/);

  const namedCardVariantCase = validateOpenUISource(
    'root = Col([Card(children=[Text("Kontras")], variant="Uji Pemahaman Deskripsi Visual")])',
  );
  assert.equal(
    namedCardVariantCase.valid,
    true,
    `Expected repaired named Card variant, got: ${namedCardVariantCase.errors.join("; ")}`,
  );
  assert.equal(namedCardVariantCase.repaired, true);
  assert.match(namedCardVariantCase.source, /variant|Card\(/);
});

test("openui-validator repairs named Title args and wraps a single Chart data row", () => {
  const result = validateOpenUISource(
    'root = Col([Title("Tren Laporan Historis", size="lg", color="blue"), Chart(type="line", data={"tahun": 2024, "laporan": 18}, x="tahun", series=["laporan"])])',
  );

  assert.equal(result.valid, true, `Expected repaired OpenUI, got: ${result.errors.join("; ")}`);
  assert.equal(result.repaired, true);
  assert.match(result.source, /Title\("Tren Laporan Historis", "lg", "blue"\)/);
  assert.match(result.source, /Chart\("line", \[\{"tahun": 2024, "laporan": 18\}\]/);
});

test("sanitizeChartJsConfig normalizes relaxed Chart.js JSON (donut, comments, top-level labels)", () => {
  const raw = `{
    // Grafik penjualan
    type: 'donut',
    labels: ['Jan', 'Feb'],
    datasets: [{ label: 'Unit', data: [12, 18] }],
  }`;
  const cfg = sanitizeChartJsConfig(raw);
  assert.ok(cfg);
  assert.equal(cfg.type, "doughnut");
  assert.deepEqual(cfg.data?.labels, ["Jan", "Feb"]);
  assert.equal(cfg.data?.datasets?.[0]?.data?.[1], 18);
});

test("sanitizeChartJsConfig preserves apostrophes in relaxed single-quoted chart strings", () => {
  const raw = `{
    type: 'bar',
    data: {
      labels: ['Children's cases', 'Women's health'],
      datasets: [{ label: 'Reports', data: [12, 18] }],
    },
  }`;
  const cfg = sanitizeChartJsConfig(raw);

  assert.deepEqual(cfg.data?.labels, ["Children's cases", "Women's health"]);
  assert.equal(cfg.data?.datasets?.[0]?.label, "Reports");
});

test("sanitizeChartJsConfig repairs an unterminated string in a chart config locally", () => {
  const raw = '{"type":"bar","data":{"labels":["Jan"],"datasets":[{"label":"Laporan,"data":[12]}]}}';
  const cfg = sanitizeChartJsConfig(raw);

  assert.equal(cfg.data?.datasets?.[0]?.label, "Laporan");
  assert.deepEqual(cfg.data?.datasets?.[0]?.data, [12]);
});

test("buildChartDataTable exposes accessible headers and fallback labels", () => {
  const table = buildChartDataTable({
    data: {
      labels: ["Jan"],
      datasets: [
        { label: "Laporan", data: [12, 18] },
        { data: [3] },
      ],
    },
  });

  assert.deepEqual(table, {
    headers: ["Kategori", "Laporan", "Seri 2"],
    rows: [
      ["Jan", "12", "3"],
      ["#2", "18", ""],
    ],
  });
  assert.equal(buildChartDataTable({ data: { datasets: [] } }), null);
});

test("memory-extractor, intent-router, text-diff, and bounded inference queue work cleanly", async () => {
  const { extractCandidateMemories } = memoryExtractorModule;
  const { detectPromptIntent } = intentRouterModule;
  const { computeLineDiff } = textDiffModule;

  const mems = extractCandidateMemories("Nama saya Budi, selalu jawab dalam bahasa Indonesia dan gunakan bullet.");
  assert.ok(mems.length >= 1);

  assert.equal(detectPromptIntent("Buatkan dashboard kartu kpi interaktif penjualan", [], 0, "chat")?.suggestedMode, "genui");
  assert.equal(detectPromptIntent("Cek isi file workspace package.json ini", [], 0, "chat")?.suggestedMode, "agent");
  assert.equal(detectPromptIntent("Susun roadmap arsitektur lengkap Q1", [], 0, "chat")?.suggestedMode, "council");

  const diff = computeLineDiff("a\nb\nc", "a\nx\nc\nd");
  assert.ok(diff.some((d) => d.type === "del" && d.text === "b"));
  assert.ok(diff.some((d) => d.type === "add" && d.text === "x"));

  const queue = new LiteRTInferenceQueue({ maxQueueSize: 1 });
  const rel1 = await queue.acquire();
  const secondPromise = queue.acquire();
  await assert.rejects(
    queue.acquire(),
    (err) => err instanceof LiteRTQueueFullError,
  );
  rel1();
  const rel2 = await secondPromise;
  rel2();
});

test("OpenUI v1.3.1 InteractiveQuiz object options, editMode mergeOpenUIPatch, anti-loop stopWhen, dynamic followups, and plain-text copy", () => {
  // 1. InteractiveQuiz tolerates object options + string answerIndex (Gemma 4 E2B pattern)
  const quizSrc = `root = Col([InteractiveQuiz("Kuis Keamanan Jaringan", [{ question: "Apa fungsi firewall?", options: [{ label: "A", text: "Menyaring lalu lintas jaringan" }, { label: "B", text: "Menambah RAM" }], answerIndex: "A", explanation: "Firewall memfilter paket jaringan." }])])`;
  const quizRes = validateOpenUISource(quizSrc);
  assert.equal(quizRes.valid, true, `Expected quizSrc to be valid, got errors: ${quizRes.errors.join("; ")}`);

  // 2. editMode incremental patch merge via mergeStatements
  const baseUI = `header = Title("Laporan Q3", "lg")\nroot = Col([header, Text("Ringkasan awal")])`;
  const patchUI = `header = Title("Laporan Q4", "xl")`;
  const merged = mergeOpenUIPatch(baseUI, patchUI);
  assert.equal(merged.merged, true);
  assert.match(merged.source, /Laporan Q4/);
  assert.match(merged.source, /Ringkasan awal/);

  // 3. Anti-loop stopWhen triggers on 2 consecutive identical tool calls
  const conditions = agentRuntimeModule.createAgentStopConditions(6);
  const loopPredicate = conditions[1];
  assert.equal(
    loopPredicate({
      steps: [
        { toolCalls: [{ toolName: "calculate", input: { expression: "2+2" } }] },
        { toolCalls: [{ toolName: "calculate", input: { expression: "2+2" } }] },
      ],
    }),
    true,
  );
  assert.equal(
    loopPredicate({
      steps: [
        { toolCalls: [{ toolName: "calculate", input: { expression: "2+2" } }] },
        { toolCalls: [{ toolName: "calculate", input: { expression: "3+3" } }] },
      ],
    }),
    false,
  );

  // 4. Dynamic contextual follow-ups adapt per content type
  const quizFollowUps = followupsModule.getContextualFollowUps(
    { id: "m1", role: "assistant", content: quizSrc },
    [{ id: "a1", messageId: "m1", kind: "openui", title: "Kuis", language: "openui-lang", content: quizSrc }],
    "genui",
  );
  assert.ok(quizFollowUps.some((f) => f.action === "pin-mini-app"));
  assert.ok(quizFollowUps.some((f) => f.id === "harder-quiz"));

  const mathFollowUps = followupsModule.getContextualFollowUps(
    { id: "m2", role: "assistant", content: "## Rumus Bunga Majemuk\n$$A = P(1 + r)^n$$" },
    [],
    "chat",
  );
  assert.ok(mathFollowUps.some((f) => f.id === "math-calc"));

  // 5. Plain text stripping
  const plain = responseActionsModule.stripMarkdownToPlainText("## Judul\n**Tebal** dan `kode`\n- Item 1");
  assert.equal(plain, "Judul\nTebal dan kode\n• Item 1");

  // 6. SQLite mini_apps CRUD lifecycle
  const createdApp = dbModule.createMiniApp({
    ownerId: "sess_test",
    title: "Kalkulator Pajak",
    source: 'root = Col([Title("Kalkulator Pajak", "lg")])',
    state: { $rate: 11 },
  });
  assert.ok(createdApp.id.startsWith("app_"));
  assert.deepEqual(createdApp.state, { $rate: 11 });

  const listedApps = dbModule.listMiniApps("sess_test");
  assert.ok(listedApps.some((a) => a.id === createdApp.id));

  const updatedApp = dbModule.updateMiniApp(
    createdApp.id,
    { title: "Kalkulator PPN 12%", state: { $rate: 12 } },
    "sess_test",
  );
  assert.equal(updatedApp?.title, "Kalkulator PPN 12%");
  assert.deepEqual(updatedApp?.state, { $rate: 12 });

  assert.equal(dbModule.deleteMiniApp(createdApp.id, "sess_test"), true);
  assert.equal(dbModule.listMiniApps("sess_test").some((a) => a.id === createdApp.id), false);
});

test("audit regression fixes: stream metadata, MCP tool selection, 0.xxx numbers, math precedence, and DB owner isolation", async () => {
  const { selectActiveToolNames } = agentRuntimeModule;
  const { profileTabularText } = dataProfilerModule;
  const { isAllowedLocalMcpUrl } = mcpHubModule;

  // 1. StreamEvent preserves autoModelReason and full ragHits metadata
  const metaEv = parseStreamEventLine(
    JSON.stringify({
      type: "meta",
      model: "gemma-4",
      mode: "chat",
      startedAt: 1000,
      autoModelReason: "auto-selected vision",
      ragHits: [{ index: 1, docId: "d1", docName: "spec.pdf", section: "Bab 1", chunkIndex: 0, score: 0.9, excerpt: "isi" }],
    }),
  );
  assert.equal(metaEv?.type, "meta");
  assert.equal(metaEv?.autoModelReason, "auto-selected vision");
  assert.equal(metaEv?.ragHits?.[0]?.docId, "d1");
  assert.equal(metaEv?.ragHits?.[0]?.excerpt, "isi");

  const doneEv = parseStreamEventLine(
    JSON.stringify({
      type: "done",
      content: "ok",
      metrics: {
        model: "gemma-4",
        mode: "chat",
        ttftMs: 120,
        totalMs: 450,
        outputTokens: 20,
        tokensPerSec: 44,
        autoModelReason: "fast text",
        ragHits: [{ index: 1, docName: "spec.pdf", score: 0.9 }],
      },
    }),
  );
  assert.equal(doneEv?.type, "done");
  assert.equal(doneEv?.metrics.autoModelReason, "fast text");
  assert.equal(doneEv?.metrics.ragHits?.length, 1);

  // 2. selectActiveToolNames keeps bridged mcp__* tools
  const active = selectActiveToolNames("halo", {
    calculate: {},
    mcp__local_crm__find_order: {},
  });
  assert.ok(active.includes("mcp__local_crm__find_order"));

  // 3. data-profiler parses 0.123 as 0.123 (not 123) while keeping 150.000 as 150000
  const profile = profileTabularText("rates.csv", "item,rate,price\nA,0.123,150.000\nB,0.500,200.000");
  assert.ok(profile);
  const rateCol = profile.columns.find((c) => c.name === "rate");
  const priceCol = profile.columns.find((c) => c.name === "price");
  assert.equal(rateCol?.min, 0.12);
  assert.equal(rateCol?.max, 0.5);
  assert.equal(priceCol?.min, 150000);
  assert.equal(priceCol?.max, 200000);

  // 4. calculate tool handles unary minus vs power precedence properly
  const calcNeg = await executeLocalTool("calculate", { expression: "-2^2" }, {});
  assert.equal(calcNeg.result, -4);
  const calcParen = await executeLocalTool("calculate", { expression: "(-2)^2" }, {});
  assert.equal(calcParen.result, 4);
  const calcNegExp = await executeLocalTool("calculate", { expression: "2^-3" }, {});
  assert.equal(calcNegExp.result, 0.125);

  // 5. MCP URL validator accepts IPv6 loopback
  assert.equal(isAllowedLocalMcpUrl("http://[::1]:8080/mcp"), true);

  // 6. extractArtifactsFromMessages does not duplicate openui / openui_lang fences
  const arts = extractArtifactsFromMessages([
    {
      id: "m_openui_dup",
      role: "assistant",
      content: '```openui\nroot = Col([Title("Halo", "md")])\n```',
    },
  ]);
  assert.equal(arts.length, 1);
  assert.equal(arts[0]?.kind, "openui");

  // 7. DB owner isolation for workflows, personas, automations, and backup "profil" category
  const wf = dbModule.createCustomWorkflow({
    ownerId: "owner_a",
    title: "WF A",
    steps: [{ label: "Step 1", promptTemplate: "Halo {{topic}}" }],
  });
  assert.equal(dbModule.deleteCustomWorkflow(wf.id, "owner_b"), false);
  assert.equal(dbModule.deleteCustomWorkflow(wf.id, "owner_a"), true);

  const persona = dbModule.createCustomPersona({
    ownerId: "owner_a",
    name: "Persona A",
    systemPrompt: "Bantu user.",
  });
  assert.equal(dbModule.deleteCustomPersona(persona.id, "owner_b"), false);
  assert.equal(dbModule.deleteCustomPersona(persona.id, "owner_a"), true);

  const auto = dbModule.createAutomation({
    ownerId: "owner_a",
    title: "Auto A",
    prompt: "Ringkas harian",
  });
  dbModule.recordAutomationRun({
    automationId: auto.id,
    automationTitle: auto.title,
    status: "ok",
    output: "rahasia owner A",
  });
  assert.equal(dbModule.toggleAutomation(auto.id, false, "owner_b"), false);
  assert.equal(dbModule.listAutomationRuns(20, "owner_b").some((r) => r.automationId === auto.id), false);
  assert.equal(dbModule.listAutomationRuns(20, "owner_a").some((r) => r.automationId === auto.id), true);
  assert.equal(dbModule.deleteAutomation(auto.id, "owner_b"), false);
  assert.equal(dbModule.deleteAutomation(auto.id, "owner_a"), true);

  // Backup restore preserves "profil" category and promptTemplates
  const imported = dbModule.importWorkspaceBackup(
    {
      memories: [{ content: "Saya dosen informatika", category: "profil", enabled: true }],
      promptTemplates: [{ title: "Ringkas Cepat", shortcut: "/ringkas", content: "Ringkas teks ini", mode: "chat" }],
    },
    "owner_backup_test",
  );
  assert.equal(imported.memories, 1);
  assert.equal(imported.promptTemplates, 1);
  const restoredMem = dbModule.listMemories("owner_backup_test").find((m) => m.content === "Saya dosen informatika");
  assert.equal(restoredMem?.category, "profil");

  // Oversized Mini-App state throws instead of truncating into corrupt JSON
  assert.throws(() => {
    dbModule.createMiniApp({
      ownerId: "owner_a",
      title: "Too Big",
      source: 'root = Col([Title("Big", "md")])',
      state: { blob: "x".repeat(70_000) },
    });
  });
});
