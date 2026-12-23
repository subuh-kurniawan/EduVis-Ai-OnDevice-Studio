import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { parseLocalizedNumber, profileTabularText } from "./data-profiler";
import {
  createMemory,
  getDocumentChunksInfo,
  getDocumentContent,
  listDocuments,
  listMcpServers,
  listMemories,
  searchLocalDocuments,
} from "./db";
import { getLiteRTInferenceQueue, getLiteRTProbeCache } from "./litert-queue";
import { callMcpTool } from "./mcp-hub";
import { validateOpenUISource } from "./openui-validator";
import { stemTokens, tokenizeText } from "./rag";
import type { MemoryCategory } from "./types";

/**
 * Safe recursive-descent math parser (no eval / Function).
 */
export function evaluateSafeMath(expression: string): number {
  const tokens: string[] = [];
  const clean = expression.replace(/_/g, "").trim();
  let i = 0;

  while (i < clean.length) {
    const ch = clean[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = "";
      while (i < clean.length && /[0-9.eE]/.test(clean[i]!)) {
        num += clean[i]!;
        if ((clean[i] === "e" || clean[i] === "E") && (clean[i + 1] === "+" || clean[i + 1] === "-")) {
          i++;
          num += clean[i]!;
        }
        i++;
      }
      tokens.push(num);
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let id = "";
      while (i < clean.length && /[a-zA-Z0-9_]/.test(clean[i]!)) {
        id += clean[i]!;
        i++;
      }
      tokens.push(id.toLowerCase());
      continue;
    }
    if ("+-*/%^(),".includes(ch)) {
      tokens.push(ch);
      i++;
      continue;
    }
    throw new Error(`Karakter tidak valid dalam ekspresi matematika: '${ch}'`);
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpression(): number {
    let left = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseUnary();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = consume();
      const right = parseUnary();
      if (op === "*") left *= right;
      else if (op === "/") {
        if (right === 0) throw new Error("Pembagian dengan nol.");
        left /= right;
      } else {
        if (right === 0) throw new Error("Modulo dengan nol.");
        left %= right;
      }
    }
    return left;
  }

  function parsePower(): number {
    const base = parsePrimary();
    if (peek() === "^") {
      consume();
      const exp = parseUnary();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek() === "-") {
      consume();
      return -parseUnary();
    }
    if (peek() === "+") {
      consume();
      return parseUnary();
    }
    return parsePower();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error("Ekspresi tidak lengkap.");

    if (tok === "(") {
      consume();
      const val = parseExpression();
      if (consume() !== ")") throw new Error("Kurung tutup ')' tidak ditemukan.");
      return val;
    }

    if (/^[0-9.]/.test(tok)) {
      consume();
      const num = Number(tok);
      if (!Number.isFinite(num)) throw new Error(`Angka tidak valid: ${tok}`);
      return num;
    }

    if (/^[a-z_]/.test(tok)) {
      consume();
      if (tok === "pi") return Math.PI;
      if (tok === "e") return Math.E;

      if (peek() === "(") {
        consume();
        const args: number[] = [];
        if (peek() !== ")") {
          args.push(parseExpression());
          while (peek() === ",") {
            consume();
            args.push(parseExpression());
          }
        }
        if (consume() !== ")") throw new Error(`Kurung tutup untuk fungsi ${tok} tidak ditemukan.`);
        switch (tok) {
          case "sqrt":
            return Math.sqrt(args[0] ?? 0);
          case "abs":
            return Math.abs(args[0] ?? 0);
          case "round":
            return Math.round(args[0] ?? 0);
          case "floor":
            return Math.floor(args[0] ?? 0);
          case "ceil":
            return Math.ceil(args[0] ?? 0);
          case "sin":
            return Math.sin(args[0] ?? 0);
          case "cos":
            return Math.cos(args[0] ?? 0);
          case "tan":
            return Math.tan(args[0] ?? 0);
          case "log":
          case "log10":
            return Math.log10(args[0] ?? 1);
          case "ln":
            return Math.log(args[0] ?? 1);
          case "pow":
            return Math.pow(args[0] ?? 0, args[1] ?? 1);
          case "min":
            return Math.min(...args);
          case "max":
            return Math.max(...args);
          default:
            throw new Error(`Fungsi matematika tidak dikenal: ${tok}`);
        }
      }
      throw new Error(`Identifier tidak dikenal: ${tok}`);
    }

    throw new Error(`Token tidak terduga: ${tok}`);
  }

  const result = parseExpression();
  if (pos < tokens.length) {
    throw new Error(`Sisa token tidak valid: ${tokens.slice(pos).join(" ")}`);
  }
  if (!Number.isFinite(result)) {
    throw new Error("Hasil perhitungan di luar rentang angka terbatas.");
  }
  return result;
}

function parseCsvRows(csvText: string): Array<Record<string, string>> {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        out.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  };

  const headers = splitLine(lines[0]!);
  return lines.slice(1).map((line) => {
    const cols = splitLine(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h || `col_${idx + 1}`] = cols[idx] ?? "";
    });
    return obj;
  });
}

const WORKSPACE_ROOT = path.resolve(/*turbopackIgnore: true*/ process.cwd());
const BLOCKED_SEGMENTS = new Set([".env", ".env.local", ".git", ".next", "node_modules", ".data"]);

export function resolveSafeWorkspacePath(relativePath: string): string {
  const cleaned = relativePath.replace(/^\/+/, "");
  const resolved = path.resolve(/*turbopackIgnore: true*/ WORKSPACE_ROOT, cleaned || ".");
  if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error("Akses di luar folder workspace tidak diizinkan.");
  }
  const rel = path.relative(WORKSPACE_ROOT, resolved);
  const parts = rel.split(path.sep).filter(Boolean);
  for (const part of parts) {
    if (BLOCKED_SEGMENTS.has(part) || part.startsWith(".env")) {
      throw new Error(`Akses ke '${part}' dibatasi demi keamanan lokal.`);
    }
  }
  if (fs.existsSync(resolved)) {
    const rootReal = fs.realpathSync(WORKSPACE_ROOT);
    const targetReal = fs.realpathSync(resolved);
    if (targetReal !== rootReal && !targetReal.startsWith(rootReal + path.sep)) {
      throw new Error("Akses symlink di luar folder workspace tidak diizinkan.");
    }
    const realRel = path.relative(rootReal, targetReal);
    for (const part of realRel.split(path.sep).filter(Boolean)) {
      if (BLOCKED_SEGMENTS.has(part) || part.startsWith(".env")) {
        throw new Error(`Akses ke '${part}' dibatasi demi keamanan lokal.`);
      }
    }
  }
  return resolved;
}

export function runSafeLocalJs(code: string): {
  ok: boolean;
  result?: unknown;
  logs: string[];
  error?: string;
} {
  try {
    const ctx = vm.createContext(Object.create(null), {
      codeGeneration: { strings: false, wasm: false },
    });
    const prelude = new vm.Script(`
      "use strict";
      var __logs = [];
      function __pushLog(prefix, args) {
        if (__logs.length >= 40) return;
        var parts = [];
        for (var i = 0; i < args.length; i++) {
          var v = args[i];
          if (typeof v === "object" && v !== null) {
            try { parts.push(JSON.stringify(v)); } catch (e) { parts.push(String(v)); }
          } else {
            parts.push(String(v));
          }
        }
        __logs.push((prefix ? prefix + " " : "") + parts.join(" ").slice(0, 400));
      }
      var console = {
        log: function() { __pushLog("", arguments); },
        info: function() { __pushLog("", arguments); },
        warn: function() { __pushLog("[WARN]", arguments); },
        error: function() { __pushLog("[ERR]", arguments); }
      };
    `);
    prelude.runInContext(ctx, { timeout: 250 });

    const userScript = new vm.Script(`"use strict";\n${code.slice(0, 8000)}`);
    const rawResult = userScript.runInContext(ctx, { timeout: 1500 });
    Object.defineProperty(ctx, "__rawResult", {
      value: rawResult,
      enumerable: false,
      configurable: true,
    });
    const serializer = new vm.Script(`
      JSON.stringify({
        result: typeof __rawResult === "undefined" || typeof __rawResult === "function" || typeof __rawResult === "symbol" ? null : __rawResult,
        logs: __logs
      })
    `);
    const serialized = serializer.runInContext(ctx, { timeout: 250 });
    const rawStr = typeof serialized === "string" ? serialized : "{}";
    const parsedObj = JSON.parse(rawStr) as { result?: unknown; logs?: unknown };
    const safeLogs = Array.isArray(parsedObj.logs)
      ? parsedObj.logs.slice(0, 30).map((entry) => String(entry).slice(0, 300))
      : [];
    const safeResult =
      rawStr.length > 2500
        ? typeof parsedObj.result === "string"
          ? parsedObj.result.slice(0, 1200)
          : parsedObj.result === null || parsedObj.result === undefined
            ? null
            : "[Output dipadatkan]"
        : (parsedObj.result ?? null);
    return {
      ok: true,
      result: safeResult,
      logs: safeLogs,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      logs: [],
    };
  }
}

type UnitCategory = "panjang" | "massa" | "volume" | "kecepatan" | "suhu";

interface UnitDefinition {
  category: UnitCategory;
  symbol: string;
  factor: number;
}

const UNIT_DEFINITIONS: Array<{ definition: UnitDefinition; aliases: string[] }> = [
  { definition: { category: "panjang", symbol: "mm", factor: 0.001 }, aliases: ["mm", "milimeter", "millimeter"] },
  { definition: { category: "panjang", symbol: "cm", factor: 0.01 }, aliases: ["cm", "sentimeter", "centimeter"] },
  { definition: { category: "panjang", symbol: "m", factor: 1 }, aliases: ["m", "meter", "metre"] },
  { definition: { category: "panjang", symbol: "km", factor: 1000 }, aliases: ["km", "kilometer", "kilometre"] },
  { definition: { category: "panjang", symbol: "in", factor: 0.0254 }, aliases: ["in", "inch", "inci"] },
  { definition: { category: "panjang", symbol: "ft", factor: 0.3048 }, aliases: ["ft", "foot", "feet", "kaki"] },
  { definition: { category: "panjang", symbol: "yd", factor: 0.9144 }, aliases: ["yd", "yard"] },
  { definition: { category: "panjang", symbol: "mi", factor: 1609.344 }, aliases: ["mi", "mile", "mil"] },
  { definition: { category: "massa", symbol: "mg", factor: 0.001 }, aliases: ["mg", "miligram", "milligram"] },
  { definition: { category: "massa", symbol: "g", factor: 1 }, aliases: ["g", "gram"] },
  { definition: { category: "massa", symbol: "kg", factor: 1000 }, aliases: ["kg", "kilogram"] },
  { definition: { category: "massa", symbol: "t", factor: 1_000_000 }, aliases: ["t", "ton", "tonne", "ton metrik"] },
  { definition: { category: "massa", symbol: "oz", factor: 28.349523125 }, aliases: ["oz", "ounce", "ons"] },
  { definition: { category: "massa", symbol: "lb", factor: 453.59237 }, aliases: ["lb", "lbs", "pound", "pon"] },
  { definition: { category: "volume", symbol: "ml", factor: 0.001 }, aliases: ["ml", "mililiter", "milliliter"] },
  { definition: { category: "volume", symbol: "l", factor: 1 }, aliases: ["l", "liter", "litre"] },
  { definition: { category: "volume", symbol: "m3", factor: 1000 }, aliases: ["m3", "meter kubik", "cubic meter"] },
  { definition: { category: "volume", symbol: "tsp", factor: 0.00492892159375 }, aliases: ["tsp", "teaspoon", "sendok teh"] },
  { definition: { category: "volume", symbol: "tbsp", factor: 0.01478676478125 }, aliases: ["tbsp", "tablespoon", "sendok makan"] },
  { definition: { category: "volume", symbol: "cup (US)", factor: 0.2365882365 }, aliases: ["cup", "c (us)", "gelas us"] },
  { definition: { category: "volume", symbol: "gal (US)", factor: 3.785411784 }, aliases: ["gal", "gallon", "galon us"] },
  { definition: { category: "kecepatan", symbol: "m/s", factor: 1 }, aliases: ["m/s", "mps", "meter per detik"] },
  { definition: { category: "kecepatan", symbol: "km/h", factor: 1 / 3.6 }, aliases: ["km/h", "kmh", "kph", "km/jam", "kilometer per jam"] },
  { definition: { category: "kecepatan", symbol: "mph", factor: 0.44704 }, aliases: ["mph", "mile per hour"] },
  { definition: { category: "kecepatan", symbol: "kn", factor: 0.5144444444444445 }, aliases: ["kn", "knot", "knot laut"] },
  { definition: { category: "suhu", symbol: "°C", factor: 1 }, aliases: ["c", "°c", "celsius", "celcius"] },
  { definition: { category: "suhu", symbol: "°F", factor: 1 }, aliases: ["f", "°f", "fahrenheit"] },
  { definition: { category: "suhu", symbol: "K", factor: 1 }, aliases: ["k", "kelvin"] },
];

function normalizeUnitName(unit: string): string {
  return unit.normalize("NFKC").trim().toLowerCase().replace(/°/g, "").replace(/\s+/g, "");
}

const UNIT_LOOKUP = new Map<string, UnitDefinition>(
  UNIT_DEFINITIONS.flatMap(({ definition, aliases }) =>
    aliases.map((alias) => [normalizeUnitName(alias), definition] as const),
  ),
);

function temperatureToCelsius(value: number, unit: string): number {
  if (unit === "°C") return value;
  if (unit === "°F") return (value - 32) * (5 / 9);
  return value - 273.15;
}

function celsiusToTemperature(value: number, unit: string): number {
  if (unit === "°C") return value;
  if (unit === "°F") return value * (9 / 5) + 32;
  return value + 273.15;
}

export function convertUnits(value: number, fromUnit: string, toUnit: string): {
  value: number;
  from: string;
  to: string;
  convertedValue: number;
  formatted: string;
  category: UnitCategory;
} {
  if (!Number.isFinite(value)) throw new Error("Nilai harus berupa angka terbatas.");

  const source = UNIT_LOOKUP.get(normalizeUnitName(fromUnit));
  const target = UNIT_LOOKUP.get(normalizeUnitName(toUnit));
  if (!source) throw new Error(`Satuan asal tidak dikenal: '${fromUnit}'.`);
  if (!target) throw new Error(`Satuan tujuan tidak dikenal: '${toUnit}'.`);
  if (source.category !== target.category) {
    throw new Error(`Tidak bisa mengonversi ${source.category} ke ${target.category}.`);
  }

  let convertedValue: number;
  if (source.category === "suhu") {
    const celsius = temperatureToCelsius(value, source.symbol);
    if (celsius < -273.15) throw new Error("Suhu tidak boleh di bawah nol mutlak (−273,15 °C).");
    convertedValue = celsiusToTemperature(celsius, target.symbol);
  } else {
    convertedValue = (value * source.factor) / target.factor;
  }
  if (!Number.isFinite(convertedValue)) throw new Error("Hasil konversi di luar rentang angka terbatas.");
  if (Object.is(convertedValue, -0)) convertedValue = 0;

  const formattedValue = new Intl.NumberFormat("id-ID", {
    maximumFractionDigits: 8,
    maximumSignificantDigits: 12,
  }).format(convertedValue);
  return {
    value,
    from: source.symbol,
    to: target.symbol,
    convertedValue,
    formatted: `${formattedValue} ${target.symbol}`,
    category: source.category,
  };
}

export async function inspectLiteRTRuntime(
  modelId?: string,
  options: {
    fetchImpl?: typeof fetch;
    probeCache?: ReturnType<typeof getLiteRTProbeCache>;
    queue?: ReturnType<typeof getLiteRTInferenceQueue>;
  } = {},
) {
  const baseURL = (process.env.LITERTLM_BASE_URL || "http://127.0.0.1:1235/v1").replace(/\/+$/, "");
  const queue = options.queue ?? getLiteRTInferenceQueue();
  const queueStats = queue.getStats();
  const checkedAt = new Date().toISOString();
  const basePayload = {
    baseURL,
    checkedAt,
    queue: {
      busy: queueStats.busy,
      waiting: queueStats.queueLength,
    },
  };
  let endpoint: URL;
  try {
    endpoint = new URL(baseURL);
  } catch {
    return {
      online: false,
      ...basePayload,
      modelIds: [],
      modelCount: 0,
      latencyMs: null,
      error: "LITERTLM_BASE_URL bukan URL yang valid.",
      ...(modelId ? { requestedModel: { id: modelId, available: false } } : {}),
    };
  }

  if (
    endpoint.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "::1", "[::1]"].includes(endpoint.hostname)
  ) {
    return {
      online: false,
      ...basePayload,
      modelIds: [],
      modelCount: 0,
      latencyMs: null,
      error: "Diagnostik hanya menghubungi endpoint LiteRT-LM lokal (loopback HTTP).",
      ...(modelId ? { requestedModel: { id: modelId, available: false } } : {}),
    };
  }

  try {
    const { models, latencyMs } = await (
      options.probeCache ?? getLiteRTProbeCache()
    ).probe(baseURL, process.env.LITERTLM_API_KEY || "local", {
      busy: queueStats.busy,
      forceRefresh: true,
      fetchImpl: options.fetchImpl,
    });
    return {
      online: true,
      ...basePayload,
      modelIds: models,
      modelCount: models.length,
      latencyMs,
      ...(modelId ? { requestedModel: { id: modelId, available: models.includes(modelId) } } : {}),
    };
  } catch (error) {
    return {
      online: false,
      ...basePayload,
      modelIds: [],
      modelCount: 0,
      latencyMs: null,
      error: error instanceof Error ? error.message : String(error),
      ...(modelId ? { requestedModel: { id: modelId, available: false } } : {}),
    };
  }
}

export function createLocalTools(context: {
  threadId?: string | null;
  ownerId?: string;
  allowWorkspaceTools?: boolean;
}) {
  const baseTools = {
    calculate: tool({
      description:
        "Menghitung ekspresi matematika, persentase, bunga majemuk, dan fungsi ilmiah secara akurat di lokal.",
      inputSchema: z.object({
        expression: z
          .string()
          .describe("Ekspresi matematika, mis. '(10000000 * pow(1.07, 20))' atau 'sqrt(144) + 25 * 3'"),
      }),
      execute: async ({ expression }) => {
        const cleanExpr = expression.trim();
        if (!cleanExpr) {
          return { expression: "", value: null, result: null, formatted: "—" };
        }
        const value = evaluateSafeMath(cleanExpr);
        return {
          expression: cleanExpr,
          value,
          result: value,
          formatted: new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 }).format(value),
        };
      },
    }),

    convert_units: tool({
      description:
        "Mengonversi satuan panjang, massa, volume, kecepatan, dan suhu secara akurat tanpa internet. Contoh: 10 km ke mile, 25 °C ke °F, atau 500 ml ke cup.",
      inputSchema: z.object({
        value: z.number().finite().describe("Nilai numerik yang akan dikonversi."),
        fromUnit: z.string().min(1).max(32).describe("Satuan asal, mis. km, kg, ml, km/jam, atau °C."),
        toUnit: z.string().min(1).max(32).describe("Satuan tujuan, mis. mile, lb, liter, mph, atau °F."),
      }),
      execute: async ({ value, fromUnit, toUnit }) => convertUnits(value, fromUnit, toUnit),
    }),

    inspect_litert_runtime: tool({
      description:
        "Mendiagnosis runtime LiteRT-LM lokal tanpa menjalankan inferensi: status server, daftar model aktif, latensi pemeriksaan, dan panjang antrean. Bisa memeriksa apakah model tertentu tersedia.",
      inputSchema: z.object({
        modelId: z.string().trim().min(1).max(120).optional().describe("ID model yang ingin dipastikan tersedia."),
      }),
      execute: async ({ modelId }) => inspectLiteRTRuntime(modelId),
    }),

    search_knowledge: tool({
      description:
        "Mencari informasi relevan di dokumen lokal (Knowledge Base) yang sudah diunggah pengguna.",
      inputSchema: z.object({
        query: z.string().describe("Kata kunci atau pertanyaan untuk dicari pada dokumen lokal."),
        limit: z.number().int().min(1).max(8).optional().describe("Jumlah potongan hasil (default 4)."),
      }),
      execute: async ({ query, limit }) => {
        const totalDocs = listDocuments(context.threadId ?? null, context.ownerId).length;
        const cleanQuery = query.trim();
        if (!cleanQuery) {
          return { query: "", totalIndexedDocuments: totalDocs, hits: [], matches: [] };
        }
        const rawHits = searchLocalDocuments(
          cleanQuery,
          context.threadId ?? null,
          limit ?? 4,
          context.ownerId,
        );
        const hits = rawHits.map((h) => ({
          docName: h.docName,
          snippet: h.snippet.slice(0, 700),
          score: h.score,
          chunkIndex: h.chunkIndex,
          ...(h.section ? { section: h.section } : {}),
        }));
        return {
          query: cleanQuery,
          totalIndexedDocuments: totalDocs,
          hits,
          matches: hits.map((h) => ({
            document: h.docName,
            chunkIndex: h.chunkIndex,
            score: h.score,
            excerpt: h.snippet,
            ...(h.section ? { section: h.section } : {}),
          })),
        };
      },
    }),

    list_knowledge_documents: tool({
      description: "Melihat daftar dokumen lokal (PDF/Word/Excel/TXT/CSV) yang tersedia di Knowledge Base.",
      inputSchema: z.object({}),
      execute: async () => {
        const docs = listDocuments(context.threadId ?? null, context.ownerId);
        return {
          count: docs.length,
          documents: docs.map((d) => ({
            id: d.id,
            name: d.name,
            mimeType: d.mimeType,
            chunkCount: d.chunkCount,
            charCount: d.charCount,
            preview: d.preview,
          })),
        };
      },
    }),

    read_document_chunks: tool({
      description: "Membaca isi bagian/chunk tertentu dari dokumen Knowledge Base berdasarkan nama dokumennya.",
      inputSchema: z.object({
        documentName: z.string().describe("Nama (atau sebagian nama) dokumen terunggah."),
        startChunk: z.number().int().min(0).optional().describe("Indeks chunk awal (mulai 0)."),
        count: z.number().int().min(1).max(8).optional().describe("Jumlah chunk (maks 8, default 4)."),
      }),
      execute: async ({ documentName, startChunk, count }) => {
        const info = getDocumentChunksInfo(
          documentName,
          startChunk ?? 0,
          count ?? 4,
          context.threadId ?? null,
          context.ownerId,
        );
        if (!info) {
          return { error: `Dokumen '${documentName}' tidak ditemukan di Knowledge Base.` };
        }
        return info;
      },
    }),

    analyze_dataset: tool({
      description:
        "Menganalisis dataset CSV/Excel/JSON lokal untuk menghitung baris, kolom, median/mean/min/max/total, filter, serta agregasi per grup.",
      inputSchema: z.object({
        documentName: z
          .string()
          .optional()
          .describe("Nama dokumen CSV/Excel/JSON yang tersimpan di Knowledge Base (opsional)."),
        rawData: z
          .string()
          .optional()
          .describe("Teks CSV atau JSON langsung jika tidak mengambil dari dokumen."),
        groupBy: z
          .string()
          .optional()
          .describe("Nama kolom kategori opsional untuk agregasi jumlah/rata-rata per grup."),
        filterColumn: z.string().optional().describe("Nama kolom untuk menyaring baris."),
        filterValue: z.string().optional().describe("Nilai substring yang dicocokkan pada filterColumn."),
        sortBy: z.string().optional().describe("Nama kolom numerik untuk mengurutkan hasil."),
        topN: z.number().int().min(1).max(20).optional().describe("Jumlah baris sampel/grup teratas."),
      }),
      execute: async ({ documentName, rawData, groupBy, filterColumn, filterValue, sortBy, topN }) => {
        let content = rawData?.trim() ?? "";
        let sourceName = "inline";

        if (!content && documentName) {
          const docs = listDocuments(context.threadId ?? null, context.ownerId);
          const match = docs.find((d) =>
            d.name.toLowerCase().includes(documentName.toLowerCase()),
          );
          if (!match) {
            return { error: `Dokumen '${documentName}' tidak ditemukan di Knowledge Base.` };
          }
          const full = getDocumentContent(match.id, context.ownerId);
          if (!full) return { error: "Konten dokumen tidak dapat dibaca." };
          content = full.content;
          sourceName = full.name;
        }

        if (!content) {
          return { error: "Berikan documentName atau rawData untuk dianalisis." };
        }

        let rows: Array<Record<string, unknown>> = [];
        let format: "json" | "csv" = "csv";
        if (content.startsWith("[") || content.startsWith("{")) {
          try {
            const parsed = JSON.parse(content) as unknown;
            if (Array.isArray(parsed)) {
              rows = parsed.filter(
                (item): item is Record<string, unknown> =>
                  Boolean(item) && typeof item === "object" && !Array.isArray(item),
              );
              format = "json";
            } else if (parsed && typeof parsed === "object") {
              rows = [parsed as Record<string, unknown>];
              format = "json";
            }
          } catch {
            rows = parseCsvRows(content);
          }
        } else {
          // Strip sheet markers for multi-sheet Excel CSV
          const cleanedCsv = content
            .split("\n")
            .filter((l) => !/^\[Sheet:\s*[^\]]+\]$/i.test(l.trim()))
            .join("\n");
          rows = parseCsvRows(cleanedCsv);
        }

        if (rows.length === 0) {
          const fallbackProfile = profileTabularText(sourceName, content);
          if (fallbackProfile) {
            return {
              source: sourceName,
              format: "tabular",
              rowCount: fallbackProfile.rowCount,
              columns: fallbackProfile.columns.map((c) => c.name),
              profile: fallbackProfile.columns,
              sampleRows: fallbackProfile.sampleRows.slice(0, topN ?? 5),
            };
          }
          return { error: "Tidak ada baris data valid yang dapat diparsing." };
        }

        if (filterColumn && filterValue) {
          const fNeedle = filterValue.toLowerCase();
          rows = rows.filter((r) => String(r[filterColumn] ?? "").toLowerCase().includes(fNeedle));
          if (rows.length === 0) {
            return { source: sourceName, rowCount: 0, note: `Tidak ada baris dengan ${filterColumn} mengandung '${filterValue}'.` };
          }
        }

        const columns = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
        if (sortBy && columns.includes(sortBy)) {
          rows = [...rows].sort((a, b) => {
            const av = typeof a[sortBy] === "number" ? (a[sortBy] as number) : (parseLocalizedNumber(String(a[sortBy] ?? "")) ?? -Infinity);
            const bv = typeof b[sortBy] === "number" ? (b[sortBy] as number) : (parseLocalizedNumber(String(b[sortBy] ?? "")) ?? -Infinity);
            return bv - av;
          });
        }

        const numericStats: Record<
          string,
          { count: number; sum: number; avg: number; median: number; min: number; max: number }
        > = {};

        for (const col of columns) {
          const nums = rows
            .map((r) => {
              const v = r[col];
              if (typeof v === "number") return v;
              if (typeof v === "string") return parseLocalizedNumber(v) ?? NaN;
              return NaN;
            })
            .filter((n) => Number.isFinite(n));

          if (nums.length > 0 && nums.length >= rows.length * 0.5) {
            const sorted = [...nums].sort((a, b) => a - b);
            const sum = nums.reduce((a, b) => a + b, 0);
            const mid = Math.floor(sorted.length / 2);
            const median = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
            numericStats[col] = {
              count: nums.length,
              sum: Number(sum.toFixed(4)),
              avg: Number((sum / nums.length).toFixed(4)),
              median: Number(median.toFixed(4)),
              min: sorted[0]!,
              max: sorted[sorted.length - 1]!,
            };
          }
        }

        let groupedSummary: Array<Record<string, unknown>> | undefined;
        if (groupBy && columns.includes(groupBy)) {
          const numCols = Object.keys(numericStats).slice(0, 3);
          const groups = new Map<string, { count: number; sums: Record<string, number> }>();
          for (const r of rows) {
            const key = String(r[groupBy] ?? "(Kosong)").trim() || "(Kosong)";
            const entry = groups.get(key) ?? { count: 0, sums: {} };
            entry.count += 1;
            for (const nc of numCols) {
              const val = typeof r[nc] === "number" ? (r[nc] as number) : (parseLocalizedNumber(String(r[nc] ?? "")) ?? 0);
              entry.sums[nc] = (entry.sums[nc] ?? 0) + val;
            }
            groups.set(key, entry);
          }
          groupedSummary = Array.from(groups.entries())
            .sort((a, b) => b[1].count - a[1].count)
            .slice(0, topN ?? 12)
            .map(([group, data]) => ({
              [groupBy]: group,
              rowCount: data.count,
              ...Object.fromEntries(
                Object.entries(data.sums).map(([k, v]) => [`sum_${k}`, Number(v.toFixed(2))]),
              ),
            }));
        }

        return {
          source: sourceName,
          format,
          rowCount: rows.length,
          columns,
          numericStats,
          ...(groupedSummary ? { groupedSummary } : {}),
          sampleRows: rows.slice(0, topN ?? 5),
        };
      },
    }),

    inspect_workspace: tool({
      description:
        "Membaca struktur direktori atau isi baris file teks secara read-only di dalam folder project lokal.",
      inputSchema: z.object({
        action: z.enum(["list", "read"]).describe("'list' untuk daftar file, 'read' untuk membaca file."),
        targetPath: z
          .string()
          .default(".")
          .describe("Path relatif terhadap root project, mis. 'src/lib' atau 'README.md'."),
        startLine: z.number().int().min(1).optional().describe("Baris awal untuk 'read' (default 1)."),
        endLine: z.number().int().min(1).optional().describe("Baris akhir untuk 'read' (default startLine + 119)."),
      }),
      execute: async ({ action, targetPath, startLine, endLine }) => {
        if (context.allowWorkspaceTools === false) {
          return { error: "Tool inspeksi workspace hanya tersedia saat diakses dari komputer host (localhost)." };
        }
        const resolved = resolveSafeWorkspacePath(targetPath);
        if (!fs.existsSync(resolved)) {
          return { error: `Path tidak ditemukan: ${targetPath}` };
        }
        const stat = fs.statSync(resolved);
        if (action === "list") {
          if (!stat.isDirectory()) {
            return { error: `'${targetPath}' bukan direktori.` };
          }
          const entries = fs
            .readdirSync(/*turbopackIgnore: true*/ resolved, { withFileTypes: true })
            .filter((e) => !BLOCKED_SEGMENTS.has(e.name) && !e.name.startsWith(".env"))
            .slice(0, 60)
            .map((e) => ({
              name: e.name,
              type: e.isDirectory() ? "dir" : "file",
            }));
          return { path: targetPath, entries };
        }

        if (stat.isDirectory()) {
          return { error: `'${targetPath}' adalah direktori, gunakan action: 'list'.` };
        }
        if (stat.size > 512_000) {
          return { error: `File terlalu besar (${stat.size} bytes). Maksimum 512 KB.` };
        }
        const allLines = fs.readFileSync(resolved, "utf-8").split("\n");
        const from = Math.max(1, startLine ?? 1);
        const to = Math.min(allLines.length, Math.max(from, endLine ?? from + 119));
        const sliced = allLines
          .slice(from - 1, to)
          .map((line, idx) => `${from + idx}: ${line}`)
          .join("\n")
          .slice(0, 3200);
        return {
          path: targetPath,
          size: stat.size,
          totalLines: allLines.length,
          startLine: from,
          endLine: to,
          content: sliced,
          truncated: to < allLines.length,
        };
      },
    }),

    recall_memory: tool({
      description: "Mencari fakta atau preferensi tersimpan dari Memori Lokal SQLite pengguna.",
      inputSchema: z.object({
        query: z.string().optional().describe("Kata kunci pencarian memori (opsional)."),
        category: z.enum(["profil", "preferensi", "proyek", "fakta"]).optional(),
      }),
      execute: async ({ query, category }) => {
        const items = listMemories(context.ownerId).filter(
          (m) => m.enabled && (!category || m.category === category),
        );
        const cleanQuery = query?.trim() ?? "";
        if (!cleanQuery) {
          return { count: items.length, memories: items.slice(0, 12) };
        }
        const qStems = new Set(stemTokens(tokenizeText(cleanQuery)));
        const matched = items
          .map((m) => {
            const mStems = stemTokens(tokenizeText(m.content));
            const hits = mStems.filter((s) => qStems.has(s)).length;
            const substringMatch = m.content.toLowerCase().includes(cleanQuery.toLowerCase()) ? 2 : 0;
            return { m, score: hits + substringMatch };
          })
          .filter((x) => x.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 10)
          .map((x) => x.m);
        return { count: matched.length, memories: matched };
      },
    }),

    validate_code_block: tool({
      description: "Memvalidasi sintaks JSON, Chart.js, Mermaid, atau OpenUI Lang secara deterministik sebelum ditampilkan.",
      inputSchema: z.object({
        kind: z.enum(["json", "chartjs", "mermaid", "openui"]),
        source: z.string(),
      }),
      execute: async ({ kind, source }) => {
        const trimmed = source.trim();
        if (!trimmed) return { valid: false, errors: ["Kode kosong."] };
        if (kind === "json" || kind === "chartjs") {
          try {
            const parsed = JSON.parse(trimmed) as Record<string, unknown>;
            if (kind === "chartjs" && (!parsed.type || !parsed.data)) {
              return { valid: false, errors: ["Konfigurasi Chart.js wajib memiliki properti 'type' dan 'data'."] };
            }
            return { valid: true, errors: [] };
          } catch (err) {
            return { valid: false, errors: [err instanceof Error ? err.message : "JSON tidak valid"] };
          }
        }
        if (kind === "openui") {
          const res = validateOpenUISource(trimmed);
          return { valid: res.valid, repaired: res.repaired, errors: res.errors };
        }
        // Mermaid sanity check
        const hasHeader = /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|mindmap|timeline|gitGraph)\b/i.test(trimmed);
        return {
          valid: hasHeader,
          errors: hasHeader ? [] : ["Header diagram Mermaid tidak dikenali (mis. 'flowchart TD')."],
        };
      },
    }),

    get_local_datetime: tool({
      description: "Mendapatkan tanggal, jam, hari, dan zona waktu lokal komputer saat ini.",
      inputSchema: z.object({}),
      execute: async () => {
        const now = new Date();
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        return {
          iso: now.toISOString(),
          timezone: tz,
          formattedId: new Intl.DateTimeFormat("id-ID", {
            dateStyle: "full",
            timeStyle: "medium",
            timeZone: tz,
          }).format(now),
          unixMs: now.getTime(),
        };
      },
    }),

    run_local_js: tool({
      description:
        "Menjalankan potongan kode JavaScript murni di sandbox aman lokal (tanpa akses file/jaringan, batas 1.5 detik) untuk simulasi angka, statistik, parsing JSON/CSV, atau verifikasi algoritma.",
      inputSchema: z.object({
        code: z
          .string()
          .describe("Kode JavaScript yang dievaluasi. Gunakan console.log(...) atau ekspresi akhir untuk output."),
      }),
      execute: async ({ code }) => {
        return runSafeLocalJs(code);
      },
    }),

    save_memory: tool({
      description:
        "Menyimpan preferensi, fakta penting, profil, atau konteks proyek pengguna ke Memori Lokal SQLite agar diingat di semua percakapan berikutnya.",
      inputSchema: z.object({
        content: z.string().describe("Kalimat ringkas fakta/preferensi yang ingin diingat."),
        category: z
          .enum(["profil", "preferensi", "proyek", "fakta"])
          .optional()
          .describe("Kategori memori: profil, preferensi, proyek, atau fakta."),
      }),
      execute: async ({ content, category }) => {
        const saved = createMemory({
          ownerId: context.ownerId,
          content: content.slice(0, 500),
          category: (category ?? "fakta") as MemoryCategory,
          enabled: true,
        });
        return { ok: true, saved };
      },
    }),

    search_workspace: tool({
      description:
        "Mencari teks atau simbol kode (case-insensitive) di dalam file sumber workspace lokal (src/, scripts/, macos/) secara aman.",
      inputSchema: z.object({
        query: z.string().describe("Kata kunci atau nama fungsi yang dicari."),
        subDir: z.string().optional().describe("Subdirektori opsional, mis. 'src' atau 'macos'."),
      }),
      execute: async ({ query, subDir }) => {
        if (context.allowWorkspaceTools === false) {
          return { error: "Tool pencarian workspace hanya tersedia saat diakses dari komputer host (localhost)." };
        }
        const needle = query.trim().toLowerCase();
        if (!needle) return { matches: [] };
        const startDir = resolveSafeWorkspacePath(subDir || "src");
        if (!fs.existsSync(startDir)) return { error: `Direktori '${subDir || "src"}' tidak ditemukan.` };
        if (!fs.statSync(startDir).isDirectory()) {
          return { error: `Path '${subDir || "src"}' bukan direktori.` };
        }

        const SKIP_DIRS = new Set(["node_modules", ".next", ".git", ".data", "vendor", "tts_engine", "LiteRT Studio.app", "EduVis Chrome On-Device AI Studio.app"]);
        const ALLOWED_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".css", ".json", ".py", ".swift", ".md"]);
        const matches: Array<{ file: string; line: number; preview: string }> = [];

        const walk = (dir: string, depth: number) => {
          if (depth > 5 || matches.length >= 20) return;
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (matches.length >= 20) break;
            if (entry.isSymbolicLink()) continue;
            if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".env")) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              walk(full, depth + 1);
            } else if (ALLOWED_EXT.has(path.extname(entry.name).toLowerCase())) {
              try {
                const st = fs.statSync(full);
                if (st.size > 140_000) continue;
                const lines = fs.readFileSync(full, "utf-8").split("\n");
                for (let idx = 0; idx < lines.length; idx++) {
                  if (lines[idx]!.toLowerCase().includes(needle)) {
                    matches.push({
                      file: path.relative(WORKSPACE_ROOT, full),
                      line: idx + 1,
                      preview: lines[idx]!.trim().slice(0, 140),
                    });
                    if (matches.length >= 20) break;
                  }
                }
              } catch {
                // skip unreadable file
              }
            }
          }
        };

        walk(startDir, 0);
        return { query, count: matches.length, matches };
      },
    }),
  };

  // Dynamically bridge enabled local MCP server tools into Agent & Council toolset
  const mcpTools: ToolSet = {};
  try {
    const enabledServers = listMcpServers().filter((s) => s.enabled && s.tools.length > 0);
    for (const srv of enabledServers) {
      const serverSlug = srv.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 18) || "local";
      for (const mcpTool of srv.tools.slice(0, 12)) {
        const safeTool = mcpTool.name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32);
        const bridgedName = `mcp__${serverSlug}__${safeTool}`;
        if (Object.hasOwn(baseTools, bridgedName) || Object.hasOwn(mcpTools, bridgedName)) continue;
        mcpTools[bridgedName] = tool({
          description: `[MCP Lokal: ${srv.name}] ${mcpTool.description || mcpTool.name}`,
          inputSchema: z.record(z.string(), z.unknown()).default({}),
          execute: async (args) => {
            return callMcpTool(srv.url, mcpTool.name, args ?? {});
          },
        });
      }
    }
  } catch {
    // MCP bridge is best-effort; never block core local tools
  }

  return { ...baseTools, ...mcpTools };
}

export async function executeLocalTool(
  name: string,
  args: Record<string, unknown>,
  context: { threadId?: string | null; ownerId?: string; allowWorkspaceTools?: boolean },
): Promise<unknown> {
  const tools = createLocalTools(context);
  const execOpts = { toolCallId: `openui-${Date.now()}`, messages: [], context: {} };

  if (!Object.hasOwn(tools, name)) {
    throw new Error(`Tool lokal '${name}' tidak tersedia.`);
  }

  const selected = tools[name as keyof typeof tools] as unknown as {
    inputSchema: z.ZodTypeAny;
    execute: (input: never, opts: typeof execOpts) => Promise<unknown>;
  };

  const parsed = selected.inputSchema.safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(
      `Parameter tidak valid untuk '${name}': ${issue?.path.join(".") || "input"} ${issue?.message ?? ""}`.trim(),
    );
  }

  return selected.execute(parsed.data as never, execOpts);
}
