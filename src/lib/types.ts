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
  personaId?: string;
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

/*─────────────────────────────────────────────────────────────────────────────
  Chrome Built-in AI Model Manager (Fitur 1)
─────────────────────────────────────────────────────────────────────────────*/
export type ChromeModelStatus =
  | "not-installed"
  | "downloading"
  | "ready"
  | "error"
  | "updating";

export interface ChromeOnDeviceModel {
  id: string;
  name: string;
  displayName: string;
  version?: string;
  sizeBytes?: number;
  status: ChromeModelStatus;
  progress?: number; // 0-100
  capabilities: string[]; // e.g. ["text", "image", "audio"]
  minChromeVersion?: number;
  enabledFlags?: string[];
  lastCheckedAt: number;
  errorMessage?: string;
  autoDownload?: boolean;
}

/*─────────────────────────────────────────────────────────────────────────────
  Offline Vector RAG (Fitur 2)
─────────────────────────────────────────────────────────────────────────────*/
export interface VectorDocument {
  id: string;
  ownerId: string;
  threadId?: string | null;
  title: string;
  content: string;
  mimeType: string;
  chunkCount: number;
  charCount: number;
  embeddingModel: string;
  createdAt: number;
  updatedAt: number;
}

export interface VectorChunk {
  id: string;
  documentId: string;
  chunkIndex: number;
  text: string;
  embedding: Float32Array | number[];
  tokenCount?: number;
  createdAt: number;
}

export interface VectorSearchResult {
  chunk: VectorChunk;
  document: VectorDocument;
  score: number; // cosine similarity 0-1
}

export interface VectorSearchOptions {
  query?: string;
  ownerId?: string;
  threadId?: string | null;
  topK?: number;
  minScore?: number;
  embeddingModel?: string;
}

/*─────────────────────────────────────────────────────────────────────────────
  Autonomous Agent Chain (Fitur 3)
─────────────────────────────────────────────────────────────────────────────*/
export type AgentChainStep =
  | "planner"
  | "builder"
  | "reviewer"
  | "executor"
  | "finalizer";

export interface AgentChainExecution {
  id: string;
  ownerId: string;
  threadId?: string | null;
  topic: string;
  status: "pending" | "running" | "completed" | "failed" | "cancelled";
  currentStep: AgentChainStep;
  stepsCompleted: AgentChainStep[];
  maxIterations: number;
  currentIteration: number;
  inputPrompt: string;
  planOutput?: string;
  draftOutput?: string;
  reviewOutput?: string;
  finalOutput?: string;
  errors: string[];
  startedAt: number;
  completedAt?: number;
  iterations: AgentChainIteration[];
}

export interface AgentChainIteration {
  iteration: number;
  step: AgentChainStep;
  prompt: string;
  output: string;
  tokenUsage: number;
  durationMs: number;
  success: boolean;
  error?: string;
}

/*─────────────────────────────────────────────────────────────────────────────
  LAN Peer-to-Peer AI Mesh (Fitur 5)
─────────────────────────────────────────────────────────────────────────────*/
export type MeshNodeStatus = "online" | "offline" | "busy" | "unreachable";

export interface MeshNode {
  id: string;
  name: string;
  deviceId: string;
  ipAddress: string;
  port: number;
  status: MeshNodeStatus;
  capabilities: string[]; // e.g. ["chrome-ai", "local-tts", "vector-rag"]
  models: string[]; // available model IDs
  lastSeen: number;
  latencyMs: number | null;
  isHost: boolean; // can relay jobs to other peers
  maxConcurrentJobs: number;
  currentJobs: number;
}

export interface MeshJob {
  id: string;
  requesterId: string;
  assigneeId?: string;
  type: "inference" | "embedding" | "tts" | "stt" | "vision";
  payload: Record<string, unknown>;
  status: "pending" | "assigned" | "running" | "completed" | "failed" | "timeout";
  result?: unknown;
  error?: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  timeoutMs: number;
}

export interface MeshDiscoveryConfig {
  broadcastPort: number;
  heartbeatIntervalMs: number;
  peerTimeoutMs: number;
  maxPeers: number;
}
