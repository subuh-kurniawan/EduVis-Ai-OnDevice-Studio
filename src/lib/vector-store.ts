import type {
  VectorChunk,
  VectorDocument,
  VectorSearchOptions,
  VectorSearchResult,
} from "./types";

const IDB_NAME = "openui_offline_vector_store";
const IDB_VERSION = 1;
const STORE_DOCS = "vector_documents";
const STORE_CHUNKS = "vector_chunks";
const DEFAULT_VECTOR_DIM = 256;

/**
 * Deterministic L2-normalized local text embedding using token + character trigram
 * feature hashing. Runs 100% offline in both browser and Node.js without external models.
 */
export function computeLocalEmbedding(
  text: string,
  dimensions = DEFAULT_VECTOR_DIM,
): number[] {
  const vec = new Float32Array(dimensions);
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (!normalized) return Array.from(vec);

  const tokens = normalized
    .replace(/[^\p{L}\p{N}_-]+/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const hashInto = (gram: string, weight: number) => {
    let h1 = 2166136261;
    let h2 = 0x811c9dc5;
    for (let i = 0; i < gram.length; i++) {
      const code = gram.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 16777619);
      h2 ^= code * (i + 1);
      h2 = Math.imul(h2, 16777619);
    }
    const idx = Math.abs(h1) % dimensions;
    const sign = (h2 & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (const token of tokens) {
    hashInto(`t:${token}`, 1.5);
    if (token.length >= 3) {
      for (let i = 0; i <= token.length - 3; i++) {
        hashInto(`g:${token.slice(i, i + 3)}`, 0.5);
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < dimensions; i++) {
    normSq += vec[i]! * vec[i]!;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < dimensions; i++) {
      vec[i] = vec[i]! / norm;
    }
  }

  return Array.from(vec);
}

/**
 * Computes cosine similarity between two numeric vectors.
 */
export function cosineSimilarity(
  a: Float32Array | number[],
  b: Float32Array | number[],
): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Splits text into overlapping chunks suitable for vector indexing.
 */
export function chunkTextForVector(
  text: string,
  maxChars = 800,
  overlap = 120,
): Array<{ chunkIndex: number; text: string; embedding: number[] }> {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];

  const chunks: Array<{ chunkIndex: number; text: string; embedding: number[] }> = [];
  let cursor = 0;
  let chunkIndex = 0;

  while (cursor < clean.length) {
    let end = Math.min(clean.length, cursor + maxChars);
    if (end < clean.length) {
      const newlineIdx = clean.lastIndexOf("\n", end);
      const spaceIdx = clean.lastIndexOf(" ", end);
      const cut = Math.max(newlineIdx, spaceIdx);
      if (cut > cursor + maxChars * 0.5) {
        end = cut;
      }
    }
    const slice = clean.slice(cursor, end).trim();
    if (slice) {
      chunks.push({
        chunkIndex,
        text: slice,
        embedding: computeLocalEmbedding(slice),
      });
      chunkIndex += 1;
    }
    if (end >= clean.length) break;
    cursor = Math.max(cursor + 1, end - overlap);
  }

  return chunks;
}

/*─────────────────────────────────────────────────────────────────────────────
  IndexedDB Offline Vector Store (Browser)
─────────────────────────────────────────────────────────────────────────────*/
function ensureIndexedDB(): IDBFactory {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB tidak tersedia di lingkungan ini.");
  }
  return indexedDB;
}

export function openVectorDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const idb = ensureIndexedDB();
    const request = idb.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_DOCS)) {
        const docStore = db.createObjectStore(STORE_DOCS, { keyPath: "id" });
        docStore.createIndex("ownerId", "ownerId", { unique: false });
        docStore.createIndex("threadId", "threadId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
        const chunkStore = db.createObjectStore(STORE_CHUNKS, { keyPath: "id" });
        chunkStore.createIndex("documentId", "documentId", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Gagal membuka IndexedDB."));
  });
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request error."));
  });
}

export async function indexDocumentOffline(input: {
  id?: string;
  ownerId?: string;
  threadId?: string | null;
  title: string;
  content: string;
  mimeType?: string;
  embeddingModel?: string;
}): Promise<{ document: VectorDocument; chunks: VectorChunk[] }> {
  const db = await openVectorDB();
  const now = Date.now();
  const docId = input.id ?? `vdoc-${now}-${Math.random().toString(36).slice(2, 8)}`;
  const rawChunks = chunkTextForVector(input.content);

  const document: VectorDocument = {
    id: docId,
    ownerId: input.ownerId ?? "local",
    threadId: input.threadId ?? null,
    title: input.title,
    content: input.content,
    mimeType: input.mimeType ?? "text/plain",
    chunkCount: rawChunks.length,
    charCount: input.content.length,
    embeddingModel: input.embeddingModel ?? "local-hash-256",
    createdAt: now,
    updatedAt: now,
  };

  const chunks: VectorChunk[] = rawChunks.map((c) => ({
    id: `${docId}-c${c.chunkIndex}`,
    documentId: docId,
    chunkIndex: c.chunkIndex,
    text: c.text,
    embedding: c.embedding,
    tokenCount: c.text.split(/\s+/).length,
    createdAt: now,
  }));

  const tx = db.transaction([STORE_DOCS, STORE_CHUNKS], "readwrite");
  tx.objectStore(STORE_DOCS).put(document);
  const chunkStore = tx.objectStore(STORE_CHUNKS);
  for (const chunk of chunks) {
    chunkStore.put(chunk);
  }

  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Gagal menyimpan ke IndexedDB."));
  });
  db.close();

  return { document, chunks };
}

export async function listOfflineVectorDocuments(
  ownerId?: string,
  threadId?: string | null,
): Promise<VectorDocument[]> {
  const db = await openVectorDB();
  const tx = db.transaction(STORE_DOCS, "readonly");
  const all = await idbRequest(tx.objectStore(STORE_DOCS).getAll() as IDBRequest<VectorDocument[]>);
  db.close();

  return all
    .filter((doc) => {
      if (ownerId && doc.ownerId !== ownerId) return false;
      if (threadId !== undefined && doc.threadId !== threadId) return false;
      return true;
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function searchOfflineVectors(
  options: VectorSearchOptions & { queryEmbedding?: number[] },
): Promise<VectorSearchResult[]> {
  const queryEmbedding =
    options.queryEmbedding ?? computeLocalEmbedding(options.query ?? "");
  const topK = options.topK ?? 5;
  const minScore = options.minScore ?? 0.15;

  const docs = await listOfflineVectorDocuments(options.ownerId, options.threadId);
  if (docs.length === 0) return [];

  const docMap = new Map(docs.map((d) => [d.id, d]));
  const db = await openVectorDB();
  const tx = db.transaction(STORE_CHUNKS, "readonly");
  const allChunks = await idbRequest(
    tx.objectStore(STORE_CHUNKS).getAll() as IDBRequest<VectorChunk[]>,
  );
  db.close();

  const results: VectorSearchResult[] = [];
  for (const chunk of allChunks) {
    const doc = docMap.get(chunk.documentId);
    if (!doc) continue;
    const score = cosineSimilarity(queryEmbedding, chunk.embedding);
    if (score >= minScore) {
      results.push({ chunk, document: doc, score });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, topK);
}

export async function deleteOfflineVectorDocument(documentId: string): Promise<void> {
  const db = await openVectorDB();
  const tx = db.transaction([STORE_DOCS, STORE_CHUNKS], "readwrite");
  tx.objectStore(STORE_DOCS).delete(documentId);

  const chunkStore = tx.objectStore(STORE_CHUNKS);
  const index = chunkStore.index("documentId");
  const keys = await idbRequest(index.getAllKeys(documentId));
  for (const key of keys) {
    chunkStore.delete(key);
  }

  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Gagal menghapus dokumen vektor offline."));
  });
  db.close();
}

/**
 * Syncs a document + precomputed local embeddings to `/api/vector-rag` for server persistence.
 */
export async function syncVectorDocumentToServer(input: {
  ownerId?: string;
  threadId?: string | null;
  title: string;
  content: string;
  mimeType?: string;
  embeddingModel?: string;
}): Promise<VectorDocument> {
  const chunks = chunkTextForVector(input.content);
  const res = await fetch("/api/vector-rag", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ownerId: input.ownerId,
      threadId: input.threadId ?? null,
      title: input.title,
      content: input.content,
      mimeType: input.mimeType ?? "text/plain",
      embeddingModel: input.embeddingModel ?? "local-hash-256",
      chunks,
    }),
  });
  const data = (await res.json()) as { ok: boolean; document?: VectorDocument; error?: string };
  if (!res.ok || !data.ok || !data.document) {
    throw new Error(data.error ?? "Gagal menyinkronkan dokumen vektor ke server.");
  }
  return data.document;
}
