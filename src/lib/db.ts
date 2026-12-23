import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_THREAD_SETTINGS } from "./personas";
import { isAllowedLocalMcpUrl, type McpServerRecord, type McpToolSummary } from "./mcp-hub";
import {
  chunkText,
  rankChunks,
  stemTokens,
  tokenizeText,
  type DocumentChunk,
  type RagHit,
} from "./rag";
import type {
  AgentChainExecution,
  AgentChainIteration,
  AgentChainStep,
  AttachmentItem,
  BookmarkItem,
  ChatMode,
  ChromeModelStatus,
  ChromeOnDeviceModel,
  KnowledgeDocument,
  MemoryCategory,
  MemoryItem,
  MessageMetrics,
  MeshJob,
  MeshNode,
  MeshNodeStatus,
  MiniAppItem,
  PromptTemplate,
  StoredMessage,
  ThreadDetail,
  ThreadFolder,
  ThreadSessionSummary,
  ThreadSettings,
  ThreadSummary,
  ToolCallRecord,
  VectorChunk,
  VectorDocument,
  VectorSearchOptions,
  VectorSearchResult,
} from "./types";

const DATA_DIR = path.resolve(process.env.EDUVIS_DATA_DIR?.trim() || path.join(process.cwd(), ".data"));

function resolveDbPath(): string {
  const custom = process.env.EDUVIS_DB_PATH?.trim() || process.env.LITERT_DB_PATH?.trim();
  const dbPath = custom ? path.resolve(custom) : path.join(DATA_DIR, "eduvis.db");
  const legacyDbPath = path.join(path.dirname(dbPath), "litert-openui.db");
  if (!fs.existsSync(dbPath) && fs.existsSync(legacyDbPath)) {
    fs.renameSync(legacyDbPath, dbPath);
  }
  return dbPath;
}

declare global {
  var __eduvisDb: DatabaseSync | undefined;
  var __eduvisDbPath: string | undefined;
}

function getDb(): DatabaseSync {
  const dbPath = resolveDbPath();
  if (globalThis.__eduvisDb && globalThis.__eduvisDbPath === dbPath) {
    return globalThis.__eduvisDb;
  }
  if (globalThis.__eduvisDb && globalThis.__eduvisDbPath !== dbPath) {
    try {
      globalThis.__eduvisDb.close();
    } catch {
      // ignore
    }
    globalThis.__eduvisDb = undefined;
    documentChunksCache.clear();
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'genui',
      persona_id TEXT NOT NULL DEFAULT 'general',
      system_prompt TEXT NOT NULL DEFAULT '',
      temperature REAL NOT NULL DEFAULT 0.6,
      max_tokens INTEGER NOT NULL DEFAULT 4096,
      top_p REAL NOT NULL DEFAULT 0.9,
      use_local_rag INTEGER NOT NULL DEFAULT 1,
      use_local_tools INTEGER NOT NULL DEFAULT 1,
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      reasoning TEXT,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      tool_calls_json TEXT NOT NULL DEFAULT '[]',
      metrics_json TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_thread_created
      ON messages(thread_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '',
      thread_id TEXT,
      name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      content TEXT NOT NULL,
      chunks_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_documents_thread
      ON documents(thread_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'fakta',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS prompt_templates (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      shortcut TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Umum',
      mode TEXT,
      persona_id TEXT,
      template TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      thread_title TEXT NOT NULL,
      message_id TEXT NOT NULL,
      snippet TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mini_apps (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      source TEXT NOT NULL,
      state_json TEXT NOT NULL DEFAULT '{}',
      source_message_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mini_apps_owner_updated
      ON mini_apps(owner_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS thread_sessions (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      custom_label TEXT NOT NULL DEFAULT '',
      client_ip TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mcp_servers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      tools_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_workflows (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      default_topic TEXT NOT NULL DEFAULT '',
      steps_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS benchmark_runs (
      id TEXT PRIMARY KEY,
      model TEXT NOT NULL,
      suite TEXT NOT NULL DEFAULT 'standard',
      ttft_ms REAL,
      tokens_per_sec REAL NOT NULL DEFAULT 0,
      total_ms REAL NOT NULL DEFAULT 0,
      quality_score REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_personas (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      short_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      recommended_mode TEXT NOT NULL DEFAULT 'chat',
      temperature REAL NOT NULL DEFAULT 0.65,
      system_prompt TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_automations (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      prompt TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'chat',
      interval_minutes INTEGER NOT NULL DEFAULT 60,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_runs (
      id TEXT PRIMARY KEY,
      automation_id TEXT NOT NULL,
      automation_title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ok',
      output TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    /*─────────────────────────────────────────────────────────────────
      Chrome Built-in AI Model Manager (Fitur 1)
    ─────────────────────────────────────────────────────────────────*/
    CREATE TABLE IF NOT EXISTS chrome_models (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      version TEXT,
      size_bytes INTEGER,
      status TEXT NOT NULL DEFAULT 'not-installed',
      progress INTEGER DEFAULT 0,
      capabilities TEXT NOT NULL DEFAULT '[]',
      min_chrome_version INTEGER,
      enabled_flags TEXT NOT NULL DEFAULT '[]',
      last_checked_at INTEGER NOT NULL,
      error_message TEXT,
      auto_download INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    /*─────────────────────────────────────────────────────────────────
      Offline Vector RAG (Fitur 2)
    ─────────────────────────────────────────────────────────────────*/
    CREATE TABLE IF NOT EXISTS vector_documents (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '',
      thread_id TEXT,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      char_count INTEGER NOT NULL DEFAULT 0,
      embedding_model TEXT NOT NULL DEFAULT 'chrome-embedding',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_vector_docs_owner ON vector_documents(owner_id);
    CREATE INDEX IF NOT EXISTS idx_vector_docs_thread ON vector_documents(thread_id);

    CREATE TABLE IF NOT EXISTS vector_chunks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      text TEXT NOT NULL,
      embedding_json TEXT NOT NULL DEFAULT '[]',
      token_count INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (document_id) REFERENCES vector_documents(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_vector_chunks_doc ON vector_chunks(document_id);

    /*─────────────────────────────────────────────────────────────────
      Autonomous Agent Chain (Fitur 3)
    ─────────────────────────────────────────────────────────────────*/
    CREATE TABLE IF NOT EXISTS agent_chain_executions (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '',
      thread_id TEXT,
      topic TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      current_step TEXT NOT NULL DEFAULT 'planner',
      steps_completed TEXT NOT NULL DEFAULT '[]',
      max_iterations INTEGER NOT NULL DEFAULT 3,
      current_iteration INTEGER NOT NULL DEFAULT 0,
      input_prompt TEXT NOT NULL,
      plan_output TEXT,
      draft_output TEXT,
      review_output TEXT,
      final_output TEXT,
      errors TEXT NOT NULL DEFAULT '[]',
      started_at INTEGER NOT NULL,
      completed_at INTEGER,
      iterations TEXT NOT NULL DEFAULT '[]',
      FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_agent_exec_owner ON agent_chain_executions(owner_id);

    /*─────────────────────────────────────────────────────────────────
      LAN Peer-to-Peer AI Mesh (Fitur 5)
    ─────────────────────────────────────────────────────────────────*/
    CREATE TABLE IF NOT EXISTS mesh_nodes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      device_id TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      port INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'offline',
      capabilities TEXT NOT NULL DEFAULT '[]',
      models TEXT NOT NULL DEFAULT '[]',
      last_seen INTEGER NOT NULL,
      latency_ms INTEGER,
      is_host INTEGER NOT NULL DEFAULT 0,
      max_concurrent_jobs INTEGER NOT NULL DEFAULT 3,
      current_jobs INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mesh_nodes_status ON mesh_nodes(status);

    CREATE TABLE IF NOT EXISTS mesh_jobs (
      id TEXT PRIMARY KEY,
      requester_id TEXT NOT NULL,
      assignee_id TEXT,
      type TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      result TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      completed_at INTEGER,
      timeout_ms INTEGER NOT NULL DEFAULT 30000
    );
    CREATE INDEX IF NOT EXISTS idx_mesh_jobs_requester ON mesh_jobs(requester_id);
    CREATE INDEX IF NOT EXISTS idx_mesh_jobs_assignee ON mesh_jobs(assignee_id);
    CREATE INDEX IF NOT EXISTS idx_mesh_jobs_status ON mesh_jobs(status);
  `);

  // Migration-safe: ensure threads.folder and owner_id columns exist on older SQLite databases
  const ensureOwnerColumn = (tableName: string) => {
    const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as unknown as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "owner_id")) {
      db.exec(`ALTER TABLE ${tableName} ADD COLUMN owner_id TEXT NOT NULL DEFAULT ''`);
    }
    return cols;
  };
  const threadCols = ensureOwnerColumn("threads");
  if (!threadCols.some((c) => c.name === "folder")) {
    db.exec("ALTER TABLE threads ADD COLUMN folder TEXT NOT NULL DEFAULT 'umum'");
  }
  ensureOwnerColumn("documents");
  ensureOwnerColumn("memories");
  ensureOwnerColumn("prompt_templates");
  const promptTemplateCols = db.prepare("PRAGMA table_info(prompt_templates)").all() as unknown as Array<{ name: string }>;
  if (!promptTemplateCols.some((c) => c.name === "persona_id")) {
    db.exec("ALTER TABLE prompt_templates ADD COLUMN persona_id TEXT");
  }
  const sessionCols = db.prepare("PRAGMA table_info(thread_sessions)").all() as unknown as Array<{ name: string }>;
  if (!sessionCols.some((c) => c.name === "custom_label")) {
    db.exec("ALTER TABLE thread_sessions ADD COLUMN custom_label TEXT NOT NULL DEFAULT ''");
  }
  if (!sessionCols.some((c) => c.name === "client_ip")) {
    db.exec("ALTER TABLE thread_sessions ADD COLUMN client_ip TEXT NOT NULL DEFAULT ''");
  }

  // Seed starter prompt templates once when empty
  const promptCountRow = db.prepare("SELECT COUNT(*) AS cnt FROM prompt_templates").get() as
    | { cnt?: number }
    | undefined;
  if (!promptCountRow || Number(promptCountRow.cnt ?? 0) === 0) {
    const now = Date.now();
    const seeds: Array<{ title: string; shortcut: string; category: string; mode: ChatMode; template: string }> = [
      {
        title: "Ringkasan Eksekutif & Aksi",
        shortcut: "/eksekutif",
        category: "Strategi",
        mode: "genui",
        template:
          "Buat ringkasan eksekutif terstruktur untuk {{topik}} lengkap dengan poin keputusan utama, tabel prioritas dampak vs usaha, dan 3 langkah aksi terdekat.",
      },
      {
        title: "Audit & Refactor Kode",
        shortcut: "/audit",
        category: "Engineering",
        mode: "chat",
        template:
          "Lakukan audit mendalam pada kode/sistem berikut terkait {{topik}}: identifikasi bug kritis, bottleneck performa, celah keamanan, lalu tuliskan versi refactor terbaiknya.",
      },
      {
        title: "Arsitektur & Flowchart Sistem",
        shortcut: "/arsitektur",
        category: "Engineering",
        mode: "council",
        template:
          "Rancang arsitektur produksi untuk {{topik}} lengkap dengan diagram ```mermaid flowchart, perbandingan tech stack, estimasi skalabilitas, dan mitigasi risiko.",
      },
      {
        title: "Analisis Data & Grafik",
        shortcut: "/grafik",
        category: "Data",
        mode: "chat",
        template:
          "Analisis metrik dan tren untuk {{topik}}, sajikan insight utama dalam tabel perbandingan dan visualisasi ```chartjs interaktif.",
      },
    ];
    const insertSeed = db.prepare(`
      INSERT INTO prompt_templates (id, title, shortcut, category, mode, template, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (let i = 0; i < seeds.length; i++) {
      const s = seeds[i]!;
      insertSeed.run(crypto.randomUUID(), s.title, s.shortcut, s.category, s.mode, s.template, now + i, now + i);
    }
  }

  const gallerySeeds: Array<{ id: string; title: string; shortcut: string; category: string; mode: ChatMode; personaId?: string; template: string }> = [
    { id: "gallery-rp-hrd", title: "Simulasi Wawancara Kerja (HRD)", shortcut: "/wawancara", category: "Roleplay", mode: "chat", personaId: "roleplay", template: "Mulai roleplay wawancara kerja untuk posisi Senior Product Engineer. Kamu berperan sebagai pewawancara HRD/Tech Lead yang profesional namun kritis. Ajukan 1 pertanyaan per giliran, tunggu jawaban saya, lalu beri tanggapan realistis." },
    { id: "gallery-rp-nego", title: "Latihan Negosiasi Klien", shortcut: "/negosiasi", category: "Roleplay", mode: "chat", personaId: "roleplay", template: "Mulai roleplay negosiasi harga proyek software. Kamu berperan sebagai klien yang ingin diskon 30% dan deadline lebih cepat, sementara saya adalah konsultan yang mempertahankan kualitas dan nilai proyek. Mulai dialog pertama." },
    { id: "gallery-rp-english", title: "English Conversation Partner", shortcut: "/english-partner", category: "Roleplay", mode: "chat", personaId: "roleplay", template: "Let's roleplay a friendly coffee shop conversation in English to practice my speaking fluency. Stay in character, keep replies concise (2-3 sentences), and at the very end add a brief '(Feedback: ...)' note in Indonesian if I make a grammar mistake." },
    { id: "gallery-code-review", title: "Review Arsitektur & Keamanan Kode", shortcut: "/code-review", category: "Coding", mode: "agent", template: "Lakukan code review mendalam terhadap kode yang akan saya berikan: cari potensi bug, race condition, celah keamanan, dan berikan versi refactor yang lebih bersih serta mudah diuji." },
    { id: "gallery-biz-prd", title: "Susun PRD & Roadmap 90 Hari", shortcut: "/prd", category: "Bisnis", mode: "council", template: "Susun Product Requirements Document (PRD) ringkas lengkap dengan target pengguna, fitur MVP, metrik keberhasilan (KPI), mitigasi risiko, dan roadmap peluncuran 90 hari." },
    { id: "gallery-edu-genui", title: "Materi + Kuis Interaktif (GenUI)", shortcut: "/kuis-genui", category: "Edukasi", mode: "genui", template: "Jelaskan konsep inti dari topik yang saya berikan menggunakan analogi sederhana, lalu bangun antarmuka OpenUI interaktif berisi kartu ringkasan dan 4 soal kuis pilihan ganda." },
  ];
  const insertGallery = db.prepare(`
    INSERT OR IGNORE INTO prompt_templates
      (id, owner_id, title, shortcut, category, mode, persona_id, template, created_at, updated_at)
    VALUES (?, '', ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const seedNow = Date.now();
  for (let i = 0; i < gallerySeeds.length; i++) {
    const s = gallerySeeds[i]!;
    insertGallery.run(s.id, s.title, s.shortcut, s.category, s.mode, s.personaId ?? null, s.template, seedNow + i, seedNow + i);
  }

  globalThis.__eduvisDb = db;
  globalThis.__eduvisDbPath = dbPath;
  return db;
}

interface ThreadRow {
  id: string;
  owner_id?: string;
  title: string;
  model: string;
  mode: string;
  persona_id: string;
  system_prompt: string;
  temperature: number;
  max_tokens: number;
  top_p: number;
  use_local_rag: number;
  use_local_tools: number;
  pinned: number;
  folder?: string;
  created_at: number;
  updated_at: number;
  message_count?: number;
  last_preview?: string | null;
}

interface MessageRow {
  id: string;
  thread_id: string;
  role: string;
  content: string;
  reasoning: string | null;
  attachments_json: string;
  tool_calls_json: string;
  metrics_json: string | null;
  created_at: number;
}

interface DocumentRow {
  id: string;
  thread_id: string | null;
  name: string;
  mime_type: string;
  size: number;
  content: string;
  chunks_json: string;
  created_at: number;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeMode(mode: string): ChatMode {
  if (mode === "chat" || mode === "agent" || mode === "genui" || mode === "council") return mode;
  return "genui";
}

function normalizeFolder(folder: string | undefined): ThreadFolder {
  if (folder === "kerja" || folder === "riset" || folder === "coding" || folder === "kreatif") {
    return folder;
  }
  return "umum";
}

function mapThreadSummary(row: ThreadRow): ThreadSummary {
  return {
    id: row.id,
    ownerId: row.owner_id ?? "",
    title: row.title,
    model: row.model,
    mode: normalizeMode(row.mode),
    personaId: row.persona_id,
    systemPrompt: row.system_prompt,
    temperature: row.temperature,
    maxTokens: row.max_tokens,
    topP: row.top_p,
    useLocalRag: Boolean(row.use_local_rag),
    useLocalTools: Boolean(row.use_local_tools),
    pinned: Boolean(row.pinned),
    folder: normalizeFolder(row.folder),
    messageCount: Number(row.message_count ?? 0),
    lastMessagePreview: (row.last_preview ?? "").slice(0, 140),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessage(row: MessageRow): StoredMessage {
  return {
    id: row.id,
    threadId: row.thread_id,
    role: row.role === "assistant" ? "assistant" : "user",
    content: row.content,
    reasoning: row.reasoning ?? undefined,
    attachments: safeJsonParse<AttachmentItem[]>(row.attachments_json, []),
    toolCalls: safeJsonParse<ToolCallRecord[]>(row.tool_calls_json, []),
    metrics: safeJsonParse<MessageMetrics | undefined>(row.metrics_json, undefined),
    createdAt: row.created_at,
  };
}

function mapDocument(row: DocumentRow): KnowledgeDocument {
  const chunks = safeJsonParse<DocumentChunk[]>(row.chunks_json, []);
  return {
    id: row.id,
    threadId: row.thread_id,
    name: row.name,
    mimeType: row.mime_type,
    size: row.size,
    chunkCount: chunks.length,
    charCount: row.content.length,
    preview: row.content.slice(0, 220).replace(/\s+/g, " ").trim(),
    createdAt: row.created_at,
  };
}

export function listThreads(search?: string, ownerId?: string): ThreadSummary[] {
  const db = getDb();
  const q = search?.trim().toLowerCase();
  const ownerWhere = ownerId ? "t.owner_id = ?" : "";
  if (q) {
    const like = `%${q}%`;
    const stmt = db.prepare(`
      SELECT
        t.*,
        (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS message_count,
        (SELECT m.content FROM messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC LIMIT 1) AS last_preview
      FROM threads t
      WHERE (${ownerWhere || "1 = 1"})
        AND (
          LOWER(t.title) LIKE ?
          OR EXISTS (
          SELECT 1 FROM messages m
          WHERE m.thread_id = t.id AND LOWER(m.content) LIKE ?
        )
        )
      ORDER BY t.pinned DESC, t.updated_at DESC
      LIMIT 100
    `);
    const rows = (ownerId ? stmt.all(ownerId, like, like) : stmt.all(like, like)) as unknown as ThreadRow[];
    return rows.map(mapThreadSummary);
  }

  const stmt = db.prepare(`
    SELECT
      t.*,
      (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS message_count,
      (SELECT m.content FROM messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC LIMIT 1) AS last_preview
    FROM threads t
    ${ownerId ? "WHERE t.owner_id = ?" : ""}
    ORDER BY t.pinned DESC, t.updated_at DESC
    LIMIT 100
  `);
  const rows = (ownerId ? stmt.all(ownerId) : stmt.all()) as unknown as ThreadRow[];
  return rows.map(mapThreadSummary);
}

export function registerThreadSession(id: string, label: string, clientIp = ""): void {
  const db = getDb();
  const now = Date.now();
  db.prepare(`
    INSERT INTO thread_sessions (id, label, custom_label, client_ip, created_at, last_seen_at)
    VALUES (?, ?, '', ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      label = excluded.label,
      client_ip = CASE WHEN excluded.client_ip != '' THEN excluded.client_ip ELSE thread_sessions.client_ip END,
      last_seen_at = excluded.last_seen_at
  `).run(id, label, clientIp, now, now);
}

export function renameThreadSession(id: string, customLabel: string): boolean {
  const db = getDb();
  const clean = customLabel.trim().slice(0, 60);
  const res = db
    .prepare("UPDATE thread_sessions SET custom_label = ? WHERE id = ?")
    .run(clean, id);
  return Number(res.changes) > 0;
}

export function listThreadSessions(currentSessionId?: string): ThreadSessionSummary[] {
  const db = getDb();
  db.prepare(`
    INSERT OR IGNORE INTO thread_sessions (id, label, created_at, last_seen_at)
    SELECT owner_id, 'Sesi terdahulu', MIN(created_at), MAX(updated_at)
    FROM threads
    WHERE owner_id != ''
    GROUP BY owner_id
  `).run();
  db.prepare(`
    INSERT OR IGNORE INTO thread_sessions (id, label, created_at, last_seen_at)
    SELECT owner_id, 'Sesi terdahulu', MIN(created_at), MAX(created_at)
    FROM documents
    WHERE owner_id != ''
    GROUP BY owner_id
  `).run();
  db.prepare(`
    INSERT OR IGNORE INTO thread_sessions (id, label, created_at, last_seen_at)
    SELECT owner_id, 'Sesi terdahulu', MIN(created_at), MAX(updated_at)
    FROM memories
    WHERE owner_id != ''
    GROUP BY owner_id
  `).run();
  const rows = db.prepare(`
    SELECT
      s.id,
      s.label,
      s.custom_label,
      s.client_ip,
      COUNT(t.id) AS thread_count,
      COALESCE(SUM((
        SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id
      )), 0) AS message_count,
      (SELECT COUNT(*) FROM documents d WHERE d.owner_id = s.id) AS document_count,
      (SELECT COUNT(*) FROM memories mem WHERE mem.owner_id = s.id) AS memory_count,
      s.last_seen_at,
      MAX(t.updated_at) AS last_activity_at
    FROM thread_sessions s
    LEFT JOIN threads t ON t.owner_id = s.id
    GROUP BY s.id
    ORDER BY (CASE WHEN s.id = ? THEN 1 ELSE 0 END) DESC, s.last_seen_at DESC
  `).all(currentSessionId ?? "") as unknown as Array<{
    id: string;
    label: string;
    custom_label?: string;
    client_ip?: string;
    thread_count: number;
    message_count: number;
    document_count: number;
    memory_count: number;
    last_seen_at: number;
    last_activity_at: number | null;
  }>;
  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    customLabel: row.custom_label?.trim() || undefined,
    clientIp: row.client_ip?.trim() || undefined,
    threadCount: Number(row.thread_count),
    messageCount: Number(row.message_count),
    documentCount: Number(row.document_count),
    memoryCount: Number(row.memory_count),
    lastSeenAt: Number(row.last_seen_at),
    lastActivityAt: row.last_activity_at === null ? null : Number(row.last_activity_at),
    isCurrent: Boolean(currentSessionId && row.id === currentSessionId),
  }));
}

export function deleteThreadSession(id: string): number {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`
      DELETE FROM bookmarks
      WHERE thread_id IN (SELECT id FROM threads WHERE owner_id = ?)
    `).run(id);
    const result = db.prepare("DELETE FROM threads WHERE owner_id = ?").run(id);
    db.prepare("DELETE FROM documents WHERE owner_id = ?").run(id);
    db.prepare("DELETE FROM memories WHERE owner_id = ?").run(id);
    db.prepare("DELETE FROM prompt_templates WHERE owner_id = ?").run(id);
    db.prepare("DELETE FROM mini_apps WHERE owner_id = ?").run(id);
    db.prepare("DELETE FROM custom_workflows WHERE owner_id = ?").run(id);
    db.prepare("DELETE FROM custom_personas WHERE owner_id = ?").run(id);
    db.prepare(`
      DELETE FROM automation_runs
      WHERE automation_id IN (SELECT id FROM local_automations WHERE owner_id = ?)
    `).run(id);
    db.prepare("DELETE FROM local_automations WHERE owner_id = ?").run(id);
    db.prepare("DELETE FROM thread_sessions WHERE id = ?").run(id);
    db.exec("COMMIT");
    invalidateDocumentCache(id);
    return Number(result.changes);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function claimLegacyThreads(ownerId: string): number {
  const db = getDb();
  const result = db.prepare("UPDATE threads SET owner_id = ? WHERE owner_id = ''").run(ownerId);
  db.prepare("UPDATE documents SET owner_id = ? WHERE owner_id = ''").run(ownerId);
  db.prepare("UPDATE memories SET owner_id = ? WHERE owner_id = ''").run(ownerId);
  documentChunksCache.clear();
  return Number(result.changes);
}

export function createThread(input?: Partial<ThreadSettings> & { title?: string; ownerId?: string }): ThreadDetail {
  const db = getDb();
  const now = Date.now();
  const id = crypto.randomUUID();
  const merged: ThreadSettings = {
    model: input?.model ?? DEFAULT_THREAD_SETTINGS.model,
    mode: input?.mode ?? DEFAULT_THREAD_SETTINGS.mode,
    personaId: input?.personaId ?? DEFAULT_THREAD_SETTINGS.personaId,
    systemPrompt: input?.systemPrompt ?? DEFAULT_THREAD_SETTINGS.systemPrompt,
    temperature: input?.temperature ?? DEFAULT_THREAD_SETTINGS.temperature,
    maxTokens: input?.maxTokens ?? DEFAULT_THREAD_SETTINGS.maxTokens,
    topP: input?.topP ?? DEFAULT_THREAD_SETTINGS.topP,
    useLocalRag: input?.useLocalRag ?? DEFAULT_THREAD_SETTINGS.useLocalRag,
    useLocalTools: input?.useLocalTools ?? DEFAULT_THREAD_SETTINGS.useLocalTools,
  };
  const title = input?.title?.trim() || "Percakapan Baru";

  db.prepare(`
    INSERT INTO threads (
      id, owner_id, title, model, mode, persona_id, system_prompt,
      temperature, max_tokens, top_p, use_local_rag, use_local_tools,
      pinned, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    input?.ownerId ?? "",
    title,
    merged.model,
    merged.mode,
    merged.personaId,
    merged.systemPrompt,
    merged.temperature,
    merged.maxTokens,
    merged.topP,
    merged.useLocalRag ? 1 : 0,
    merged.useLocalTools ? 1 : 0,
    now,
    now,
  );

  return {
    id,
    ownerId: input?.ownerId ?? "",
    title,
    ...merged,
    pinned: false,
    messageCount: 0,
    lastMessagePreview: "",
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

export function getThreadDetail(id: string, ownerId?: string): ThreadDetail | null {
  const db = getDb();
  const row = db
    .prepare(
      `
      SELECT
        t.*,
        (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS message_count,
        (SELECT m.content FROM messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC LIMIT 1) AS last_preview
      FROM threads t
      WHERE t.id = ? ${ownerId ? "AND t.owner_id = ?" : ""}
    `,
    )
    .get(...(ownerId ? [id, ownerId] : [id])) as unknown as ThreadRow | undefined;

  if (!row) return null;

  const messageRows = db
    .prepare("SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at ASC")
    .all(id) as unknown as MessageRow[];

  return {
    ...mapThreadSummary(row),
    messages: messageRows.map(mapMessage),
  };
}

export function updateThread(
  id: string,
  patch: Partial<ThreadSettings> & { title?: string; pinned?: boolean; folder?: ThreadFolder },
  ownerId?: string,
): ThreadSummary | null {
  const db = getDb();
  const existing = getThreadDetail(id, ownerId);
  if (!existing) return null;

  const next = {
    title: patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
    model: patch.model !== undefined ? patch.model : existing.model,
    mode: patch.mode !== undefined ? patch.mode : existing.mode,
    personaId: patch.personaId !== undefined ? patch.personaId : existing.personaId,
    systemPrompt: patch.systemPrompt !== undefined ? patch.systemPrompt : existing.systemPrompt,
    temperature: patch.temperature !== undefined ? patch.temperature : existing.temperature,
    maxTokens: patch.maxTokens !== undefined ? patch.maxTokens : existing.maxTokens,
    topP: patch.topP !== undefined ? patch.topP : existing.topP,
    useLocalRag: patch.useLocalRag !== undefined ? patch.useLocalRag : existing.useLocalRag,
    useLocalTools: patch.useLocalTools !== undefined ? patch.useLocalTools : existing.useLocalTools,
    pinned: patch.pinned !== undefined ? patch.pinned : existing.pinned,
    folder: patch.folder !== undefined ? normalizeFolder(patch.folder) : normalizeFolder(existing.folder),
  };

  const now = Date.now();
  db.prepare(`
    UPDATE threads SET
      title = ?,
      model = ?,
      mode = ?,
      persona_id = ?,
      system_prompt = ?,
      temperature = ?,
      max_tokens = ?,
      top_p = ?,
      use_local_rag = ?,
      use_local_tools = ?,
      pinned = ?,
      folder = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    next.title,
    next.model,
    next.mode,
    next.personaId,
    next.systemPrompt,
    next.temperature,
    next.maxTokens,
    next.topP,
    next.useLocalRag ? 1 : 0,
    next.useLocalTools ? 1 : 0,
    next.pinned ? 1 : 0,
    next.folder,
    now,
    id,
  );

  const updated = getThreadDetail(id);
  if (!updated) return null;
  const { messages: _unused, ...summary } = updated;
  void _unused;
  return summary;
}

export function deleteThread(id: string, ownerId?: string): boolean {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const res = ownerId
      ? db.prepare("DELETE FROM threads WHERE id = ? AND owner_id = ?").run(id, ownerId)
      : db.prepare("DELETE FROM threads WHERE id = ?").run(id);
    if (Number(res.changes) > 0) {
      db.prepare("DELETE FROM bookmarks WHERE thread_id = ?").run(id);
    }
    db.exec("COMMIT");
    if (Number(res.changes) > 0) {
      if (ownerId) invalidateDocumentCache(ownerId);
      else documentChunksCache.clear();
    }
    return Number(res.changes) > 0;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function deleteThreadsForOwner(ownerId: string): number {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`
      DELETE FROM bookmarks
      WHERE thread_id IN (SELECT id FROM threads WHERE owner_id = ?)
    `).run(ownerId);
    const res = db.prepare("DELETE FROM threads WHERE owner_id = ?").run(ownerId);
    db.prepare("DELETE FROM documents WHERE owner_id = ?").run(ownerId);
    db.prepare("DELETE FROM memories WHERE owner_id = ?").run(ownerId);
    db.prepare("DELETE FROM prompt_templates WHERE owner_id = ?").run(ownerId);
    db.prepare("DELETE FROM mini_apps WHERE owner_id = ?").run(ownerId);
    db.prepare("DELETE FROM custom_workflows WHERE owner_id = ?").run(ownerId);
    db.prepare("DELETE FROM custom_personas WHERE owner_id = ?").run(ownerId);
    db.prepare(`
      DELETE FROM automation_runs
      WHERE automation_id IN (SELECT id FROM local_automations WHERE owner_id = ?)
    `).run(ownerId);
    db.prepare("DELETE FROM local_automations WHERE owner_id = ?").run(ownerId);
    db.exec("COMMIT");
    invalidateDocumentCache(ownerId);
    return Number(res.changes);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function deleteAllThreads(): number {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM bookmarks").run();
    const res = db.prepare("DELETE FROM threads").run();
    db.prepare("DELETE FROM documents").run();
    db.prepare("DELETE FROM memories").run();
    db.prepare("DELETE FROM prompt_templates WHERE owner_id != ''").run();
    db.prepare("DELETE FROM mini_apps").run();
    db.prepare("DELETE FROM custom_workflows").run();
    db.prepare("DELETE FROM custom_personas").run();
    db.prepare("DELETE FROM automation_runs").run();
    db.prepare("DELETE FROM local_automations").run();
    db.prepare("DELETE FROM thread_sessions").run();
    db.exec("COMMIT");
    documentChunksCache.clear();
    return Number(res.changes);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function appendMessage(input: {
  id?: string;
  threadId: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  attachments?: AttachmentItem[];
  toolCalls?: ToolCallRecord[];
  metrics?: MessageMetrics;
}): StoredMessage {
  const db = getDb();
  const id = input.id || crypto.randomUUID();
  const now = Date.now();

  db.prepare(`
    INSERT INTO messages (
      id, thread_id, role, content, reasoning,
      attachments_json, tool_calls_json, metrics_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.threadId,
    input.role,
    input.content,
    input.reasoning ?? null,
    JSON.stringify(input.attachments ?? []),
    JSON.stringify(input.toolCalls ?? []),
    input.metrics ? JSON.stringify(input.metrics) : null,
    now,
  );

  // Auto-generate thread title from first user message if still default
  if (input.role === "user") {
    const thread = db
      .prepare("SELECT title FROM threads WHERE id = ?")
      .get(input.threadId) as unknown as { title: string } | undefined;
    if (thread && (thread.title === "Percakapan Baru" || !thread.title.trim())) {
      const cleanTitle = input.content
        .replace(/\s+/g, " ")
        .replace(/^#+\s*/, "")
        .trim()
        .slice(0, 56);
      if (cleanTitle) {
        db.prepare("UPDATE threads SET title = ?, updated_at = ? WHERE id = ?").run(
          cleanTitle,
          now,
          input.threadId,
        );
      } else {
        db.prepare("UPDATE threads SET updated_at = ? WHERE id = ?").run(now, input.threadId);
      }
    } else {
      db.prepare("UPDATE threads SET updated_at = ? WHERE id = ?").run(now, input.threadId);
    }
  } else {
    db.prepare("UPDATE threads SET updated_at = ? WHERE id = ?").run(now, input.threadId);
  }

  return {
    id,
    threadId: input.threadId,
    role: input.role,
    content: input.content,
    reasoning: input.reasoning,
    attachments: input.attachments ?? [],
    toolCalls: input.toolCalls ?? [],
    metrics: input.metrics,
    createdAt: now,
  };
}

export function deleteMessagesFrom(threadId: string, fromMessageId: string): number {
  const db = getDb();
  const target = db
    .prepare("SELECT rowid, created_at FROM messages WHERE id = ? AND thread_id = ?")
    .get(fromMessageId, threadId) as unknown as { rowid: number; created_at: number } | undefined;
  if (!target) return 0;

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`
      DELETE FROM bookmarks
      WHERE thread_id = ? AND message_id IN (
        SELECT id FROM messages
        WHERE thread_id = ? AND (created_at > ? OR (created_at = ? AND rowid >= ?))
      )
    `).run(threadId, threadId, target.created_at, target.created_at, target.rowid);
    const res = db
      .prepare(
        "DELETE FROM messages WHERE thread_id = ? AND (created_at > ? OR (created_at = ? AND rowid >= ?))",
      )
      .run(threadId, target.created_at, target.created_at, target.rowid);
    db.prepare("UPDATE threads SET updated_at = ? WHERE id = ?").run(Date.now(), threadId);
    db.exec("COMMIT");
    return Number(res.changes);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function listDocuments(threadId?: string | null, ownerId?: string): KnowledgeDocument[] {
  const db = getDb();
  let rows: DocumentRow[];
  if (ownerId) {
    if (threadId) {
      rows = db
        .prepare(
          "SELECT * FROM documents WHERE owner_id = ? AND (thread_id IS NULL OR thread_id = ?) ORDER BY created_at DESC LIMIT 100",
        )
        .all(ownerId, threadId) as unknown as DocumentRow[];
    } else {
      rows = db
        .prepare("SELECT * FROM documents WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100")
        .all(ownerId) as unknown as DocumentRow[];
    }
  } else if (threadId) {
    rows = db
      .prepare(
        "SELECT * FROM documents WHERE thread_id IS NULL OR thread_id = ? ORDER BY created_at DESC LIMIT 100",
      )
      .all(threadId) as unknown as DocumentRow[];
  } else {
    rows = db
      .prepare("SELECT * FROM documents ORDER BY created_at DESC LIMIT 100")
      .all() as unknown as DocumentRow[];
  }
  return rows.map(mapDocument);
}

interface CachedOwnerDoc {
  id: string;
  threadId: string | null;
  name: string;
  chunks: DocumentChunk[];
}

const documentChunksCache = new Map<string, CachedOwnerDoc[]>();

function invalidateDocumentCache(ownerId?: string): void {
  if (ownerId) {
    documentChunksCache.delete(ownerId);
  }
  documentChunksCache.delete("__all__");
}

export function createDocument(input: {
  ownerId?: string;
  threadId?: string | null;
  name: string;
  mimeType: string;
  size: number;
  content: string;
}): KnowledgeDocument {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = Date.now();
  const chunks = chunkText(input.content);

  db.prepare(`
    INSERT INTO documents (id, owner_id, thread_id, name, mime_type, size, content, chunks_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.ownerId ?? "",
    input.threadId ?? null,
    input.name,
    input.mimeType,
    input.size,
    input.content,
    JSON.stringify(chunks),
    now,
  );
  invalidateDocumentCache(input.ownerId);

  return {
    id,
    threadId: input.threadId ?? null,
    name: input.name,
    mimeType: input.mimeType,
    size: input.size,
    chunkCount: chunks.length,
    charCount: input.content.length,
    preview: input.content.slice(0, 220).replace(/\s+/g, " ").trim(),
    createdAt: now,
  };
}

export function getDocumentContent(
  id: string,
  ownerId?: string,
): { id: string; name: string; content: string; mimeType: string } | null {
  const db = getDb();
  const row = (ownerId
    ? db
        .prepare("SELECT id, name, content, mime_type FROM documents WHERE id = ? AND owner_id = ?")
        .get(id, ownerId)
    : db
        .prepare("SELECT id, name, content, mime_type FROM documents WHERE id = ?")
        .get(id)) as unknown as { id: string; name: string; content: string; mime_type: string } | undefined;
  if (!row) return null;
  return { id: row.id, name: row.name, content: row.content, mimeType: row.mime_type };
}

export function deleteDocument(id: string, ownerId?: string): boolean {
  const db = getDb();
  const res = ownerId
    ? db.prepare("DELETE FROM documents WHERE id = ? AND owner_id = ?").run(id, ownerId)
    : db.prepare("DELETE FROM documents WHERE id = ?").run(id);
  if (Number(res.changes) > 0) {
    if (ownerId) invalidateDocumentCache(ownerId);
    else documentChunksCache.clear();
    return true;
  }
  return false;
}

function getCachedDocsForOwner(ownerId?: string): CachedOwnerDoc[] {
  const cacheKey = ownerId || "__all__";
  const cached = documentChunksCache.get(cacheKey);
  if (cached) return cached;

  const db = getDb();
  const rows = (ownerId
    ? db
        .prepare("SELECT id, thread_id, name, chunks_json FROM documents WHERE owner_id = ?")
        .all(ownerId)
    : db.prepare("SELECT id, thread_id, name, chunks_json FROM documents").all()) as unknown as Array<{
    id: string;
    thread_id: string | null;
    name: string;
    chunks_json: string;
  }>;

  const docs = rows.map((r) => ({
    id: r.id,
    threadId: r.thread_id,
    name: r.name,
    chunks: safeJsonParse<DocumentChunk[]>(r.chunks_json, []),
  }));
  documentChunksCache.set(cacheKey, docs);
  return docs;
}

export function getDocumentChunksInfo(
  documentName: string,
  startChunk = 0,
  count = 4,
  threadId?: string | null,
  ownerId?: string,
): {
  documentName: string;
  totalChunks: number;
  chunks: Array<{ index: number; section?: string; text: string }>;
} | null {
  const docs = getCachedDocsForOwner(ownerId).filter(
    (d) => !threadId || d.threadId === null || d.threadId === threadId,
  );
  const target = docs.find((d) =>
    d.name.toLowerCase().includes(documentName.trim().toLowerCase()),
  );
  if (!target) return null;
  const from = Math.max(0, startChunk);
  const sliceCount = Math.min(8, Math.max(1, count));
  return {
    documentName: target.name,
    totalChunks: target.chunks.length,
    chunks: target.chunks.slice(from, from + sliceCount).map((c) => ({
      index: c.index,
      ...(c.section ? { section: c.section } : {}),
      text: c.text,
    })),
  };
}

export function searchLocalDocuments(
  query: string,
  threadId?: string | null,
  limit = 5,
  ownerId?: string,
): RagHit[] {
  const docs = getCachedDocsForOwner(ownerId).filter(
    (d) => !threadId || d.threadId === null || d.threadId === threadId,
  );
  return rankChunks(query, docs, limit);
}

// ─── Local Long-Term Memories ────────────────────────────────────────

interface MemoryRow {
  id: string;
  content: string;
  category: string;
  enabled: number;
  created_at: number;
  updated_at: number;
}

function normalizeMemoryCategory(cat: string | undefined): MemoryCategory {
  if (cat === "profil" || cat === "preferensi" || cat === "proyek" || cat === "fakta") return cat;
  return "fakta";
}

function mapMemory(row: MemoryRow): MemoryItem {
  return {
    id: row.id,
    content: row.content,
    category: normalizeMemoryCategory(row.category),
    enabled: Boolean(row.enabled),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function listMemories(ownerId?: string): MemoryItem[] {
  const db = getDb();
  const rows = (ownerId
    ? db
        .prepare("SELECT * FROM memories WHERE owner_id = ? ORDER BY enabled DESC, updated_at DESC LIMIT 100")
        .all(ownerId)
    : db
        .prepare("SELECT * FROM memories ORDER BY enabled DESC, updated_at DESC LIMIT 100")
        .all()) as unknown as MemoryRow[];
  return rows.map(mapMemory);
}

export function createMemory(input: {
  ownerId?: string;
  content: string;
  category?: MemoryCategory;
  enabled?: boolean;
}): MemoryItem {
  const db = getDb();
  const trimmedContent = input.content.trim();
  const category = normalizeMemoryCategory(input.category);
  const enabled = input.enabled !== false;
  const now = Date.now();

  // Lexical Jaccard deduplication against existing memories for this owner
  const existingRows = (input.ownerId
    ? db
        .prepare("SELECT * FROM memories WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 60")
        .all(input.ownerId)
    : db
        .prepare("SELECT * FROM memories ORDER BY updated_at DESC LIMIT 60")
        .all()) as unknown as MemoryRow[];

  const newStems = new Set(stemTokens(tokenizeText(trimmedContent)));
  for (const row of existingRows) {
    const exactSame = row.content.trim().toLowerCase() === trimmedContent.toLowerCase();
    const rowStems = new Set(stemTokens(tokenizeText(row.content)));
    let intersection = 0;
    for (const st of newStems) {
      if (rowStems.has(st)) intersection++;
    }
    const union = new Set([...newStems, ...rowStems]).size;
    const jaccard = union > 0 ? intersection / union : 0;

    if (exactSame || jaccard >= 0.75) {
      db.prepare(`
        UPDATE memories SET content = ?, category = ?, enabled = ?, updated_at = ? WHERE id = ?
      `).run(trimmedContent, category, enabled ? 1 : 0, now, row.id);
      return {
        id: row.id,
        content: trimmedContent,
        category,
        enabled,
        createdAt: Number(row.created_at),
        updatedAt: now,
      };
    }
  }

  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO memories (id, owner_id, content, category, enabled, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, input.ownerId ?? "", trimmedContent, category, enabled ? 1 : 0, now, now);

  return {
    id,
    content: trimmedContent,
    category,
    enabled,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateMemory(
  id: string,
  patch: Partial<{ content: string; category: MemoryCategory; enabled: boolean }>,
  ownerId?: string,
): MemoryItem | null {
  const db = getDb();
  const existing = (ownerId
    ? db.prepare("SELECT * FROM memories WHERE id = ? AND owner_id = ?").get(id, ownerId)
    : db.prepare("SELECT * FROM memories WHERE id = ?").get(id)) as unknown as MemoryRow | undefined;
  if (!existing) return null;

  const content = patch.content !== undefined ? patch.content.trim() : existing.content;
  const category = patch.category !== undefined ? normalizeMemoryCategory(patch.category) : normalizeMemoryCategory(existing.category);
  const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled;
  const now = Date.now();

  if (ownerId) {
    db.prepare(`
      UPDATE memories SET content = ?, category = ?, enabled = ?, updated_at = ? WHERE id = ? AND owner_id = ?
    `).run(content, category, enabled, now, id, ownerId);
  } else {
    db.prepare(`
      UPDATE memories SET content = ?, category = ?, enabled = ?, updated_at = ? WHERE id = ?
    `).run(content, category, enabled, now, id);
  }

  return {
    id,
    content,
    category,
    enabled: Boolean(enabled),
    createdAt: Number(existing.created_at),
    updatedAt: now,
  };
}

export function deleteMemory(id: string, ownerId?: string): boolean {
  const db = getDb();
  const res = ownerId
    ? db.prepare("DELETE FROM memories WHERE id = ? AND owner_id = ?").run(id, ownerId)
    : db.prepare("DELETE FROM memories WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

export function getActiveMemoriesBlock(ownerId?: string, query?: string): string {
  const db = getDb();
  const rows = (ownerId
    ? db
        .prepare("SELECT category, content, updated_at FROM memories WHERE enabled = 1 AND owner_id = ? ORDER BY updated_at DESC LIMIT 60")
        .all(ownerId)
    : db
        .prepare("SELECT category, content, updated_at FROM memories WHERE enabled = 1 ORDER BY updated_at DESC LIMIT 60")
        .all()) as unknown as Array<{ category: string; content: string; updated_at: number }>;
  if (rows.length === 0) return "";

  const alwaysCore: typeof rows = [];
  const candidates: typeof rows = [];
  for (const r of rows) {
    if ((r.category === "profil" || r.category === "preferensi") && alwaysCore.length < 3) {
      alwaysCore.push(r);
    } else {
      candidates.push(r);
    }
  }

  const qStems = query ? new Set(stemTokens(tokenizeText(query))) : null;
  const rankedCandidates = candidates
    .map((r, idx) => {
      if (!qStems || qStems.size === 0) return { r, score: 1 / (idx + 1) };
      const rStems = stemTokens(tokenizeText(`${r.category} ${r.content}`));
      let overlap = 0;
      for (const s of rStems) {
        if (qStems.has(s)) overlap++;
      }
      return { r, score: overlap * 2 + 1 / (idx + 2) };
    })
    .sort((a, b) => b.score - a.score)
    .map((item) => item.r);

  const selected = [...alwaysCore, ...rankedCandidates].slice(0, 8);
  const lines: string[] = [];
  let totalChars = 0;
  for (const r of selected) {
    const line = `- [${r.category}] ${r.content}`;
    if (totalChars + line.length > 820 && lines.length > 0) break;
    lines.push(line);
    totalChars += line.length + 1;
  }
  return lines.join("\n");
}

// ─── Prompt Library & Custom Macros ──────────────────────────────────

interface PromptTemplateRow {
  id: string;
  title: string;
  shortcut: string;
  category: string;
  mode: string | null;
  persona_id: string | null;
  template: string;
  created_at: number;
  updated_at: number;
}

function mapPromptTemplate(row: PromptTemplateRow): PromptTemplate {
  return {
    id: row.id,
    title: row.title,
    shortcut: row.shortcut,
    category: row.category,
    mode: row.mode ? normalizeMode(row.mode) : undefined,
    personaId: row.persona_id || undefined,
    template: row.template,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function listPromptTemplates(ownerId?: string): PromptTemplate[] {
  const db = getDb();
  const rows = (ownerId
    ? db
        .prepare("SELECT * FROM prompt_templates WHERE owner_id = '' OR owner_id = ? ORDER BY updated_at DESC LIMIT 100")
        .all(ownerId)
    : db
        .prepare("SELECT * FROM prompt_templates ORDER BY updated_at DESC LIMIT 100")
        .all()) as unknown as PromptTemplateRow[];
  return rows.map(mapPromptTemplate);
}

export function createPromptTemplate(input: {
  ownerId?: string;
  title: string;
  shortcut: string;
  category?: string;
  mode?: ChatMode;
  personaId?: string;
  template: string;
}): PromptTemplate {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = Date.now();
  const cleanShortcut = input.shortcut.trim().startsWith("/")
    ? input.shortcut.trim().toLowerCase().replace(/\s+/g, "-")
    : `/${input.shortcut.trim().toLowerCase().replace(/\s+/g, "-")}`;
  const category = (input.category ?? "Umum").trim() || "Umum";
  const mode = input.mode ?? null;
  const personaId =
    category.toLowerCase() === "roleplay"
      ? "roleplay"
      : input.personaId?.trim() || null;

  db.prepare(`
    INSERT INTO prompt_templates (id, owner_id, title, shortcut, category, mode, persona_id, template, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, input.ownerId ?? "", input.title.trim(), cleanShortcut, category, mode, personaId, input.template.trim(), now, now);

  return {
    id,
    title: input.title.trim(),
    shortcut: cleanShortcut,
    category,
    mode: mode ?? undefined,
    personaId: personaId ?? undefined,
    template: input.template.trim(),
    createdAt: now,
    updatedAt: now,
  };
}

export function updatePromptTemplate(
  id: string,
  input: {
    ownerId?: string;
    title: string;
    shortcut: string;
    category?: string;
    mode?: ChatMode;
    personaId?: string;
    template: string;
  },
): PromptTemplate | null {
  const db = getDb();
  const now = Date.now();
  const cleanShortcut = input.shortcut.trim().startsWith("/")
    ? input.shortcut.trim().toLowerCase().replace(/\s+/g, "-")
    : `/${input.shortcut.trim().toLowerCase().replace(/\s+/g, "-")}`;
  const category = (input.category ?? "Umum").trim() || "Umum";
  const mode = input.mode ?? null;
  const personaId =
    category.toLowerCase() === "roleplay"
      ? "roleplay"
      : input.personaId?.trim() || null;
  const res = input.ownerId
    ? db.prepare(`
        UPDATE prompt_templates
        SET title = ?, shortcut = ?, category = ?, mode = ?, persona_id = ?, template = ?, updated_at = ?
        WHERE id = ? AND owner_id = ?
      `).run(
        input.title.trim(),
        cleanShortcut,
        category,
        mode,
        personaId,
        input.template.trim(),
        now,
        id,
        input.ownerId,
      )
    : db.prepare(`
        UPDATE prompt_templates
        SET title = ?, shortcut = ?, category = ?, mode = ?, persona_id = ?, template = ?, updated_at = ?
        WHERE id = ?
      `).run(
        input.title.trim(),
        cleanShortcut,
        category,
        mode,
        personaId,
        input.template.trim(),
        now,
        id,
      );
  if (Number(res.changes) === 0) return null;
  return {
    id,
    title: input.title.trim(),
    shortcut: cleanShortcut,
    category,
    mode: mode ?? undefined,
    personaId: personaId ?? undefined,
    template: input.template.trim(),
    createdAt: now,
    updatedAt: now,
  };
}

export function deletePromptTemplate(id: string, ownerId?: string): boolean {
  const db = getDb();
  const res = ownerId
    ? db.prepare("DELETE FROM prompt_templates WHERE id = ? AND owner_id = ?").run(id, ownerId)
    : db.prepare("DELETE FROM prompt_templates WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

// ─── Bookmarks (Saved Message Highlights) ────────────────────────────

interface BookmarkRow {
  id: string;
  thread_id: string;
  thread_title: string;
  message_id: string;
  snippet: string;
  created_at: number;
}

export function listBookmarks(ownerId?: string): BookmarkItem[] {
  const db = getDb();
  const rows = (ownerId
    ? db.prepare(`
        SELECT b.* FROM bookmarks b
        JOIN threads t ON t.id = b.thread_id
        WHERE t.owner_id = ?
        ORDER BY b.created_at DESC LIMIT 100
      `).all(ownerId)
    : db.prepare("SELECT * FROM bookmarks ORDER BY created_at DESC LIMIT 100").all()) as unknown as BookmarkRow[];
  return rows.map((r) => ({
    id: r.id,
    threadId: r.thread_id,
    threadTitle: r.thread_title,
    messageId: r.message_id,
    snippet: r.snippet,
    createdAt: Number(r.created_at),
  }));
}

export function createBookmark(input: {
  threadId: string;
  threadTitle: string;
  messageId: string;
  snippet: string;
}): BookmarkItem {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = Date.now();
  const snippet = input.snippet.trim().slice(0, 600);
  db.prepare(`
    INSERT INTO bookmarks (id, thread_id, thread_title, message_id, snippet, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, input.threadId, input.threadTitle, input.messageId, snippet, now);
  return {
    id,
    threadId: input.threadId,
    threadTitle: input.threadTitle,
    messageId: input.messageId,
    snippet,
    createdAt: now,
  };
}

export function deleteBookmark(id: string, ownerId?: string): boolean {
  const db = getDb();
  const res = ownerId
    ? db.prepare(`
        DELETE FROM bookmarks
        WHERE id = ?
          AND EXISTS (
            SELECT 1 FROM threads t
            WHERE t.id = bookmarks.thread_id AND t.owner_id = ?
          )
      `).run(id, ownerId)
    : db.prepare("DELETE FROM bookmarks WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

export function getLocalDbTelemetry(ownerId?: string): {
  dbSizeBytes: number;
  counts: {
    threads: number;
    messages: number;
    documents: number;
    memories: number;
    prompts: number;
    bookmarks: number;
  };
} {
  const db = getDb();
  const count = (sql: string, ...args: string[]) => {
    const row = (args.length > 0 ? db.prepare(sql).get(...args) : db.prepare(sql).get()) as
      | { cnt?: number }
      | undefined;
    return Number(row?.cnt ?? 0);
  };
  let dbSizeBytes = 0;
  try {
    dbSizeBytes = fs.statSync(resolveDbPath()).size;
  } catch {
    dbSizeBytes = 0;
  }
  if (ownerId) {
    return {
      dbSizeBytes,
      counts: {
        threads: count("SELECT COUNT(*) AS cnt FROM threads WHERE owner_id = ?", ownerId),
        messages: count(
          "SELECT COUNT(*) AS cnt FROM messages m JOIN threads t ON t.id = m.thread_id WHERE t.owner_id = ?",
          ownerId,
        ),
        documents: count("SELECT COUNT(*) AS cnt FROM documents WHERE owner_id = ?", ownerId),
        memories: count("SELECT COUNT(*) AS cnt FROM memories WHERE owner_id = ?", ownerId),
        prompts: count(
          "SELECT COUNT(*) AS cnt FROM prompt_templates WHERE owner_id = '' OR owner_id = ?",
          ownerId,
        ),
        bookmarks: count(
          "SELECT COUNT(*) AS cnt FROM bookmarks b JOIN threads t ON t.id = b.thread_id WHERE t.owner_id = ?",
          ownerId,
        ),
      },
    };
  }
  return {
    dbSizeBytes,
    counts: {
      threads: count("SELECT COUNT(*) AS cnt FROM threads"),
      messages: count("SELECT COUNT(*) AS cnt FROM messages"),
      documents: count("SELECT COUNT(*) AS cnt FROM documents"),
      memories: count("SELECT COUNT(*) AS cnt FROM memories"),
      prompts: count("SELECT COUNT(*) AS cnt FROM prompt_templates"),
      bookmarks: count("SELECT COUNT(*) AS cnt FROM bookmarks"),
    },
  };
}

// ─── Local MCP Server Registry ───────────────────────────────────────

interface McpServerRow {
  id: string;
  name: string;
  url: string;
  enabled: number;
  tools_json: string;
  created_at: number;
  updated_at: number;
}

function mapMcpServer(row: McpServerRow): McpServerRecord {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    enabled: Boolean(row.enabled),
    tools: safeJsonParse<McpToolSummary[]>(row.tools_json, []),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function listMcpServers(): McpServerRecord[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM mcp_servers ORDER BY created_at DESC LIMIT 50")
    .all() as unknown as McpServerRow[];
  return rows.map(mapMcpServer);
}

export function createMcpServer(input: {
  name: string;
  url: string;
  tools?: McpToolSummary[];
  enabled?: boolean;
}): McpServerRecord {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = Date.now();
  const enabled = input.enabled !== false;
  const tools = input.tools ?? [];
  db.prepare(`
    INSERT INTO mcp_servers (id, name, url, enabled, tools_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, input.name.trim(), input.url.trim(), enabled ? 1 : 0, JSON.stringify(tools), now, now);
  return {
    id,
    name: input.name.trim(),
    url: input.url.trim(),
    enabled,
    tools,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateMcpServer(
  id: string,
  patch: Partial<{ name: string; url: string; enabled: boolean; tools: McpToolSummary[] }>,
): McpServerRecord | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM mcp_servers WHERE id = ?").get(id) as unknown as McpServerRow | undefined;
  if (!row) return null;
  const current = mapMcpServer(row);
  const next = {
    name: patch.name !== undefined ? patch.name.trim() || current.name : current.name,
    url: patch.url !== undefined ? patch.url.trim() || current.url : current.url,
    enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
    tools: patch.tools !== undefined ? patch.tools : current.tools,
  };
  const now = Date.now();
  db.prepare(`
    UPDATE mcp_servers SET name = ?, url = ?, enabled = ?, tools_json = ?, updated_at = ? WHERE id = ?
  `).run(next.name, next.url, next.enabled ? 1 : 0, JSON.stringify(next.tools), now, id);
  return {
    ...current,
    ...next,
    updatedAt: now,
  };
}

export function deleteMcpServer(id: string): boolean {
  const db = getDb();
  const res = db.prepare("DELETE FROM mcp_servers WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

export interface GlobalMessageHit {
  messageId: string;
  threadId: string;
  threadTitle: string;
  role: string;
  snippet: string;
  createdAt: number;
}

export function searchMessagesAcrossThreads(
  query: string,
  ownerId?: string,
  limit = 8,
): GlobalMessageHit[] {
  const clean = query.trim();
  if (clean.length < 2) return [];
  const db = getDb();
  const like = `%${clean}%`;
  const sql = ownerId
    ? `
      SELECT m.id AS message_id, m.thread_id, t.title AS thread_title, m.role, m.content, m.created_at
      FROM messages m
      INNER JOIN threads t ON t.id = m.thread_id
      WHERE t.owner_id = ? AND m.content LIKE ?
      ORDER BY m.created_at DESC
      LIMIT ?
    `
    : `
      SELECT m.id AS message_id, m.thread_id, t.title AS thread_title, m.role, m.content, m.created_at
      FROM messages m
      INNER JOIN threads t ON t.id = m.thread_id
      WHERE m.content LIKE ?
      ORDER BY m.created_at DESC
      LIMIT ?
    `;
  const rows = (ownerId
    ? db.prepare(sql).all(ownerId, like, limit)
    : db.prepare(sql).all(like, limit)) as unknown as Array<{
    message_id: string;
    thread_id: string;
    thread_title: string;
    role: string;
    content: string;
    created_at: number;
  }>;

  const lower = clean.toLowerCase();
  return rows.map((r) => {
    const idx = r.content.toLowerCase().indexOf(lower);
    const start = Math.max(0, idx - 36);
    const end = Math.min(r.content.length, (idx >= 0 ? idx : 0) + clean.length + 74);
    const raw = r.content.slice(start, end).replace(/\s+/g, " ").trim();
    const snippet = `${start > 0 ? "…" : ""}${raw}${end < r.content.length ? "…" : ""}`;
    return {
      messageId: r.message_id,
      threadId: r.thread_id,
      threadTitle: r.thread_title || "Percakapan",
      role: r.role,
      snippet,
      createdAt: r.created_at,
    };
  });
}

// ---------------------------------------------------------------------------
// Custom Workflows (No-Code Multi-Step Chains)
// ---------------------------------------------------------------------------

export interface CustomWorkflowStepRecord {
  label: string;
  mode: ChatMode;
  promptTemplate: string;
}

export interface CustomWorkflowRecord {
  id: string;
  title: string;
  subtitle: string;
  defaultTopic: string;
  steps: CustomWorkflowStepRecord[];
  createdAt: number;
  updatedAt: number;
}

export function listCustomWorkflows(ownerId?: string): CustomWorkflowRecord[] {
  const db = getDb();
  const rows = (ownerId
    ? db
        .prepare("SELECT * FROM custom_workflows WHERE owner_id = ? OR owner_id = '' ORDER BY updated_at DESC")
        .all(ownerId)
    : db.prepare("SELECT * FROM custom_workflows ORDER BY updated_at DESC").all()) as unknown as Array<{
    id: string;
    title: string;
    subtitle: string;
    default_topic: string;
    steps_json: string;
    created_at: number;
    updated_at: number;
  }>;
  return rows.map((r) => {
    let steps: CustomWorkflowStepRecord[] = [];
    try {
      const parsed = JSON.parse(r.steps_json);
      if (Array.isArray(parsed)) steps = parsed;
    } catch {
      steps = [];
    }
    return {
      id: r.id,
      title: r.title,
      subtitle: r.subtitle,
      defaultTopic: r.default_topic,
      steps,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

export function createCustomWorkflow(input: {
  ownerId?: string;
  title: string;
  subtitle?: string;
  defaultTopic?: string;
  steps: CustomWorkflowStepRecord[];
}): CustomWorkflowRecord {
  const db = getDb();
  const id = `wf_${crypto.randomUUID().slice(0, 10)}`;
  const now = Date.now();
  const title = input.title.trim().slice(0, 80);
  const subtitle = (input.subtitle ?? "").trim().slice(0, 140);
  const defaultTopic = (input.defaultTopic ?? "").trim().slice(0, 160);
  const cleanSteps = input.steps
    .filter((s) => s.promptTemplate.trim().length > 0)
    .slice(0, 5)
    .map((s, idx) => ({
      label: s.label.trim().slice(0, 60) || `Tahap ${idx + 1}`,
      mode: (["genui", "chat", "agent", "council"].includes(s.mode) ? s.mode : "chat") as ChatMode,
      promptTemplate: s.promptTemplate.trim().slice(0, 1200),
    }));
  db.prepare(`
    INSERT INTO custom_workflows (id, owner_id, title, subtitle, default_topic, steps_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, input.ownerId ?? "", title, subtitle, defaultTopic, JSON.stringify(cleanSteps), now, now);
  return { id, title, subtitle, defaultTopic, steps: cleanSteps, createdAt: now, updatedAt: now };
}

export function deleteCustomWorkflow(id: string, ownerId?: string): boolean {
  const db = getDb();
  const res = ownerId
    ? db.prepare("DELETE FROM custom_workflows WHERE id = ? AND owner_id = ?").run(id, ownerId)
    : db.prepare("DELETE FROM custom_workflows WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

// ---------------------------------------------------------------------------
// Local Model Benchmark Lab (SQLite Leaderboard)
// ---------------------------------------------------------------------------

export interface BenchmarkRunRecord {
  id: string;
  model: string;
  suite: string;
  ttftMs: number | null;
  tokensPerSec: number;
  totalMs: number;
  qualityScore: number;
  createdAt: number;
}

export function listBenchmarkRuns(limit = 30): BenchmarkRunRecord[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM benchmark_runs ORDER BY created_at DESC LIMIT ?")
    .all(limit) as unknown as Array<{
    id: string;
    model: string;
    suite: string;
    ttft_ms: number | null;
    tokens_per_sec: number;
    total_ms: number;
    quality_score: number;
    created_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    model: r.model,
    suite: r.suite,
    ttftMs: r.ttft_ms,
    tokensPerSec: r.tokens_per_sec,
    totalMs: r.total_ms,
    qualityScore: r.quality_score,
    createdAt: r.created_at,
  }));
}

export function saveBenchmarkRun(input: {
  model: string;
  suite?: string;
  ttftMs: number | null;
  tokensPerSec: number;
  totalMs: number;
  qualityScore: number;
}): BenchmarkRunRecord {
  const db = getDb();
  const id = `bench_${crypto.randomUUID().slice(0, 10)}`;
  const now = Date.now();
  const suite = input.suite || "standard";
  db.prepare(`
    INSERT INTO benchmark_runs (id, model, suite, ttft_ms, tokens_per_sec, total_ms, quality_score, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, input.model, suite, input.ttftMs, input.tokensPerSec, input.totalMs, input.qualityScore, now);
  return {
    id,
    model: input.model,
    suite,
    ttftMs: input.ttftMs,
    tokensPerSec: input.tokensPerSec,
    totalMs: input.totalMs,
    qualityScore: input.qualityScore,
    createdAt: now,
  };
}

export function clearBenchmarkRuns(): void {
  const db = getDb();
  db.prepare("DELETE FROM benchmark_runs").run();
}

// ---------------------------------------------------------------------------
// Full Workspace Backup & Restore (Portable Local JSON)
// ---------------------------------------------------------------------------

export interface WorkspaceBackupPayload {
  version: 1;
  exportedAt: number;
  memories: Array<{ content: string; category: string; enabled: boolean }>;
  promptTemplates: Array<{ title: string; shortcut: string; content: string; mode: string }>;
  customWorkflows: Array<{
    title: string;
    subtitle: string;
    defaultTopic: string;
    steps: CustomWorkflowStepRecord[];
  }>;
  mcpServers: Array<{ name: string; url: string; enabled: boolean }>;
  threads: Array<{
    title: string;
    mode: string;
    model: string;
    messages: Array<{ role: string; content: string; reasoning?: string }>;
  }>;
}

export function exportWorkspaceBackup(ownerId?: string): WorkspaceBackupPayload {
  const memories = listMemories(ownerId).map((m) => ({
    content: m.content,
    category: m.category,
    enabled: m.enabled,
  }));
  const promptTemplates = listPromptTemplates(ownerId).map((p) => ({
    title: p.title,
    shortcut: p.shortcut,
    content: p.template,
    mode: p.mode ?? "chat",
  }));
  const customWorkflows = listCustomWorkflows(ownerId).map((w) => ({
    title: w.title,
    subtitle: w.subtitle,
    defaultTopic: w.defaultTopic,
    steps: w.steps,
  }));
  const mcpServers = listMcpServers().map((s) => ({
    name: s.name,
    url: s.url,
    enabled: s.enabled,
  }));
  const threadSummaries = listThreads(undefined, ownerId).slice(0, 60);
  const threads = threadSummaries
    .map((ts) => getThreadDetail(ts.id, ownerId))
    .filter((t): t is NonNullable<typeof t> => Boolean(t))
    .map((t) => ({
      title: t.title,
      mode: t.mode,
      model: t.model,
      messages: t.messages.map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.reasoning ? { reasoning: m.reasoning } : {}),
      })),
    }));

  return {
    version: 1,
    exportedAt: Date.now(),
    memories,
    promptTemplates,
    customWorkflows,
    mcpServers,
    threads,
  };
}

export function importWorkspaceBackup(
  payload: Partial<WorkspaceBackupPayload>,
  ownerId: string,
  options?: { allowMcpImport?: boolean },
): { memories: number; workflows: number; mcpServers: number; threads: number; promptTemplates: number } {
  let memCount = 0;
  let wfCount = 0;
  let mcpCount = 0;
  let threadCount = 0;
  let promptCount = 0;

  if (Array.isArray(payload.memories)) {
    const existing = new Set(listMemories(ownerId).map((m) => m.content.toLowerCase().trim()));
    for (const m of payload.memories.slice(0, 200)) {
      if (typeof m?.content === "string" && m.content.trim() && !existing.has(m.content.toLowerCase().trim())) {
        const cat = (["profil", "preferensi", "proyek", "fakta"].includes(String(m.category))
          ? m.category
          : "fakta") as MemoryCategory;
        const created = createMemory({ content: m.content, category: cat, ownerId });
        if (m.enabled === false) {
          updateMemory(created.id, { enabled: false }, ownerId);
        }
        memCount++;
      }
    }
  }

  if (Array.isArray(payload.promptTemplates)) {
    const existing = new Set(listPromptTemplates(ownerId).map((p) => p.title.toLowerCase().trim()));
    for (const p of payload.promptTemplates.slice(0, 100)) {
      if (
        typeof p?.title === "string" &&
        p.title.trim() &&
        typeof p?.content === "string" &&
        p.content.trim() &&
        !existing.has(p.title.toLowerCase().trim())
      ) {
        const mode = (["genui", "chat", "agent", "council"].includes(String(p.mode))
          ? p.mode
          : undefined) as ChatMode | undefined;
        const fallbackShortcut = `/${p.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "prompt"}`;
        createPromptTemplate({
          ownerId,
          title: p.title,
          shortcut: typeof p.shortcut === "string" && p.shortcut.trim() ? p.shortcut : fallbackShortcut,
          template: p.content,
          mode,
        });
        promptCount++;
      }
    }
  }

  if (Array.isArray(payload.customWorkflows)) {
    const existing = new Set(listCustomWorkflows(ownerId).map((w) => w.title.toLowerCase().trim()));
    for (const w of payload.customWorkflows.slice(0, 50)) {
      if (typeof w?.title === "string" && Array.isArray(w.steps) && !existing.has(w.title.toLowerCase().trim())) {
        const validSteps = w.steps.filter(
          (s) => Boolean(s) && typeof s.promptTemplate === "string" && s.promptTemplate.trim().length > 0,
        );
        if (validSteps.length === 0) continue;
        createCustomWorkflow({
          ownerId,
          title: w.title,
          subtitle: typeof w.subtitle === "string" ? w.subtitle : undefined,
          defaultTopic: typeof w.defaultTopic === "string" ? w.defaultTopic : undefined,
          steps: validSteps.map((s) => ({
            label: typeof s.label === "string" ? s.label : "Tahap",
            mode: (["genui", "chat", "agent", "council"].includes(String(s.mode)) ? s.mode : "chat") as ChatMode,
            promptTemplate: s.promptTemplate,
          })),
        });
        wfCount++;
      }
    }
  }

  if (options?.allowMcpImport && Array.isArray(payload.mcpServers)) {
    const existing = new Set(listMcpServers().map((s) => s.url.toLowerCase().trim()));
    for (const s of payload.mcpServers.slice(0, 30)) {
      if (
        typeof s?.name === "string" &&
        typeof s?.url === "string" &&
        isAllowedLocalMcpUrl(s.url) &&
        !existing.has(s.url.toLowerCase().trim())
      ) {
        const created = createMcpServer({ name: s.name, url: s.url });
        if (s.enabled === false) {
          updateMcpServer(created.id, { enabled: false });
        }
        mcpCount++;
      }
    }
  }

  if (Array.isArray(payload.threads)) {
    for (const t of payload.threads.slice(0, 40)) {
      if (!t || typeof t.title !== "string") continue;
      const mode = (["genui", "chat", "agent", "council"].includes(String(t.mode))
        ? t.mode
        : "chat") as ChatMode;
      const created = createThread({ ownerId, title: t.title, mode, model: t.model || undefined });
      if (Array.isArray(t.messages)) {
        for (const msg of t.messages.slice(0, 100)) {
          if ((msg.role === "user" || msg.role === "assistant") && typeof msg.content === "string") {
            appendMessage({
              threadId: created.id,
              role: msg.role,
              content: msg.content,
              reasoning: typeof msg.reasoning === "string" ? msg.reasoning : undefined,
            });
          }
        }
      }
      threadCount++;
    }
  }

  return { memories: memCount, workflows: wfCount, mcpServers: mcpCount, threads: threadCount, promptTemplates: promptCount };
}

// ---------------------------------------------------------------------------
// Custom Personas / AI Agents (SQLite Studio)
// ---------------------------------------------------------------------------

export interface CustomPersonaRecord {
  id: string;
  name: string;
  shortName: string;
  description: string;
  recommendedMode: ChatMode;
  temperature: number;
  systemPrompt: string;
  createdAt: number;
  updatedAt: number;
}

export function listCustomPersonas(ownerId?: string): CustomPersonaRecord[] {
  const db = getDb();
  const rows = (ownerId
    ? db
        .prepare("SELECT * FROM custom_personas WHERE owner_id = ? OR owner_id = '' ORDER BY updated_at DESC")
        .all(ownerId)
    : db.prepare("SELECT * FROM custom_personas ORDER BY updated_at DESC").all()) as unknown as Array<{
    id: string;
    name: string;
    short_name: string;
    description: string;
    recommended_mode: string;
    temperature: number;
    system_prompt: string;
    created_at: number;
    updated_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    shortName: r.short_name,
    description: r.description,
    recommendedMode: (["genui", "chat", "agent", "council"].includes(r.recommended_mode)
      ? r.recommended_mode
      : "chat") as ChatMode,
    temperature: Number(r.temperature ?? 0.65),
    systemPrompt: r.system_prompt,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createCustomPersona(input: {
  ownerId?: string;
  name: string;
  shortName?: string;
  description?: string;
  recommendedMode?: ChatMode;
  temperature?: number;
  systemPrompt: string;
}): CustomPersonaRecord {
  const db = getDb();
  const id = `persona_${crypto.randomUUID().slice(0, 10)}`;
  const now = Date.now();
  const name = input.name.trim().slice(0, 60);
  const shortName = (input.shortName?.trim() || name.split(/\s+/)[0] || "Agen").slice(0, 18);
  const description = (input.description ?? "").trim().slice(0, 160);
  const recommendedMode: ChatMode =
    input.recommendedMode && ["genui", "chat", "agent", "council"].includes(input.recommendedMode)
      ? input.recommendedMode
      : "chat";
  const temperature = Math.min(1.5, Math.max(0, Number(input.temperature ?? 0.65)));
  const systemPrompt = input.systemPrompt.trim().slice(0, 3000);
  db.prepare(`
    INSERT INTO custom_personas (id, owner_id, name, short_name, description, recommended_mode, temperature, system_prompt, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.ownerId ?? "",
    name,
    shortName,
    description,
    recommendedMode,
    temperature,
    systemPrompt,
    now,
    now,
  );
  return {
    id,
    name,
    shortName,
    description,
    recommendedMode,
    temperature,
    systemPrompt,
    createdAt: now,
    updatedAt: now,
  };
}

export function deleteCustomPersona(id: string, ownerId?: string): boolean {
  const db = getDb();
  const res = ownerId
    ? db.prepare("DELETE FROM custom_personas WHERE id = ? AND owner_id = ?").run(id, ownerId)
    : db.prepare("DELETE FROM custom_personas WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

// ---------------------------------------------------------------------------
// Local Scheduled Automations + Inbox
// ---------------------------------------------------------------------------

export interface LocalAutomationRecord {
  id: string;
  title: string;
  prompt: string;
  mode: ChatMode;
  intervalMinutes: number;
  enabled: boolean;
  lastRunAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface AutomationRunRecord {
  id: string;
  automationId: string;
  automationTitle: string;
  status: string;
  output: string;
  createdAt: number;
}

export function listAutomations(ownerId?: string): LocalAutomationRecord[] {
  const db = getDb();
  const rows = (ownerId
    ? db
        .prepare("SELECT * FROM local_automations WHERE owner_id = ? OR owner_id = '' ORDER BY updated_at DESC")
        .all(ownerId)
    : db.prepare("SELECT * FROM local_automations ORDER BY updated_at DESC").all()) as unknown as Array<{
    id: string;
    title: string;
    prompt: string;
    mode: string;
    interval_minutes: number;
    enabled: number;
    last_run_at: number | null;
    created_at: number;
    updated_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    prompt: r.prompt,
    mode: (["genui", "chat", "agent", "council"].includes(r.mode) ? r.mode : "chat") as ChatMode,
    intervalMinutes: Number(r.interval_minutes || 60),
    enabled: Boolean(r.enabled),
    lastRunAt: r.last_run_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createAutomation(input: {
  ownerId?: string;
  title: string;
  prompt: string;
  mode?: ChatMode;
  intervalMinutes?: number;
}): LocalAutomationRecord {
  const db = getDb();
  const id = `auto_${crypto.randomUUID().slice(0, 10)}`;
  const now = Date.now();
  const title = input.title.trim().slice(0, 80);
  const prompt = input.prompt.trim().slice(0, 1500);
  const mode: ChatMode =
    input.mode && ["genui", "chat", "agent", "council"].includes(input.mode) ? input.mode : "chat";
  const intervalMinutes = Math.min(1440, Math.max(5, Math.round(Number(input.intervalMinutes ?? 60))));
  db.prepare(`
    INSERT INTO local_automations (id, owner_id, title, prompt, mode, interval_minutes, enabled, last_run_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)
  `).run(id, input.ownerId ?? "", title, prompt, mode, intervalMinutes, now, now);
  return {
    id,
    title,
    prompt,
    mode,
    intervalMinutes,
    enabled: true,
    lastRunAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function toggleAutomation(id: string, enabled: boolean, ownerId?: string): boolean {
  const db = getDb();
  const res = ownerId
    ? db
        .prepare("UPDATE local_automations SET enabled = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
        .run(enabled ? 1 : 0, Date.now(), id, ownerId)
    : db
        .prepare("UPDATE local_automations SET enabled = ?, updated_at = ? WHERE id = ?")
        .run(enabled ? 1 : 0, Date.now(), id);
  return Number(res.changes) > 0;
}

export function deleteAutomation(id: string, ownerId?: string): boolean {
  const db = getDb();
  const res = ownerId
    ? db.prepare("DELETE FROM local_automations WHERE id = ? AND owner_id = ?").run(id, ownerId)
    : db.prepare("DELETE FROM local_automations WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

export function getAutomationById(id: string, ownerId?: string): { id: string; title: string } | null {
  const db = getDb();
  const row = (ownerId
    ? db
        .prepare("SELECT id, title FROM local_automations WHERE id = ? AND owner_id = ?")
        .get(id, ownerId)
    : db.prepare("SELECT id, title FROM local_automations WHERE id = ?").get(id)) as unknown as
    | { id: string; title: string }
    | undefined;
  return row ?? null;
}

export function recordAutomationRun(input: {
  automationId: string;
  automationTitle: string;
  status: "ok" | "error";
  output: string;
}): AutomationRunRecord {
  const db = getDb();
  const id = `arun_${crypto.randomUUID().slice(0, 10)}`;
  const now = Date.now();
  const output = input.output.slice(0, 8000);
  db.prepare(`
    INSERT INTO automation_runs (id, automation_id, automation_title, status, output, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, input.automationId, input.automationTitle, input.status, output, now);
  db.prepare("UPDATE local_automations SET last_run_at = ?, updated_at = ? WHERE id = ?").run(
    now,
    now,
    input.automationId,
  );
  return {
    id,
    automationId: input.automationId,
    automationTitle: input.automationTitle,
    status: input.status,
    output,
    createdAt: now,
  };
}

export function listAutomationRuns(limit = 20, ownerId?: string): AutomationRunRecord[] {
  const db = getDb();
  const rows = (ownerId
    ? db
        .prepare(`
          SELECT r.* FROM automation_runs r
          INNER JOIN local_automations a ON a.id = r.automation_id
          WHERE a.owner_id = ?
          ORDER BY r.created_at DESC LIMIT ?
        `)
        .all(ownerId, limit)
    : db
        .prepare("SELECT * FROM automation_runs ORDER BY created_at DESC LIMIT ?")
        .all(limit)) as unknown as Array<{
    id: string;
    automation_id: string;
    automation_title: string;
    status: string;
    output: string;
    created_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    automationId: r.automation_id,
    automationTitle: r.automation_title,
    status: r.status,
    output: r.output,
    createdAt: r.created_at,
  }));
}

// ─── Pinned OpenUI Mini-Apps (SQLite Persistence) ──────────────────────────

function parseMiniAppState(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore corrupted JSON
  }
  return {};
}

export function listMiniApps(ownerId?: string): MiniAppItem[] {
  const db = getDb();
  const rows = (
    ownerId
      ? db
          .prepare(
            "SELECT id, title, source, state_json, source_message_id, created_at, updated_at FROM mini_apps WHERE owner_id = ? OR owner_id = '' ORDER BY updated_at DESC LIMIT 80",
          )
          .all(ownerId)
      : db
          .prepare(
            "SELECT id, title, source, state_json, source_message_id, created_at, updated_at FROM mini_apps ORDER BY updated_at DESC LIMIT 80",
          )
          .all()
  ) as unknown as Array<{
    id: string;
    title: string;
    source: string;
    state_json: string;
    source_message_id: string | null;
    created_at: number;
    updated_at: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    source: r.source,
    state: parseMiniAppState(r.state_json),
    sourceMessageId: r.source_message_id ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createMiniApp(input: {
  ownerId?: string;
  title: string;
  source: string;
  state?: Record<string, unknown>;
  sourceMessageId?: string;
}): MiniAppItem {
  const db = getDb();
  const id = `app_${crypto.randomUUID().slice(0, 10)}`;
  const now = Date.now();
  const title = input.title.trim().slice(0, 100) || "Mini-App OpenUI";
  const source = input.source.trim().slice(0, 64_000);
  const stateObj =
    input.state && typeof input.state === "object" && !Array.isArray(input.state) ? input.state : {};
  const stateJson = JSON.stringify(stateObj);
  if (stateJson.length > 64_000) {
    throw new Error("Ukuran state Mini-App melebihi batas 64 KB.");
  }
  const ownerId = input.ownerId ?? "";
  const sourceMessageId = input.sourceMessageId?.trim() || null;

  db.prepare(`
    INSERT INTO mini_apps (id, owner_id, title, source, state_json, source_message_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, ownerId, title, source, stateJson, sourceMessageId, now, now);

  return {
    id,
    title,
    source,
    state: stateObj,
    sourceMessageId: sourceMessageId ?? undefined,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateMiniApp(
  id: string,
  patch: {
    title?: string;
    source?: string;
    state?: Record<string, unknown>;
  },
  ownerId?: string,
): MiniAppItem | null {
  const db = getDb();
  const existing = (
    ownerId
      ? db
          .prepare(
            "SELECT id, title, source, state_json, source_message_id, created_at, updated_at FROM mini_apps WHERE id = ? AND (owner_id = ? OR owner_id = '')",
          )
          .get(id, ownerId)
      : db
          .prepare(
            "SELECT id, title, source, state_json, source_message_id, created_at, updated_at FROM mini_apps WHERE id = ?",
          )
          .get(id)
  ) as
    | {
        id: string;
        title: string;
        source: string;
        state_json: string;
        source_message_id: string | null;
        created_at: number;
        updated_at: number;
      }
    | undefined;

  if (!existing) return null;

  const now = Date.now();
  const nextTitle =
    patch.title !== undefined ? patch.title.trim().slice(0, 100) || existing.title : existing.title;
  const nextSource =
    patch.source !== undefined ? patch.source.trim().slice(0, 64_000) || existing.source : existing.source;
  const nextStateObj =
    patch.state !== undefined && typeof patch.state === "object" && !Array.isArray(patch.state)
      ? patch.state
      : parseMiniAppState(existing.state_json);
  const nextStateJson = JSON.stringify(nextStateObj);
  if (nextStateJson.length > 64_000) {
    throw new Error("Ukuran state Mini-App melebihi batas 64 KB.");
  }

  db.prepare(`
    UPDATE mini_apps
    SET title = ?, source = ?, state_json = ?, updated_at = ?
    WHERE id = ?
  `).run(nextTitle, nextSource, nextStateJson, now, id);

  return {
    id: existing.id,
    title: nextTitle,
    source: nextSource,
    state: nextStateObj,
    sourceMessageId: existing.source_message_id ?? undefined,
    createdAt: existing.created_at,
    updatedAt: now,
  };
}

export function deleteMiniApp(id: string, ownerId?: string): boolean {
  const db = getDb();
  const res = ownerId
    ? db
        .prepare("DELETE FROM mini_apps WHERE id = ? AND (owner_id = ? OR owner_id = '')")
        .run(id, ownerId)
    : db.prepare("DELETE FROM mini_apps WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

/*═════════════════════════════════════════════════════════════════════════════
  Chrome Built-in AI Model Manager (Fitur 1) — CRUD
══════════════════════════════════════════════════════════════════════════════*/
interface ChromeModelRow {
  id: string;
  name: string;
  display_name: string;
  version: string | null;
  size_bytes: number | null;
  status: string;
  progress: number;
  capabilities: string;
  min_chrome_version: number | null;
  enabled_flags: string;
  last_checked_at: number;
  error_message: string | null;
  auto_download: number;
  created_at: number;
  updated_at: number;
}

function mapChromeModel(row: ChromeModelRow): ChromeOnDeviceModel {
  return {
    id: row.id,
    name: row.name,
    displayName: row.display_name,
    version: row.version ?? undefined,
    sizeBytes: row.size_bytes ?? undefined,
    status: row.status as ChromeModelStatus,
    progress: row.progress,
    capabilities: safeJsonParse<string[]>(row.capabilities, []),
    minChromeVersion: row.min_chrome_version ?? undefined,
    enabledFlags: safeJsonParse<string[]>(row.enabled_flags, []),
    lastCheckedAt: row.last_checked_at,
    errorMessage: row.error_message ?? undefined,
    autoDownload: Boolean(row.auto_download),
  };
}

export function listChromeModels(): ChromeOnDeviceModel[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM chrome_models ORDER BY updated_at DESC")
    .all() as unknown as ChromeModelRow[];
  return rows.map(mapChromeModel);
}

export function getChromeModel(id: string): ChromeOnDeviceModel | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM chrome_models WHERE id = ?")
    .get(id) as unknown as ChromeModelRow | undefined;
  if (!row) return null;
  return mapChromeModel(row);
}

export function upsertChromeModel(model: Partial<ChromeOnDeviceModel> & { id: string }): ChromeOnDeviceModel {
  const db = getDb();
  const now = Date.now();
  const existing = getChromeModel(model.id);

  if (existing) {
    db.prepare(`
      UPDATE chrome_models SET
        name = COALESCE(?, name),
        display_name = COALESCE(?, display_name),
        version = COALESCE(?, version),
        size_bytes = COALESCE(?, size_bytes),
        status = COALESCE(?, status),
        progress = COALESCE(?, progress),
        capabilities = COALESCE(?, capabilities),
        min_chrome_version = COALESCE(?, min_chrome_version),
        enabled_flags = COALESCE(?, enabled_flags),
        last_checked_at = COALESCE(?, last_checked_at),
        error_message = COALESCE(?, error_message),
        auto_download = COALESCE(?, auto_download),
        updated_at = ?
      WHERE id = ?
    `).run(
      model.name ?? null,
      model.displayName ?? null,
      model.version ?? null,
      model.sizeBytes ?? null,
      model.status ?? null,
      model.progress ?? null,
      model.capabilities ? JSON.stringify(model.capabilities) : null,
      model.minChromeVersion ?? null,
      model.enabledFlags ? JSON.stringify(model.enabledFlags) : null,
      model.lastCheckedAt ?? null,
      model.errorMessage ?? null,
      model.autoDownload !== undefined ? (model.autoDownload ? 1 : 0) : null,
      now,
      model.id
    );
  } else {
    db.prepare(`
      INSERT INTO chrome_models (
        id, name, display_name, version, size_bytes, status, progress,
        capabilities, min_chrome_version, enabled_flags, last_checked_at,
        error_message, auto_download, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      model.id,
      model.name ?? "",
      model.displayName ?? "",
      model.version ?? null,
      model.sizeBytes ?? null,
      model.status ?? "not-installed",
      model.progress ?? 0,
      model.capabilities ? JSON.stringify(model.capabilities) : "[]",
      model.minChromeVersion ?? null,
      model.enabledFlags ? JSON.stringify(model.enabledFlags) : "[]",
      model.lastCheckedAt ?? now,
      model.errorMessage ?? null,
      model.autoDownload ?? false ? 1 : 0,
      now,
      now
    );
  }

  return getChromeModel(model.id)!;
}

export function deleteChromeModel(id: string): boolean {
  const db = getDb();
  const res = db.prepare("DELETE FROM chrome_models WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

/*═════════════════════════════════════════════════════════════════════════════
  Offline Vector RAG (Fitur 2) — CRUD
══════════════════════════════════════════════════════════════════════════════*/
interface VectorDocRow {
  id: string;
  owner_id: string;
  thread_id: string | null;
  title: string;
  content: string;
  mime_type: string;
  chunk_count: number;
  char_count: number;
  embedding_model: string;
  created_at: number;
  updated_at: number;
}

function mapVectorDoc(row: VectorDocRow): VectorDocument {
  return {
    id: row.id,
    ownerId: row.owner_id,
    threadId: row.thread_id,
    title: row.title,
    content: row.content,
    mimeType: row.mime_type,
    chunkCount: row.chunk_count,
    charCount: row.char_count,
    embeddingModel: row.embedding_model,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface VectorChunkRow {
  id: string;
  document_id: string;
  chunk_index: number;
  text: string;
  embedding_json: string;
  token_count: number | null;
  created_at: number;
}

function mapVectorChunk(row: VectorChunkRow): VectorChunk {
  return {
    id: row.id,
    documentId: row.document_id,
    chunkIndex: row.chunk_index,
    text: row.text,
    embedding: safeJsonParse<number[]>(row.embedding_json, []),
    tokenCount: row.token_count ?? undefined,
    createdAt: row.created_at,
  };
}

export function createVectorDocument(input: {
  ownerId?: string;
  threadId?: string | null;
  title: string;
  content: string;
  mimeType?: string;
  embeddingModel?: string;
  chunks: Array<{ chunkIndex: number; text: string; embedding: number[] }>;
}): VectorDocument {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = Date.now();
  const chunks = input.chunks;

  db.prepare(`
    INSERT INTO vector_documents (
      id, owner_id, thread_id, title, content, mime_type,
      chunk_count, char_count, embedding_model, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.ownerId ?? "",
    input.threadId ?? null,
    input.title,
    input.content,
    input.mimeType ?? "text/plain",
    chunks.length,
    input.content.length,
    input.embeddingModel ?? "chrome-embedding",
    now,
    now
  );

  const insertChunk = db.prepare(`
    INSERT INTO vector_chunks (id, document_id, chunk_index, text, embedding_json, token_count, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const c of chunks) {
    insertChunk.run(
      crypto.randomUUID(),
      id,
      c.chunkIndex,
      c.text,
      JSON.stringify(c.embedding),
      c.embedding.length,
      now
    );
  }

  return mapVectorDoc({
    id,
    owner_id: input.ownerId ?? "",
    thread_id: input.threadId ?? null,
    title: input.title,
    content: input.content,
    mime_type: input.mimeType ?? "text/plain",
    chunk_count: chunks.length,
    char_count: input.content.length,
    embedding_model: input.embeddingModel ?? "chrome-embedding",
    created_at: now,
    updated_at: now,
  });
}

export function listVectorDocuments(ownerId?: string, threadId?: string | null): VectorDocument[] {
  const db = getDb();
  let rows: VectorDocRow[];
  if (ownerId && threadId) {
    rows = db
      .prepare("SELECT * FROM vector_documents WHERE owner_id = ? AND (thread_id IS NULL OR thread_id = ?) ORDER BY created_at DESC")
      .all(ownerId, threadId) as unknown as VectorDocRow[];
  } else if (ownerId) {
    rows = db
      .prepare("SELECT * FROM vector_documents WHERE owner_id = ? ORDER BY created_at DESC")
      .all(ownerId) as unknown as VectorDocRow[];
  } else if (threadId) {
    rows = db
      .prepare("SELECT * FROM vector_documents WHERE thread_id IS NULL OR thread_id = ? ORDER BY created_at DESC")
      .all(threadId) as unknown as VectorDocRow[];
  } else {
    rows = db
      .prepare("SELECT * FROM vector_documents ORDER BY created_at DESC")
      .all() as unknown as VectorDocRow[];
  }
  return rows.map(mapVectorDoc);
}

export function getVectorDocumentChunks(documentId: string): VectorChunk[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM vector_chunks WHERE document_id = ? ORDER BY chunk_index ASC")
    .all(documentId) as unknown as VectorChunkRow[];
  return rows.map(mapVectorChunk);
}

export function deleteVectorDocument(id: string): boolean {
  const db = getDb();
  const res = db.prepare("DELETE FROM vector_documents WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function searchVectorDocuments(
  queryEmbedding: number[],
  options: VectorSearchOptions
): VectorSearchResult[] {
  const ownerId = options.ownerId;
  const threadId = options.threadId;
  const topK = options.topK ?? 5;
  const minScore = options.minScore ?? 0.3;

  const docs = listVectorDocuments(ownerId, threadId);
  const results: VectorSearchResult[] = [];

  for (const doc of docs) {
    const chunks = getVectorDocumentChunks(doc.id);
    for (const chunk of chunks) {
      const emb = Array.isArray(chunk.embedding) ? chunk.embedding : Array.from(chunk.embedding);
      const score = cosineSimilarity(queryEmbedding, emb);
      if (score >= minScore) {
        results.push({ chunk, document: doc, score });
      }
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, topK);
}

/*═════════════════════════════════════════════════════════════════════════════
  Autonomous Agent Chain (Fitur 3) — CRUD
══════════════════════════════════════════════════════════════════════════════*/
interface AgentChainRow {
  id: string;
  owner_id: string;
  thread_id: string | null;
  topic: string;
  status: string;
  current_step: string;
  steps_completed: string;
  max_iterations: number;
  current_iteration: number;
  input_prompt: string;
  plan_output: string | null;
  draft_output: string | null;
  review_output: string | null;
  final_output: string | null;
  errors: string;
  started_at: number;
  completed_at: number | null;
  iterations: string;
}

function mapAgentChain(row: AgentChainRow): AgentChainExecution {
  return {
    id: row.id,
    ownerId: row.owner_id,
    threadId: row.thread_id,
    topic: row.topic,
    status: row.status as AgentChainExecution["status"],
    currentStep: row.current_step as AgentChainStep,
    stepsCompleted: safeJsonParse<AgentChainStep[]>(row.steps_completed, []),
    maxIterations: row.max_iterations,
    currentIteration: row.current_iteration,
    inputPrompt: row.input_prompt,
    planOutput: row.plan_output ?? undefined,
    draftOutput: row.draft_output ?? undefined,
    reviewOutput: row.review_output ?? undefined,
    finalOutput: row.final_output ?? undefined,
    errors: safeJsonParse<string[]>(row.errors, []),
    startedAt: row.started_at,
    completedAt: row.completed_at ?? undefined,
    iterations: safeJsonParse<AgentChainIteration[]>(row.iterations, []),
  };
}

export function createAgentChainExecution(input: {
  ownerId?: string;
  threadId?: string | null;
  topic: string;
  inputPrompt: string;
  maxIterations?: number;
}): AgentChainExecution {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = Date.now();

  db.prepare(`
    INSERT INTO agent_chain_executions (
      id, owner_id, thread_id, topic, status, current_step,
      steps_completed, max_iterations, current_iteration,
      input_prompt, errors, started_at, iterations
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.ownerId ?? "",
    input.threadId ?? null,
    input.topic,
    "pending",
    "planner",
    JSON.stringify([]),
    input.maxIterations ?? 3,
    0,
    input.inputPrompt,
    JSON.stringify([]),
    now,
    JSON.stringify([])
  );

  return getAgentChainExecution(id)!;
}

export function getAgentChainExecution(id: string): AgentChainExecution | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM agent_chain_executions WHERE id = ?")
    .get(id) as unknown as AgentChainRow | undefined;
  if (!row) return null;
  return mapAgentChain(row);
}

export function updateAgentChainExecution(
  id: string,
  patch: Partial<
    Pick<
      AgentChainExecution,
      | "status"
      | "currentStep"
      | "stepsCompleted"
      | "currentIteration"
      | "planOutput"
      | "draftOutput"
      | "reviewOutput"
      | "finalOutput"
      | "errors"
      | "completedAt"
      | "iterations"
    >
  >
): AgentChainExecution | null {
  const db = getDb();
  const now = Date.now();

  const fields: string[] = [];
  const values: unknown[] = [];

  if (patch.status !== undefined) { fields.push("status = ?"); values.push(patch.status); }
  if (patch.currentStep !== undefined) { fields.push("current_step = ?"); values.push(patch.currentStep); }
  if (patch.stepsCompleted !== undefined) { fields.push("steps_completed = ?"); values.push(JSON.stringify(patch.stepsCompleted)); }
  if (patch.currentIteration !== undefined) { fields.push("current_iteration = ?"); values.push(patch.currentIteration); }
  if (patch.planOutput !== undefined) { fields.push("plan_output = ?"); values.push(patch.planOutput); }
  if (patch.draftOutput !== undefined) { fields.push("draft_output = ?"); values.push(patch.draftOutput); }
  if (patch.reviewOutput !== undefined) { fields.push("review_output = ?"); values.push(patch.reviewOutput); }
  if (patch.finalOutput !== undefined) { fields.push("final_output = ?"); values.push(patch.finalOutput); }
  if (patch.errors !== undefined) { fields.push("errors = ?"); values.push(JSON.stringify(patch.errors)); }
  if (patch.completedAt !== undefined) { fields.push("completed_at = ?"); values.push(patch.completedAt); }
  if (patch.iterations !== undefined) { fields.push("iterations = ?"); values.push(JSON.stringify(patch.iterations)); }

  if (fields.length === 0) return getAgentChainExecution(id);

  fields.push("updated_at = ?");
  values.push(now, id);

  db.prepare(`UPDATE agent_chain_executions SET ${fields.join(", ")} WHERE id = ?`).run(...(values as Array<string | number | null>));
  return getAgentChainExecution(id);
}

export function listAgentChainExecutions(ownerId?: string): AgentChainExecution[] {
  const db = getDb();
  const rows = ownerId
    ? (db.prepare("SELECT * FROM agent_chain_executions WHERE owner_id = ? ORDER BY started_at DESC").all(ownerId) as unknown as AgentChainRow[])
    : (db.prepare("SELECT * FROM agent_chain_executions ORDER BY started_at DESC").all() as unknown as AgentChainRow[]);
  return rows.map(mapAgentChain);
}

/*═════════════════════════════════════════════════════════════════════════════
  LAN Peer-to-Peer AI Mesh (Fitur 5) — CRUD
══════════════════════════════════════════════════════════════════════════════*/
interface MeshNodeRow {
  id: string;
  name: string;
  device_id: string;
  ip_address: string;
  port: number;
  status: string;
  capabilities: string;
  models: string;
  last_seen: number;
  latency_ms: number | null;
  is_host: number;
  max_concurrent_jobs: number;
  current_jobs: number;
  created_at: number;
  updated_at: number;
}

function mapMeshNode(row: MeshNodeRow): MeshNode {
  return {
    id: row.id,
    name: row.name,
    deviceId: row.device_id,
    ipAddress: row.ip_address,
    port: row.port,
    status: row.status as MeshNodeStatus,
    capabilities: safeJsonParse<string[]>(row.capabilities, []),
    models: safeJsonParse<string[]>(row.models, []),
    lastSeen: row.last_seen,
    latencyMs: row.latency_ms ?? null,
    isHost: Boolean(row.is_host),
    maxConcurrentJobs: row.max_concurrent_jobs,
    currentJobs: row.current_jobs,
  };
}

export function registerMeshNode(input: {
  id: string;
  name: string;
  deviceId: string;
  ipAddress: string;
  port: number;
  capabilities?: string[];
  models?: string[];
  isHost?: boolean;
  maxConcurrentJobs?: number;
}): MeshNode {
  const db = getDb();
  const now = Date.now();

  db.prepare(`
    INSERT INTO mesh_nodes (
      id, name, device_id, ip_address, port, status, capabilities,
      models, last_seen, latency_ms, is_host, max_concurrent_jobs,
      current_jobs, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'online', ?, ?, ?, null, ?, ?, 0, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      ip_address = excluded.ip_address,
      port = excluded.port,
      status = 'online',
      capabilities = excluded.capabilities,
      models = excluded.models,
      last_seen = excluded.last_seen,
      is_host = excluded.is_host,
      max_concurrent_jobs = excluded.max_concurrent_jobs,
      updated_at = excluded.updated_at
  `).run(
    input.id,
    input.name,
    input.deviceId,
    input.ipAddress,
    input.port,
    JSON.stringify(input.capabilities ?? []),
    JSON.stringify(input.models ?? []),
    now,
    input.isHost ? 1 : 0,
    input.maxConcurrentJobs ?? 3,
    now,
    now
  );

  return getMeshNode(input.id)!;
}

export function getMeshNode(id: string): MeshNode | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM mesh_nodes WHERE id = ?")
    .get(id) as unknown as MeshNodeRow | undefined;
  if (!row) return null;
  return mapMeshNode(row);
}

export function listMeshNodes(): MeshNode[] {
  const db = getDb();
  const now = Date.now();
  db.prepare(
    "UPDATE mesh_nodes SET status = 'unreachable' WHERE status != 'offline' AND last_seen < ?"
  ).run(now - 120_000);

  const rows = db
    .prepare("SELECT * FROM mesh_nodes ORDER BY last_seen DESC")
    .all() as unknown as MeshNodeRow[];
  return rows.map(mapMeshNode);
}

export function updateMeshNodeHeartbeat(id: string, latencyMs?: number): void {
  const db = getDb();
  const now = Date.now();
  db.prepare(
    "UPDATE mesh_nodes SET last_seen = ?, latency_ms = COALESCE(?, latency_ms), status = 'online', updated_at = ? WHERE id = ?"
  ).run(now, latencyMs ?? null, now, id);
}

interface MeshJobRow {
  id: string;
  requester_id: string;
  assignee_id: string | null;
  type: string;
  payload: string;
  status: string;
  result: string | null;
  error: string | null;
  created_at: number;
  started_at: number | null;
  completed_at: number | null;
  timeout_ms: number;
}

function mapMeshJob(row: MeshJobRow): MeshJob {
  return {
    id: row.id,
    requesterId: row.requester_id,
    assigneeId: row.assignee_id ?? undefined,
    type: row.type as MeshJob["type"],
    payload: safeJsonParse<Record<string, unknown>>(row.payload, {}),
    status: row.status as MeshJob["status"],
    result: row.result ? safeJsonParse<unknown>(row.result, null) : undefined,
    error: row.error ?? undefined,
    createdAt: row.created_at,
    startedAt: row.started_at ?? undefined,
    completedAt: row.completed_at ?? undefined,
    timeoutMs: row.timeout_ms,
  };
}

export function createMeshJob(input: {
  requesterId: string;
  type: MeshJob["type"];
  payload: Record<string, unknown>;
  timeoutMs?: number;
}): MeshJob {
  const db = getDb();
  const id = `mesh_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  const now = Date.now();

  db.prepare(`
    INSERT INTO mesh_jobs (id, requester_id, type, payload, status, created_at, timeout_ms)
    VALUES (?, ?, ?, ?, 'pending', ?, ?)
  `).run(id, input.requesterId, input.type, JSON.stringify(input.payload), now, input.timeoutMs ?? 30_000);

  return getMeshJob(id)!;
}

export function getMeshJob(id: string): MeshJob | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM mesh_jobs WHERE id = ?")
    .get(id) as unknown as MeshJobRow | undefined;
  if (!row) return null;
  return mapMeshJob(row);
}

export function listMeshJobs(requesterId?: string): MeshJob[] {
  const db = getDb();
  const rows = requesterId
    ? (db.prepare("SELECT * FROM mesh_jobs WHERE requester_id = ? ORDER BY created_at DESC").all(requesterId) as unknown as MeshJobRow[])
    : (db.prepare("SELECT * FROM mesh_jobs ORDER BY created_at DESC").all() as unknown as MeshJobRow[]);
  return rows.map(mapMeshJob);
}

export function updateMeshJob(
  id: string,
  patch: Partial<Pick<MeshJob, "status" | "assigneeId" | "result" | "error" | "startedAt" | "completedAt">>
): MeshJob | null {
  const db = getDb();
  const fields: string[] = [];
  const values: unknown[] = [];

  if (patch.status !== undefined) { fields.push("status = ?"); values.push(patch.status); }
  if (patch.assigneeId !== undefined) { fields.push("assignee_id = ?"); values.push(patch.assigneeId); }
  if (patch.result !== undefined) { fields.push("result = ?"); values.push(JSON.stringify(patch.result)); }
  if (patch.error !== undefined) { fields.push("error = ?"); values.push(patch.error); }
  if (patch.startedAt !== undefined) { fields.push("started_at = ?"); values.push(patch.startedAt); }
  if (patch.completedAt !== undefined) { fields.push("completed_at = ?"); values.push(patch.completedAt); }

  if (fields.length === 0) return getMeshJob(id);

  db.prepare(`UPDATE mesh_jobs SET ${fields.join(", ")} WHERE id = ?`).run(...(values as Array<string | number | null>), id);
  return getMeshJob(id);
}
