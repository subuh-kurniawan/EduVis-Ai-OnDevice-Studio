export type ChatMode = "genui" | "chat" | "agent" | "council";

export interface AttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: "image" | "document";
  /** Human-readable metadata label, e.g. '1024×768 · JPEG' or '8 hal · PDF' */
  metaLabel?: string;
  /** Data URL for images (for vision models and thumbnail preview) */
  dataUrl?: string;
  /** Extracted plain text for documents/code/CSV/JSON/PDF/DOCX/XLSX/PPTX */
  textContent?: string;
  /** Optional linked local knowledge document ID */
  documentId?: string;
}

export interface ToolCallRecord {
  id: string;
  name: string;
  args: Record<string, unknown>;
  result?: unknown;
  error?: string;
  status: "running" | "done" | "error";
  durationMs?: number;
}

export interface MessageMetrics {
  model: string;
  autoModelReason?: string;
  mode: ChatMode;
  ttftMs: number | null;
  totalMs: number;
  outputTokens: number;
  tokensPerSec: number;
  truncated?: boolean;
  effectiveMaxTokens?: number;
  ragHits?: Array<{
    index?: number;
    docId?: string;
    docName: string;
    section?: string;
    chunkIndex?: number;
    score: number;
    excerpt?: string;
  }>;
}

export interface StoredMessage {
  id: string;
  threadId: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  attachments: AttachmentItem[];
  toolCalls: ToolCallRecord[];
  metrics?: MessageMetrics;
  createdAt: number;
}

export interface ThreadSettings {
  model: string;
  mode: ChatMode;
  personaId: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  topP: number;
  useLocalRag: boolean;
  ragTopK?: number;
  ragScope?: "thread" | "all";
  useLocalTools: boolean;
  useLocalMemory?: boolean;
}

export type MemoryCategory = "profil" | "preferensi" | "proyek" | "fakta";

export interface MemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PromptTemplate {
  id: string;
  title: string;
  shortcut: string;
  category: string;
  mode?: ChatMode;
  template: string;
  createdAt: number;
  updatedAt: number;
}

export type ThreadFolder = "umum" | "kerja" | "riset" | "coding" | "kreatif";

export interface ThreadSummary extends ThreadSettings {
  id: string;
  ownerId?: string;
  title: string;
  pinned: boolean;
  folder?: ThreadFolder;
  messageCount: number;
  lastMessagePreview: string;
  createdAt: number;
  updatedAt: number;
}

export interface ThreadSessionSummary {
  id: string;
  label: string;
  customLabel?: string;
  clientIp?: string;
  threadCount: number;
  messageCount: number;
  documentCount: number;
  memoryCount: number;
  lastSeenAt: number;
  lastActivityAt: number | null;
  isCurrent?: boolean;
}

export interface BookmarkItem {
  id: string;
  threadId: string;
  threadTitle: string;
  messageId: string;
  snippet: string;
  createdAt: number;
}

export interface SystemTelemetry {
  platform: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  loadAvg1m: number;
  totalMemGB: number;
  usedMemGB: number;
  memUsedPct: number;
  dbSizeBytes: number;
  counts: {
    threads: number;
    messages: number;
    documents: number;
    memories: number;
    prompts: number;
    bookmarks: number;
  };
}

export interface ThreadDetail extends ThreadSummary {
  messages: StoredMessage[];
}

export interface KnowledgeDocument {
  id: string;
  threadId: string | null;
  name: string;
  mimeType: string;
  size: number;
  chunkCount: number;
  charCount: number;
  preview: string;
  createdAt: number;
}

export interface ArtifactItem {
  id: string;
  messageId: string;
  title: string;
  kind: "code" | "html" | "svg" | "mermaid" | "chart" | "openui" | "markdown";
  language?: string;
  content: string;
}

export interface LiteRTStatus {
  online: boolean;
  baseURL: string;
  latencyMs: number | null;
  models: string[];
  defaultModel: string;
  busy?: boolean;
  queueLength?: number;
  error?: string;
  checkedAt: number;
}

export interface PersonaPreset {
  id: string;
  name: string;
  shortName: string;
  description: string;
  recommendedMode: ChatMode;
  temperature: number;
  systemPrompt: string;
  preferredTools?: string[];
  recommendedMaxTokens?: number;
}

export type StreamEvent =
  | {
      type: "meta";
      model: string;
      mode: ChatMode;
      startedAt: number;
      autoModelReason?: string;
      ragHits?: Array<{
        index?: number;
        docId?: string;
        docName: string;
        section?: string;
        chunkIndex?: number;
        score: number;
        excerpt?: string;
      }>;
    }
  | { type: "queue"; position: number }
  | { type: "reasoning"; delta: string }
  | { type: "tool-call"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool-result"; id: string; name: string; result?: unknown; error?: string; durationMs: number }
  | { type: "text"; delta: string }
  | { type: "done"; metrics: MessageMetrics; content: string; reasoning?: string }
  | { type: "error"; message: string };

export interface MiniAppItem {
  id: string;
  title: string;
  source: string;
  state: Record<string, unknown>;
  sourceMessageId?: string;
  createdAt: number;
  updatedAt: number;
}
