"use client";
import {
  chromeOnDeviceFetch,
  detectLanguageWithChromeAI,
  startChromeHostRelayWorker,
} from "@/lib/chrome-ondevice-client";
import { translateUi } from "@/lib/localization";

import {
  exportThreadAsMarkdown,
  extractArtifactsFromMessages,
  extractOpenUISource,
} from "@/lib/artifacts";
import { MINI_APPS_UPDATED_EVENT } from "./mini-app-shelf";
import { copyTextToClipboard } from "@/lib/clipboard";
import { downloadText } from "@/lib/download";
import {
  buildWordCompatibleHtmlExport,
  collectExportStyles,
  snapshotRenderedConversation,
} from "@/lib/conversation-export";
import { buildStandaloneHtmlExport, profileTabularText } from "@/lib/data-profiler";
import { processUploadedFile } from "@/lib/document-processor";
import { ensureChartJs, ensureKatex } from "@/lib/vendor-loader";
import {
  cleanTextForSpeech,
  getSecureLanHint,
  speakWithBrowserSpeech,
  startOfflineMicRecording,
  stopBrowserSpeech,
  StreamingLocalTtsQueue,
  type OfflineMicSession,
} from "@/lib/local-audio";
import { buildTtsRequestPayload, loadTtsPreferences } from "@/lib/tts-preferences";
import { DEFAULT_THREAD_SETTINGS, getPersonaById } from "@/lib/personas";
import {
  createBrowserUUID,
  getOrCreateBrowserSessionId,
  installBrowserSessionFetch,
} from "@/lib/browser-session-client";
import { getContextualFollowUps } from "@/lib/followups";
import { detectPromptIntent } from "@/lib/intent-router";
import {
  downloadSingleResponseFile,
  RESPONSE_TRANSFORM_PRESETS,
  stripMarkdownToPlainText,
} from "@/lib/response-actions";
import { getContextualStarters } from "@/lib/starters";
import { useWorkspaceTheme } from "@/lib/theme";
import { useLocale } from "@/lib/localization";
import type {
  ArtifactItem,
  AttachmentItem,
  BookmarkItem,
  ChatMode,
  KnowledgeDocument,
  LiteRTStatus,
  MemoryCategory,
  MemoryItem,
  MessageMetrics,
  PromptTemplate,
  StoredMessage,
  ThreadDetail,
  ThreadFolder,
  ThreadSettings,
  ThreadSummary,
  ToolCallRecord,
} from "@/lib/types";
import { parseStreamEventLine } from "@/lib/stream-event";
import type { WorkspaceSyncEvent } from "@/lib/sync-bus";
import { ThemeProvider } from "@openuidev/intelligent-ui-library";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { CommandPalette } from "./command-palette";
import { LanShareDialog } from "./lan-qr-code";
import {
  extractMemoryCandidate,
  LOCAL_WORKFLOW_CHAINS,
} from "@/lib/workflows";
import {
  CameraIcon,
  ChatIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  CpuIcon,
  DatabaseIcon,
  DownloadIcon,
  EditIcon,
  FileTextIcon,
  LayersIcon,
  MicIcon,
  MoreHorizontalIcon,
  PanelRightIcon,
  PaperclipIcon,
  PrinterIcon,
  QrCodeIcon,
  RadioWaveIcon,
  RefreshIcon,
  ScreenShareIcon,
  SendIcon,
  SidebarIcon,
  SlidersIcon,
  SparklesIcon,
  StopIcon,
  VolumeIcon,
  VolumeOffIcon,
  WrenchIcon,
} from "./icons";
import { GeminiLiveModal } from "./gemini-live-modal";
import { InspectorPanel, type InspectorTab } from "./inspector-panel";
import { CameraCaptureDialog, ImageLightboxDialog } from "./media-dialogs";
import { MessageRenderer } from "./message-renderer";
import { ModelArenaModal } from "./model-arena-modal";
import { PodcastStudioModal } from "./podcast-studio-modal";
import { SessionManagerDialog } from "./session-manager-dialog";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { WorkspaceSidebar } from "./workspace-sidebar";

const MODEL_STORAGE_KEY = "litert_openui_model";
const CONVERSATION_FONT_SIZE_KEY = "litert_openui_conversation_font_size";
const DEFAULT_CONVERSATION_FONT_SIZE = 14;
const MIN_CONVERSATION_FONT_SIZE = 12;
const MAX_CONVERSATION_FONT_SIZE = 22;

type AutoReadMessageStatusName = "queued" | "speaking" | "done" | "stopped";

const MODE_HELP: Record<ChatMode, { label: string; description: string }> = {
  genui: {
    label: "GenUI",
    description: "Buat UI interaktif seperti kartu, formulir, atau aplikasi mini—bukan hanya jawaban teks.",
  },
  chat: {
    label: "Chat",
    description: "Untuk tanya-jawab umum: jawaban teks/Markdown, dengan diagram dan grafik dirender otomatis.",
  },
  agent: {
    label: "Agent",
    description: "Untuk tugas yang perlu alat lokal: menghitung, mencari dokumen, atau menganalisis data.",
  },
  council: {
    label: "Tim Agen",
    description: "Untuk tugas kompleks: tiga agen merencanakan, mengerjakan, lalu meninjau hasil.",
  },
};

function postNativeModeHint(mode: ChatMode, action: "modeChanged" | "modeHintChanged" = "modeChanged") {
  const bridge = (
    window as unknown as {
      webkit?: { messageHandlers?: { litertNative?: { postMessage: (message: unknown) => void } } };
    }
  ).webkit?.messageHandlers?.litertNative;
  if (!bridge) return;

  document.documentElement.dataset.litertNativeShell = "true";
  bridge.postMessage({ action, mode });
}

function postNativeConversationFontSize(size: number) {
  const bridge = (
    window as unknown as {
      webkit?: { messageHandlers?: { litertNative?: { postMessage: (message: unknown) => void } } };
    }
  ).webkit?.messageHandlers?.litertNative;
  bridge?.postMessage({ action: "conversationFontSizeChanged", size });
}

const VISION_QUICK_PROMPTS = [
  { label: "Ekstrak Teks (OCR)", prompt: "Ekstrak seluruh teks yang terlihat pada gambar ini secara akurat dan pertahankan strukturnya." },
  { label: "Jelaskan Detail", prompt: "Jelaskan secara rinci apa yang terlihat pada gambar ini, termasuk objek, konteks, dan detail pentingnya." },
  { label: "Ubah ke Tabel", prompt: "Ekstrak data atau informasi terstruktur pada gambar ini menjadi tabel Markdown yang rapi." },
  { label: "Analisis UI / Kode", prompt: "Analisis tampilan UI atau potongan kode pada gambar ini dan berikan saran perbaikan teknis." },
];

const DOC_QUICK_PROMPTS = [
  { label: "Ringkas Poin Utama", prompt: "Ringkas isi dokumen yang dilampirkan menjadi poin-poin eksekutif yang jelas dan terstruktur." },
  { label: "Ekstrak Data & Angka", prompt: "Ekstrak seluruh angka penting, metrik, tanggal, dan tabel dari dokumen ini." },
  { label: "Buat Kuis Flashcard", prompt: "Buatkan 5 kartu Flashcard interaktif berdasarkan materi utama dari dokumen ini." },
  { label: "Audit & Temuan", prompt: "Lakukan analisis kritis terhadap dokumen ini: soroti risiko, kejanggalan, atau rekomendasi tindak lanjut." },
];

const SLASH_COMMANDS: Array<{
  cmd: string;
  label: string;
  mode?: ChatMode;
  template?: string;
  action?: "live" | "arena" | "podcast" | "shortcuts" | "new" | "remember" | "summarize";
}> = [
  { cmd: "/mermaid", label: "Diagram Mermaid otomatis", mode: "chat", template: "Buatkan diagram ```mermaid untuk: " },
  { cmd: "/diagram", label: "Alias /mermaid — Diagram arsitektur/alur", mode: "chat", template: "Buatkan diagram ```mermaid untuk: " },
  { cmd: "/html", label: "Aplikasi HTML Live Sandbox", mode: "chat", template: "Buatkan satu blok ```html lengkap dan interaktif untuk: " },
  { cmd: "/chart", label: "Grafik Chart.js otomatis", mode: "chat", template: "Buatkan grafik ```chartjs JSON yang valid untuk: " },
  { cmd: "/council", label: "Tim 3 Agen (Perencana → Eksekutor → Peninjau)", mode: "council", template: "" },
  { cmd: "/agent", label: "Mode Agent & Tools Lokal (JS Runner, Memori, RAG)", mode: "agent", template: "" },
  { cmd: "/genui", label: "Mode Generative UI Interaktif", mode: "genui", template: "" },
  { cmd: "/chat", label: "Mode Chat & Auto-Renderer standar", mode: "chat", template: "" },
  { cmd: "/remember", label: "Simpan fakta/preferensi langsung ke Memori SQLite", action: "remember", template: "/remember " },
  { cmd: "/summarize", label: "Ringkas percakapan aktif secara eksekutif", action: "summarize" },
  { cmd: "/new", label: "Buat percakapan baru", action: "new" },
  { cmd: "/arena", label: "Buka Arena Perbandingan 2 Model Lokal (A/B)", action: "arena" },
  { cmd: "/podcast", label: "Buat Podcast Audio 2 Host (NotebookLM Lokal)", action: "podcast" },
  { cmd: "/live", label: "Buka Mode Percakapan Suara & Vision Live", action: "live" },
  { cmd: "/shortcuts", label: "Lihat Daftar Pintasan Keyboard (⌘/)", action: "shortcuts" },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function loadStandaloneKatexStyles(): Promise<string> {
  const stylesheetResponse = await fetch("/vendor/katex.min.css");
  if (!stylesheetResponse.ok) {
    throw new Error(`CSS KaTeX mengembalikan HTTP ${stylesheetResponse.status}.`);
  }
  let stylesheet = await stylesheetResponse.text();
  const fontPaths = Array.from(
    new Set(
      Array.from(
        stylesheet.matchAll(/url\((?:["']?)(fonts\/[^)"']+\.woff2)(?:["']?)\)/g),
        (match) => match[1]!,
      ),
    ),
  );
  const embeddedFonts = await Promise.all(
    fontPaths.map(async (fontPath) => {
      const response = await fetch(`/vendor/${fontPath}`);
      if (!response.ok) {
        throw new Error(`Font KaTeX ${fontPath} mengembalikan HTTP ${response.status}.`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      }
      return [fontPath, `data:font/woff2;base64,${btoa(binary)}`] as const;
    }),
  );

  for (const [fontPath, dataUrl] of embeddedFonts) {
    stylesheet = stylesheet.replaceAll(`url(${fontPath})`, `url("${dataUrl}")`);
  }
  return stylesheet.replace(/,url\(fonts\/[^)]+\)\s*format\("(?:woff|truetype)"\)/g, "");
}

if (typeof window !== "undefined") {
  installBrowserSessionFetch();
}

/**
 * Mendeduplikasi array pesan berdasarkan `id` dengan mempertahankan urutan kemunculan pertama
 * untuk mencegah key React ganda saat event SSE dan mutasi lokal tiba hampir bersamaan.
 */
function dedupeMessagesById(list: StoredMessage[]): StoredMessage[] {
  if (list.length <= 1) return list;
  const seen = new Set<string>();
  const out: StoredMessage[] = [];
  for (const item of list) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

export default function LiteRTWorkspace() {
  const { locale, setLocale } = useLocale();
  const { preference: themePref, resolved: resolvedTheme, systemTheme, setPreference: setThemePref, toggleQuickTheme } =
    useWorkspaceTheme();

  // Layout state
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("artifacts");
  const [commandOpen, setCommandOpen] = useState(false);
  const [sessionManagerOpen, setSessionManagerOpen] = useState(false);
  const [isNativeAdmin, setIsNativeAdmin] = useState(false);

  // Server & models state
  const [status, setStatus] = useState<LiteRTStatus | null>(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);

  // Threads & active conversation
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [activeThreadOwnerId, setActiveThreadOwnerId] = useState<string | null>(null);
  const [inspectedSessionLabel, setInspectedSessionLabel] = useState<string | null>(null);
  const [activeTitle, setActiveTitle] = useState("Percakapan Baru");
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const messagesRef = useRef<StoredMessage[]>([]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const [settings, setSettings] = useState<ThreadSettings>(DEFAULT_THREAD_SETTINGS);
  const [conversationFontSize, setConversationFontSize] = useState(DEFAULT_CONVERSATION_FONT_SIZE);
  const [isCompactHeader, setIsCompactHeader] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 520px)");
    const updateCompactHeader = () => setIsCompactHeader(mediaQuery.matches);
    updateCompactHeader();
    mediaQuery.addEventListener("change", updateCompactHeader);
    return () => mediaQuery.removeEventListener("change", updateCompactHeader);
  }, []);

  // Documents (RAG) & composer attachments
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [pendingAttachments, setPendingAttachments] = useState<AttachmentItem[]>([]);
  const [inputText, setInputText] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [processingFileName, setProcessingFileName] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [liveOpen, setLiveOpen] = useState(false);
  const [arenaOpen, setArenaOpen] = useState(false);
  const [podcastOpen, setPodcastOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [lanShareOpen, setLanShareOpen] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<AttachmentItem | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgText, setEditingMsgText] = useState("");
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const [windowDragging, setWindowDragging] = useState(false);

  // Local Memories, Bookmarks & Prompt Library state
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [promptTemplates, setPromptTemplates] = useState<PromptTemplate[]>([]);

  // Offline Dictation (ASR) & Auto-Read Streaming TTS state
  const [isDictating, setIsDictating] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [autoReadTts, setAutoReadTts] = useState(false);
  const autoReadTtsRef = useRef(false);
  const [isAutoTtsSpeaking, setIsAutoTtsSpeaking] = useState(false);
  const [autoReadStatuses, setAutoReadStatuses] = useState<
    Record<string, AutoReadMessageStatusName>
  >({});
  const micSessionRef = useRef<OfflineMicSession | null>(null);
  const streamingTtsRef = useRef<StreamingLocalTtsQueue | null>(null);
  const autoReadMessageIdRef = useRef<string | null>(null);

  // Streaming & live telemetry state
  const [isStreaming, setIsStreaming] = useState(false);
  const [queuePosition, setQueuePosition] = useState<number | null>(null);

  // Collaborative presence (live cursors / online users via SSE sync-bus)
  const [, setPresenceUsers] = useState<
    Map<
      string,
      { userName: string; cursorX?: number; cursorY?: number; lastSeenAt: number }
    >
  >(new Map());
  const sessionIdRef = useRef<string>("");
  const sseRetryCountRef = useRef(0);
  const sseReconnectTimeoutRef = useRef<number | null>(null);
  const [liveSpeed, setLiveSpeed] = useState<number | null>(null);
  const [activeRagHits, setActiveRagHits] = useState<NonNullable<MessageMetrics["ragHits"]>>([]);
  const [responseVersions, setResponseVersions] = useState<
    Record<
      string,
      Array<{
        content: string;
        reasoning?: string;
        metrics?: MessageMetrics;
      }>
    >
  >({});
  const [responseVersionIdx, setResponseVersionIdx] = useState<Record<string, number>>({});
  const [workflowProgress, setWorkflowProgress] = useState<string | null>(null);
  const [memorySuggestion, setMemorySuggestion] = useState<{
    content: string;
    category: "fakta" | "preferensi" | "proyek";
  } | null>(null);
  const [slashActiveIdx, setSlashActiveIdx] = useState(0);
  const [dismissedIntentKey, setDismissedIntentKey] = useState("");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string>("");
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [openMsgMenuId, setOpenMsgMenuId] = useState<string | null>(null);
  const [openTransformMenuId, setOpenTransformMenuId] = useState<string | null>(null);
  const [msgFeedback, setMsgFeedback] = useState<Record<string, "up" | "down">>({});
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [speakingLoadingMsgId, setSpeakingLoadingMsgId] = useState<string | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsAudioUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);

  const createAutoTtsQueue = useCallback(() => {
    let queue: StreamingLocalTtsQueue | null = null;
    const prefs = loadTtsPreferences();
    queue = new StreamingLocalTtsQueue(prefs.voiceId, {
      speed: prefs.speed,
      style: prefs.style,
      onSpeakingChange: (speaking) => {
        setIsAutoTtsSpeaking(speaking);
        const messageId = autoReadMessageIdRef.current;
        if (messageId) {
          setAutoReadStatuses((current) => ({
            ...current,
            [messageId]: speaking ? "speaking" : "queued",
          }));
        }
      },
      onQueueComplete: () => {
        const messageId = autoReadMessageIdRef.current;
        if (messageId) {
          setAutoReadStatuses((current) => ({ ...current, [messageId]: "done" }));
        }
        autoReadMessageIdRef.current = null;
        setIsAutoTtsSpeaking(false);
        if (streamingTtsRef.current === queue) streamingTtsRef.current = null;
      },
    });
    return queue;
  }, []);

  const stopAutoReadTts = useCallback(() => {
    const messageId = autoReadMessageIdRef.current;
    streamingTtsRef.current?.stop();
    streamingTtsRef.current = null;
    autoReadMessageIdRef.current = null;
    setIsAutoTtsSpeaking(false);
    if (messageId) {
      setAutoReadStatuses((current) => ({ ...current, [messageId]: "stopped" }));
    }
  }, []);

  const stopActiveTts = useCallback(() => {
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    if (ttsAudioRef.current) {
      ttsAudioRef.current.onended = null;
      ttsAudioRef.current.onerror = null;
      ttsAudioRef.current.pause();
      ttsAudioRef.current = null;
    }
    if (ttsAudioUrlRef.current) {
      URL.revokeObjectURL(ttsAudioUrlRef.current);
      ttsAudioUrlRef.current = null;
    }
    stopBrowserSpeech();
    setSpeakingLoadingMsgId(null);
    setSpeakingMsgId(null);
  }, []);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      micSessionRef.current?.cancel();
      micSessionRef.current = null;
      stopActiveTts();
      streamingTtsRef.current?.stop();
    };
  }, [stopActiveTts]);

  // Artifacts state
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [pinnedArtifact, setPinnedArtifact] = useState<ArtifactItem | null>(null);

  const feedRef = useRef<HTMLElement>(null);
  const smoothWheelFrameRef = useRef<number | null>(null);
  const smoothWheelTargetRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composerFileInputRef = useRef<HTMLInputElement>(null);
  const knowledgeFileInputRef = useRef<HTMLInputElement>(null);
  const knowledgeFolderInputRef = useRef<HTMLInputElement>(null);
  const [forkOriginLabel, setForkOriginLabel] = useState<string | null>(null);

  const handleFeedWheel = useCallback((event: WheelEvent) => {
    const el = feedRef.current;
    if (!el) return;

    if (event.deltaY >= 0) {
      if (smoothWheelFrameRef.current !== null) {
        window.cancelAnimationFrame(smoothWheelFrameRef.current);
        smoothWheelFrameRef.current = null;
      }
      smoothWheelTargetRef.current = null;
      return;
    }

    if (
      el.scrollTop <= 0 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    event.preventDefault();

    const deltaScale =
      event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? el.clientHeight : 1;
    const delta = event.deltaY * deltaScale;
    const target =
      (smoothWheelTargetRef.current ?? el.scrollTop) + delta;
    smoothWheelTargetRef.current = Math.max(0, target);

    if (smoothWheelFrameRef.current !== null) {
      window.cancelAnimationFrame(smoothWheelFrameRef.current);
    }

    const startTop = el.scrollTop;
    const startTime = performance.now();
    const duration = 180;

    const animate = (timestamp: number) => {
      const targetTop = smoothWheelTargetRef.current;
      if (targetTop === null) return;

      const progress = Math.min(1, (timestamp - startTime) / duration);
      const eased = 1 - (1 - progress) ** 3;
      el.scrollTop = startTop + (targetTop - startTop) * eased;

      if (progress < 1) {
        smoothWheelFrameRef.current = window.requestAnimationFrame(animate);
      } else {
        smoothWheelFrameRef.current = null;
        smoothWheelTargetRef.current = null;
      }
    };

    smoothWheelFrameRef.current = window.requestAnimationFrame(animate);
  }, []);

  useEffect(() => {
    const feed = feedRef.current;
    if (!feed) return;

    feed.addEventListener("wheel", handleFeedWheel, { passive: false });
    return () => {
      feed.removeEventListener("wheel", handleFeedWheel);
      if (smoothWheelFrameRef.current !== null) {
        window.cancelAnimationFrame(smoothWheelFrameRef.current);
      }
      smoothWheelFrameRef.current = null;
      smoothWheelTargetRef.current = null;
    };
  }, [handleFeedWheel]);

  const artifacts = useMemo(() => {
    const base = extractArtifactsFromMessages(messages);
    let result: ArtifactItem[] = base;
    if (
      pinnedArtifact &&
      pinnedArtifact.id === selectedArtifactId &&
      !base.some((a) => a.id === pinnedArtifact.id)
    ) {
      result = [...base, pinnedArtifact];
    }
    return result;
  }, [messages, pinnedArtifact, selectedArtifactId]);

  // O(N) single-pass lookup of the latest prior OpenUI source per assistant message (avoids O(N^2) during streaming)
  const previousOpenUISourceByMsgId = useMemo(() => {
    const map = new Map<string, string>();
    let lastOpenUISource: string | undefined;
    for (const m of messages) {
      if (m.role !== "assistant" || !m.content) continue;
      if (lastOpenUISource) {
        map.set(m.id, lastOpenUISource);
      }
      const info = extractOpenUISource(m.content);
      if (info.isOpenUI && info.source.trim()) {
        lastOpenUISource = info.source;
      }
    }
    return map;
  }, [messages]);

  // Memoize dynamic contextual follow-up chips for the last assistant message (avoids regex work on every keystroke)
  const lastAssistantMsg = messages.length > 0 ? messages[messages.length - 1] : null;
  const lastMessageFollowUps = useMemo(() => {
    if (!lastAssistantMsg || lastAssistantMsg.role !== "assistant" || !lastAssistantMsg.content || isStreaming) {
      return [];
    }
    return getContextualFollowUps(lastAssistantMsg, artifacts, settings.mode);
  }, [lastAssistantMsg, artifacts, settings.mode, isStreaming]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? "" : prev));
    }, 3000);
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try {
        const savedSize = window.localStorage.getItem(CONVERSATION_FONT_SIZE_KEY);
        if (savedSize === null) return;

        const parsedSize = Number(savedSize);
        if (
          Number.isInteger(parsedSize) &&
          parsedSize >= MIN_CONVERSATION_FONT_SIZE &&
          parsedSize <= MAX_CONVERSATION_FONT_SIZE
        ) {
          setConversationFontSize(parsedSize);
        }
      } catch {
        showToast("Pengaturan ukuran teks tidak dapat dimuat dari penyimpanan lokal.");
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [showToast]);

  const handleConversationFontSizeChange = useCallback((value: string) => {
    const nextSize = Number(value);
    if (
      !Number.isInteger(nextSize) ||
      nextSize < MIN_CONVERSATION_FONT_SIZE ||
      nextSize > MAX_CONVERSATION_FONT_SIZE
    ) {
      return;
    }

    setConversationFontSize(nextSize);
    postNativeConversationFontSize(nextSize);
    try {
      window.localStorage.setItem(CONVERSATION_FONT_SIZE_KEY, String(nextSize));
    } catch {
      showToast("Ukuran teks berubah, tetapi tidak dapat disimpan di penyimpanan lokal.");
    }
  }, [showToast]);

  useEffect(() => {
    const handleNativeFontSizeChange = (event: Event) => {
      const size = (event as CustomEvent<{ size?: number }>).detail?.size;
      if (typeof size === "number") {
        handleConversationFontSizeChange(String(size));
      }
    };

    window.addEventListener("litert-native-font-size-change", handleNativeFontSizeChange);
    return () =>
      window.removeEventListener("litert-native-font-size-change", handleNativeFontSizeChange);
  }, [handleConversationFontSizeChange]);

  useEffect(() => {
    postNativeConversationFontSize(conversationFontSize);
  }, [conversationFontSize]);

  useEffect(() => {
    installBrowserSessionFetch();
    const frame = window.requestAnimationFrame(() => {
      if (window.matchMedia("(max-width: 860px)").matches) {
        setSidebarOpen(false);
      }
      const nativeBridge = (
        window as unknown as {
          webkit?: { messageHandlers?: { litertNative?: unknown } };
        }
      ).webkit?.messageHandlers?.litertNative;
      if (nativeBridge) {
        setIsNativeAdmin(true);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  // Load LiteRT-LM server status
  const refreshStatus = useCallback(async () => {
    setIsCheckingStatus(true);
    try {
      const res = await chromeOnDeviceFetch("/api/chat", { cache: "no-store" });
      const data = (await res.json()) as LiteRTStatus;
      setStatus(data);
      if (data.online && data.models.length > 0) {
        let savedModel: string | null = null;
        try {
          savedModel = window.localStorage.getItem(MODEL_STORAGE_KEY);
        } catch {
          // ignore
        }
        const preferred =
          (savedModel && (savedModel === "auto" || data.models.includes(savedModel)) && savedModel) ||
          data.defaultModel ||
          data.models[0]!;
        setSettings((prev) =>
          prev.model && (prev.model === "auto" || data.models.includes(prev.model))
            ? prev
            : { ...prev, model: preferred },
        );
      }
    } catch {
      setStatus({
        online: false,
        baseURL: "chrome://on-device-internals",
        latencyMs: null,
        models: [],
        defaultModel: "",
        error: "Gagal menghubungi API lokal Next.js.",
        checkedAt: Date.now(),
      });
    } finally {
      setIsCheckingStatus(false);
    }
  }, []);

  useEffect(() => startChromeHostRelayWorker(), []);

  // Load threads list
  const fetchThreads = useCallback(async (q?: string) => {
    const url = q?.trim() ? `/api/threads?q=${encodeURIComponent(q.trim())}` : "/api/threads";
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        setErrorBanner(`Gagal memuat riwayat percakapan dari SQLite (HTTP ${res.status}).`);
        return [];
      }
      const data = (await res.json()) as { threads: ThreadSummary[] };
      setThreads(data.threads);
      return data.threads;
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Kesalahan jaringan.";
      setErrorBanner(`Gagal memuat riwayat percakapan dari SQLite: ${detail}`);
      return [];
    }
  }, []);

  // Load documents list
  const fetchDocuments = useCallback(async (threadId?: string | null) => {
    const url = threadId
      ? `/api/documents?threadId=${encodeURIComponent(threadId)}`
      : "/api/documents";
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { documents: KnowledgeDocument[] };
    setDocuments(data.documents);
  }, []);

  const fetchMemories = useCallback(async () => {
    try {
      const res = await fetch("/api/memories", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { memories: MemoryItem[] };
      setMemories(data.memories);
    } catch {
      // ignore
    }
  }, []);

  const fetchPromptTemplates = useCallback(async () => {
    try {
      const res = await fetch("/api/prompts", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { prompts: PromptTemplate[] };
      setPromptTemplates(data.prompts);
    } catch {
      // ignore
    }
  }, []);

  const fetchBookmarks = useCallback(async () => {
    try {
      const res = await fetch("/api/bookmarks", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { bookmarks: BookmarkItem[] };
      setBookmarks(data.bookmarks);
    } catch {
      // ignore
    }
  }, []);

  const handleBookmarkMessage = useCallback(
    async (msg: StoredMessage) => {
      if (!activeThreadId) return;
      const res = await fetch("/api/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          threadId: activeThreadId,
          threadTitle: activeTitle,
          messageId: msg.id,
          snippet: msg.content.replace(/```[\s\S]*?```/g, "[kode]").trim().slice(0, 500),
        }),
      });
      if (res.ok) {
        await fetchBookmarks();
        showToast("Kutipan disimpan ke Favorit.");
      }
    },
    [activeThreadId, activeTitle, fetchBookmarks, showToast],
  );

  const handleDeleteBookmark = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/bookmarks/${id}`, { method: "DELETE" });
      if (res.ok) {
        await fetchBookmarks();
        showToast("Kutipan favorit dihapus.");
      }
    },
    [fetchBookmarks, showToast],
  );

  const handlePinMiniApp = useCallback(
    async (input: {
      title: string;
      source: string;
      state?: Record<string, unknown>;
      messageId: string;
    }) => {
      try {
        const res = await fetch("/api/mini-apps", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: input.title,
            source: input.source,
            state: input.state ?? {},
            sourceMessageId: input.messageId,
          }),
        });
        if (!res.ok) {
          showToast("Gagal menyimpan Mini-App lokal.");
          return;
        }
        const data = (await res.json()) as { app?: { id: string; title: string } };
        window.dispatchEvent(
          new CustomEvent(MINI_APPS_UPDATED_EVENT, {
            detail: { selectId: data.app?.id },
          }),
        );
        setInspectorTab("openui");
        setInspectorOpen(true);
        showToast(`Mini-App "${data.app?.title ?? input.title}" dipin ke SQLite.`);
      } catch {
        showToast("Gagal menyimpan Mini-App lokal.");
      }
    },
    [showToast],
  );

  const handleCreateMemory = useCallback(
    async (content: string, category: MemoryCategory) => {
      const res = await fetch("/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, category, enabled: true }),
      });
      if (res.ok) {
        await fetchMemories();
        showToast("Memori lokal disimpan.");
      }
    },
    [fetchMemories, showToast],
  );

  const handleToggleMemory = useCallback(
    async (id: string, enabled: boolean) => {
      const res = await fetch(`/api/memories/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (res.ok) await fetchMemories();
    },
    [fetchMemories],
  );

  const handleDeleteMemory = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/memories/${id}`, { method: "DELETE" });
      if (res.ok) {
        await fetchMemories();
        showToast("Memori dihapus.");
      }
    },
    [fetchMemories, showToast],
  );

  const handleCreatePromptTemplate = useCallback(
    async (input: {
      title: string;
      shortcut: string;
      category: string;
      mode?: ChatMode;
      template: string;
    }) => {
      const res = await fetch("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (res.ok) {
        await fetchPromptTemplates();
        showToast(`Template ${input.shortcut} disimpan.`);
      }
    },
    [fetchPromptTemplates, showToast],
  );

  const handleDeletePromptTemplate = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/prompts/${id}`, { method: "DELETE" });
      if (res.ok) {
        await fetchPromptTemplates();
        showToast("Template prompt dihapus.");
      }
    },
    [fetchPromptTemplates, showToast],
  );

  // Select and load a thread
  const isStreamingRef = useRef(isStreaming);
  const sendingTurnRef = useRef(false);
  const lastLocalMutationAtRef = useRef(0);
  const activeThreadIdRef = useRef(activeThreadId);
  const searchQueryRef = useRef(searchQuery);
  useEffect(() => {
    isStreamingRef.current = isStreaming;
    activeThreadIdRef.current = activeThreadId;
    searchQueryRef.current = searchQuery;
  }, [isStreaming, activeThreadId, searchQuery]);

  const selectSeqRef = useRef(0);
  const selectThread = useCallback(
    async (id: string, inspectedLabel: string | null = null) => {
      const seq = ++selectSeqRef.current;
      if (isStreamingRef.current || sendingTurnRef.current) {
        abortRef.current?.abort();
      }
      stopAutoReadTts();
      stopActiveTts();
      setErrorBanner(null);
      setActiveRagHits([]);
      setForkOriginLabel(null);
      setEditingMsgId(null);
      setPinnedArtifact(null);
      setResponseVersions({});
      setResponseVersionIdx({});
      setAutoReadStatuses({});
      const res = await fetch(`/api/threads/${id}`, { cache: "no-store" });
      if (!res.ok || seq !== selectSeqRef.current) return;
      const data = (await res.json()) as { thread: ThreadDetail };
      if (seq !== selectSeqRef.current) return;
      const t = data.thread;
      activeThreadIdRef.current = t.id;
      setActiveThreadId(t.id);
      setActiveThreadOwnerId(t.ownerId ?? null);
      setInspectedSessionLabel(inspectedLabel);
      setActiveTitle(t.title);
      setMessages(t.messages);
      setSettings((prev) => ({
        ...prev,
        model: t.model || status?.defaultModel || "",
        mode: t.mode,
        personaId: t.personaId,
        systemPrompt: t.systemPrompt || DEFAULT_THREAD_SETTINGS.systemPrompt,
        temperature: t.temperature,
        maxTokens: t.maxTokens,
        topP: t.topP,
        useLocalRag: t.useLocalRag,
        useLocalTools: t.useLocalTools,
      }));
      void fetchDocuments(t.id);
      if (typeof window !== "undefined" && window.innerWidth <= 860) {
        setSidebarOpen(false);
      }
    },
    [status?.defaultModel, fetchDocuments, stopActiveTts, stopAutoReadTts],
  );

  // Initial bootstrap
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await chromeOnDeviceFetch("/api/chat", { cache: "no-store" });
        const data = (await res.json()) as LiteRTStatus;
        if (!active) return;
        setStatus(data);
        if (data.online && data.models.length > 0) {
          let savedModel: string | null = null;
          try {
            savedModel = window.localStorage.getItem(MODEL_STORAGE_KEY);
          } catch {
            // ignore
          }
          const preferred =
            (savedModel && (savedModel === "auto" || data.models.includes(savedModel)) && savedModel) ||
            data.defaultModel ||
            data.models[0]!;
          setSettings((prev) =>
            prev.model && (prev.model === "auto" || data.models.includes(prev.model))
              ? prev
              : { ...prev, model: preferred },
          );
        }
      } catch {
        if (!active) return;
        setStatus({
          online: false,
          baseURL: "chrome://on-device-internals",
          latencyMs: null,
          models: [],
          defaultModel: "",
          error: "Gagal menghubungi API lokal Next.js.",
          checkedAt: Date.now(),
        });
      }

      if (!active) return;
      await Promise.all([
        fetchDocuments(null),
        fetchMemories(),
        fetchPromptTemplates(),
        fetchBookmarks(),
      ]);
      const list = await fetchThreads();
      if (active && list.length > 0 && list[0]) {
        await selectThread(list[0].id);
      }
      // Simpan session ID stabil untuk presence broadcast (hindari mengirim ke diri sendiri)
      sessionIdRef.current = getOrCreateBrowserSessionId() ?? "";
    })();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (status?.online) return;
    const timer = setInterval(() => {
      void refreshStatus();
    }, 5000);
    return () => clearInterval(timer);
  }, [refreshStatus, status?.online]);

  // Real-time multi-device sync via Server-Sent Events (/api/events)
  useEffect(() => {
    if (typeof window === "undefined" || typeof EventSource === "undefined") return;

    let activeSource: EventSource | null = null;
    let disposed = false;

    const clearReconnect = () => {
      if (sseReconnectTimeoutRef.current !== null) {
        clearTimeout(sseReconnectTimeoutRef.current);
        sseReconnectTimeoutRef.current = null;
      }
    };

    const connectSSE = () => {
      if (disposed) return;
      clearReconnect();
      activeSource?.close();
      activeSource = null;

      try {
        const source = new EventSource("/api/events");
        activeSource = source;

        source.onopen = () => {
          if (activeSource === source) {
            sseRetryCountRef.current = 0;
          }
        };

        source.onerror = () => {
          if (activeSource !== source || disposed) return;
          source.close();
          activeSource = null;
          // Exponential backoff: 1s, 2s, 4s, 8s, cap 30s
          const delay = Math.min(1000 * 2 ** sseRetryCountRef.current, 30000);
          sseRetryCountRef.current += 1;
          sseReconnectTimeoutRef.current = window.setTimeout(() => {
            sseReconnectTimeoutRef.current = null;
            connectSSE();
          }, delay);
        };

        source.addEventListener("sync", (event) => {
          if (disposed || activeSource !== source) return;
          try {
            const payload = JSON.parse((event as MessageEvent).data) as WorkspaceSyncEvent;

            // --- Presence handling (live cursors / online users) ---
            if (payload.type === "presence" && payload.ownerId && payload.ownerId !== sessionIdRef.current) {
              setPresenceUsers((prev) => {
                const next = new Map(prev);
                next.set(payload.ownerId!, {
                  userName: payload.payload?.userName ?? "Pengguna",
                  cursorX: payload.payload?.cursorX,
                  cursorY: payload.payload?.cursorY,
                  lastSeenAt: payload.payload?.lastSeenAt ?? payload.at,
                });
                // Hapus pengguna yang tidak aktif lebih dari 30 detik
                const now = Date.now();
                for (const [id, info] of next) {
                  if (now - info.lastSeenAt > 30_000) next.delete(id);
                }
                return next;
              });
              return;
            }

            if (isStreamingRef.current || sendingTurnRef.current) return;
            if (Date.now() - lastLocalMutationAtRef.current < 1800) return;

            if (payload.type === "threads-changed") {
              void fetchThreads(searchQueryRef.current);
            } else if (
              payload.type === "messages-changed" &&
              payload.threadId &&
              payload.threadId === activeThreadIdRef.current
            ) {
              void (async () => {
                const res = await fetch(`/api/threads/${payload.threadId}`, { cache: "no-store" });
                if (
                  !res.ok ||
                  isStreamingRef.current ||
                  sendingTurnRef.current ||
                  Date.now() - lastLocalMutationAtRef.current < 1800
                ) {
                  return;
                }
                const data = (await res.json()) as { thread?: ThreadDetail };
                if (data.thread && data.thread.id === activeThreadIdRef.current) {
                  setMessages(dedupeMessagesById(data.thread.messages));
                  setActiveTitle(data.thread.title);
                }
              })();
              void fetchThreads(searchQueryRef.current);
            } else if (payload.type === "memories-changed") {
              void fetchMemories();
            }
          } catch {
            // ignore malformed sync payload
          }
        });
      } catch {
        // ignore SSE unsupported environment
      }
    };

    connectSSE();
    return () => {
      disposed = true;
      clearReconnect();
      activeSource?.close();
      activeSource = null;
    };
  }, [fetchThreads, fetchMemories]);

  // Register offline-first PWA Service Worker for instant mobile LAN loads
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  // Debounced thread search (skip initial mount since bootstrap already fetches threads)
  const hasMountedSearchRef = useRef(false);
  useEffect(() => {
    if (!hasMountedSearchRef.current) {
      hasMountedSearchRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      void fetchThreads(searchQuery);
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery, fetchThreads]);

  // Global keyboard shortcuts (Cmd/Ctrl+K, Cmd/Ctrl+B, Cmd/Ctrl+/)
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !e.shiftKey) {
        e.preventDefault();
        setCommandOpen((o) => !o);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen((o) => !o);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setZenMode((z) => {
          const next = !z;
          if (next) {
            setSidebarOpen(false);
            setInspectorOpen(false);
          } else {
            setSidebarOpen(true);
          }
          return next;
        });
      } else if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        setShortcutsOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Track whether user is near bottom so streaming auto-scrolls naturally without fighting manual scroll
  const stickToBottomRef = useRef(true);
  const lastMsg = messages[messages.length - 1];
  const composerPhase =
    queuePosition !== null
      ? "waiting"
      : lastMsg?.role === "assistant" && lastMsg.content.length > 0
        ? lastMsg.toolCalls.some((tool) => tool.status === "running")
          ? "thinking"
          : "streaming"
        : "thinking";
  const composerStatus =
    composerPhase === "waiting"
      ? "Menunggu antrean..."
      : composerPhase === "thinking"
        ? "AI sedang berpikir..."
        : "AI sedang merespons...";
  const streamingContentLen = lastMsg
    ? lastMsg.content.length + (lastMsg.reasoning?.length ?? 0) + lastMsg.toolCalls.length * 40
    : 0;
  const smoothScrollFrameRef = useRef<number | null>(null);
  const smoothScrollTargetRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (smoothScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(smoothScrollFrameRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    const isCompactViewport = window.matchMedia("(max-width: 860px)").matches;
    if (
      smoothScrollFrameRef.current !== null &&
      (!isCompactViewport || smoothScrollTargetRef.current === null)
    ) {
      window.cancelAnimationFrame(smoothScrollFrameRef.current);
      smoothScrollFrameRef.current = null;
    }

    if (!isStreaming) {
      smoothScrollTargetRef.current = null;
      if (smoothScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(smoothScrollFrameRef.current);
        smoothScrollFrameRef.current = null;
      }
      el.scrollTo({
        top: el.scrollHeight,
        behavior: window.matchMedia("(max-width: 860px)").matches ? "auto" : "smooth",
      });
      return;
    }
    if (!stickToBottomRef.current) return;

    const targetTop = el.scrollHeight;
    const startTop = el.scrollTop;
    const distance = targetTop - startTop;
    if (distance <= 1) return;

    if (isCompactViewport) {
      smoothScrollTargetRef.current = targetTop;

      if (smoothScrollFrameRef.current !== null) return;

      const animate = () => {
        const target = smoothScrollTargetRef.current;
        if (!stickToBottomRef.current || target === null) {
          smoothScrollFrameRef.current = null;
          return;
        }

        const distance = target - el.scrollTop;
        if (Math.abs(distance) <= 1) {
          el.scrollTop = target;
          smoothScrollFrameRef.current = null;
          return;
        }

        el.scrollTop += distance * 0.24;
        smoothScrollFrameRef.current = window.requestAnimationFrame(animate);
      };

      smoothScrollFrameRef.current = window.requestAnimationFrame(animate);
      return;
    }

    const startedAt = performance.now();
    const duration = Math.min(240, Math.max(90, distance * 0.28));

    const animate = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      el.scrollTop = startTop + distance * eased;
      if (progress < 1 && stickToBottomRef.current) {
        smoothScrollFrameRef.current = window.requestAnimationFrame(animate);
      } else {
        smoothScrollFrameRef.current = null;
      }
    };

    smoothScrollFrameRef.current = window.requestAnimationFrame(animate);
    return () => {
      if (smoothScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(smoothScrollFrameRef.current);
        smoothScrollFrameRef.current = null;
      }
    };
  }, [messages.length, isStreaming, streamingContentLen]);

  // Update thread settings both locally and in SQLite
  const updateSettings = useCallback(
    (patch: Partial<ThreadSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (patch.model) {
          try {
            window.localStorage.setItem(MODEL_STORAGE_KEY, patch.model);
          } catch {
            // ignore
          }
        }
        return next;
      });
      if (activeThreadId) {
        void fetch(`/api/threads/${activeThreadId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        }).then(() => fetchThreads(searchQuery));
      }
    },
    [activeThreadId, fetchThreads, searchQuery],
  );

  // Create new blank thread
  const createNewThread = useCallback(async () => {
    if (isStreaming) abortRef.current?.abort();
    stopAutoReadTts();
    stopActiveTts();
    setErrorBanner(null);
    setActiveRagHits([]);
    setPendingAttachments([]);
    const res = await fetch("/api/threads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Percakapan Baru",
        ...settings,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { thread: ThreadDetail };
    setActiveThreadId(data.thread.id);
    setActiveThreadOwnerId(data.thread.ownerId ?? null);
    setInspectedSessionLabel(null);
    setActiveTitle(data.thread.title);
    setMessages([]);
    setAutoReadStatuses({});
    await fetchThreads(searchQuery);
    if (typeof window !== "undefined" && window.innerWidth <= 860) {
      setSidebarOpen(false);
    }
    requestAnimationFrame(() => textareaRef.current?.focus());
    return data.thread.id;
  }, [isStreaming, settings, fetchThreads, searchQuery, stopActiveTts, stopAutoReadTts]);

  // Sidebar thread actions
  const handlePinThread = useCallback(
    async (id: string, pinned: boolean) => {
      await fetch(`/api/threads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned }),
      });
      void fetchThreads(searchQuery);
    },
    [fetchThreads, searchQuery],
  );

  const handleChangeThreadFolder = useCallback(
    async (id: string, folder: ThreadFolder) => {
      await fetch(`/api/threads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder }),
      });
      void fetchThreads(searchQuery);
      showToast(`Folder diubah ke "${folder}".`);
    },
    [fetchThreads, searchQuery, showToast],
  );

  const handleRenameThread = useCallback(
    async (id: string, title: string) => {
      await fetch(`/api/threads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (id === activeThreadId) setActiveTitle(title);
      void fetchThreads(searchQuery);
    },
    [activeThreadId, fetchThreads, searchQuery],
  );

  const handleDeleteThread = useCallback(
    async (id: string) => {
      await fetch(`/api/threads/${id}`, { method: "DELETE" });
      const remaining = await fetchThreads(searchQuery);
      if (id === activeThreadId) {
        if (remaining.length > 0 && remaining[0]) {
          await selectThread(remaining[0].id);
        } else {
          setActiveThreadId(null);
          setActiveThreadOwnerId(null);
          setInspectedSessionLabel(null);
          setActiveTitle("Percakapan Baru");
          setMessages([]);
        }
      }
      showToast("Percakapan dihapus.");
    },
    [activeThreadId, fetchThreads, searchQuery, selectThread, showToast],
  );

  // Handle uploading files (client-side PDF/DOCX/XLSX/PPTX/Scanned-PDF Vision & Image optimizer)
  const processUploadedFiles = useCallback(
    async (files: FileList | File[], target: "composer" | "knowledge") => {
      setErrorBanner(null);
      for (const file of Array.from(files)) {
        setProcessingFileName(file.name);
        try {
          const processed = await processUploadedFile(file, {
            allowImages: target === "composer",
          });

          let indexedDocId: string | undefined;
          if (processed.indexableDocument) {
            const res = await fetch("/api/documents", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                threadId: target === "composer" ? activeThreadId : null,
                name: processed.indexableDocument.name,
                mimeType: processed.indexableDocument.mimeType,
                content: processed.indexableDocument.content,
              }),
            });
            const payload = (await res.json()) as {
              document?: KnowledgeDocument;
              error?: { message?: string };
            };
            if (!res.ok || !payload.document) {
              setErrorBanner(
                payload.error?.message || `Gagal mengindeks dokumen ${file.name} ke RAG lokal.`,
              );
            } else {
              indexedDocId = payload.document.id;
              await fetchDocuments(activeThreadId);
            }
          }

          if (target === "composer" && processed.attachments.length > 0) {
            const enriched = processed.attachments.map((att) =>
              att.kind === "document" && indexedDocId
                ? { ...att, documentId: indexedDocId }
                : att,
            );
            setPendingAttachments((prev) => [...prev, ...enriched]);
          }

          if (processed.notice) {
            showToast(processed.notice);
          }
        } catch (err) {
          setErrorBanner(
            err instanceof Error ? err.message : `Gagal memproses berkas ${file.name}.`,
          );
        } finally {
          setProcessingFileName(null);
        }
      }
    },
    [activeThreadId, fetchDocuments, showToast],
  );

  const handleDeleteDocument = useCallback(
    async (id: string) => {
      await fetch(`/api/documents/${id}`, { method: "DELETE" });
      await fetchDocuments(activeThreadId);
      showToast("Dokumen dihapus dari Knowledge Base lokal.");
    },
    [activeThreadId, fetchDocuments, showToast],
  );

  // Core streaming send function
  const sendConversation = useCallback(
    async (options: {
      promptText: string;
      attachments?: AttachmentItem[];
      modeOverride?: ChatMode;
      modelOverride?: string;
      persistModeOverride?: boolean;
      followCanvasArtifact?: boolean;
      baseMessages?: StoredMessage[];
      threadIdOverride?: string | null;
      skipPersistUser?: boolean;
    }) => {
      const trimmed = options.promptText.trim();
      const attachments = options.attachments ?? [];
      if (!trimmed && attachments.length === 0) return;
      if (isStreamingRef.current || sendingTurnRef.current) return;

      sendingTurnRef.current = true;
      lastLocalMutationAtRef.current = Date.now();
      setErrorBanner(null);
      setActiveRagHits([]);
      setLiveSpeed(null);
      setQueuePosition(null);

      let threadId =
        options.threadIdOverride !== undefined
          ? options.threadIdOverride
          : activeThreadIdRef.current ?? activeThreadId;
      const effectiveMode = options.modeOverride ?? settings.mode;
      const effectiveSettings: ThreadSettings = {
        ...settings,
        mode: effectiveMode,
        ...(options.modelOverride ? { model: options.modelOverride } : {}),
      };

      if (!threadId) {
        if (options.modeOverride && options.persistModeOverride && options.modeOverride !== settings.mode) {
          setSettings((prev) => ({ ...prev, mode: effectiveMode }));
        }
        const createdRes = await fetch("/api/threads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: trimmed.slice(0, 56) || attachments[0]?.name || "Percakapan Baru",
            ...effectiveSettings,
          }),
        });
        if (!createdRes.ok) {
          sendingTurnRef.current = false;
          setErrorBanner("Gagal membuat percakapan baru di database lokal.");
          return;
        }
        const created = (await createdRes.json()) as { thread: ThreadDetail };
        threadId = created.thread.id;
        activeThreadIdRef.current = threadId;
        setActiveThreadId(threadId);
        setActiveThreadOwnerId(created.thread.ownerId ?? null);
        setInspectedSessionLabel(null);
        setActiveTitle(created.thread.title);
        void fetchThreads(searchQuery);
      } else if (
        options.modeOverride &&
        options.persistModeOverride &&
        options.modeOverride !== settings.mode
      ) {
        updateSettings({ mode: options.modeOverride });
      }
      stickToBottomRef.current = true;

      const historyBase = options.baseMessages ?? messagesRef.current;
      const userMsgId = createBrowserUUID();
      const userMessage: StoredMessage = {
        id: userMsgId,
        threadId,
        role: "user",
        content: trimmed,
        attachments,
        toolCalls: [],
        createdAt: Date.now(),
      };

      const assistantMsgId = createBrowserUUID();
      const draftAssistant: StoredMessage = {
        id: assistantMsgId,
        threadId,
        role: "assistant",
        content: "",
        reasoning: "",
        attachments: [],
        toolCalls: [],
        createdAt: Date.now() + 1,
      };

      if (autoReadTtsRef.current) {
        stopActiveTts();
        if (autoReadMessageIdRef.current) stopAutoReadTts();
        if (!streamingTtsRef.current) streamingTtsRef.current = createAutoTtsQueue();
        autoReadMessageIdRef.current = assistantMsgId;
        setAutoReadStatuses((current) => ({ ...current, [assistantMsgId]: "queued" }));
      } else {
        stopAutoReadTts();
      }

      const nextMessages = options.skipPersistUser
        ? [...historyBase, draftAssistant]
        : [...historyBase, userMessage, draftAssistant];
      setMessages(nextMessages);

      if (!options.skipPersistUser) {
        try {
          const savedUserRes = await fetch(`/api/threads/${threadId}/messages`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: userMsgId,
              role: "user",
              content: trimmed,
              attachments,
            }),
          });
          if (!savedUserRes.ok) {
            if (savedUserRes.status === 404) {
              sendingTurnRef.current = false;
              setActiveThreadId(null);
              setActiveThreadOwnerId(null);
              setInspectedSessionLabel(null);
              setActiveTitle("Percakapan Baru");
              setMessages([]);
              void fetchThreads(searchQuery);
              setErrorBanner("Percakapan ini telah dihapus dari server. Silakan kirim ulang untuk memulai percakapan baru.");
              return;
            }
            let detail = `HTTP ${savedUserRes.status}`;
            try {
              const payload = (await savedUserRes.json()) as { error?: { message?: string } };
              if (payload.error?.message) detail = payload.error.message;
            } catch {
              // Keep the HTTP status when the server response is not JSON.
            }
            throw new Error(detail);
          }
          lastLocalMutationAtRef.current = Date.now();
          const savedData = (await savedUserRes.json()) as { threadTitle?: string };
          if (savedData.threadTitle) setActiveTitle(savedData.threadTitle);
        } catch (error) {
          sendingTurnRef.current = false;
          const detail = error instanceof Error ? error.message : "Kesalahan jaringan.";
          setErrorBanner(`Pesan tidak tersimpan ke riwayat: ${detail}`);
          setMessages((prev) => prev.filter((message) => message.id !== userMsgId && message.id !== assistantMsgId));
          stopAutoReadTts();
          return;
        }
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);

      const outboundMessages = (options.skipPersistUser ? historyBase : [...historyBase, userMessage]).map(
        (m) => ({
          role: m.role,
          content: m.content,
          attachments: m.attachments,
        }),
      );

      let accumulatedText = "";
      let accumulatedReasoning = "";
      const toolMap = new Map<string, ToolCallRecord>();
      let finalMetrics: StoredMessage["metrics"] = undefined;
      const streamStartPerf = performance.now();
      let cancelAssistantDraftFrame: (() => void) | null = null;

      try {
        const languageHint =
          voiceDetectedLocaleRef.current === "en"
            ? "\n\nRespond clearly in English."
            : voiceDetectedLocaleRef.current === "id"
              ? "\n\nJawab dengan jelas dalam Bahasa Indonesia."
              : "";
        voiceDetectedLocaleRef.current = null;

        const response = await chromeOnDeviceFetch("/api/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(effectiveSettings.model ? { "x-litertlm-model": effectiveSettings.model } : {}),
          },
          body: JSON.stringify({
            threadId,
            messages: outboundMessages,
            model: effectiveSettings.model,
            mode: effectiveMode,
            systemPrompt: `${effectiveSettings.systemPrompt}${languageHint}`,
            temperature: effectiveSettings.temperature,
            maxTokens: effectiveSettings.maxTokens,
            topP: effectiveSettings.topP,
            useLocalRag: effectiveSettings.useLocalRag,
            ragTopK: effectiveSettings.ragTopK ?? 4,
            ragScope: effectiveSettings.ragScope ?? "thread",
            useLocalTools: effectiveSettings.useLocalTools,
            useLocalMemory: effectiveSettings.useLocalMemory !== false,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          let errMsg = `Server mengembalikan HTTP ${response.status}.`;
          try {
            const errJson = (await response.json()) as { error?: { message?: string } };
            if (errJson.error?.message) errMsg = errJson.error.message;
          } catch {
            // non-JSON response
          }
          throw new Error(errMsg);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let lineBuffer = "";
        let receivedDone = false;

        let assistantDraftFrame: number | null = null;
        let assistantDraftPending = false;
        let streamCancelled = false;

        cancelAssistantDraftFrame = () => {
          streamCancelled = true;
          assistantDraftPending = false;
          if (assistantDraftFrame !== null) {
            window.cancelAnimationFrame(assistantDraftFrame);
            assistantDraftFrame = null;
          }
        };

        const flushAssistantDraft = () => {
          assistantDraftFrame = null;
          if (!assistantDraftPending || streamCancelled) return;
          if (activeThreadIdRef.current && activeThreadIdRef.current !== threadId) return;
          assistantDraftPending = false;
          const toolCalls = Array.from(toolMap.values());
          setMessages((prev) => {
            const exists = prev.some((m) => m.id === assistantMsgId);
            if (!exists) {
              return [
                ...prev,
                {
                  ...draftAssistant,
                  content: accumulatedText,
                  reasoning: accumulatedReasoning || undefined,
                  toolCalls,
                  metrics: finalMetrics,
                },
              ];
            }
            return prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content: accumulatedText,
                    reasoning: accumulatedReasoning || undefined,
                    toolCalls,
                    metrics: finalMetrics,
                  }
                : m,
            );
          });
        };

        const syncAssistantDraft = (immediate = false) => {
          assistantDraftPending = true;
          if (immediate) {
            if (assistantDraftFrame !== null) {
              window.cancelAnimationFrame(assistantDraftFrame);
            }
            flushAssistantDraft();
            return;
          }
          if (assistantDraftFrame === null) {
            assistantDraftFrame = window.requestAnimationFrame(flushAssistantDraft);
          }
        };

        const processStreamLine = (line: string) => {
          const event = parseStreamEventLine(line);
          if (!event) return;

          if (event.type === "meta") {
            if (event.ragHits && event.ragHits.length > 0) {
              setActiveRagHits(event.ragHits);
            }
          } else if (event.type === "queue") {
            setQueuePosition(event.position > 0 ? event.position : null);
          } else if (event.type === "text") {
            setQueuePosition(null);
            accumulatedText += event.delta;
            streamingTtsRef.current?.pushDelta(event.delta);
            const elapsedSec = Math.max(0.1, (performance.now() - streamStartPerf) / 1000);
            const estTokens = Math.ceil((accumulatedText.length + accumulatedReasoning.length) / 3.8);
            setLiveSpeed(Number((estTokens / elapsedSec).toFixed(1)));
            syncAssistantDraft();
          } else if (event.type === "reasoning") {
            setQueuePosition(null);
            accumulatedReasoning += event.delta;
            syncAssistantDraft();
          } else if (event.type === "tool-call") {
            setQueuePosition(null);
            toolMap.set(event.id, {
              id: event.id,
              name: event.name,
              args: event.args,
              status: "running",
            });
            syncAssistantDraft();
          } else if (event.type === "tool-result") {
            const existing = toolMap.get(event.id);
            toolMap.set(event.id, {
              id: event.id,
              name: event.name,
              args: existing?.args ?? {},
              result: event.result,
              error: event.error,
              status: event.error ? "error" : "done",
              durationMs: event.durationMs,
            });
            syncAssistantDraft();
          } else if (event.type === "done") {
            setQueuePosition(null);
            receivedDone = true;
            finalMetrics = event.metrics;
            if (event.content && !accumulatedText) accumulatedText = event.content;
            if (event.reasoning && !accumulatedReasoning) accumulatedReasoning = event.reasoning;
            streamingTtsRef.current?.flush();
            syncAssistantDraft(true);
          } else if (event.type === "error") {
            throw new Error(event.message);
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          lineBuffer += decoder.decode(value, { stream: true });
          const lines = lineBuffer.split("\n");
          lineBuffer = lines.pop() ?? "";
          for (const line of lines) processStreamLine(line);
        }
        lineBuffer += decoder.decode();
        processStreamLine(lineBuffer);
        if (!receivedDone) {
          throw new Error(
            "Koneksi ke LiteRT-LM terputus sebelum respons selesai. Bagian yang sudah diterima tetap ditampilkan.",
          );
        }

        // Persist final assistant message in SQLite
        if (accumulatedText || accumulatedReasoning || toolMap.size > 0) {
          const finalMsgObj: StoredMessage = {
            id: assistantMsgId,
            threadId,
            role: "assistant",
            content: accumulatedText,
            reasoning: accumulatedReasoning || undefined,
            attachments: [],
            toolCalls: Array.from(toolMap.values()),
            metrics: finalMetrics,
            createdAt: Date.now(),
          };
          if (options.followCanvasArtifact) {
            const generatedArts = extractArtifactsFromMessages([finalMsgObj]);
            const newest = generatedArts.at(-1);
            if (newest) {
              setSelectedArtifactId(newest.id);
              setPinnedArtifact(newest);
              setInspectorTab("artifacts");
              setInspectorOpen(true);
            }
          }
          const savedAssistantRes = await fetch(`/api/threads/${threadId}/messages`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: assistantMsgId,
              role: "assistant",
              content: accumulatedText,
              reasoning: accumulatedReasoning || undefined,
              toolCalls: Array.from(toolMap.values()),
              metrics: finalMetrics,
            }),
          });
          if (!savedAssistantRes.ok) {
            setErrorBanner(`Balasan diterima, tetapi gagal disimpan ke riwayat (HTTP ${savedAssistantRes.status}).`);
          }
        }
        await fetchThreads(searchQuery);
      } catch (error) {
        cancelAssistantDraftFrame?.();
        stopAutoReadTts();
        if (!controller.signal.aborted) {
          const msg =
            error instanceof Error ? error.message : "Terjadi kesalahan saat menghubungi LiteRT-LM.";
          setErrorBanner(msg);
          setMessages((prev) =>
            prev.filter((m) => m.id !== assistantMsgId || Boolean(m.content)),
          );
        } else if (accumulatedText) {
          // Persist partial generation after user pressed Stop
          await fetch(`/api/threads/${threadId}/messages`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: assistantMsgId,
              role: "assistant",
              content: accumulatedText,
              reasoning: accumulatedReasoning || undefined,
              toolCalls: Array.from(toolMap.values()),
              metrics: finalMetrics,
            }),
          });
          await fetchThreads(searchQuery);
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
        }
      } finally {
        cancelAssistantDraftFrame?.();
        lastLocalMutationAtRef.current = Date.now();
        sendingTurnRef.current = false;
        setIsStreaming(false);
        setQueuePosition(null);
        setLiveSpeed(null);
        abortRef.current = null;
      }
    },
    [
      activeThreadId,
      settings,
      updateSettings,
      fetchThreads,
      searchQuery,
      createAutoTtsQueue,
      stopActiveTts,
      stopAutoReadTts,
    ],
  );

  const handleSubmit = async (overrideText?: string) => {
    const raw = (overrideText ?? inputText).trim();
    const atts = pendingAttachments;
    if (!raw && atts.length === 0) return;

    // Handle quick slash commands & custom prompt macros
    if (raw === "/live") {
      setInputText("");
      setLiveOpen(true);
      return;
    }
    if (raw === "/arena") {
      setInputText("");
      setArenaOpen(true);
      return;
    }
    if (raw === "/podcast") {
      setInputText("");
      setPodcastOpen(true);
      return;
    }
    if (raw === "/shortcuts") {
      setInputText("");
      setShortcutsOpen(true);
      return;
    }
    if (raw === "/new") {
      setInputText("");
      void createNewThread();
      return;
    }
    if (raw.startsWith("/remember ")) {
      const fact = raw.slice("/remember ".length).trim();
      if (fact) {
        setInputText("");
        await handleCreateMemory(fact, "fakta");
        showToast("Tersimpan ke Memori Lokal SQLite.");
        return;
      }
    }
    if (raw === "/summarize" || raw.startsWith("/summarize ")) {
      const extra = raw.slice("/summarize".length).trim();
      setInputText("");
      setPendingAttachments([]);
      await sendConversation({
        promptText: extra
          ? `Buat ringkasan eksekutif terstruktur tentang "${extra}" berdasarkan konteks percakapan & dokumen di atas.`
          : "Buat ringkasan eksekutif terstruktur dari percakapan ini (keputusan utama, fakta kunci, dan langkah tindak lanjut).",
        attachments: atts,
        modeOverride: "chat",
      });
      return;
    }
    const candidate = extractMemoryCandidate(raw);
    if (
      candidate &&
      !memories.some(
        (m) => m.content.toLowerCase().trim() === candidate.content.toLowerCase().trim(),
      )
    ) {
      setMemorySuggestion(candidate);
    }

    let promptText = inputText;
    let modeOverride: ChatMode | undefined;
    let modelOverride: string | undefined;

    // Support Cherry Studio-style @model mention at start of message (e.g. "@e4b jelaskan..." or "@auto ...")
    const mentionMatch = /^@([a-zA-Z0-9._-]+)\s+([\s\S]+)$/.exec(raw);
    if (mentionMatch) {
      const token = mentionMatch[1]!.toLowerCase();
      const rest = mentionMatch[2]!.trim();
      const available = status?.models ?? [];
      const matched =
        token === "auto"
          ? "auto"
          : available.find((m) => m.toLowerCase() === token) ??
            available.find((m) => m.toLowerCase().includes(token));
      if (matched && rest) {
        modelOverride = matched;
        promptText = rest;
        showToast(`Model giliran ini: ${matched === "auto" ? "✦ Auto (Cerdas)" : matched}`);
      }
    }
    const matchedCustomTpl = promptTemplates.find(
      (t) => raw === t.shortcut || raw.startsWith(`${t.shortcut} `),
    );
    const matchedSlash = SLASH_COMMANDS.find(
      (s) => (!s.action || s.action === "remember") && (raw === s.cmd || raw.startsWith(`${s.cmd} `)),
    );
    if (matchedCustomTpl) {
      const rest = raw.slice(matchedCustomTpl.shortcut.length).trim();
      modeOverride = matchedCustomTpl.mode;
      promptText = matchedCustomTpl.template.includes("{{topik}}")
        ? matchedCustomTpl.template.replace(/\{\{topik\}\}/g, rest || "topik ini")
        : rest
          ? `${matchedCustomTpl.template}\n\n${rest}`
          : matchedCustomTpl.template;
    } else if (matchedSlash) {
      const rest = raw.slice(matchedSlash.cmd.length).trim();
      modeOverride = matchedSlash.mode;
      if (matchedSlash.template && rest) {
        promptText = `${matchedSlash.template}${rest}`;
      } else if (rest) {
        promptText = rest;
      } else if (matchedSlash.mode) {
        updateSettings({ mode: matchedSlash.mode });
        setInputText("");
        showToast(`Beralih ke mode ${matchedSlash.mode.toUpperCase()}.`);
        return;
      }
    }

    setInputText("");
    setPendingAttachments([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = "44px";
    }
    if (autoReadTts) {
      stopActiveTts();
      stopAutoReadTts();
      const q = createAutoTtsQueue();
      q.primeAudio();
      streamingTtsRef.current = q;
    }
    await sendConversation({ promptText, attachments: atts, modeOverride, modelOverride });
  };

  const runWorkflowChain = useCallback(
    async (workflowId: string, customTopic?: string) => {
      const wf = LOCAL_WORKFLOW_CHAINS.find((item) => item.id === workflowId);
      if (!wf || isStreamingRef.current) return;
      const topic =
        customTopic?.trim() ||
        inputText.trim() ||
        activeTitle ||
        wf.defaultTopic;
      if (inputText.trim()) setInputText("");
      for (const step of wf.steps) {
        setWorkflowProgress(`${wf.title} · ${step.label}`);
        await sendConversation({
          promptText: step.buildPrompt(topic),
          modeOverride: step.mode,
          persistModeOverride: false,
        });
      }
      setWorkflowProgress(null);
      showToast(`Workflow "${wf.title}" selesai dijalankan.`);
    },
    [inputText, activeTitle, showToast, sendConversation],
  );

  const handleEditAndResend = async (msg: StoredMessage, nextText: string) => {
    const trimmed = nextText.trim();
    if (!trimmed || isStreaming || !activeThreadId) return;
    const idx = messages.findIndex((m) => m.id === msg.id);
    if (idx < 0) return;

    const kept = messages.slice(0, idx);
    setEditingMsgId(null);
    await fetch(
      `/api/threads/${activeThreadId}/messages?fromMessageId=${encodeURIComponent(msg.id)}`,
      { method: "DELETE" },
    );
    await sendConversation({
      promptText: trimmed,
      attachments: msg.attachments,
      baseMessages: kept,
      threadIdOverride: activeThreadId,
    });
  };

  const handleForkThread = async (upToMessageId: string) => {
    if (!activeThreadId || isStreaming) return;
    const parentTitle = activeTitle || "Percakapan Sebelumnya";
    const res = await fetch(`/api/threads/${activeThreadId}/fork`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ upToMessageId }),
    });
    if (!res.ok) return;
    const data = (await res.json()) as { thread?: ThreadDetail };
    if (data.thread) {
      await fetchThreads(searchQuery);
      await selectThread(data.thread.id);
      setForkOriginLabel(parentTitle);
      showToast(`Cabang percakapan dibuat dari "${parentTitle}".`);
    }
  };

  const handleSpeakMessage = useCallback(async (msg: StoredMessage) => {
    if (speakingMsgId === msg.id || speakingLoadingMsgId === msg.id) {
      stopActiveTts();
      return;
    }
    stopAutoReadTts();
    stopActiveTts();

    const plainText = cleanTextForSpeech(msg.content).slice(0, 2200);
    if (!plainText) return;

    const prefs = loadTtsPreferences();
    setSpeakingMsgId(msg.id);

    if (prefs.voiceId.startsWith("browser:")) {
      try {
        await speakWithBrowserSpeech(plainText, prefs.speed);
      } finally {
        setSpeakingMsgId((cur) => (cur === msg.id ? null : cur));
      }
      return;
    }

    const ctrl = new AbortController();
    ttsAbortRef.current = ctrl;
    setSpeakingLoadingMsgId(msg.id);

    try {
      const payload = buildTtsRequestPayload({
        text: plainText,
        voiceId: prefs.voiceId,
        speed: prefs.speed,
        style: prefs.style,
      });
      const res = await fetch("/api/voice?action=tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      if (!res.ok) throw new Error("TTS fallback");
      const blob = await res.blob();
      if (ctrl.signal.aborted) return;

      const url = URL.createObjectURL(blob);
      if (ttsAudioUrlRef.current) {
        URL.revokeObjectURL(ttsAudioUrlRef.current);
      }
      ttsAudioUrlRef.current = url;
      const audio = new Audio(url);
      audio.setAttribute("playsinline", "");
      ttsAudioRef.current = audio;
      setSpeakingLoadingMsgId((cur) => (cur === msg.id ? null : cur));
      audio.onended = () => {
        if (ttsAudioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          ttsAudioUrlRef.current = null;
        }
        ttsAudioRef.current = null;
        setSpeakingMsgId((cur) => (cur === msg.id ? null : cur));
      };
      audio.onerror = () => {
        if (ttsAudioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          ttsAudioUrlRef.current = null;
        }
        ttsAudioRef.current = null;
        setSpeakingMsgId((cur) => (cur === msg.id ? null : cur));
      };
      await audio.play();
    } catch {
      if (ctrl.signal.aborted) return;
      setSpeakingLoadingMsgId((cur) => (cur === msg.id ? null : cur));
      showToast("Server TTS tidak tersedia, dialihkan ke suara browser.");
      try {
        await speakWithBrowserSpeech(plainText, prefs.speed);
      } finally {
        setSpeakingMsgId((cur) => (cur === msg.id ? null : cur));
      }
    } finally {
      if (ttsAbortRef.current === ctrl) {
        ttsAbortRef.current = null;
      }
    }
  }, [speakingLoadingMsgId, speakingMsgId, stopActiveTts, stopAutoReadTts, showToast]);
  const handleSaveMessageToRag = async (msg: StoredMessage) => {
    if (!msg.content.trim()) return;
    const titleSlug = activeTitle.slice(0, 32).replace(/[^a-zA-Z0-9\s-]/g, "").trim() || "Catatan";
    const docName = `${titleSlug}-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.md`;
    const res = await fetch("/api/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        threadId: null,
        name: docName,
        mimeType: "text/markdown",
        content: msg.content,
      }),
    });
    if (res.ok) {
      await fetchDocuments(activeThreadId);
      showToast(`Disimpan ke Knowledge Base RAG: ${docName}`);
    }
  };

  const handleFixCode = useCallback(
    (kind: string, error: string, brokenCode: string) => {
      void sendConversation({
        modeOverride: "chat",
        promptText: `Perbaiki kode \`${kind}\` berikut yang mengalami error saat dirender/dijalankan.\n\nError:\n${error.slice(0, 600)}\n\nKode sebelumnya:\n\`\`\`${kind}\n${brokenCode.slice(0, 4000)}\n\`\`\`\n\nBerikan versi perbaikan lengkap di dalam blok \`\`\`${kind} yang valid.`,
      });
    },
    [sendConversation],
  );

  const handlePersistLiveExchange = useCallback(
    async (userText: string, assistantText: string, attachments?: AttachmentItem[]) => {
      let tid = activeThreadId;
      if (!tid) {
        const createdRes = await fetch("/api/threads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: `Live · ${userText.slice(0, 44)}`,
            ...settings,
          }),
        });
        if (!createdRes.ok) return;
        const created = (await createdRes.json()) as { thread: ThreadDetail };
        tid = created.thread.id;
        setActiveThreadId(tid);
        setActiveTitle(created.thread.title);
      }

      const uMsg = await fetch(`/api/threads/${tid}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "user", content: userText, attachments: attachments ?? [] }),
      }).then((r) => (r.ok ? (r.json() as Promise<{ message: StoredMessage }>) : null));

      const aMsg = await fetch(`/api/threads/${tid}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "assistant", content: assistantText }),
      }).then((r) => (r.ok ? (r.json() as Promise<{ message: StoredMessage }>) : null));

      if (uMsg?.message && aMsg?.message) {
        lastLocalMutationAtRef.current = Date.now();
        setMessages((prev) => dedupeMessagesById([...prev, uMsg.message, aMsg.message]));
      }
      await fetchThreads(searchQuery);
    },
    [activeThreadId, fetchThreads, searchQuery, settings],
  );

  const handleRegenerate = async (assistantMessageId: string) => {
    if (isStreaming || !activeThreadId) return;
    const idx = messages.findIndex((m) => m.id === assistantMessageId);
    if (idx <= 0) return;
    const prevUser = messages[idx - 1];
    const currentAssistant = messages[idx];
    if (!prevUser || prevUser.role !== "user" || !currentAssistant) return;

    if (currentAssistant.content.trim()) {
      setResponseVersions((prev) => {
        const list = prev[prevUser.id] ?? [];
        const alreadySaved = list.some((v) => v.content === currentAssistant.content);
        const nextList = alreadySaved
          ? list
          : [
              ...list,
              {
                content: currentAssistant.content,
                reasoning: currentAssistant.reasoning,
                metrics: currentAssistant.metrics,
              },
            ];
        return { ...prev, [prevUser.id]: nextList };
      });
      setResponseVersionIdx((prev) => {
        const curCount = (responseVersions[prevUser.id]?.length ?? 0) + 1;
        return { ...prev, [prevUser.id]: curCount };
      });
    }

    const keptMessages = messages.slice(0, idx);
    await fetch(
      `/api/threads/${activeThreadId}/messages?fromMessageId=${encodeURIComponent(assistantMessageId)}`,
      { method: "DELETE" },
    );

    await sendConversation({
      promptText: prevUser.content,
      attachments: prevUser.attachments,
      baseMessages: keptMessages,
      threadIdOverride: activeThreadId,
      skipPersistUser: true,
    });
  };

  const handleSpeakPlainText = useCallback(
    async (text: string) => {
      stopAutoReadTts();
      stopActiveTts();
      const clean = cleanTextForSpeech(text).slice(0, 1800);
      if (!clean) return;
      const prefs = loadTtsPreferences();
      showToast("Membacakan lewat TTS...");
      if (prefs.voiceId.startsWith("browser:")) {
        await speakWithBrowserSpeech(clean, prefs.speed);
        return;
      }
      const ctrl = new AbortController();
      ttsAbortRef.current = ctrl;
      try {
        const payload = buildTtsRequestPayload({
          text: clean,
          voiceId: prefs.voiceId,
          speed: prefs.speed,
          style: prefs.style,
        });
        const res = await fetch("/api/voice?action=tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        if (!res.ok) throw new Error("TTS fallback");
        const blob = await res.blob();
        if (ctrl.signal.aborted) return;
        const url = URL.createObjectURL(blob);
        if (ttsAudioUrlRef.current) {
          URL.revokeObjectURL(ttsAudioUrlRef.current);
        }
        ttsAudioUrlRef.current = url;
        const audio = new Audio(url);
        audio.setAttribute("playsinline", "");
        ttsAudioRef.current = audio;
        audio.onended = () => {
          if (ttsAudioUrlRef.current === url) {
            URL.revokeObjectURL(url);
            ttsAudioUrlRef.current = null;
          }
          ttsAudioRef.current = null;
        };
        audio.onerror = () => {
          if (ttsAudioUrlRef.current === url) {
            URL.revokeObjectURL(url);
            ttsAudioUrlRef.current = null;
          }
          ttsAudioRef.current = null;
        };
        await audio.play();
      } catch {
        if (ctrl.signal.aborted) return;
        showToast("Server TTS tidak tersedia, dialihkan ke suara browser.");
        await speakWithBrowserSpeech(clean, prefs.speed);
      } finally {
        if (ttsAbortRef.current === ctrl) {
          ttsAbortRef.current = null;
        }
      }
    },
    [showToast, stopActiveTts, stopAutoReadTts],
  );

  const handleCopyPlainText = useCallback(
    (text: string) => {
      void copyTextToClipboard(text).then((ok) => {
        showToast(ok ? "Disalin ke clipboard." : "Gagal menyalin ke clipboard browser.");
      });
    },
    [showToast],
  );

  const handleOpenArtifact = useCallback((artifact: ArtifactItem) => {
    setPinnedArtifact(artifact);
    setSelectedArtifactId(artifact.id);
    setInspectorTab("artifacts");
    setInspectorOpen(true);
    if (typeof window !== "undefined" && window.innerWidth <= 1120) {
      setSidebarOpen(false);
    }
  }, []);

  const handleExportMarkdown = useCallback(() => {
    if (messages.length === 0) return;
    const md = exportThreadAsMarkdown(activeTitle, messages);
    downloadText(
      md,
      `${activeTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "chat"}.md`,
      "text/markdown;charset=utf-8",
    );
    showToast("Percakapan diekspor sebagai Markdown.");
  }, [activeTitle, messages, showToast]);

  const handleExportJson = useCallback(() => {
    if (messages.length === 0) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      title: activeTitle,
      settings,
      messages,
    };
    downloadText(
      JSON.stringify(payload, null, 2),
      `${activeTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "chat"}.json`,
      "application/json;charset=utf-8",
    );
    showToast("Percakapan diekspor sebagai JSON.");
  }, [activeTitle, settings, messages, showToast]);

  const handleExportPdf = useCallback(() => {
    if (messages.length === 0) return;
    const nativeBridge = (
      window as unknown as {
        webkit?: { messageHandlers?: { litertNative?: { postMessage: (message: unknown) => void } } };
      }
    ).webkit?.messageHandlers?.litertNative;
    if (nativeBridge) {
      nativeBridge.postMessage({ action: "printPdf" });
    } else {
      window.print();
    }
  }, [messages.length]);

  const handleExportWord = useCallback(() => {
    if (messages.length === 0) return;
    try {
      const root = document.querySelector<HTMLElement>(
        '[data-export-root="conversation"]',
      );
      if (!root) throw new Error("Area percakapan yang sudah dirender tidak ditemukan.");
      const conversationHtml = snapshotRenderedConversation(root);
      const html = buildWordCompatibleHtmlExport(
        activeTitle,
        conversationHtml,
        collectExportStyles(document),
        resolvedTheme,
      );
      downloadText(
        html,
        `${activeTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "chat"}.doc`,
        "application/msword;charset=utf-8",
      );
      showToast("Percakapan Word (.doc) berhasil diunduh.");
    } catch (error) {
      setErrorBanner(
        error instanceof Error
          ? `Gagal menyiapkan ekspor Word: ${error.message}`
          : "Gagal menyiapkan ekspor Word.",
      );
    }
  }, [activeTitle, messages.length, resolvedTheme, showToast]);

  const handleExportHtml = useCallback(async () => {
    if (messages.length === 0) return;
    try {
      const chartCodes = messages.flatMap((message) =>
        Array.from(
          message.content.matchAll(/```(?:chartjs|chart(?:\.js|-js)?)\s*\n?([\s\S]*?)```/gi),
          (match) => match[1]!.trim(),
        ),
      );
      const chartImages = new Map<string, string>();
      if (chartCodes.length > 0) {
        const ChartCtor = await ensureChartJs();
        const textColor = resolvedTheme === "dark" ? "#cbd5e1" : "#334155";
        const gridColor =
          resolvedTheme === "dark" ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)";
        for (const code of chartCodes) {
          if (chartImages.has(code)) continue;
          const sanitized = code.replace(/,\s*([}\]])/g, "$1");
          const parsed = JSON.parse(sanitized) as Record<string, unknown>;
          if (
            !parsed ||
            typeof parsed.type !== "string" ||
            !parsed.data ||
            typeof parsed.data !== "object"
          ) {
            throw new Error("Konfigurasi Chart.js harus memiliki properti 'type' dan 'data'.");
          }
          const chartOptions =
            parsed.options && typeof parsed.options === "object"
              ? (parsed.options as Record<string, unknown>)
              : {};
          const chartConfig = {
            ...parsed,
            options: {
              ...chartOptions,
              responsive: false,
              maintainAspectRatio: false,
              animation: false,
              plugins: {
                legend: { labels: { color: textColor } },
                ...(chartOptions.plugins && typeof chartOptions.plugins === "object"
                  ? chartOptions.plugins
                  : {}),
              },
              scales:
                parsed.type === "pie" ||
                parsed.type === "doughnut" ||
                parsed.type === "polarArea"
                  ? chartOptions.scales
                  : {
                      x: { ticks: { color: textColor }, grid: { color: gridColor } },
                      y: { ticks: { color: textColor }, grid: { color: gridColor } },
                      ...(chartOptions.scales && typeof chartOptions.scales === "object"
                        ? chartOptions.scales
                        : {}),
                    },
            },
          };
          const canvas = document.createElement("canvas");
          canvas.width = 1600;
          canvas.height = 900;
          const chart = new ChartCtor(canvas, chartConfig);
          try {
            chartImages.set(code, chart.toBase64Image("image/png"));
          } finally {
            chart.destroy();
          }
        }
      }

      const containsMath = messages.some((message) =>
        /(?:\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?!\s)[^$\n]+(?<!\s)\$)/.test(
          message.content,
        ),
      );
      const katex = containsMath ? await ensureKatex() : null;
      const katexCss = containsMath ? await loadStandaloneKatexStyles() : undefined;
      const html = buildStandaloneHtmlExport(activeTitle, messages, {
        katexCss,
        renderMath: katex
          ? (tex, display) =>
              katex.renderToString(tex.trim(), {
                displayMode: display,
                throwOnError: false,
                strict: false,
              })
          : undefined,
        renderChart: (code) => chartImages.get(code.trim()),
      });
      downloadText(
        html,
        `${activeTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "laporan-litert"}.html`,
        "text/html;charset=utf-8",
      );
      showToast("Laporan HTML / Siap Cetak PDF berhasil diunduh.");
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? `Gagal menyiapkan ekspor HTML/PDF: ${error.message}` : "Gagal menyiapkan ekspor HTML/PDF.",
      );
    }
  }, [activeTitle, messages, resolvedTheme, showToast]);

  const speechRecRef = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const nativeSpeechBaseTextRef = useRef<string>("");
  const voiceDetectedLocaleRef = useRef<"id" | "en" | null>(null);
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const setLocaleRef = useRef(setLocale);
  setLocaleRef.current = setLocale;
  const handleSubmitRef = useRef<((overrideText?: string) => Promise<void>) | null>(null);
  handleSubmitRef.current = handleSubmit;

  const syncVoiceDetectedLanguage = useCallback(async (spokenText: string) => {
    const detected = await detectLanguageWithChromeAI(spokenText);
    if (detected) {
      voiceDetectedLocaleRef.current = detected;
      if (detected !== localeRef.current) {
        setLocaleRef.current(detected);
      }
    }
  }, []);

  const beginOfflineMicDictation = useCallback(async (fallbackReason?: string) => {
    try {
      const session = await startOfflineMicRecording();
      micSessionRef.current = session;
      setIsDictating(true);
      showToast(
        fallbackReason
          ? `${fallbackReason} Dialihkan ke rekaman suara offline (klik lagi untuk transkripsi).`
          : "Merekam suara offline... Klik lagi untuk transkripsi.",
      );
    } catch (err) {
      setIsDictating(false);
      setErrorBanner(
        fallbackReason ||
          (err instanceof Error ? err.message : "Gagal mengakses mikrofon."),
      );
    }
  }, [showToast]);

  useEffect(() => {
    const onNativeSpeech = (event: Event) => {
      const detail = (event as CustomEvent<{
        type?: "transcript" | "end" | "error";
        text?: string;
        autoSubmit?: boolean;
        message?: string;
      }>).detail;
      if (!detail) return;
      const base = nativeSpeechBaseTextRef.current;
      if (detail.type === "transcript") {
        const spoken = (detail.text || "").trim();
        const combined = [base, spoken].filter(Boolean).join(" ").trim();
        setInputText(combined);
      } else if (detail.type === "end") {
        setIsDictating(false);
        const spoken = (detail.text || "").trim();
        const combined = [base, spoken].filter(Boolean).join(" ").trim();
        if (spoken) {
          setInputText(combined);
        }
        if (detail.autoSubmit && combined && !isStreamingRef.current) {
          void syncVoiceDetectedLanguage(spoken || combined).finally(() => {
            void handleSubmitRef.current?.(combined);
          });
        }
      } else if (detail.type === "error") {
        setIsDictating(false);
        if (!micSessionRef.current && typeof navigator.mediaDevices?.getUserMedia === "function") {
          void beginOfflineMicDictation(detail.message || "Dikte macOS tidak tersedia.");
        } else if (detail.message) {
          setErrorBanner(detail.message);
        }
      }
    };
    window.addEventListener("litert-native-speech", onNativeSpeech);
    return () => window.removeEventListener("litert-native-speech", onNativeSpeech);
  }, [beginOfflineMicDictation, syncVoiceDetectedLanguage]);

  // Voice Input: Native macOS SFSpeechRecognizer, Browser SpeechRecognition (auto-submit), or Offline Sherpa-ONNX ASR
  const handleToggleDictation = useCallback(async () => {
    const webkitBridge = (
      window as unknown as {
        webkit?: { messageHandlers?: { litertNative?: { postMessage: (msg: unknown) => void } } };
      }
    ).webkit?.messageHandlers?.litertNative;

    if (isDictating) {
      if (webkitBridge && !speechRecRef.current && !micSessionRef.current) {
        setIsDictating(false);
        webkitBridge.postMessage({ action: "stopNativeSpeech" });
        return;
      }
      if (speechRecRef.current) {
        const rec = speechRecRef.current;
        speechRecRef.current = null;
        setIsDictating(false);
        try {
          rec.stop();
        } catch {
          // ignore
        }
        return;
      }
      const session = micSessionRef.current;
      micSessionRef.current = null;
      setIsDictating(false);
      if (!session) return;
      setIsTranscribing(true);
      try {
        const wavBlob = await session.stop();
        const wavBuffer = await wavBlob.arrayBuffer();
        let res = await fetch("/api/voice?action=stt", {
          method: "POST",
          headers: { "Content-Type": "audio/wav" },
          body: wavBuffer,
        });
        if (!res.ok) {
          res = await fetch("/api/asr", {
            method: "POST",
            headers: { "Content-Type": "audio/wav" },
            body: wavBuffer,
          });
        }
        const data = (await res.json()) as { text?: string; error?: string | { message?: string } };
        if (res.ok && data.text?.trim()) {
          const transcript = data.text.trim();
          setInputText((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
          showToast("Transkripsi suara offline selesai.");
          requestAnimationFrame(() => textareaRef.current?.focus());
        } else {
          const errMsg =
            typeof data.error === "string"
              ? data.error
              : data.error?.message || "Suara tidak terdeteksi atau ASR belum siap.";
          setErrorBanner(errMsg);
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : "Gagal melakukan dikte suara offline.");
      } finally {
        setIsTranscribing(false);
      }
      return;
    }

    if (webkitBridge) {
      nativeSpeechBaseTextRef.current = inputText.trim();
      setIsDictating(true);
      webkitBridge.postMessage({
        action: "startNativeSpeech",
        lang: locale === "en" ? "en-US" : "id-ID",
      });
      showToast("Mendengarkan suara (On-Device)... Berhenti bicara untuk kirim otomatis.");
      return;
    }

    type SpeechRecInstance = {
      lang: string;
      interimResults: boolean;
      continuous: boolean;
      onresult: ((ev: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void) | null;
      onerror: ((ev: { error?: string }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
      abort: () => void;
    };

    const winSpeech = window as unknown as {
      SpeechRecognition?: new () => SpeechRecInstance;
      webkitSpeechRecognition?: new () => SpeechRecInstance;
    };
    const SpeechRecognitionCtor = winSpeech.SpeechRecognition || winSpeech.webkitSpeechRecognition;

    if (!webkitBridge && SpeechRecognitionCtor) {
      try {
        const rec = new SpeechRecognitionCtor();
        rec.lang = locale === "en" ? "en-US" : "id-ID";
        rec.interimResults = true;
        rec.continuous = false;

        const baseText = inputText.trim();
        let finalTranscript = "";
        let latestCombined = baseText;
        let errored = false;

        rec.onresult = (ev) => {
          let interim = "";
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const res = ev.results[i];
            const piece = res?.[0]?.transcript || "";
            if (res?.isFinal) {
              finalTranscript = finalTranscript ? `${finalTranscript} ${piece}`.trim() : piece.trim();
            } else {
              interim += piece;
            }
          }
          const spoken = [finalTranscript, interim.trim()].filter(Boolean).join(" ").trim();
          latestCombined = [baseText, spoken].filter(Boolean).join(" ").trim();
          setInputText(latestCombined);
        };

        rec.onerror = (ev) => {
          errored = true;
          speechRecRef.current = null;
          setIsDictating(false);
          if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
            setErrorBanner("Izin mikrofon ditolak oleh browser.");
          } else if (ev.error && ev.error !== "no-speech" && ev.error !== "aborted") {
            setErrorBanner(`Pengenalan suara browser gagal (${ev.error}).`);
          }
        };

        rec.onend = () => {
          speechRecRef.current = null;
          setIsDictating(false);
          const textToSend = latestCombined.trim();
          if (!errored && textToSend && textToSend !== baseText && !isStreaming) {
            void syncVoiceDetectedLanguage(finalTranscript || textToSend).finally(() => {
              void handleSubmitRef.current?.(textToSend);
            });
          }
        };

        speechRecRef.current = rec;
        setIsDictating(true);
        rec.start();
        showToast("Mendengarkan suara... Berhenti bicara untuk kirim otomatis.");
        return;
      } catch {
        speechRecRef.current = null;
        setIsDictating(false);
      }
    }

    await beginOfflineMicDictation();
  }, [beginOfflineMicDictation, inputText, isDictating, isStreaming, locale, showToast, syncVoiceDetectedLanguage]);

  // Screen Capture -> Gemma 4 Vision (native macOS screencapture bridge or browser DisplayMedia fallback)
  const handleCaptureScreen = useCallback(async () => {
    const webkitBridge = (
      window as unknown as {
        webkit?: { messageHandlers?: { litertNative?: { postMessage: (msg: unknown) => void } } };
      }
    ).webkit?.messageHandlers?.litertNative;

    if (webkitBridge) {
      webkitBridge.postMessage({ action: "captureScreen" });
      showToast("Pilih area layar macOS untuk dikirim ke Gemma 4 Vision...");
      return;
    }

    // Browser fallback via Screen Capture API
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setErrorBanner(getSecureLanHint() ?? "Tangkap layar tidak didukung di browser ini.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const video = document.createElement("video");
      video.srcObject = stream;
      await video.play();
      await new Promise((r) => setTimeout(r, 220));
      const canvas = document.createElement("canvas");
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(video.videoWidth || 1280, video.videoHeight || 720));
      canvas.width = Math.max(1, Math.round((video.videoWidth || 1280) * scale));
      canvas.height = Math.max(1, Math.round((video.videoHeight || 720) * scale));
      const ctx = canvas.getContext("2d");
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
      stream.getTracks().forEach((t) => t.stop());
      const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
      setPendingAttachments((prev) => [
        ...prev,
        {
          id: createBrowserUUID(),
          name: `tangkap-layar-${Date.now()}.jpg`,
          mimeType: "image/jpeg",
          size: Math.round((dataUrl.length * 3) / 4),
          kind: "image",
          metaLabel: `${canvas.width}×${canvas.height} · Layar`,
          dataUrl,
        },
      ]);
      showToast("Cuplikan layar siap dianalisis Gemma 4 Vision.");
    } catch {
      // user cancelled
    }
  }, [showToast]);

  // Adopt Model Arena Winner into active thread
  const handleAdoptArenaWinner = useCallback(
    async (prompt: string, model: string, answer: string, metrics?: MessageMetrics) => {
      let threadId = activeThreadId;
      if (!threadId) {
        const res = await fetch("/api/threads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: `[Arena] ${prompt.slice(0, 48)}`,
            ...settings,
            model,
          }),
        });
        if (!res.ok) return;
        const created = (await res.json()) as { thread: ThreadDetail };
        threadId = created.thread.id;
        setActiveThreadId(threadId);
        setActiveTitle(created.thread.title);
      }

      const uRes = await fetch(`/api/threads/${threadId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "user", content: prompt }),
      }).then((r) => (r.ok ? (r.json() as Promise<{ message: StoredMessage }>) : null));

      const aRes = await fetch(`/api/threads/${threadId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "assistant",
          content: answer,
          metrics,
        }),
      }).then((r) => (r.ok ? (r.json() as Promise<{ message: StoredMessage }>) : null));

      if (uRes?.message && aRes?.message) {
        lastLocalMutationAtRef.current = Date.now();
        setMessages((prev) => dedupeMessagesById([...prev, uRes.message, aRes.message]));
      }
      updateSettings({ model });
      await fetchThreads(searchQuery);
      showToast(`Jawaban terbaik dari ${model} ditambahkan ke percakapan.`);
    },
    [activeThreadId, fetchThreads, searchQuery, settings, showToast, updateSettings],
  );

  // Native macOS Swift -> WebView Bridge (Screen Capture & Quick Ask HUD)
  const sendConversationRef = useRef(sendConversation);
  useEffect(() => {
    sendConversationRef.current = sendConversation;
  }, [sendConversation]);

  useEffect(() => {
    const win = window as unknown as {
      __litertReceiveScreenCapture?: (
        dataUrl: string,
        fileName?: string,
        autoPrompt?: string,
      ) => void;
      __litertQuickAsk?: (
        payload:
          | string
          | {
              prompt: string;
              mode?: string;
              clipboardText?: string;
              imageDataUrl?: string;
              autoSend?: boolean;
            },
      ) => void;
    };
    win.__litertReceiveScreenCapture = (
      dataUrl: string,
      fileName?: string,
      autoPrompt?: string,
    ) => {
      if (!dataUrl || !dataUrl.startsWith("data:image/")) return;
      const att: AttachmentItem = {
        id: createBrowserUUID(),
        name: fileName || `layar-macos-${Date.now()}.png`,
        mimeType: "image/png",
        size: Math.round((dataUrl.length * 3) / 4),
        kind: "image",
        metaLabel: "Tangkapan Layar macOS",
        dataUrl,
      };
      if (autoPrompt && autoPrompt.trim()) {
        void sendConversationRef.current({
          promptText: autoPrompt.trim(),
          attachments: [att],
          modeOverride: "chat",
        });
        return;
      }
      setPendingAttachments((prev) => [...prev, att]);
      showToast("Tangkapan layar macOS terlampir! Siap dianalisis Gemma 4 Vision.");
      requestAnimationFrame(() => textareaRef.current?.focus());
    };
    win.__litertQuickAsk = (payload) => {
      if (typeof payload === "string") {
        const clean = payload.trim();
        if (!clean) return;
        void sendConversationRef.current({ promptText: clean });
        return;
      }
      if (!payload || typeof payload !== "object") return;
      const cleanPrompt = String(payload.prompt ?? "").trim();
      const clipboard = String(payload.clipboardText ?? "").trim();
      const combined = clipboard
        ? `${cleanPrompt || "Ringkas dan jelaskan konteks clipboard berikut:"}\n\n---\nKonteks Clipboard:\n${clipboard}`
        : cleanPrompt;
      const validMode: ChatMode | undefined =
        payload.mode === "genui" ||
        payload.mode === "chat" ||
        payload.mode === "agent" ||
        payload.mode === "council"
          ? payload.mode
          : undefined;
      const atts: AttachmentItem[] = [];
      if (typeof payload.imageDataUrl === "string" && payload.imageDataUrl.startsWith("data:image/")) {
        atts.push({
          id: createBrowserUUID(),
          name: `clipboard-macos-${Date.now()}.png`,
          mimeType: "image/png",
          size: Math.round((payload.imageDataUrl.length * 3) / 4),
          kind: "image",
          metaLabel: "Gambar Clipboard macOS",
          dataUrl: payload.imageDataUrl,
        });
      }
      if (!combined && atts.length === 0) return;
      if (payload.autoSend === false) {
        setInputText(combined);
        if (atts.length > 0) setPendingAttachments((prev) => [...prev, ...atts]);
        requestAnimationFrame(() => textareaRef.current?.focus());
        return;
      }
      void sendConversationRef.current({
        promptText: combined || "Analisis gambar clipboard ini secara detail.",
        attachments: atts,
        modeOverride: validMode,
      });
    };
    return () => {
      delete win.__litertReceiveScreenCapture;
      delete win.__litertQuickAsk;
    };
  }, [showToast]);

  // Full-window drag-and-drop HUD listener
  useEffect(() => {
    let dragCounter = 0;
    const onDragEnter = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types?.includes("Files")) {
        dragCounter++;
        setWindowDragging(true);
      }
    };
    const onDragOver = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
    };
    const onDragLeave = () => {
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) setWindowDragging(false);
    };
    const onDrop = (e: globalThis.DragEvent) => {
      dragCounter = 0;
      setWindowDragging(false);
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
      }
    };
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const filteredSlashCommands = useMemo(() => {
    // Only show slash menu while typing the leading slash command word (no whitespace yet)
    if (!inputText.startsWith("/") || /\s/.test(inputText)) return [];
    const token = inputText.toLowerCase();
    const customItems = promptTemplates.map((t) => ({
      cmd: t.shortcut,
      label: `${t.title} (${t.category})`,
      mode: t.mode,
      template: t.template,
      action: undefined as
        | "live"
        | "arena"
        | "podcast"
        | "shortcuts"
        | "new"
        | "remember"
        | "summarize"
        | undefined,
    }));
    return [...SLASH_COMMANDS, ...customItems].filter((s) => s.cmd.startsWith(token));
  }, [inputText, promptTemplates]);

  const safeSlashIdx =
    filteredSlashCommands.length === 0
      ? 0
      : Math.min(slashActiveIdx, filteredSlashCommands.length - 1);

  const applySlashCommandItem = (item: (typeof filteredSlashCommands)[number]) => {
    if (item.action === "live") {
      setInputText("");
      setLiveOpen(true);
      return;
    }
    if (item.action === "arena") {
      setInputText("");
      setArenaOpen(true);
      return;
    }
    if (item.action === "podcast") {
      setInputText("");
      setPodcastOpen(true);
      return;
    }
    if (item.action === "shortcuts") {
      setInputText("");
      setShortcutsOpen(true);
      return;
    }
    if (item.action === "new") {
      setInputText("");
      void createNewThread();
      return;
    }
    if (item.action === "summarize") {
      setInputText("");
      void sendConversation({
        promptText:
          "Buat ringkasan eksekutif terstruktur dari percakapan ini (keputusan utama, fakta kunci, dan langkah tindak lanjut).",
        modeOverride: "chat",
      });
      return;
    }
    if (item.mode) selectChatMode(item.mode);
    setInputText(item.template ? `${item.cmd} ` : "");
    setSlashActiveIdx(0);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (filteredSlashCommands.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSlashActiveIdx((i) => Math.min(filteredSlashCommands.length - 1, i + 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSlashActiveIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setInputText("");
        return;
      }
      if ((e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) && filteredSlashCommands[safeSlashIdx]) {
        e.preventDefault();
        applySlashCommandItem(filteredSlashCommands[safeSlashIdx]!);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handleTextareaChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);
    const el = e.target;
    el.style.height = "44px";
    el.style.height = `${Math.min(200, el.scrollHeight)}px`;
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      void processUploadedFiles(e.dataTransfer.files, "composer");
    }
  };

  const handleComposerPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void processUploadedFiles(pastedFiles, "composer");
    }
  };

  const hasPendingImages = pendingAttachments.some((a) => a.kind === "image");
  const hasPendingDocs = pendingAttachments.some((a) => a.kind === "document");

  // Auto-profile attached CSV / Excel tabular data for instant Data Workbench card
  const tabularProfile = useMemo(() => {
    const tabularAtt = pendingAttachments.find(
      (a) =>
        a.kind === "document" &&
        a.textContent &&
        /\.(csv|tsv|xlsx|xls)$/i.test(a.name),
    );
    if (!tabularAtt?.textContent) return null;
    return profileTabularText(tabularAtt.name, tabularAtt.textContent);
  }, [pendingAttachments]);

  // Approximate conversation token usage vs local ~9500 token budget
  const contextUsage = useMemo(() => {
    const msgChars = messages.reduce(
      (sum, m) =>
        sum +
        m.content.length +
        m.attachments.reduce((aSum, att) => aSum + (att.textContent?.length ?? 0), 0),
      0,
    );
    const draftChars =
      inputText.length +
      pendingAttachments.reduce((aSum, att) => aSum + (att.textContent?.length ?? 0), 0);
    const tokens = Math.ceil((msgChars + draftChars) / 3.8);
    const budget = 9500;
    const pct = Math.min(100, Math.round((tokens / budget) * 100));
    return { tokens, budget, pct };
  }, [messages, inputText, pendingAttachments]);

  const intentSuggestion = useMemo(() => {
    if (inputText.startsWith("/") || isStreaming) return null;
    const suggestion = detectPromptIntent(
      inputText,
      pendingAttachments,
      documents.length,
      settings.mode,
    );
    if (!suggestion) return null;
    const key = `${suggestion.suggestedMode}:${inputText.trim().slice(0, 32)}`;
    return dismissedIntentKey === key ? null : { ...suggestion, key };
  }, [inputText, isStreaming, pendingAttachments, documents.length, settings.mode, dismissedIntentKey]);

  useEffect(() => {
    if (!openMsgMenuId && !openTransformMenuId) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-msg-menu-root]")) {
        setOpenMsgMenuId(null);
        setOpenTransformMenuId(null);
      }
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMsgMenuId(null);
        setOpenTransformMenuId(null);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMsgMenuId, openTransformMenuId]);

  const activePersona = getPersonaById(settings.personaId);

  const selectChatMode = (mode: ChatMode) => {
    updateSettings({ mode });
    postNativeModeHint(mode);
    const help = MODE_HELP[mode];
    showToast(`${translateUi(help.label)} · ${translateUi(help.description)}`);
  };

  useEffect(() => {
    postNativeModeHint(settings.mode);
  }, [settings.mode]);

  return (
    <ThemeProvider mode={resolvedTheme}>
      <div
        className={`ws-shell ${isStreaming ? "ws-shell--processing" : ""} ${zenMode ? "ws-shell--zen" : ""}`}
        style={
          {
            "--conversation-text-scale": conversationFontSize / DEFAULT_CONVERSATION_FONT_SIZE,
          } as CSSProperties
        }
      >
        <input
          ref={composerFileInputRef}
          type="file"
          multiple
          hidden
          accept="image/*,.pdf,.docx,.xls,.xlsx,.pptx,.txt,.md,.csv,.json,.ts,.tsx,.js,.jsx,.py,.html,.css,.xml,.yaml,.yml,.sql"
          onChange={(e) => {
            if (e.target.files?.length) {
              void processUploadedFiles(e.target.files, "composer");
              e.target.value = "";
            }
          }}
        />
        <input
          ref={knowledgeFileInputRef}
          type="file"
          multiple
          hidden
          accept=".pdf,.docx,.xls,.xlsx,.pptx,.txt,.md,.csv,.json,.ts,.tsx,.js,.jsx,.py,.html,.css,.xml,.yaml,.yml,.sql"
          onChange={(e) => {
            if (e.target.files?.length) {
              void processUploadedFiles(e.target.files, "knowledge");
              e.target.value = "";
            }
          }}
        />
        <input
          ref={knowledgeFolderInputRef}
          type="file"
          multiple
          hidden
          {...({ webkitdirectory: "" } as Record<string, string>)}
          onChange={(e) => {
            if (e.target.files?.length) {
              const allowed = /\.(pdf|docx|xls|xlsx|pptx|txt|md|csv|json|ts|tsx|js|jsx|py|swift|html|css|yaml|yml|sql)$/i;
              const filtered = Array.from(e.target.files)
                .filter((f) => allowed.test(f.name) && !f.webkitRelativePath.includes("node_modules"))
                .slice(0, 15);
              if (filtered.length > 0) {
                void processUploadedFiles(filtered, "knowledge");
                showToast(`Mengindeks ${filtered.length} file dari folder ke Knowledge Base RAG...`);
              } else {
                showToast("Tidak ada file dokumen/kode yang didukung dalam folder tersebut.");
              }
              e.target.value = "";
            }
          }}
        />

        {(sidebarOpen || inspectorOpen) && (
          <div
            className="ws-mobile-backdrop"
            aria-hidden="true"
            onClick={() => {
              setSidebarOpen(false);
              if (typeof window !== "undefined" && window.innerWidth <= 1120) {
                setInspectorOpen(false);
              }
            }}
          />
        )}

        <WorkspaceSidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          threads={threads}
          activeThreadId={activeThreadId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onCreateThread={() => void createNewThread()}
          onSelectThread={(id) => void selectThread(id)}
          onPinThread={(id, pinned) => void handlePinThread(id, pinned)}
          onChangeThreadFolder={(id, folder) => void handleChangeThreadFolder(id, folder)}
          onRenameThread={(id, title) => void handleRenameThread(id, title)}
          onDeleteThread={(id) => void handleDeleteThread(id)}
          documents={documents}
          onUploadDocClick={() => knowledgeFileInputRef.current?.click()}
          onUploadFolderClick={() => knowledgeFolderInputRef.current?.click()}
          onDeleteDocument={(id) => void handleDeleteDocument(id)}
          status={status}
          onOpenStatus={() => {
            setInspectorTab("telemetry");
            setInspectorOpen(true);
            if (window.innerWidth <= 860) setSidebarOpen(false);
          }}
          onOpenCommandPalette={() => setCommandOpen(true)}
          onOpenSettings={() => {
            setInspectorTab("controls");
            setInspectorOpen(true);
            if (window.innerWidth <= 860) setSidebarOpen(false);
          }}
          isNativeAdmin={isNativeAdmin}
          onManageSessions={() => setSessionManagerOpen(true)}
          resolvedTheme={resolvedTheme}
          onToggleTheme={toggleQuickTheme}
        />

        <main className="ws-main">
          <header className="ws-header">
            <div className="ws-header__left">
              <button
                type="button"
                className="ws-icon-btn"
                aria-label={translateUi(sidebarOpen ? "Tutup sidebar" : "Buka sidebar")}
                title={translateUi(
                  sidebarOpen ? "Tutup sidebar (⌘B)" : "Buka sidebar (⌘B)",
                )}
                onClick={() =>
                  setSidebarOpen((o) => {
                    const next = !o;
                    if (next && window.innerWidth <= 1120) setInspectorOpen(false);
                    return next;
                  })
                }
              >
                <SidebarIcon size={16} />
              </button>

              <div className="ws-model-pill">
                <label htmlFor="litert-model-select" className="visually-hidden">
                  {translateUi("Pilih Model LiteRT-LM")}</label>
                <select
                  id="litert-model-select"
                  className="ws-select ws-select--header"
                  value={settings.model}
                  onChange={(e) => updateSettings({ model: e.target.value })}
                  disabled={!status?.online || status.models.length === 0}
                >
                  {status?.online && status.models.length > 0 ? (
                    <>
                      <option value="auto">{translateUi("✦ Auto (Cerdas)")}</option>
                      {status.models.map((m) => (
                        <option key={m} value={m}>
                          {isCompactHeader
                            ? m === "chrome-gemini-nano"
                              ? "Gemini Nano"
                              : m === "chrome-gemini-nano-multimodal"
                                ? "Gemini MM"
                                : m === "chrome-summarizer"
                                  ? "Summarizer"
                                  : m
                            : m}
                        </option>
                      ))}
                    </>
                  ) : (
                    <option value="">
                      {status === null ? "Memuat model..." : "LiteRT-LM offline"}
                    </option>
                  )}
                </select>
                <button
                  type="button"
                  className="ws-model-pill__refresh"
                  aria-label={translateUi("Muat ulang daftar model LiteRT-LM")}
                  title={translateUi("Muat ulang daftar model")}
                  onClick={() => void refreshStatus()}
                >
                  <RefreshIcon size={13} />
                </button>
              </div>
            </div>

            <div className="ws-header__center">
              <div className="ws-segmented" role="group" aria-label={translateUi("Mode respons AI")}>
                <button
                  type="button"
                  className={`ws-segmented__btn ${
                    settings.mode === "genui" ? "ws-segmented__btn--active" : ""
                  }`}
                  data-mode="genui"
                  aria-pressed={settings.mode === "genui"}
                  aria-label={`${translateUi(MODE_HELP.genui.label)}. ${translateUi(MODE_HELP.genui.description)}`}
                  data-mode-hint={translateUi(MODE_HELP.genui.description)}
                  onClick={() => selectChatMode("genui")}
                  onPointerEnter={() => postNativeModeHint("genui", "modeHintChanged")}
                  onPointerLeave={() => postNativeModeHint(settings.mode, "modeHintChanged")}
                  onFocus={() => postNativeModeHint("genui", "modeHintChanged")}
                  onBlur={() => postNativeModeHint(settings.mode, "modeHintChanged")}
                >
                  <SparklesIcon size={13} />
                  <span className="ws-mode-label">{translateUi("GenUI")}</span>
                </button>
                <button
                  type="button"
                  className={`ws-segmented__btn ${
                    settings.mode === "chat" ? "ws-segmented__btn--active" : ""
                  }`}
                  data-mode="chat"
                  aria-pressed={settings.mode === "chat"}
                  aria-label={`${translateUi(MODE_HELP.chat.label)}. ${translateUi(MODE_HELP.chat.description)}`}
                  data-mode-hint={translateUi(MODE_HELP.chat.description)}
                  onClick={() => selectChatMode("chat")}
                  onPointerEnter={() => postNativeModeHint("chat", "modeHintChanged")}
                  onPointerLeave={() => postNativeModeHint(settings.mode, "modeHintChanged")}
                  onFocus={() => postNativeModeHint("chat", "modeHintChanged")}
                  onBlur={() => postNativeModeHint(settings.mode, "modeHintChanged")}
                >
                  <ChatIcon size={13} />
                  <span className="ws-mode-label">{translateUi("Chat")}</span>
                </button>
                <button
                  type="button"
                  className={`ws-segmented__btn ${
                    settings.mode === "agent" ? "ws-segmented__btn--active" : ""
                  }`}
                  data-mode="agent"
                  aria-pressed={settings.mode === "agent"}
                  aria-label={`${translateUi(MODE_HELP.agent.label)}. ${translateUi(MODE_HELP.agent.description)}`}
                  data-mode-hint={translateUi(MODE_HELP.agent.description)}
                  onClick={() => selectChatMode("agent")}
                  onPointerEnter={() => postNativeModeHint("agent", "modeHintChanged")}
                  onPointerLeave={() => postNativeModeHint(settings.mode, "modeHintChanged")}
                  onFocus={() => postNativeModeHint("agent", "modeHintChanged")}
                  onBlur={() => postNativeModeHint(settings.mode, "modeHintChanged")}
                >
                  <WrenchIcon size={13} />
                  <span className="ws-mode-label">{translateUi("Agent")}</span>
                </button>
                <button
                  type="button"
                  className={`ws-segmented__btn ${
                    settings.mode === "council" ? "ws-segmented__btn--active" : ""
                  }`}
                  data-mode="council"
                  aria-pressed={settings.mode === "council"}
                  aria-label={`${translateUi(MODE_HELP.council.label)}. ${translateUi(MODE_HELP.council.description)}`}
                  data-mode-hint={translateUi(MODE_HELP.council.description)}
                  onClick={() => selectChatMode("council")}
                  onPointerEnter={() => postNativeModeHint("council", "modeHintChanged")}
                  onPointerLeave={() => postNativeModeHint(settings.mode, "modeHintChanged")}
                  onFocus={() => postNativeModeHint("council", "modeHintChanged")}
                  onBlur={() => postNativeModeHint(settings.mode, "modeHintChanged")}
                >
                  <CpuIcon size={13} />
                  <span className="ws-mode-label">{translateUi("Tim Agen")}</span>
                </button>
              </div>
            </div>

            <div className="ws-header__right">
              <div className="ws-segmented ws-header-language" role="group" aria-label="Bahasa / Language">
                <button
                  type="button"
                  className={`ws-segmented__btn ${locale === "id" ? "ws-segmented__btn--active" : ""}`}
                  aria-pressed={locale === "id"}
                  onClick={() => setLocale("id")}
                >
                  ID
                </button>
                <button
                  type="button"
                  className={`ws-segmented__btn ${locale === "en" ? "ws-segmented__btn--active" : ""}`}
                  aria-pressed={locale === "en"}
                  onClick={() => setLocale("en")}
                >
                  EN
                </button>
              </div>
              <div className="ws-studio-group" role="group" aria-label={translateUi("Mode Studio AI")}>
                <button
                  type="button"
                  className="ws-studio-group__btn"
                  onClick={() => setPodcastOpen(true)}
                  aria-label={translateUi("Podcast Audio Overview 2 Host")}
                  title={translateUi("Podcast audio: ubah percakapan atau dokumen menjadi dialog 2 host dengan TTS lokal.")}
                >
                  <VolumeIcon size={14} />
                  <span className="ws-studio-label">{translateUi("Podcast")}</span>
                </button>
                <button
                  type="button"
                  className="ws-studio-group__btn"
                  onClick={() => setArenaOpen(true)}
                  aria-label={translateUi("Arena Perbandingan 2 Model Lokal")}
                  title={translateUi("Arena model: bandingkan jawaban dari dua model lokal untuk prompt yang sama.")}
                >
                  <CpuIcon size={14} />
                  <span className="ws-studio-label">{translateUi("Arena")}</span>
                </button>
                <button
                  type="button"
                  className="ws-studio-group__btn ws-studio-group__btn--live"
                  onClick={() => setLiveOpen(true)}
                  aria-label={translateUi("Mode Percakapan Suara & Vision Live")}
                  title={translateUi("Live: percakapan suara langsung dengan dukungan mikrofon dan kamera.")}
                >
                  <RadioWaveIcon size={14} />
                  <span className="ws-live-label">{translateUi("Live")}</span>
                </button>
              </div>

              <details className="ws-text-size-control">
                <summary
                  className="ws-icon-btn"
                  aria-label={translateUi("Ubah ukuran teks percakapan")}
                  title={translateUi("Ubah ukuran teks percakapan")}
                  style={{ width: "auto", padding: "0 8px", fontSize: "12.5px", fontWeight: 700, letterSpacing: "-0.04em" }}
                >
                  AA
                </summary>
                <div className="ws-text-size-control__panel">
                  <div className="ws-text-size-control__heading">
                    <label htmlFor="conversation-text-size">{translateUi("Ukuran teks percakapan")}</label>
                    <output htmlFor="conversation-text-size">{conversationFontSize} {translateUi(" px")}</output>
                  </div>
                  <div className="ws-text-size-control__slider">
                    <span aria-hidden="true">{translateUi("A-")}</span>
                    <input
                      id="conversation-text-size"
                      type="range"
                      min={MIN_CONVERSATION_FONT_SIZE}
                      max={MAX_CONVERSATION_FONT_SIZE}
                      step="1"
                      value={conversationFontSize}
                      aria-label={translateUi("Ukuran teks percakapan")}
                      onChange={(event) => handleConversationFontSizeChange(event.target.value)}
                    />
                    <span aria-hidden="true">{translateUi("A+")}</span>
                  </div>
                </div>
              </details>

              {forkOriginLabel && (
                <button
                  type="button"
                  className="ws-btn-ghost-xs"
                  title={`Percakapan ini adalah cabang (fork) dari "${forkOriginLabel}". Klik untuk tutup badge.`}
                  onClick={() => setForkOriginLabel(null)}
                >
                  {translateUi("↳ Cabang: ")}{forkOriginLabel.slice(0, 18)}
                </button>
              )}

              {zenMode && (
                <button
                  type="button"
                  className="ws-btn-ghost-xs ws-btn-autoread-on"
                  title={translateUi("Keluar dari Mode Fokus / Zen (⌘⇧F)")}
                  onClick={() => {
                    setZenMode(false);
                    setSidebarOpen(true);
                  }}
                >
                  {translateUi("Keluar Zen")}</button>
              )}

              <button
                type="button"
                className="ws-btn-outline ws-header-persona"
                title={`${translateUi("Persona aktif:")} ${translateUi(activePersona.name)}. ${translateUi("Klik untuk memilih gaya respons di Kontrol.")}`}
                onClick={() => {
                  setInspectorTab("controls");
                  setInspectorOpen(true);
                }}
              >
                <span>{translateUi(activePersona.shortName)}</span>
                <ChevronDownIcon size={12} />
              </button>

              {messages.length > 0 && (
                <>
                  <button
                    type="button"
                    className="ws-icon-btn ws-header-export"
                    aria-label={translateUi("Ekspor percakapan sebagai Markdown")}
                    title={translateUi("Ekspor percakapan (.md)")}
                    onClick={handleExportMarkdown}
                  >
                    <DownloadIcon size={15} />
                  </button>
                  <button
                    type="button"
                    className="ws-icon-btn ws-header-print"
                    aria-label={translateUi("Cetak atau simpan percakapan sebagai PDF")}
                    title={translateUi("Cetak / Simpan PDF (WYSIWYG)")}
                    onClick={handleExportPdf}
                  >
                    <PrinterIcon size={15} />
                  </button>
                </>
              )}

              <button
                type="button"
                className={`ws-icon-btn ${lanShareOpen ? "ws-icon-btn--active" : ""}`}
                aria-label={translateUi("Bagikan ke HP/Tablet via Wi-Fi & QR Code")}
                title={translateUi("Bagikan ke HP/Tablet via Wi-Fi & QR Code")}
                onClick={() => setLanShareOpen(true)}
              >
                <QrCodeIcon size={15} />
              </button>

              <button
                type="button"
                className={`ws-btn-outline ws-header-canvas ${inspectorOpen ? "ws-btn-outline--active" : ""}`}
                title={translateUi("Buka / Tutup Studio Canvas & Inspector")}
                onClick={() =>
                  setInspectorOpen((o) => {
                    const next = !o;
                    if (next && window.innerWidth <= 1120) setSidebarOpen(false);
                    return next;
                  })
                }
              >
                <PanelRightIcon size={14} />
                <span className="ws-canvas-label">{translateUi("Canvas")}</span>
                {artifacts.length > 0 && (
                  <span className="ws-badge ws-badge--accent">{artifacts.length}</span>
                )}
              </button>
            </div>
          </header>

          {/* Accessible status announcer */}
          <div className="visually-hidden" aria-live="polite" aria-atomic="true">
            {toastMessage}
          </div>

          <section
            ref={feedRef}
            className={`ws-feed ${isStreaming ? "ws-feed--streaming" : ""}`}
            aria-label={translateUi("Area percakapan")}
            onScroll={(e) => {
              const el = e.currentTarget;
              const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
              stickToBottomRef.current = distanceFromBottom < 96;
              setShowScrollBottom(distanceFromBottom > 180);
            }}
          >
            <div className="ws-feed__inner" data-export-root="conversation">
              <div className="ws-print-title">
                <h1>{activeTitle}</h1>
                <p>{translateUi("EduVis Chrome On-Device AI Studio · Percakapan")}</p>
              </div>
              {inspectedSessionLabel && (
                <div className="ws-alert ws-alert--info" role="status" style={{ justifyContent: "space-between" }}>
                  <span>
                    {translateUi("Meninjau percakapan dari sesi: ")}<strong>{inspectedSessionLabel}</strong>
                  </span>
                  <button
                    type="button"
                    className="ws-btn-ghost-xs"
                    onClick={() => {
                      setInspectedSessionLabel(null);
                      setActiveThreadOwnerId(null);
                      setActiveThreadId(null);
                      setActiveTitle("Percakapan Baru");
                      setMessages([]);
                      void fetchDocuments(null);
                    }}
                  >
                    {translateUi("Kembali ke Sesi Natif")}</button>
                </div>
              )}

              {errorBanner && (
                <div className="ws-alert" role="alert">
                  <span>{errorBanner}</span>
                  <button
                    type="button"
                    className="ws-icon-btn"
                    aria-label={translateUi("Tutup pesan error")}
                    onClick={() => setErrorBanner(null)}
                  >
                    <CloseIcon size={14} />
                  </button>
                </div>
              )}

              {messages.length === 0 ? (
                <div className="ws-welcome">
                  <div className="ws-welcome__hero">
                    <span className="ws-welcome__pill">
                      <CpuIcon size={13} />
                      <span>
                        {status?.online
                          ? `${translateUi("LiteRT-LM Siap ·")} ${settings.model || status.defaultModel}`
                          : translateUi("Workspace AI 100% Lokal")}
                      </span>
                    </span>
                    <h1 className="ws-welcome__title">{translateUi("EduVis Chrome On-Device AI Studio")}</h1>
                    <p className="ws-welcome__sub">
                      {translateUi("Workspace AI lokal berbasis LiteRT-LM dengan Generative UI, Agent, RAG dokumen, dan Canvas interaktif. Privat 100% di perangkat Anda.")}</p>
                  </div>

                  <div className="ws-starter-grid">
                    {getContextualStarters({ mode: settings.mode, documents }).map((starter) => (
                      <button
                        key={starter.id}
                        type="button"
                        className="ws-starter-card"
                        onClick={() =>
                          void sendConversation({
                            promptText: starter.prompt,
                            modeOverride: starter.mode,
                          })
                        }
                      >
                        <div className="ws-starter-card__head">
                          <span className="ws-starter-card__title">{translateUi(starter.title)}</span>
                          <span className="ws-badge ws-badge--accent">{translateUi(starter.badge)}</span>
                        </div>
                        <span className="ws-starter-card__desc">{translateUi(starter.description)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                dedupeMessagesById(messages).map((msg, index, arr) => {
                  const isLast = index === arr.length - 1;
                  const msgStreaming = isStreaming && isLast && msg.role === "assistant";
                  const autoReadStatus = autoReadStatuses[msg.id];

                  if (msg.role === "user") {
                    return (
                      <article key={msg.id} className="ws-msg ws-msg--user">
                        {msg.attachments.length > 0 && (
                          <div className="ws-msg-attachments">
                            {msg.attachments.map((att) =>
                              att.kind === "image" && att.dataUrl ? (
                                <button
                                  key={att.id}
                                  type="button"
                                  className="ws-img-thumb-btn"
                                  aria-label={`Perbesar gambar ${att.name}`}
                                  onClick={() => setLightboxImage(att)}
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={att.dataUrl}
                                    alt={att.name}
                                    className="ws-msg-img-thumb"
                                  />
                                </button>
                              ) : (
                                <span key={att.id} className="ws-att-chip">
                                  <FileTextIcon size={13} />
                                  <span>{att.name}</span>
                                  {att.metaLabel && (
                                    <span style={{ color: "var(--text-muted)", fontSize: "11px" }}>
                                      {translateUi("· ")}{att.metaLabel}
                                    </span>
                                  )}
                                </span>
                              ),
                            )}
                          </div>
                        )}
                        {editingMsgId === msg.id ? (
                          <div style={{ width: "min(640px, 92%)", display: "flex", flexDirection: "column", gap: "6px" }}>
                            <textarea
                              className="ws-textarea-sm"
                              aria-label={translateUi("Edit pesan pengguna")}
                              autoFocus
                              value={editingMsgText}
                              onChange={(e) => setEditingMsgText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  e.preventDefault();
                                  setEditingMsgId(null);
                                } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                  e.preventDefault();
                                  void handleEditAndResend(msg, editingMsgText);
                                }
                              }}
                            />
                            <div style={{ display: "flex", justifyContent: "flex-end", gap: "6px" }}>
                              <button
                                type="button"
                                className="ws-btn-outline"
                                onClick={() => setEditingMsgId(null)}
                              >
                                {translateUi("Batal (Esc)")}</button>
                              <button
                                type="button"
                                className="ws-btn-primary"
                                onClick={() => void handleEditAndResend(msg, editingMsgText)}
                              >
                                {translateUi("Simpan &amp; Kirim Ulang (⌘↵)")}</button>
                            </div>
                          </div>
                        ) : (
                          <>
                            {msg.content && (
                              <div className="ws-msg-user-bubble">{msg.content}</div>
                            )}
                            {!isStreaming && msg.content && (
                              <div className="ws-msg-actions">
                                <button
                                  type="button"
                                  className="ws-btn-ghost-xs"
                                  onClick={() => void handleCopyPlainText(msg.content)}
                                >
                                  <CopyIcon size={12} />
                                  <span>{translateUi("Salin")}</span>
                                </button>
                                <button
                                  type="button"
                                  className="ws-btn-ghost-xs"
                                  onClick={() => {
                                    setEditingMsgId(msg.id);
                                    setEditingMsgText(msg.content);
                                  }}
                                >
                                  <EditIcon size={12} />
                                  <span>{translateUi("Edit")}</span>
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </article>
                    );
                  }

                  return (
                    <article key={msg.id} className="ws-msg ws-msg--assistant">
                      <div className="ws-msg-assistant-head">
                        <div className="ws-assistant-avatar" aria-hidden="true">
                          <SparklesIcon size={13} />
                        </div>
                        <strong style={{ color: "var(--text-primary)" }}>
                          {msg.metrics?.model || settings.model || "LiteRT-LM"}
                        </strong>
                        {msg.metrics?.autoModelReason && (
                          <span className="ws-badge ws-badge--ok" title={translateUi("Dipilih otomatis oleh Auto-Model Router")}>
                            {translateUi("✦ Auto · ")}{msg.metrics.autoModelReason}
                          </span>
                        )}
                        <span className="ws-badge">
                          {(() => {
                            const m = msg.metrics?.mode || settings.mode;
                            if (m === "council") return "Tim Agen";
                            if (m === "genui") return "GenUI";
                            if (m === "agent") return "Agent";
                            return "Chat";
                          })()}
                        </span>
                        {(() => {
                          const msgRagHits =
                            msg.metrics?.ragHits && msg.metrics.ragHits.length > 0
                              ? msg.metrics.ragHits
                              : isLast
                                ? activeRagHits
                                : [];
                          if (msgRagHits.length === 0) return null;
                          return (
                            <span className="ws-badge ws-badge--ok">
                              {translateUi("RAG: ")}{Array.from(new Set(msgRagHits.map((h) => h.docName))).join(", ")}
                            </span>
                          );
                        })()}
                      </div>

                      <div className="ws-msg-assistant-body">
                        {(() => {
                          const citedHits =
                            msg.metrics?.ragHits && msg.metrics.ragHits.length > 0
                              ? msg.metrics.ragHits
                              : isLast
                                ? activeRagHits
                                : [];
                          if (citedHits.length === 0) return null;
                          return (
                            <details className="ws-reasoning-box" style={{ marginBottom: "8px" }}>
                              <summary>
                                <FileTextIcon size={12} />
                                <span>{translateUi("Sumber Terverifikasi (")}{citedHits.length}{translateUi(")")}</span>
                                <ChevronDownIcon size={13} className="ws-disclosure-chevron" />
                              </summary>
                              <div className="ws-reasoning-box__content" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                                {citedHits.map((hit, hIdx) => (
                                  <div key={`${hit.docName}-${hIdx}`} style={{ fontSize: "12px", lineHeight: 1.45 }}>
                                    <strong>
                                      {translateUi("[")}{hit.index ?? hIdx + 1}{translateUi("] ")}{hit.docName}
                                      {hit.section ? ` · ${hit.section}` : ""}
                                    </strong>
                                    {hit.excerpt && (
                                      <div style={{ color: "var(--text-secondary)", marginTop: "2px" }}>
                                        {hit.excerpt}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </details>
                          );
                        })()}
                        {msg.reasoning && (
                          <details className="ws-reasoning-box" open={msgStreaming || undefined}>
                            <summary>
                              <SparklesIcon size={13} />
                              <span>
                                {msgStreaming && !msg.content
                                  ? "Sedang menalar..."
                                  : "Proses Penalaran"}
                              </span>
                              <ChevronDownIcon size={13} className="ws-disclosure-chevron" />
                            </summary>
                            <div className="ws-reasoning-box__content">{msg.reasoning}</div>
                          </details>
                        )}

                        {msg.toolCalls.length > 0 && (
                          <div className="ws-tool-list">
                            {msg.toolCalls.some((tc) => tc.id.startsWith("council-")) && (
                              <div className="ws-agent-pipeline" aria-label={translateUi("Progres Tim 3 Agen")}>
                                {[
                                  { idx: 0, title: "Arsitek" },
                                  { idx: 1, title: "Pembangun" },
                                  { idx: 2, title: "Peninjau" },
                                ].map((step) => {
                                  const tc = msg.toolCalls.filter((t) =>
                                    t.id.startsWith("council-"),
                                  )[step.idx];
                                  const st = tc?.status ?? "pending";
                                  return (
                                    <div
                                      key={step.title}
                                      className={`ws-agent-pipe-step ws-agent-pipe-step--${st}`}
                                    >
                                      <span className="ws-agent-pipe-dot">
                                        {st === "done" ? <CheckIcon size={10} /> : step.idx + 1}
                                      </span>
                                      <span>{step.title}</span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                            {(() => {
                              let councilCounter = 0;
                              return msg.toolCalls.map((tc) => {
                                const isCouncilStep = tc.id.startsWith("council-");
                                const councilNum = isCouncilStep ? ++councilCounter : 0;
                                const durationLabel =
                                  tc.durationMs !== undefined && tc.durationMs >= 1000
                                    ? `${(tc.durationMs / 1000).toFixed(1)} dtk`
                                    : `${tc.durationMs ?? 1} ms`;
                                const argValues = Object.values(tc.args ?? {});
                                const rawArgPreview =
                                  argValues.length > 0
                                    ? typeof argValues[0] === "string"
                                      ? argValues[0]
                                      : JSON.stringify(argValues[0])
                                    : "";
                                const argPreview =
                                  rawArgPreview.length > 44
                                    ? `${rawArgPreview.slice(0, 44)}…`
                                    : rawArgPreview;
                                const outputVal = tc.result ?? tc.error;
                                const formattedOutput =
                                  typeof outputVal === "string"
                                    ? outputVal.trim()
                                    : outputVal !== undefined
                                      ? JSON.stringify(outputVal, null, 2)
                                      : "";
                                return (
                                  <details
                                    key={tc.id}
                                    className={`ws-tool-card ${isCouncilStep ? "ws-tool-card--agent" : ""}`}
                                  >
                                    <summary>
                                      <span className="ws-tool-card__left">
                                        {isCouncilStep ? (
                                          <span className="ws-agent-step-num" aria-hidden="true">
                                            {councilNum}
                                          </span>
                                        ) : (
                                          <WrenchIcon size={13} />
                                        )}
                                        <span>{tc.name}</span>
                                        {argPreview && !isCouncilStep && (
                                          <span
                                            style={{
                                              fontWeight: 450,
                                              fontSize: "11px",
                                              color: "var(--text-muted)",
                                              overflow: "hidden",
                                              textOverflow: "ellipsis",
                                              whiteSpace: "nowrap",
                                              maxWidth: "240px",
                                            }}
                                          >
                                            {translateUi("· ")}{argPreview}
                                          </span>
                                        )}
                                      </span>
                                      <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                                        <span
                                          className={`ws-badge ${
                                            tc.status === "done"
                                              ? "ws-badge--ok"
                                              : tc.status === "error"
                                                ? "ws-badge--warn"
                                                : "ws-badge--accent"
                                          }`}
                                        >
                                          {tc.status === "running" && (
                                            <span className="ws-pulse-dot ws-pulse-dot--xs" aria-hidden="true" />
                                          )}
                                          {tc.status === "running"
                                            ? "Menjalankan..."
                                            : tc.status === "error"
                                              ? "Gagal"
                                              : durationLabel}
                                        </span>
                                        <ChevronDownIcon size={13} className="ws-disclosure-chevron" />
                                      </span>
                                    </summary>
                                    <div className="ws-tool-card__body" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                                      {Object.keys(tc.args ?? {}).length > 0 && (
                                        <div>
                                          <div style={{ fontSize: "10.5px", fontWeight: 650, textTransform: "uppercase", color: "var(--text-muted)", marginBottom: "3px" }}>
                                            {translateUi("Input")}</div>
                                          <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                                            {JSON.stringify(tc.args, null, 2)}
                                          </pre>
                                        </div>
                                      )}
                                      {formattedOutput && (
                                        <div>
                                          <div style={{ fontSize: "10.5px", fontWeight: 650, textTransform: "uppercase", color: "var(--text-muted)", marginBottom: "3px" }}>
                                            {tc.error ? "Error" : "Output"}
                                          </div>
                                          <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: typeof outputVal === "string" && outputVal.includes("\n") ? "var(--font-sans)" : "var(--font-mono)" }}>
                                            {formattedOutput}
                                          </pre>
                                        </div>
                                      )}
                                    </div>
                                  </details>
                                );
                              });
                            })()}
                          </div>
                        )}

                        {msg.content ? (
                          <MessageRenderer
                            messageId={msg.id}
                            threadId={activeThreadId}
                            content={msg.content}
                            theme={resolvedTheme}
                            isStreaming={msgStreaming}
                            ragHits={
                              msg.metrics?.ragHits && msg.metrics.ragHits.length > 0
                                ? msg.metrics.ragHits
                                : isLast && activeRagHits.length > 0
                                  ? activeRagHits
                                  : undefined
                            }
                            onFollowUpAction={(prompt) =>
                              void sendConversation({ promptText: prompt })
                            }
                            onOpenArtifact={handleOpenArtifact}
                            onRepairUI={(errors, brokenSource) =>
                              void sendConversation({
                                modeOverride: "genui",
                                promptText: `Perbaiki sintaks OpenUI Lang berikut agar valid 100% sesuai skema.\nError parser: ${errors.join("; ")}\n\nKode sebelumnya:\n\`\`\`openui-lang\n${brokenSource.slice(0, 2500)}\n\`\`\`\n\nKembalikan hanya kode OpenUI Lang yang sudah valid.`,
                              })
                            }
                            onFixCode={handleFixCode}
                            onSpeakText={(txt) => void handleSpeakPlainText(txt)}
                            onSaveMemory={(content, category) =>
                              void handleCreateMemory(content, category)
                            }
                            onOpenPodcast={() => setPodcastOpen(true)}
                            onCopyText={handleCopyPlainText}
                            onPinMiniApp={(input) => void handlePinMiniApp(input)}
                            previousOpenUISource={previousOpenUISourceByMsgId.get(msg.id)}
                          />
                        ) : msgStreaming ? (
                          <div className="ws-genui-loading" role="status">
                            <span className="ws-pulse-dot" />
                            <span>
                              {queuePosition
                                ? `Dalam antrean server lokal (posisi #${queuePosition})...`
                                : "Menunggu Respon AI..."}
                            </span>
                          </div>
                        ) : null}

                        {!msgStreaming && msg.content && (
                          <>
                            {isLast &&
                              (msg.metrics?.truncated ||
                                ((msg.content.match(/```/g)?.length ?? 0) % 2 === 1)) && (
                                <div
                                  style={{
                                    marginTop: "8px",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    gap: "8px",
                                    padding: "7px 11px",
                                    borderRadius: "10px",
                                    background: "var(--accent-soft)",
                                    border: "1px solid var(--accent-border)",
                                    fontSize: "12px",
                                  }}
                                >
                                  <span>
                                    {translateUi("Output mencapai batas token dan terpotong sebelum selesai.")}</span>
                                  <button
                                    type="button"
                                    className="ws-btn ws-btn--sm ws-btn--primary"
                                    disabled={isStreaming}
                                    onClick={() =>
                                      void sendConversation({
                                        promptText:
                                          "Lanjutkan kode dan penjelasan dari baris terakhir yang terpotong di atas secara persis tanpa mengulang dari awal.",
                                      })
                                    }
                                  >
                                    {translateUi("Lanjutkan Kode")}</button>
                                </div>
                              )}
                            <div className={`ws-msg-footer ${!isLast ? "ws-msg-footer--history" : ""}`}>
                            <div className="ws-telemetry-pills">
                              {autoReadStatus && (
                                <span
                                  className={`ws-badge ${autoReadStatus === "done" ? "ws-badge--ok" : autoReadStatus === "stopped" ? "" : "ws-badge--accent"}`}
                                  role="status"
                                  aria-live="polite"
                                >
                                  <VolumeIcon size={12} />
                                  {autoReadStatus === "queued"
                                    ? "Auto-Baca · Menunggu"
                                    : autoReadStatus === "speaking"
                                      ? "Sedang dibacakan"
                                      : autoReadStatus === "done"
                                        ? "Selesai dibacakan"
                                        : "Bacaan otomatis dihentikan"}
                                </span>
                              )}
                              {msg.metrics && (
                                <span
                                  className="ws-telemetry-pill"
                                  title={
                                    msg.metrics.ttftMs !== null
                                      ? `TTFT ${msg.metrics.ttftMs}ms · ${msg.metrics.tokensPerSec} tok/s · ${msg.metrics.outputTokens} token`
                                      : `${msg.metrics.tokensPerSec} tok/s · ${msg.metrics.outputTokens} token`
                                  }
                                >
                                  {msg.metrics.tokensPerSec} {translateUi(" tok/s · ")}{msg.metrics.outputTokens} {translateUi(" tok")}</span>
                              )}
                            </div>

                            <div className="ws-msg-actions">
                              <button
                                type="button"
                                className="ws-btn-ghost-xs"
                                onClick={async () => {
                                  if (await copyTextToClipboard(msg.content)) {
                                    setCopiedMsgId(msg.id);
                                    setTimeout(() => setCopiedMsgId(null), 1600);
                                  } else {
                                    showToast("Gagal menyalin ke clipboard browser.");
                                  }
                                }}
                              >
                                {copiedMsgId === msg.id ? (
                                  <CheckIcon size={13} />
                                ) : (
                                  <CopyIcon size={13} />
                                )}
                                <span>{copiedMsgId === msg.id ? "Tersalin" : "Salin"}</span>
                              </button>
                              <button
                                type="button"
                                className="ws-btn-ghost-xs"
                                onClick={() => void handleSpeakMessage(msg)}
                              >
                                {speakingMsgId === msg.id ? (
                                  <VolumeOffIcon size={13} />
                                ) : (
                                  <VolumeIcon size={13} />
                                )}
                                <span>
                                  {speakingLoadingMsgId === msg.id
                                    ? "Menyintesis..."
                                    : speakingMsgId === msg.id
                                      ? "Stop"
                                      : "Bacakan"}
                                </span>
                              </button>
                              {(() => {
                                const msgIdx = messages.findIndex((m) => m.id === msg.id);
                                const prevUser = msgIdx > 0 ? messages[msgIdx - 1] : null;
                                const savedList =
                                  prevUser && prevUser.role === "user"
                                    ? responseVersions[prevUser.id]
                                    : undefined;
                                if (!prevUser || !savedList || savedList.length === 0) return null;
                                const allVersions = savedList.some((v) => v.content === msg.content)
                                  ? savedList
                                  : [
                                      ...savedList,
                                      {
                                        content: msg.content,
                                        reasoning: msg.reasoning,
                                        metrics: msg.metrics,
                                      },
                                    ];
                                if (allVersions.length <= 1) return null;
                                const activeVerIdx = Math.min(
                                  allVersions.length - 1,
                                  Math.max(
                                    0,
                                    responseVersionIdx[prevUser.id] ?? allVersions.length - 1,
                                  ),
                                );
                                const switchVersion = (delta: number) => {
                                  const nextIdx =
                                    (activeVerIdx + delta + allVersions.length) %
                                    allVersions.length;
                                  const target = allVersions[nextIdx]!;
                                  setResponseVersions((prev) => ({
                                    ...prev,
                                    [prevUser.id]: allVersions,
                                  }));
                                  setResponseVersionIdx((prev) => ({
                                    ...prev,
                                    [prevUser.id]: nextIdx,
                                  }));
                                  setMessages((prev) =>
                                    prev.map((m) =>
                                      m.id === msg.id
                                        ? {
                                            ...m,
                                            content: target.content,
                                            reasoning: target.reasoning,
                                            metrics: target.metrics ?? m.metrics,
                                          }
                                        : m,
                                    ),
                                  );
                                };
                                return (
                                  <span
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: "2px",
                                      fontSize: "11px",
                                      fontFamily: "var(--font-mono)",
                                    }}
                                  >
                                    <button
                                      type="button"
                                      className="ws-btn-ghost-xs"
                                      aria-label={translateUi("Versi jawaban sebelumnya")}
                                      onClick={() => switchVersion(-1)}
                                    >
                                      {translateUi("◀")}</button>
                                    <span>
                                      {activeVerIdx + 1}{translateUi("/")}{allVersions.length}
                                    </span>
                                    <button
                                      type="button"
                                      className="ws-btn-ghost-xs"
                                      aria-label={translateUi("Versi jawaban berikutnya")}
                                      onClick={() => switchVersion(1)}
                                    >
                                      {translateUi("▶")}</button>
                                  </span>
                                );
                              })()}
                              <div className="ws-msg-menu-wrap" data-msg-menu-root>
                                <button
                                  type="button"
                                  className="ws-btn-ghost-xs"
                                  aria-haspopup="menu"
                                  aria-expanded={openTransformMenuId === msg.id}
                                  disabled={isStreaming}
                                  title={translateUi("Ubah, ringkas, terjemahkan, atau konversi jawaban")}
                                  onClick={() => {
                                    setOpenMsgMenuId(null);
                                    setOpenTransformMenuId((cur) =>
                                      cur === msg.id ? null : msg.id,
                                    );
                                  }}
                                >
                                  <SparklesIcon size={13} />
                                  <span>{translateUi("Ubah ▾")}</span>
                                </button>
                                {openTransformMenuId === msg.id && (
                                  <div
                                    className="ws-msg-menu ws-msg-menu--transform"
                                    role="menu"
                                  >
                                    <div className="ws-msg-menu__section-label">
                                      {translateUi("Transformasi Jawaban")}</div>
                                    {RESPONSE_TRANSFORM_PRESETS.map((preset) => (
                                      <button
                                        key={preset.id}
                                        type="button"
                                        role="menuitem"
                                        className="ws-msg-menu__item ws-msg-menu__item--rich"
                                        disabled={isStreaming}
                                        onClick={() => {
                                          setOpenTransformMenuId(null);
                                          void sendConversation({
                                            promptText: preset.buildPrompt(msg.content),
                                            modeOverride: preset.modeOverride,
                                          });
                                        }}
                                      >
                                        <span className="ws-msg-menu__title">
                                          {translateUi(preset.label)}
                                        </span>
                                        <span className="ws-msg-menu__desc">
                                          {translateUi(preset.description)}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>

                              <button
                                type="button"
                                className="ws-btn-ghost-xs"
                                onClick={() => void handleRegenerate(msg.id)}
                                disabled={isStreaming}
                              >
                                <RefreshIcon size={13} />
                                <span>{translateUi("Ulangi")}</span>
                              </button>

                              <span className="ws-feedback-group" role="group" aria-label={translateUi("Penilaian jawaban")}>
                                <button
                                  type="button"
                                  className={`ws-btn-ghost-xs ws-feedback-btn ${
                                    msgFeedback[msg.id] === "up" ? "ws-feedback-btn--up" : ""
                                  }`}
                                  title={translateUi("Jawaban bagus")}
                                  aria-pressed={msgFeedback[msg.id] === "up"}
                                  onClick={() => {
                                    const wasUp = msgFeedback[msg.id] === "up";
                                    setMsgFeedback((prev) => {
                                      const next = { ...prev };
                                      if (wasUp) delete next[msg.id];
                                      else next[msg.id] = "up";
                                      return next;
                                    });
                                    if (!wasUp) {
                                      showToast("Terima kasih atas penilaian positifnya!");
                                    }
                                  }}
                                >
                                  {translateUi("👍")}</button>
                                <button
                                  type="button"
                                  className={`ws-btn-ghost-xs ws-feedback-btn ${
                                    msgFeedback[msg.id] === "down" ? "ws-feedback-btn--down" : ""
                                  }`}
                                  title={translateUi("Kurang tepat")}
                                  aria-pressed={msgFeedback[msg.id] === "down"}
                                  onClick={() => {
                                    const wasDown = msgFeedback[msg.id] === "down";
                                    setMsgFeedback((prev) => {
                                      const next = { ...prev };
                                      if (wasDown) delete next[msg.id];
                                      else next[msg.id] = "down";
                                      return next;
                                    });
                                    if (!wasDown) {
                                      showToast("Ditandai kurang tepat — klik Ubah ▾ atau Ulangi untuk memperbaiki.");
                                    }
                                  }}
                                >
                                  {translateUi("👎")}</button>
                              </span>

                              <div className="ws-msg-menu-wrap" data-msg-menu-root>
                                <button
                                  type="button"
                                  className="ws-btn-ghost-xs"
                                  aria-haspopup="menu"
                                  aria-expanded={openMsgMenuId === msg.id}
                                  aria-label={translateUi("Aksi lainnya")}
                                  onClick={() => {
                                    setOpenTransformMenuId(null);
                                    setOpenMsgMenuId((cur) => (cur === msg.id ? null : msg.id));
                                  }}
                                >
                                  <MoreHorizontalIcon size={14} />
                                </button>
                                {openMsgMenuId === msg.id && (
                                  <div className="ws-msg-menu" role="menu">
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="ws-msg-menu__item"
                                      onClick={() => {
                                        setOpenMsgMenuId(null);
                                        void handleBookmarkMessage(msg);
                                      }}
                                    >
                                      <SparklesIcon size={13} />
                                      <span>{translateUi("Favorit")}</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="ws-msg-menu__item"
                                      onClick={() => {
                                        setOpenMsgMenuId(null);
                                        void handleSaveMessageToRag(msg);
                                      }}
                                    >
                                      <DatabaseIcon size={13} />
                                      <span>{translateUi("Simpan ke RAG")}</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="ws-msg-menu__item"
                                      disabled={isStreaming}
                                      onClick={() => {
                                        setOpenMsgMenuId(null);
                                        void handleForkThread(msg.id);
                                      }}
                                    >
                                      <LayersIcon size={13} />
                                      <span>{translateUi("Cabangkan")}</span>
                                    </button>
                                    <div className="ws-msg-menu__divider" />
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="ws-msg-menu__item"
                                      onClick={async () => {
                                        setOpenMsgMenuId(null);
                                        const plain = stripMarkdownToPlainText(msg.content);
                                        if (await copyTextToClipboard(plain)) {
                                          showToast("Teks polos (tanpa Markdown) disalin.");
                                        }
                                      }}
                                    >
                                      <CopyIcon size={13} />
                                      <span>{translateUi("Salin Teks Polos")}</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="ws-msg-menu__item"
                                      onClick={() => {
                                        setOpenMsgMenuId(null);
                                        downloadSingleResponseFile(
                                          msg.content,
                                          "md",
                                          activeTitle || "respon-ai",
                                        );
                                        showToast("Jawaban diunduh sebagai Markdown (.md).");
                                      }}
                                    >
                                      <FileTextIcon size={13} />
                                      <span>{translateUi("Unduh .md")}</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="ws-msg-menu__item"
                                      onClick={() => {
                                        setOpenMsgMenuId(null);
                                        downloadSingleResponseFile(
                                          msg.content,
                                          "html",
                                          activeTitle || "respon-ai",
                                        );
                                        showToast("Jawaban diunduh sebagai HTML (.html).");
                                      }}
                                    >
                                      <FileTextIcon size={13} />
                                      <span>{translateUi("Unduh .html")}</span>
                                    </button>
                                    {status?.models &&
                                      status.models.filter((m) => m !== (msg.metrics?.model || settings.model)).length > 0 && (
                                        <>
                                          <div className="ws-msg-menu__divider" />
                                          <div className="ws-msg-menu__section-label">
                                            {translateUi("Coba Model Lain")}</div>
                                          {status.models
                                            .filter((m) => m !== (msg.metrics?.model || settings.model))
                                            .slice(0, 4)
                                            .map((altModel) => (
                                              <button
                                                key={altModel}
                                                type="button"
                                                role="menuitem"
                                                className="ws-msg-menu__item"
                                                disabled={isStreaming}
                                                onClick={() => {
                                                  setOpenMsgMenuId(null);
                                                  const msgIdx = messages.findIndex(
                                                    (m) => m.id === msg.id,
                                                  );
                                                  const prevUser =
                                                    msgIdx > 0 ? messages[msgIdx - 1] : null;
                                                  const promptToRetry =
                                                    prevUser?.role === "user" && prevUser.content
                                                      ? prevUser.content
                                                      : `Berikan jawaban alternatif yang lebih baik untuk topik ini:\n\n${msg.content.slice(0, 2000)}`;
                                                  void sendConversation({
                                                    promptText: promptToRetry,
                                                    modelOverride: altModel,
                                                  });
                                                }}
                                              >
                                                <RefreshIcon size={12} />
                                                <span>{altModel}</span>
                                              </button>
                                            ))}
                                        </>
                                      )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                          </>
                        )}

                        {isLast && !msgStreaming && msg.content && lastMessageFollowUps.length > 0 && (
                          <div className="ws-followup-bar" aria-label={translateUi("Saran tindak lanjut cepat")}>
                            {lastMessageFollowUps.map((fu) => (
                              <button
                                key={fu.id}
                                type="button"
                                className="ws-followup-chip"
                                onClick={() => {
                                  if (fu.action === "open-podcast") {
                                    setPodcastOpen(true);
                                    return;
                                  }
                                  if (fu.action === "open-canvas") {
                                    const targetArt = artifacts.find((a) => a.messageId === msg.id);
                                    if (targetArt) handleOpenArtifact(targetArt);
                                    return;
                                  }
                                  if (fu.action === "pin-mini-app") {
                                    const info = extractOpenUISource(msg.content);
                                    const src = info.isOpenUI ? info.source : msg.content;
                                    const titleMatch = src.match(
                                      /\b(?:Title|InteractiveQuiz|KanbanBoard)\(\s*"([^"]+)"/,
                                    );
                                    void handlePinMiniApp({
                                      title: titleMatch?.[1] ?? (activeTitle || "Mini-App OpenUI"),
                                      source: src,
                                      messageId: msg.id,
                                    });
                                    return;
                                  }
                                  if (fu.action === "export-md") {
                                    downloadSingleResponseFile(
                                      msg.content,
                                      "md",
                                      activeTitle || "respon-ai",
                                    );
                                    showToast("Jawaban diunduh sebagai Markdown (.md).");
                                    return;
                                  }
                                  if (fu.action === "save-memory") {
                                    const snippet = msg.content.replace(/[#*`]/g, "").trim().slice(0, 260);
                                    void handleCreateMemory(snippet, "fakta");
                                    showToast("Ringkasan poin disimpan ke Memori Lokal.");
                                    return;
                                  }
                                  if (fu.prompt) {
                                    void sendConversation({
                                      modeOverride: fu.modeOverride,
                                      promptText: fu.prompt,
                                    });
                                  }
                                }}
                              >
                                <SparklesIcon size={12} />
                                <span>{fu.label}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </section>

          {windowDragging && (
            <div
              className="ws-drop-hud"
              onDrop={(e) => {
                e.preventDefault();
                setWindowDragging(false);
                setIsDragging(false);
                if (e.dataTransfer.files?.length) {
                  void processUploadedFiles(e.dataTransfer.files, "composer");
                }
              }}
              onDragOver={(e) => e.preventDefault()}
            >
              <div className="ws-drop-hud__card">
                <SparklesIcon size={28} />
                <h3>{translateUi("Lepaskan File untuk Dianalisis Lokal")}</h3>
                <p>{translateUi("PDF, Word (.docx), Excel (.xlsx), CSV, PowerPoint, Gambar (Vision), atau Kode")}</p>
              </div>
            </div>
          )}

          <div className="ws-composer-wrap">
            {toastMessage ? (
              <div className="ws-floating-toast" role="status" aria-live="polite">
                {toastMessage}
              </div>
            ) : (
              showScrollBottom && (
                <button
                  type="button"
                  className="ws-scroll-bottom-btn"
                  aria-label={translateUi("Gulir ke pesan terbaru")}
                  onClick={() => {
                    stickToBottomRef.current = true;
                    setShowScrollBottom(false);
                    feedRef.current?.scrollTo({
                      top: feedRef.current.scrollHeight,
                      behavior: "smooth",
                    });
                  }}
                >
                  <ChevronDownIcon size={14} />
                  <span>{translateUi("Ke pesan terbaru")}</span>
                </button>
              )
            )}
            <div
              className={`ws-composer ${
                isStreaming ? `ws-composer--processing ws-composer--${composerPhase}` : ""
              } ${isDragging ? "ws-composer--drag" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
            >
              <div className="ws-composer__surface">
              {isStreaming && (
                <div className="ws-composer__processing" role="status" aria-live="polite">
                  <span className="ws-composer__processing-orb" aria-hidden="true" />
                  <span>{composerStatus}</span>
                </div>
              )}

              {processingFileName && (
                <div className="ws-genui-loading" role="status" style={{ padding: "6px 10px" }}>
                  <span className="ws-pulse-dot" />
                  <span>{translateUi("Memproses &amp; mengekstrak ")}{processingFileName}{translateUi("...")}</span>
                </div>
              )}

              {pendingAttachments.length > 0 && (
                <>
                  <div className="ws-composer__attachments">
                    {pendingAttachments.map((att) => (
                      <div key={att.id} className="ws-pending-att">
                        {att.kind === "image" && att.dataUrl ? (
                          <button
                            type="button"
                            className="ws-img-thumb-btn"
                            aria-label={`Lihat pratinjau ${att.name}`}
                            onClick={() => setLightboxImage(att)}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={att.dataUrl}
                              alt={att.name}
                              className="ws-pending-att__img"
                            />
                          </button>
                        ) : (
                          <FileTextIcon size={14} />
                        )}
                        <span style={{ maxWidth: "170px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {att.name}
                        </span>
                        <span style={{ color: "var(--text-muted)", fontSize: "11px" }}>
                          {att.metaLabel || formatBytes(att.size)}
                        </span>
                        <button
                          type="button"
                          className="ws-icon-btn"
                          style={{ minWidth: "22px", minHeight: "22px" }}
                          aria-label={`Hapus lampiran ${att.name}`}
                          onClick={() =>
                            setPendingAttachments((prev) => prev.filter((p) => p.id !== att.id))
                          }
                        >
                          <CloseIcon size={12} />
                        </button>
                      </div>
                    ))}
                  </div>

                  {tabularProfile && (
                    <div className="ws-data-profiler-card">
                      <div className="ws-data-profiler-card__head">
                        <div style={{ display: "flex", alignItems: "center", gap: "7px" }}>
                          <span className="ws-badge ws-badge--accent">{translateUi("Data Workbench")}</span>
                          <strong style={{ fontSize: "12.5px" }}>{tabularProfile.fileName}</strong>
                          <span style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>
                            {tabularProfile.rowCount} {translateUi(" baris · ")}{tabularProfile.colCount} {translateUi(" kolom")}</span>
                        </div>
                        <button
                          type="button"
                          className="ws-quick-chip"
                          disabled={isStreaming}
                          onClick={() => {
                            const atts = pendingAttachments;
                            const numCols = tabularProfile.columns
                              .filter((c) => c.type === "number")
                              .map((c) => `${c.name} (rata-rata ${c.mean}, maks ${c.max}, total ${c.sum})`)
                              .join("; ");
                            setInputText("");
                            setPendingAttachments([]);
                            void sendConversation({
                              modeOverride: "chat",
                              attachments: atts,
                              promptText: `Lakukan analisis mendalam dataset ${tabularProfile.fileName} (${tabularProfile.rowCount} baris, ${tabularProfile.colCount} kolom). Statistik terdeteksi: ${numCols || "kolom teks"}. Sajikan ringkasan eksekutif, anomali penting, tabel insight, dan visualisasi \`\`\`chartjs interaktif.`,
                            });
                          }}
                        >
                          {translateUi("Analisis &amp; Grafik Otomatis")}</button>
                      </div>
                      <div className="ws-data-profiler-cols">
                        {tabularProfile.columns.slice(0, 6).map((col) => (
                          <div key={col.name} className="ws-data-col-pill">
                            <strong>{col.name}</strong>
                            <span>
                              {col.type === "number"
                                ? `avg ${col.mean} · max ${col.max}`
                                : `${col.uniqueCount} unik`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="ws-quick-chips" aria-label={translateUi("Aksi cepat untuk lampiran")}>
                    {(hasPendingImages ? VISION_QUICK_PROMPTS : hasPendingDocs ? DOC_QUICK_PROMPTS : []).map(
                      (chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          className="ws-quick-chip"
                          disabled={isStreaming}
                          onClick={() => {
                            const atts = pendingAttachments;
                            setInputText("");
                            setPendingAttachments([]);
                            void sendConversation({ promptText: chip.prompt, attachments: atts });
                          }}
                        >
                          {translateUi(chip.label)}
                        </button>
                      ),
                    )}
                  </div>
                </>
              )}

              {autoReadTts && isAutoTtsSpeaking && (
                <div className="ws-siri-center-wrap">
                  <button
                    type="button"
                    className="ws-siri-dock"
                    aria-label={translateUi("TTS Auto-Baca sedang berbunyi. Klik untuk menghentikan suara.")}
                    title={translateUi("Auto-Baca TTS aktif · Klik untuk hentikan suara")}
                    onClick={stopAutoReadTts}
                  >
                    <span className="ws-siri-orb" aria-hidden="true">
                      <span className="ws-siri-orb__core" />
                      <span className="ws-siri-orb__ring" />
                    </span>
                    <span className="ws-siri-bars" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                    <span className="ws-siri-label">{translateUi("Berbicara…")}</span>
                  </button>
                </div>
              )}

              {workflowProgress && (
                <div
                  className="ws-alert ws-alert--info"
                  role="status"
                  style={{
                    margin: "0 0 8px",
                    padding: "6px 10px",
                    fontSize: "12px",
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                  }}
                >
                  <span className="ws-pulse-dot" />
                  <span>
                    <strong>{translateUi("Workflow Berjalan:")}</strong> {workflowProgress}
                  </span>
                </div>
              )}

              {memorySuggestion && (
                <div
                  className="ws-alert ws-alert--info"
                  role="status"
                  style={{
                    margin: "0 0 8px",
                    padding: "6px 10px",
                    fontSize: "12px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                    flexWrap: "wrap",
                  }}
                >
                  <span>
                    <SparklesIcon size={12} /> {translateUi(" Simpan ke Memori (")}{memorySuggestion.category}{translateUi(")?")}{" "}
                    <strong>{translateUi("&ldquo;")}{memorySuggestion.content.slice(0, 72)}{translateUi("&rdquo;")}</strong>
                  </span>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                    <button
                      type="button"
                      className="ws-btn-ghost-xs"
                      onClick={() => {
                        const sug = memorySuggestion;
                        setMemorySuggestion(null);
                        void handleCreateMemory(sug.content, sug.category);
                        showToast("Fakta disimpan ke Memori Lokal.");
                      }}
                    >
                      {translateUi("Simpan")}</button>
                    <button
                      type="button"
                      className="ws-icon-btn"
                      aria-label={translateUi("Abaikan saran memori")}
                      onClick={() => setMemorySuggestion(null)}
                    >
                      <CloseIcon size={12} />
                    </button>
                  </div>
                </div>
              )}

              {intentSuggestion && (
                <div
                  className="ws-alert ws-alert--info"
                  role="status"
                  style={{
                    margin: "0 0 8px",
                    padding: "6px 10px",
                    fontSize: "12px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                    flexWrap: "wrap",
                  }}
                >
                  <span>
                    <SparklesIcon size={12} /> {translateUi(" Disarankan mode")}{" "}
                    <strong>{translateUi(MODE_HELP[intentSuggestion.suggestedMode].label)}</strong> {translateUi(" —")}{" "}
                    {intentSuggestion.reason}
                  </span>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                    <button
                      type="button"
                      className="ws-btn-ghost-xs"
                      onClick={() => {
                        const text = inputText;
                        const atts = pendingAttachments;
                        setInputText("");
                        setPendingAttachments([]);
                        void sendConversation({
                          promptText: text,
                          attachments: atts,
                          modeOverride: intentSuggestion.suggestedMode,
                          persistModeOverride: false,
                        });
                      }}
                    >
                      {translateUi("Gunakan Sekali")}</button>
                    <button
                      type="button"
                      className="ws-btn-ghost-xs"
                      onClick={() => selectChatMode(intentSuggestion.suggestedMode)}
                    >
                      {translateUi("Pindah")}</button>
                    <button
                      type="button"
                      className="ws-icon-btn"
                      aria-label={translateUi("Tutup saran mode")}
                      onClick={() => setDismissedIntentKey(intentSuggestion.key)}
                    >
                      <CloseIcon size={12} />
                    </button>
                  </div>
                </div>
              )}

              {filteredSlashCommands.length > 0 && (
                <div className="ws-slash-menu" role="listbox" aria-label={translateUi("Perintah cepat slash")}>
                  {filteredSlashCommands.map((item, idx) => (
                    <button
                      key={item.cmd}
                      type="button"
                      role="option"
                      aria-selected={idx === safeSlashIdx}
                      className={`ws-slash-item ${idx === safeSlashIdx ? "ws-dialog__item--active" : ""}`}
                      onMouseEnter={() => setSlashActiveIdx(idx)}
                      onClick={() => applySlashCommandItem(item)}
                    >
                      <strong style={{ fontFamily: "var(--font-mono)" }}>{item.cmd}</strong>
                      <span style={{ color: "var(--text-secondary)" }}>{item.label}</span>
                    </button>
                  ))}
                </div>
              )}

              <label htmlFor="litert-chat-input" className="visually-hidden">
                {translateUi("Tulis pesan untuk LiteRT-LM")}</label>
              <textarea
                id="litert-chat-input"
                ref={textareaRef}
                className="ws-composer__textarea"
                placeholder={
                  settings.mode === "agent"
                    ? "Tanyakan apa saja ke Agent lokal, tempel gambar (⌘V), atau ketik / ..."
                    : settings.mode === "genui"
                      ? "Minta tabel, grafik, diagram, atau seret file ke sini... (ketik / untuk macro)"
                      : "Tanyakan apa saja, tempel tangkapan layar (⌘V), atau ketik / ..."
                }
                value={inputText}
                onChange={handleTextareaChange}
                onKeyDown={handleComposerKeyDown}
                onPaste={handleComposerPaste}
                rows={1}
              />

              <div className="ws-composer__bar">
                <div className="ws-composer__tools">
                  <button
                    type="button"
                    className="ws-composer-attach-btn"
                    onClick={() => composerFileInputRef.current?.click()}
                    aria-label={translateUi("Lampirkan dokumen atau gambar")}
                    title={translateUi("Lampirkan PDF, Word, Excel, PPTX, kode, atau gambar")}
                  >
                    <PaperclipIcon size={15} />
                  </button>

                  <div className="ws-composer-pill-group" role="group" aria-label={translateUi("Alat tangkap visual")}>
                    <button
                      type="button"
                      className="ws-composer-icon-btn"
                      onClick={() => setCameraOpen(true)}
                      aria-label={translateUi("Buka kamera")}
                      title={translateUi("Ambil foto kamera untuk Gemma 4 Vision")}
                    >
                      <CameraIcon size={15} />
                    </button>
                    <button
                      type="button"
                      className="ws-composer-icon-btn"
                      onClick={() => void handleCaptureScreen()}
                      aria-label={translateUi("Tangkap area layar")}
                      title={translateUi("Tangkap area layar → Gemma 4 Vision (⌘⇧S)")}
                    >
                      <ScreenShareIcon size={15} />
                    </button>
                  </div>

                  <button
                    type="button"
                    className={`ws-composer-attach-btn ${autoReadTts ? "ws-btn-autoread-on" : ""}`}
                    onClick={() => {
                      const next = !autoReadTts;
                      autoReadTtsRef.current = next;
                      setAutoReadTts(next);
                      if (!next) stopAutoReadTts();
                      showToast(
                        translateUi(next ? "Auto-Baca TTS aktif." : "Auto-Baca TTS dimatikan."),
                      );
                    }}
                    aria-label={translateUi(
                      autoReadTts ? "Matikan Auto-Baca TTS" : "Aktifkan Auto-Baca TTS",
                    )}
                    aria-pressed={autoReadTts}
                    title={translateUi(
                      autoReadTts
                        ? "Auto-Baca TTS Aktif (klik untuk matikan)"
                        : "Aktifkan Auto-Baca TTS per kalimat",
                    )}
                  >
                    {autoReadTts ? <VolumeIcon size={15} /> : <VolumeOffIcon size={15} />}
                    {autoReadTts && <span className="ws-autoread-toggle-label">{translateUi("Auto")}</span>}
                  </button>

                  {documents.length > 0 && settings.useLocalRag && (
                    <span
                      className="ws-badge ws-badge--ok"
                      title={`${documents.length} dokumen RAG lokal aktif`}
                    >
                      {documents.length} {translateUi(" RAG")}</span>
                  )}
                </div>

                <div className="ws-composer__right">
                  <button
                    type="button"
                    className={`ws-composer-mic-btn ${
                      isDictating ? "ws-composer-icon-btn--wide ws-btn-dictating" : ""
                    } ${isTranscribing ? "ws-composer-icon-btn--wide" : ""}`}
                    onClick={() => void handleToggleDictation()}
                    disabled={isTranscribing}
                    aria-label={translateUi("Dikte suara offline")}
                    title={translateUi("Dikte suara offline (Indonesian ASR ONNX)")}
                  >
                    <MicIcon size={15} />
                    {(isDictating || isTranscribing) && (
                      <span>{isTranscribing ? "..." : "Stop"}</span>
                    )}
                  </button>

                  {isStreaming ? (
                    <button
                      type="button"
                      className="ws-send-circle ws-send-circle--stop"
                      aria-label={translateUi("Hentikan generasi")}
                      title={translateUi("Hentikan generasi")}
                      onClick={() => {
                        stopAutoReadTts();
                        abortRef.current?.abort();
                      }}
                    >
                      <StopIcon size={14} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ws-send-circle"
                      aria-label={translateUi("Kirim pesan")}
                      title={translateUi("Kirim pesan (Enter)")}
                      onClick={() => void handleSubmit()}
                      disabled={!inputText.trim() && pendingAttachments.length === 0}
                    >
                      <SendIcon size={16} />
                    </button>
                  )}
                </div>
              </div>
              </div>
            </div>

            <div className="ws-composer-meta">
              <div className="ws-composer-meta__left">
                <span className="ws-composer-meta__dot" aria-hidden="true" />
                <span>{translateUi("100% Lokal")}</span>
                {contextUsage.tokens > 0 && (
                  <>
                    <span className="ws-composer-meta__sep">{translateUi("·")}</span>
                    <span
                      className={`ws-token-inline ${
                        contextUsage.pct > 80
                          ? "ws-token-inline--danger"
                          : contextUsage.pct > 55
                            ? "ws-token-inline--warn"
                            : ""
                      }`}
                      title={`Estimasi konteks aktif: ~${contextUsage.tokens} / ${contextUsage.budget} token (${contextUsage.pct}%)`}
                    >
                      <span className="ws-token-meter__bar">
                        <span style={{ width: `${contextUsage.pct}%` }} />
                      </span>
                      <span>
                        {translateUi("~")}{contextUsage.tokens} {translateUi(" / ")}{(contextUsage.budget / 1000).toFixed(1)}{translateUi("k tok")}</span>
                    </span>
                    {contextUsage.pct > 75 && !isStreaming && (
                      <button
                        type="button"
                        className="ws-btn-ghost-xs"
                        style={{ marginLeft: "4px" }}
                        onClick={() =>
                          void sendConversation({
                            promptText:
                              "Buat ringkasan padat percakapan ini (keputusan, angka penting, dan langkah berikutnya) agar saya dapat melanjutkan di thread baru dengan konteks bersih.",
                            modeOverride: "chat",
                          })
                        }
                      >
                        {translateUi("Ringkas &amp; Lanjut")}</button>
                    )}
                  </>
                )}
                {isStreaming && liveSpeed !== null && (
                  <>
                    <span className="ws-composer-meta__sep">{translateUi("·")}</span>
                    <span className="ws-live-speed">
                      <LayersIcon size={11} />
                      {liveSpeed} {translateUi(" tok/s")}</span>
                  </>
                )}
              </div>

              <button
                type="button"
                className="ws-composer-meta__hint"
                onClick={() => setShortcutsOpen(true)}
                title={translateUi("Lihat daftar pintasan keyboard")}
              >
                {translateUi("⌘/ Pintasan")}</button>
            </div>
          </div>
        </main>

        <InspectorPanel
          open={inspectorOpen}
          threadId={activeThreadId}
          activeTab={inspectorTab}
          onTabChange={setInspectorTab}
          onClose={() => setInspectorOpen(false)}
          artifacts={artifacts}
          selectedArtifactId={selectedArtifactId}
          onSelectArtifact={setSelectedArtifactId}
          settings={settings}
          onUpdateSettings={updateSettings}
          status={status}
          isCheckingStatus={isCheckingStatus}
          onRefreshStatus={() => void refreshStatus()}
          messages={messages}
          memories={memories}
          documents={documents}
          onCreateMemory={handleCreateMemory}
          onToggleMemory={handleToggleMemory}
          onDeleteMemory={handleDeleteMemory}
          promptTemplates={promptTemplates}
          onCreatePromptTemplate={handleCreatePromptTemplate}
          onDeletePromptTemplate={handleDeletePromptTemplate}
          onUsePromptTemplate={(tpl) => {
            if (tpl.mode) updateSettings({ mode: tpl.mode });
            setInputText(`${tpl.shortcut} `);
            requestAnimationFrame(() => textareaRef.current?.focus());
          }}
          bookmarks={bookmarks}
          onDeleteBookmark={handleDeleteBookmark}
          onOpenBookmarkThread={(tid) => void selectThread(tid)}
          themePreference={themePref}
          resolvedTheme={resolvedTheme}
          systemTheme={systemTheme}
          onThemeChange={setThemePref}
          onExportMarkdown={handleExportMarkdown}
          onExportJson={handleExportJson}
          onExportHtml={handleExportHtml}
          onExportPdf={handleExportPdf}
          onExportWord={handleExportWord}
          onFollowUpAction={(prompt, modeOverride) =>
            void sendConversation({
              promptText: prompt,
              modeOverride,
              followCanvasArtifact: true,
            })
          }
          onFixCode={handleFixCode}
          onSpeakText={(txt) => void handleSpeakPlainText(txt)}
          onOpenPodcast={() => setPodcastOpen(true)}
          onCopyText={handleCopyPlainText}
          onUseGalleryPrompt={(prompt, mode, personaId) => {
            if (personaId) {
              const p = getPersonaById(personaId);
              updateSettings({
                personaId: p.id,
                systemPrompt: p.systemPrompt,
                temperature: p.temperature,
                mode,
              });
            } else {
              selectChatMode(mode);
            }
            setInputText(prompt);
            requestAnimationFrame(() => textareaRef.current?.focus());
            showToast("Prompt dimuat ke kolom chat. Tekan Enter untuk kirim.");
          }}
          onRunCustomWorkflow={(wf) => {
            if (isStreamingRef.current) return;
            void (async () => {
              const topic = inputText.trim() || activeTitle || wf.defaultTopic || "topik utama";
              if (inputText.trim()) setInputText("");
              for (let i = 0; i < wf.steps.length; i++) {
                const st = wf.steps[i]!;
                setWorkflowProgress(`${wf.title} · ${st.label}`);
                const prompt = st.promptTemplate.includes("{{topic}}")
                  ? st.promptTemplate.replaceAll("{{topic}}", topic)
                  : `${st.promptTemplate}\n\nKonteks/Topik: ${topic}`;
                await sendConversation({
                  promptText: prompt,
                  modeOverride: st.mode,
                  persistModeOverride: false,
                });
              }
              setWorkflowProgress(null);
              showToast(`Workflow "${wf.title}" selesai.`);
            })();
          }}
        />

        <CommandPalette
          open={commandOpen}
          onClose={() => setCommandOpen(false)}
          threads={threads}
          models={status?.models ?? []}
          hasMessages={messages.length > 0}
          onNewThread={() => void createNewThread()}
          onOpenLiveMode={() => setLiveOpen(true)}
          onOpenPodcast={() => setPodcastOpen(true)}
          onOpenArena={() => setArenaOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onAskAI={(q) => void sendConversation({ promptText: q })}
          onSaveMemory={(fact) => {
            void handleCreateMemory(fact, "fakta");
            showToast("Disimpan ke Memori Lokal SQLite.");
          }}
          onRunWorkflow={(wfId) => void runWorkflowChain(wfId)}
          onOpenFeaturesGuide={() => {
            setInspectorTab("features");
            setInspectorOpen(true);
          }}
          onSelectThread={(id) => void selectThread(id)}
          onSelectMode={selectChatMode}
          onSelectModel={(model) => updateSettings({ model })}
          onSelectPersona={(personaId) => {
            const p = getPersonaById(personaId);
            updateSettings({
              personaId: p.id,
              systemPrompt: p.systemPrompt,
              temperature: p.temperature,
              mode: p.recommendedMode,
            });
          }}
          onToggleTheme={toggleQuickTheme}
          onToggleInspector={() => setInspectorOpen((o) => !o)}
          onExportMarkdown={handleExportMarkdown}
          onExportJson={handleExportJson}
          onUploadDocument={() => knowledgeFileInputRef.current?.click()}
        />

        <GeminiLiveModal
          open={liveOpen}
          onClose={() => setLiveOpen(false)}
          threadId={activeThreadId}
          threadMessages={messages}
          settings={settings}
          onPersistExchange={handlePersistLiveExchange}
        />

        <ImageLightboxDialog
          image={lightboxImage}
          onClose={() => setLightboxImage(null)}
        />

        <CameraCaptureDialog
          open={cameraOpen}
          onClose={() => setCameraOpen(false)}
          onCapture={(attachment) => {
            setPendingAttachments((prev) => [...prev, attachment]);
            showToast(`Foto kamera siap dianalisis (${attachment.metaLabel}).`);
          }}
        />

        <ModelArenaModal
          open={arenaOpen}
          onClose={() => setArenaOpen(false)}
          models={status?.models ?? []}
          defaultModel={settings.model || status?.defaultModel || ""}
          initialPrompt={inputText}
          theme={resolvedTheme}
          temperature={settings.temperature}
          maxTokens={settings.maxTokens}
          onAdoptWinner={(prompt, model, answer, metrics) =>
            void handleAdoptArenaWinner(prompt, model, answer, metrics)
          }
        />

        <PodcastStudioModal
          open={podcastOpen}
          onClose={() => setPodcastOpen(false)}
          onOpenSettings={() => {
            setPodcastOpen(false);
            setInspectorTab("controls");
            setInspectorOpen(true);
          }}
          model={settings.model || status?.defaultModel || ""}
          threadTitle={activeTitle}
          messages={messages}
          documents={documents}
        />

        <ShortcutsDialog
          open={shortcutsOpen}
          onClose={() => setShortcutsOpen(false)}
        />

        <LanShareDialog
          open={lanShareOpen}
          onClose={() => setLanShareOpen(false)}
        />

        <SessionManagerDialog
          open={sessionManagerOpen}
          onClose={() => setSessionManagerOpen(false)}
          onSelectThread={(threadId, meta) => {
            setSessionManagerOpen(false);
            void selectThread(threadId, meta.isCurrent ? null : meta.sessionLabel);
          }}
          onThreadDeleted={(threadId) => {
            if (threadId === activeThreadId) {
              setActiveThreadId(null);
              setActiveThreadOwnerId(null);
              setInspectedSessionLabel(null);
              setActiveTitle("Percakapan Baru");
              setMessages([]);
              void fetchDocuments(null);
            }
            void fetchThreads(searchQuery);
            void fetchBookmarks();
          }}
          onDeleted={(sessionId) => {
            if (activeThreadOwnerId === sessionId) {
              setActiveThreadId(null);
              setActiveThreadOwnerId(null);
              setInspectedSessionLabel(null);
              setActiveTitle("Percakapan Baru");
              setMessages([]);
            }
            void fetchThreads(searchQuery);
            void fetchBookmarks();
            void fetchDocuments(null);
            void fetchMemories();
            void fetchPromptTemplates();
          }}
        />
      </div>
    </ThemeProvider>
  );
}
