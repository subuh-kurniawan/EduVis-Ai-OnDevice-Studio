import zlib from "node:zlib";
import type { VectorSearchResult } from "./types";

export interface DocumentChunk {
  index: number;
  text: string;
  tokens: string[];
  stems?: string[];
  section?: string;
  kind?: "prose" | "table" | "code";
}

export interface RagHit {
  docId: string;
  docName: string;
  chunkIndex: number;
  score: number;
  snippet: string;
  section?: string;
}

const STOPWORDS = new Set([
  // Indonesian
  "yang", "dan", "di", "ke", "dari", "untuk", "dengan", "pada", "ini", "itu",
  "adalah", "ialah", "atau", "juga", "tidak", "bukan", "akan", "sudah", "telah",
  "sedang", "saya", "aku", "kamu", "anda", "beliau", "kami", "kita", "mereka",
  "ada", "bisa", "dapat", "mampu", "dalam", "sebagai", "oleh", "karena", "sebab",
  "jika", "bila", "kalau", "agar", "supaya", "saat", "ketika", "tentang", "mengenai",
  "antara", "hanya", "saja", "lebih", "sangat", "sekali", "semua", "setiap", "tiap",
  "apa", "siapa", "kapan", "dimana", "bagaimana", "mengapa", "kenapa", "berapa",
  "tolong", "coba", "mohon", "buatkan", "jelaskan", "seperti", "hal", "tersebut",
  // English
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "have", "has", "had", "not", "but", "what", "when", "where", "how", "why", "can",
  "could", "would", "should", "into", "about", "above", "below", "between",
  "each", "more", "most", "other", "some", "such", "than", "too", "very",
  "will", "just", "please", "explain", "show", "make", "using",
]);

/**
 * Lightweight deterministic Indonesian + English stemmer so inflected forms
 * (e.g. pembayaran <-> bayar, menjalankan <-> jalan, running <-> run) match cleanly.
 */
export function stemToken(token: string): string {
  let w = token.toLowerCase().trim();
  if (w.length < 4) return w;

  // Indonesian particles / possessive suffixes
  const idSuffixes = ["nya", "lah", "kah", "kan", "an", "i"];
  for (const suf of idSuffixes) {
    if (w.endsWith(suf) && w.length - suf.length >= 4) {
      w = w.slice(0, -suf.length);
      break;
    }
  }

  // Indonesian prefixes (ordered longest first)
  const idPrefixes = [
    "meng", "meny", "peng", "peny",
    "men", "mem", "pen", "pem",
    "ber", "per", "ter",
    "me", "di", "ke", "se",
  ];
  for (const pre of idPrefixes) {
    if (w.startsWith(pre) && w.length - pre.length >= 4) {
      let rest = w.slice(pre.length);
      if ((pre === "meny" || pre === "peny") && !rest.startsWith("s")) {
        rest = `s${rest}`;
      }
      w = rest;
      break;
    }
  }

  // Basic English inflection suffixes
  if (w.length > 5 && w.endsWith("ing")) {
    w = w.slice(0, -3);
  } else if (w.length > 4 && w.endsWith("ies")) {
    w = `${w.slice(0, -3)}y`;
  } else if (w.length > 4 && w.endsWith("ed")) {
    w = w.slice(0, -2);
  } else if (w.length > 4 && w.endsWith("es")) {
    w = w.slice(0, -2);
  } else if (w.length > 4 && w.endsWith("s") && !w.endsWith("ss")) {
    w = w.slice(0, -1);
  }

  return w;
}

export function tokenizeText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
}

export function stemTokens(tokens: string[]): string[] {
  return Array.from(new Set(tokens.map(stemToken).filter((t) => t.length >= 2)));
}

function splitSentenceAware(para: string, maxChars: number, overlap: number): string[] {
  const sentences = para.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length <= 1) {
    const out: string[] = [];
    let cursor = 0;
    while (cursor < para.length) {
      let end = Math.min(para.length, cursor + maxChars);
      if (end < para.length) {
        const spaceIdx = para.lastIndexOf(" ", end);
        if (spaceIdx > cursor + maxChars * 0.5) end = spaceIdx;
      }
      out.push(para.slice(cursor, end).trim());
      if (end >= para.length) break;
      cursor = Math.max(cursor + 1, end - overlap);
    }
    return out.filter(Boolean);
  }

  const parts: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if (s.length > maxChars) {
      if (cur.trim()) {
        parts.push(cur.trim());
        cur = "";
      }
      parts.push(...splitSentenceAware(s, maxChars, overlap));
      continue;
    }
    if (cur.length + s.length + 1 > maxChars && cur.trim()) {
      parts.push(cur.trim());
      const prevTail = cur.trim();
      const tailSlice = prevTail.slice(Math.max(0, prevTail.length - overlap));
      cur = `${tailSlice} ${s}`;
    } else {
      cur = cur ? `${cur} ${s}` : s;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function isTabularBlock(block: string): boolean {
  const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3) return false;
  const header = lines[0]!;
  const commas = (header.match(/,/g) ?? []).length;
  const semis = (header.match(/;/g) ?? []).length;
  const tabs = (header.match(/\t/g) ?? []).length;
  const pipes = (header.match(/\|/g) ?? []).length;
  return commas >= 2 || semis >= 2 || tabs >= 1 || pipes >= 2;
}

/**
 * Splits text into structure-aware overlapping chunks preserving page/sheet/slide/heading
 * context, table headers, fenced code blocks, and sentence boundaries.
 */
export function chunkText(content: string, maxChars = 900, overlap = 140): DocumentChunk[] {
  const normalized = content.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  // Re-split keeping fenced code blocks intact
  const blocks: string[] = [];
  const lines = normalized.split("\n");
  let currentPara: string[] = [];
  let inFence = false;

  const pushCurrent = () => {
    const joined = currentPara.join("\n").trim();
    if (joined) blocks.push(joined);
    currentPara = [];
  };

  for (const line of lines) {
    if (/^(`{3,}|~{3,})/.test(line.trim())) {
      if (!inFence) {
        pushCurrent();
        inFence = true;
        currentPara.push(line);
      } else {
        currentPara.push(line);
        pushCurrent();
        inFence = false;
      }
      continue;
    }
    if (inFence) {
      currentPara.push(line);
      continue;
    }
    if (!line.trim()) {
      pushCurrent();
    } else {
      currentPara.push(line);
    }
  }
  pushCurrent();

  const chunks: DocumentChunk[] = [];
  let buffer = "";
  let currentSection: string | undefined;

  const flush = (
    text: string,
    section: string | undefined,
    kind: DocumentChunk["kind"] = "prose",
  ) => {
    const clean = text.trim();
    if (!clean) return;
    const tokens = tokenizeText(clean);
    const stems = stemTokens(tokens);
    chunks.push({
      index: chunks.length,
      text: clean,
      tokens,
      stems,
      ...(section ? { section } : {}),
      kind,
    });
  };

  for (const block of blocks) {
    // Update tracked section header if block starts with structural marker
    const markerMatch = block.match(
      /^(?:\[(Halaman\s+\d+|Sheet:\s*[^\]]+|Slide\s+\d+)\]|#{1,6}\s+([^\n]+))/i,
    );
    if (markerMatch) {
      const markerLabel = (markerMatch[1] || markerMatch[2] || "").trim().slice(0, 80);
      if (markerLabel && markerLabel !== currentSection) {
        if (buffer.trim()) {
          flush(buffer, currentSection, "prose");
          buffer = "";
        }
        currentSection = markerLabel;
      }
    }

    const isCode = /^(`{3,}|~{3,})/.test(block);
    if (isCode && block.length <= maxChars * 1.45) {
      if (buffer.trim()) {
        flush(buffer, currentSection, "prose");
        buffer = "";
      }
      flush(block, currentSection, "code");
      continue;
    }

    if (isTabularBlock(block) && block.length > maxChars) {
      if (buffer.trim()) {
        flush(buffer, currentSection, "prose");
        buffer = "";
      }
      const rows = block.split("\n").map((l) => l.trim()).filter(Boolean);
      const headerLine = rows[0]!;
      const maybeSeparator = /^\|?[\s:-]+\|/.test(rows[1] ?? "") ? rows[1] : null;
      const startRow = maybeSeparator ? 2 : 1;
      const prefix = maybeSeparator ? `${headerLine}\n${maybeSeparator}` : headerLine;
      let tableBuf = prefix;
      for (let r = startRow; r < rows.length; r++) {
        const row = rows[r]!;
        if (tableBuf.length + row.length + 1 > maxChars && tableBuf !== prefix) {
          flush(tableBuf, currentSection, "table");
          tableBuf = `${prefix}\n${row}`;
        } else {
          tableBuf = `${tableBuf}\n${row}`;
        }
      }
      if (tableBuf.trim()) flush(tableBuf, currentSection, "table");
      continue;
    }

    if (block.length > maxChars) {
      if (buffer.trim()) {
        flush(buffer, currentSection, "prose");
        buffer = "";
      }
      for (const piece of splitSentenceAware(block, maxChars, overlap)) {
        flush(piece, currentSection, isCode ? "code" : "prose");
      }
      continue;
    }

    if (buffer.length + block.length + 2 > maxChars && buffer.trim()) {
      flush(buffer, currentSection, "prose");
      const tail = buffer.slice(Math.max(0, buffer.length - overlap));
      const cleanTail = tail.replace(/^\S*\s+/, "");
      buffer = cleanTail ? `${cleanTail}\n\n${block}` : block;
    } else {
      buffer = buffer ? `${buffer}\n\n${block}` : block;
    }
  }

  if (buffer.trim()) {
    flush(buffer, currentSection, "prose");
  }

  return chunks;
}

/**
 * Expands short or anaphoric follow-up user queries with keywords from the prior user turn
 * so multi-turn RAG lookups maintain topical grounding.
 */
export function expandContextualQuery(
  messages: Array<{ role: string; content: string }>,
): string {
  const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const cleanTokens = tokenizeText(lastUser);
  const needsContext =
    cleanTokens.length < 6 ||
    /\b(itu|tersebut|di atas|tadi|lanjut|lanjutkan|bandingkan|detailnya|contohnya|poin|bagaimana dengan)\b/i.test(
      lastUser,
    );
  if (!needsContext) return lastUser;

  const userMsgs = messages.filter((m) => m.role === "user");
  if (userMsgs.length < 2) return lastUser;
  const prevUser = userMsgs[userMsgs.length - 2]!.content;
  const prevTokens = tokenizeText(prevUser).slice(0, 8);
  if (prevTokens.length === 0) return lastUser;
  return `${lastUser} ${prevTokens.join(" ")}`.trim();
}

/**
 * Character 3-gram cosine similarity for typo-tolerant & cross-morphology hybrid RAG scoring.
 */
function buildCharTrigrams(text: string): Map<string, number> {
  const clean = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  const map = new Map<string, number>();
  if (clean.length < 3) return map;
  const maxLen = Math.min(clean.length, 1200);
  for (let i = 0; i <= maxLen - 3; i++) {
    const tri = clean.slice(i, i + 3);
    if (tri.trim().length < 2) continue;
    map.set(tri, (map.get(tri) ?? 0) + 1);
  }
  return map;
}

function trigramCosine(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, v] of a) {
    normA += v * v;
    const bv = b.get(k);
    if (bv) dot += v * bv;
  }
  for (const v of b.values()) normB += v * v;
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Hybrid exact + stemmed BM25 + character-trigram cosine local retrieval
 * with bigram/proximity signals, heading/filename boost, and per-document diversity capping.
 */
export function rankChunks(
  query: string,
  docs: Array<{ id: string; name: string; chunks: DocumentChunk[] }>,
  limit = 5,
): RagHit[] {
  const queryTokens = Array.from(new Set(tokenizeText(query)));
  const queryStems = stemTokens(queryTokens);
  if (queryTokens.length === 0) return [];

  const allChunks: Array<{
    docId: string;
    docName: string;
    chunk: DocumentChunk;
    stems: string[];
  }> = [];

  for (const doc of docs) {
    for (const chunk of doc.chunks) {
      const stems =
        Array.isArray(chunk.stems) && chunk.stems.length > 0
          ? chunk.stems
          : stemTokens(chunk.tokens);
      allChunks.push({ docId: doc.id, docName: doc.name, chunk, stems });
    }
  }
  if (allChunks.length === 0) return [];

  const avgLen =
    allChunks.reduce((sum, item) => sum + Math.max(1, item.chunk.tokens.length), 0) /
    allChunks.length;

  const dfExact = new Map<string, number>();
  for (const token of queryTokens) {
    let count = 0;
    for (const item of allChunks) {
      if (item.chunk.tokens.includes(token)) count++;
    }
    dfExact.set(token, count);
  }

  const dfStem = new Map<string, number>();
  for (const stem of queryStems) {
    let count = 0;
    for (const item of allChunks) {
      if (item.stems.includes(stem)) count++;
    }
    dfStem.set(stem, count);
  }

  const k1 = 1.4;
  const b = 0.75;
  const totalN = allChunks.length;
  const lowerQuery = query.toLowerCase().trim();
  const queryTrigrams = buildCharTrigrams(lowerQuery);
  const queryBigrams: string[] = [];
  for (let i = 0; i < queryStems.length - 1; i++) {
    queryBigrams.push(`${queryStems[i]} ${queryStems[i + 1]}`);
  }

  const scored: RagHit[] = [];

  for (const item of allChunks) {
    const tokens = item.chunk.tokens;
    const len = Math.max(1, tokens.length);
    const freq = new Map<string, number>();
    const stemFreq = new Map<string, number>();
    for (const t of tokens) {
      freq.set(t, (freq.get(t) ?? 0) + 1);
      const st = stemToken(t);
      stemFreq.set(st, (stemFreq.get(st) ?? 0) + 1);
    }

    let score = 0;
    let matchedStems = 0;

    for (const qt of queryTokens) {
      const tf = freq.get(qt) ?? 0;
      if (tf > 0) {
        const nDoc = dfExact.get(qt) ?? 0;
        const idf = Math.log(1 + (totalN - nDoc + 0.5) / (nDoc + 0.5));
        score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * len) / avgLen)));
        continue;
      }

      const qs = stemToken(qt);
      const sTf = stemFreq.get(qs) ?? 0;
      if (sTf > 0) {
        const sDoc = dfStem.get(qs) ?? 0;
        const sIdf = Math.log(1 + (totalN - sDoc + 0.5) / (sDoc + 0.5));
        score += 0.75 * sIdf * ((sTf * (k1 + 1)) / (sTf + k1 * (1 - b + (b * len) / avgLen)));
        continue;
      }

      // Bounded substring fallback using stemmed DF
      let partial = 0;
      for (const [t, c] of freq) {
        if ((qt.length >= 4 && t.startsWith(qt)) || (t.length >= 4 && qt.startsWith(t))) {
          partial += c * 0.4;
        }
      }
      if (partial > 0) {
        const sDoc = Math.max(1, dfStem.get(qs) ?? 0);
        const idf = Math.log(1 + (totalN - sDoc + 0.5) / (sDoc + 0.5));
        score += idf * ((partial * (k1 + 1)) / (partial + k1 * (1 - b + (b * len) / avgLen)));
      }
    }

    for (const qs of queryStems) {
      if ((stemFreq.get(qs) ?? 0) > 0) matchedStems++;
    }

    // Coverage ratio & bigram proximity bonus
    if (queryStems.length >= 2 && matchedStems >= 2) {
      score += (matchedStems / queryStems.length) * 0.9;
      if (queryBigrams.length > 0) {
        const chunkStemSeq = tokens.map(stemToken);
        for (let i = 0; i < chunkStemSeq.length - 1; i++) {
          if (queryBigrams.includes(`${chunkStemSeq[i]} ${chunkStemSeq[i + 1]}`)) {
            score += 0.85;
            break;
          }
        }
      }
    }

    // Exact phrase boost
    if (lowerQuery.length >= 4 && item.chunk.text.toLowerCase().includes(lowerQuery)) {
      score += 2.0;
    }

    // Filename / section heading boost
    const sectionLower = (item.chunk.section ?? "").toLowerCase();
    const docLower = item.docName.toLowerCase();
    if (queryTokens.some((t) => docLower.includes(t))) {
      score += 0.65;
    }
    if (sectionLower && queryTokens.some((t) => sectionLower.includes(t))) {
      score += 0.85;
    }

    // Character trigram cosine boost (typo-tolerant & cross-morphology semantic signal)
    if (queryTrigrams.size >= 3) {
      const cos = trigramCosine(queryTrigrams, buildCharTrigrams(item.chunk.text));
      if (cos >= 0.14) {
        score += cos * 2.2;
      }
    }

    if (score > 0.15) {
      scored.push({
        docId: item.docId,
        docName: item.docName,
        chunkIndex: item.chunk.index,
        score: Number(score.toFixed(3)),
        snippet: item.chunk.text,
        ...(item.chunk.section ? { section: item.chunk.section } : {}),
      });
    }
  }

  scored.sort((aHit, bHit) => bHit.score - aHit.score);

  // Enforce per-document diversity when multiple documents exist
  const uniqueDocCount = new Set(scored.map((h) => h.docId)).size;
  if (uniqueDocCount <= 1 || limit <= 1) {
    return scored.slice(0, limit);
  }

  const maxPerDoc = Math.max(2, Math.ceil(limit / 2));
  const perDocCount = new Map<string, number>();
  const diverse: RagHit[] = [];
  const overflow: RagHit[] = [];

  for (const hit of scored) {
    const count = perDocCount.get(hit.docId) ?? 0;
    if (count < maxPerDoc) {
      diverse.push(hit);
      perDocCount.set(hit.docId, count + 1);
      if (diverse.length >= limit) break;
    } else {
      overflow.push(hit);
    }
  }

  while (diverse.length < limit && overflow.length > 0) {
    diverse.push(overflow.shift()!);
  }

  return diverse;
}

function extractPdfOperators(textSource: string): string[] {
  const matches: string[] = [];
  const literalRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = literalRegex.exec(textSource)) !== null) {
    const decoded = match[1]!
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\\(/g, "(")
      .replace(/\\\)/g, ")")
      .replace(/\\\\/g, "\\");
    if (decoded.trim()) matches.push(decoded);
  }
  const arrayRegex = /\[([^\]]+)\]\s*TJ/g;
  while ((match = arrayRegex.exec(textSource)) !== null) {
    const inner = match[1]!;
    const partRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let p: RegExpExecArray | null;
    const parts: string[] = [];
    while ((p = partRegex.exec(inner)) !== null) {
      parts.push(
        p[1]!
          .replace(/\\\(/g, "(")
          .replace(/\\\)/g, ")")
          .replace(/\\\\/g, "\\"),
      );
    }
    const line = parts.join("").trim();
    if (line) matches.push(line);
  }
  return matches;
}

/**
 * Best-effort plain text extraction for uncompressed AND FlateDecode-compressed PDF
 * streams when users upload PDFs via server multipart without browser PDF.js.
 */
export function extractBasicPdfText(buffer: Buffer): string {
  const latin1 = buffer.toString("latin1");
  const matches = extractPdfOperators(latin1);

  // Decompress FlateDecode PDF streams if direct operators returned little/nothing
  if (matches.length < 5) {
    const streamRegex = /stream\r?\n([\s\S]*?)endstream/g;
    let sm: RegExpExecArray | null;
    while ((sm = streamRegex.exec(latin1)) !== null) {
      const rawLatin = sm[1] ?? "";
      if (!rawLatin || rawLatin.length > 2_000_000) continue;
      const rawBytes = Buffer.from(rawLatin, "latin1");
      try {
        const inflated = zlib.inflateSync(rawBytes).toString("latin1");
        matches.push(...extractPdfOperators(inflated));
      } catch {
        // Ignore non-zlib or encrypted stream
      }
      if (matches.length > 4000) break;
    }
  }

  return matches.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Merges lexical BM25 RAG hits with semantic/vector search results into a unified ranked list.
 */
export function mergeVectorRagHits(
  lexicalHits: RagHit[],
  vectorResults: VectorSearchResult[],
  limit = 6,
): RagHit[] {
  const merged = new Map<string, RagHit>();

  for (const hit of lexicalHits) {
    const key = `${hit.docId}:${hit.chunkIndex}`;
    merged.set(key, { ...hit });
  }

  for (const vr of vectorResults) {
    const key = `${vr.document.id}:${vr.chunk.chunkIndex}`;
    const vectorScore = Math.max(0, Math.min(1, vr.score)) * 10;
    const existing = merged.get(key);
    if (existing) {
      existing.score += vectorScore;
    } else {
      merged.set(key, {
        docId: vr.document.id,
        docName: vr.document.title,
        chunkIndex: vr.chunk.chunkIndex,
        score: vectorScore,
        snippet: vr.chunk.text.slice(0, 420),
      });
    }
  }

  return Array.from(merged.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
