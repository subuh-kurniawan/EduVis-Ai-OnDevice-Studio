"use client";
import { chromeOnDeviceFetch } from "@/lib/chrome-ondevice-client";
import { translateUi } from "@/lib/localization";

import { isSafeHttpUrl } from "@/lib/artifacts";
import { LanQrCode } from "@/components/lan-qr-code";
import { copyTextToClipboard } from "@/lib/clipboard";
import { computeLineDiff } from "@/lib/text-diff";
import {
  GEMINI_TTS_MAX_API_KEYS,
  GEMINI_TTS_VOICE_OPTIONS,
} from "@/lib/gemini-tts-config";
import { loadGeminiTtsApiKeys, saveGeminiTtsApiKeys } from "@/lib/gemini-tts-settings";
import { library } from "@/lib/library";
import { speakWithBrowserSpeech, stopBrowserSpeech } from "@/lib/local-audio";
import { loadOpenUIState, saveOpenUIState } from "@/lib/openui-state-store";
import {
  toOpenUIInspectRecord,
  upsertOpenUIInspectRecord,
  type OpenUIInspectRecord,
} from "@/lib/openui-inspect";
import { createOpenUIToolProvider } from "@/lib/openui-tool-provider";
import { validateOpenUISource } from "@/lib/openui-validator";
import { PERSONA_PRESETS } from "@/lib/personas";
import { parseStreamEventLine } from "@/lib/stream-event";
import type { ThemePreference } from "@/lib/theme";
import {
  buildTtsRequestPayload,
  loadTtsPreferences,
  saveTtsPreferences,
  TTS_PREFS_UPDATED_EVENT,
  type TtsPreferences,
} from "@/lib/tts-preferences";
import type {
  ArtifactItem,
  BookmarkItem,
  ChatMode,
  LiteRTStatus,
  MemoryCategory,
  MemoryItem,
  PromptTemplate,
  StoredMessage,
  SystemTelemetry,
  ThreadSettings,
} from "@/lib/types";
import {
  BuiltinActionType,
  Renderer,
  type LibraryActionEvent,
  type ParseResult,
} from "@openuidev/react-lang";
import { observability } from "@openuidev/observability";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { DeveloperCard } from "./developer-card";
import {
  ActivityIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  CpuIcon,
  DatabaseIcon,
  DownloadIcon,
  LayersIcon,
  PanelRightIcon,
  PlayIcon,
  PlusIcon,
  RefreshIcon,
  SlidersIcon,
  SparklesIcon,
  StopIcon,
  TrashIcon,
  VolumeIcon,
} from "./icons";
import {
  ChartLiveCard,
  HtmlLiveCard,
  MermaidCard,
  SvgLiveCard,
} from "./smart-renderers";
import { MessageRenderer } from "./message-renderer";
import { DataStudioCard } from "./data-studio-card";
import { DiffCompareCard } from "./diff-compare-card";
import { FeaturesGuidePanel } from "./features-guide-panel";
import { KnowledgeGraphCard } from "./knowledge-graph-card";
import { MiniAppShelf } from "./mini-app-shelf";
import { PromptGalleryCard } from "./prompt-gallery-card";
import { startLocalWavRecording, type LocalWavRecorder } from "@/lib/wav-recorder";

export type InspectorTab = "artifacts" | "memory" | "controls" | "telemetry" | "openui" | "features";

interface InspectorPanelProps {
  open: boolean;
  threadId: string | null;
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onClose: () => void;
  artifacts: ArtifactItem[];
  selectedArtifactId: string | null;
  onSelectArtifact: (id: string) => void;
  settings: ThreadSettings;
  onUpdateSettings: (patch: Partial<ThreadSettings>) => void;
  status: LiteRTStatus | null;
  isCheckingStatus: boolean;
  onRefreshStatus: () => void;
  messages: StoredMessage[];
  memories: MemoryItem[];
  documents?: Array<{ id: string; name: string; charCount?: number }>;
  onCreateMemory: (content: string, category: MemoryCategory) => Promise<void>;
  onToggleMemory: (id: string, enabled: boolean) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  promptTemplates: PromptTemplate[];
  onCreatePromptTemplate: (input: {
    title: string;
    shortcut: string;
    category: string;
    mode?: ChatMode;
    template: string;
  }) => Promise<void>;
  onDeletePromptTemplate: (id: string) => Promise<void>;
  onUsePromptTemplate: (tpl: PromptTemplate) => void;
  bookmarks: BookmarkItem[];
  onDeleteBookmark: (id: string) => Promise<void>;
  onOpenBookmarkThread: (threadId: string) => void;
  themePreference: ThemePreference;
  resolvedTheme: "light" | "dark";
  systemTheme: "light" | "dark";
  onThemeChange: (pref: ThemePreference) => void;
  onExportMarkdown: () => void;
  onExportJson: () => void;
  onExportHtml: () => void;
  onExportPdf: () => void;
  onExportWord: () => void;
  onFollowUpAction?: (prompt: string, modeOverride?: ChatMode) => void;
  onFixCode?: (kind: string, error: string, brokenCode: string) => void;
  onSpeakText?: (text: string) => void;
  onOpenPodcast?: () => void;
  onCopyText?: (text: string) => void;
  onUseGalleryPrompt?: (prompt: string, mode: ChatMode, personaId?: string) => void;
  onRunCustomWorkflow?: (wf: {
    title: string;
    defaultTopic: string;
    steps: Array<{ label: string; mode: ChatMode; promptTemplate: string }>;
  }) => void;
}

export function InspectorPanel({
  open,
  threadId,
  activeTab,
  onTabChange,
  onClose,
  artifacts,
  selectedArtifactId,
  onSelectArtifact,
  settings,
  onUpdateSettings,
  status,
  isCheckingStatus,
  onRefreshStatus,
  messages,
  memories,
  documents,
  onCreateMemory,
  onToggleMemory,
  onDeleteMemory,
  promptTemplates,
  onCreatePromptTemplate,
  onDeletePromptTemplate,
  onUsePromptTemplate,
  bookmarks,
  onDeleteBookmark,
  onOpenBookmarkThread,
  themePreference,
  resolvedTheme,
  systemTheme,
  onThemeChange,
  onExportMarkdown,
  onExportJson,
  onExportHtml,
  onExportPdf,
  onExportWord,
  onFollowUpAction,
  onFixCode,
  onSpeakText,
  onOpenPodcast,
  onCopyText,
  onUseGalleryPrompt,
  onRunCustomWorkflow,
}: InspectorPanelProps) {
  const [artifactViewModeMap, setArtifactViewModeMap] = useState<
    Record<string, "preview" | "code" | "diff">
  >({});
  const [wideCanvas, setWideCanvas] = useState(false);
  const [editedContentMap, setEditedContentMap] = useState<Record<string, string>>({});
  const [artifactSnapshots, setArtifactSnapshots] = useState<Record<string, string[]>>({});
  const [refineInput, setRefineInput] = useState("");
  const [copiedArtifact, setCopiedArtifact] = useState(false);
  const [openUIAstInfo, setOpenUIAstInfo] = useState<{
    artifactId: string;
    statements: number;
    queries: number;
    mutations: number;
    stateVars: number;
    errors: number;
  } | null>(null);
  const openUIInspectRecordsRef = useRef<OpenUIInspectRecord[]>([]);
  const [openUIInspectRecords, setOpenUIInspectRecords] = useState<
    OpenUIInspectRecord[]
  >([]);
  const inspectTabActiveRef = useRef(false);
  const [sysTelemetry, setSysTelemetry] = useState<SystemTelemetry | null>(null);
  const [benchRunning, setBenchRunning] = useState(false);
  const [benchResults, setBenchResults] = useState<
    Array<{ model: string; ttftMs: number | null; tokensPerSec: number; totalMs: number; error?: string }>
  >([]);
  const [newMemoryText, setNewMemoryText] = useState("");
  const [newMemoryCat, setNewMemoryCat] = useState<MemoryCategory>("preferensi");
  const [newTplTitle, setNewTplTitle] = useState("");
  const [newTplShortcut, setNewTplShortcut] = useState("");
  const [newTplBody, setNewTplBody] = useState("");
  const [newTplMode, setNewTplMode] = useState<ChatMode>("genui");
  const [showAddTpl, setShowAddTpl] = useState(false);
  const [networkInfo, setNetworkInfo] = useState<{
    hostname: string;
    httpPort: number;
    httpsPort: number;
    httpsActive: boolean;
    addresses: Array<{ interfaceName: string; ip: string; httpUrl: string; httpsUrl: string }>;
  } | null>(null);
  const [copiedLanUrl, setCopiedLanUrl] = useState<string | null>(null);
  const [geminiTtsApiKeys, setGeminiTtsApiKeys] = useState<string[]>([]);
  const [geminiTtsKeyError, setGeminiTtsKeyError] = useState<string | null>(null);
  const [ttsVoices, setTtsVoices] = useState<
    Array<{ id: string; name: string; engine: string; lang: string; desc?: string }>
  >([]);
  const [ttsDefaultVoiceId, setTtsDefaultVoiceId] = useState<string>("gemma4:citra");
  const [ttsPrefs, setTtsPrefs] = useState<TtsPreferences>({
    voiceId: "",
    speed: 1.0,
    style: "natural",
  });
  const [testingTts, setTestingTts] = useState<"idle" | "loading" | "playing">("idle");
  const [ttsTestStatus, setTtsTestStatus] = useState<string | null>(null);
  const ttsTestAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsTestUrlRef = useRef<string | null>(null);
  const ttsTestAbortRef = useRef<AbortController | null>(null);

  const stopTtsPreview = useCallback(() => {
    ttsTestAbortRef.current?.abort();
    ttsTestAbortRef.current = null;
    if (ttsTestAudioRef.current) {
      ttsTestAudioRef.current.onended = null;
      ttsTestAudioRef.current.onerror = null;
      ttsTestAudioRef.current.pause();
      ttsTestAudioRef.current.removeAttribute("src");
    }
    if (ttsTestUrlRef.current) {
      URL.revokeObjectURL(ttsTestUrlRef.current);
      ttsTestUrlRef.current = null;
    }
    stopBrowserSpeech();
    setTestingTts("idle");
  }, []);

  useEffect(() => {
    return () => {
      stopTtsPreview();
    };
  }, [stopTtsPreview]);

  useEffect(() => {
    return observability.listenAll((event) => {
      const record = toOpenUIInspectRecord(event);
      if (!record) return;
      const nextRecords = upsertOpenUIInspectRecord(
        openUIInspectRecordsRef.current,
        record,
      );
      openUIInspectRecordsRef.current = nextRecords;
      if (inspectTabActiveRef.current) setOpenUIInspectRecords(nextRecords);
    });
  }, []);

  useEffect(() => {
    inspectTabActiveRef.current = open && activeTab === "openui";
    if (open && activeTab === "openui") {
      setOpenUIInspectRecords(openUIInspectRecordsRef.current);
    }
  }, [open, activeTab]);

  useEffect(() => {
    const syncPrefs = () => {
      setTtsPrefs(loadTtsPreferences());
    };
    syncPrefs();
    window.addEventListener(TTS_PREFS_UPDATED_EVENT, syncPrefs);
    window.addEventListener("storage", syncPrefs);
    return () => {
      window.removeEventListener(TTS_PREFS_UPDATED_EVENT, syncPrefs);
      window.removeEventListener("storage", syncPrefs);
    };
  }, []);

  useEffect(() => {
    if (!open || activeTab !== "controls") return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      try {
        setGeminiTtsApiKeys(loadGeminiTtsApiKeys());
        setGeminiTtsKeyError(null);
        setTtsPrefs(loadTtsPreferences());
      } catch {
        setGeminiTtsKeyError("Penyimpanan browser tidak dapat diakses.");
      }
    });
    void fetch("/api/voice", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { voices?: Array<{ id: string; name: string; engine: string; lang: string; desc?: string }>; defaultVoiceId?: string } | null) => {
        if (!active || !data?.voices) return;
        setTtsVoices(data.voices);
        if (data.defaultVoiceId) setTtsDefaultVoiceId(data.defaultVoiceId);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, activeTab]);

  const updateGeminiTtsApiKeys = useCallback((nextKeys: string[]) => {
    setGeminiTtsApiKeys(nextKeys);
    try {
      saveGeminiTtsApiKeys(nextKeys);
      setGeminiTtsKeyError(null);
    } catch {
      setGeminiTtsKeyError("API key tidak dapat disimpan di penyimpanan browser.");
    }
  }, []);

  const handleTestTtsVoice = useCallback(async () => {
    if (testingTts !== "idle") {
      stopTtsPreview();
      return;
    }
    const sampleText =
      "Halo, ini adalah pratinjau suara TTS di EduVis LiteRT Studio. Harga Rp 25.000 dengan akurasi 99,5%.";
    const effectiveVoice = ttsPrefs.voiceId || ttsDefaultVoiceId || "gemma4:citra";
    setTtsTestStatus(null);

    if (effectiveVoice.startsWith("browser:")) {
      setTestingTts("playing");
      try {
        await speakWithBrowserSpeech(sampleText, ttsPrefs.speed);
      } finally {
        setTestingTts("idle");
      }
      return;
    }

    const ctrl = new AbortController();
    ttsTestAbortRef.current = ctrl;
    setTestingTts("loading");

    try {
      const payload = buildTtsRequestPayload({
        text: sampleText,
        voiceId: effectiveVoice,
        speed: ttsPrefs.speed,
        style: ttsPrefs.style,
        apiKeys: geminiTtsApiKeys,
      });
      const res = await fetch("/api/voice?action=tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        throw new Error(errJson?.error?.message || `HTTP ${res.status}`);
      }
      if (res.headers.get("X-TTS-Fallback") === "gemini-online") {
        setTtsTestStatus("Gemini TTS gagal; diputar dengan fallback suara lokal.");
      }
      const blob = await res.blob();
      if (ctrl.signal.aborted) return;
      if (ttsTestUrlRef.current) {
        URL.revokeObjectURL(ttsTestUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      ttsTestUrlRef.current = url;
      const audio = new Audio(url);
      audio.setAttribute("playsinline", "");
      ttsTestAudioRef.current = audio;
      setTestingTts("playing");
      await new Promise<void>((resolve) => {
        const done = () => {
          audio.onended = null;
          audio.onerror = null;
          if (ttsTestUrlRef.current === url) {
            URL.revokeObjectURL(url);
            ttsTestUrlRef.current = null;
          }
          if (ttsTestAudioRef.current === audio) {
            ttsTestAudioRef.current = null;
          }
          resolve();
        };
        audio.onended = done;
        audio.onerror = done;
        void audio.play().catch(done);
      });
      if (!ctrl.signal.aborted) {
        setTestingTts("idle");
      }
    } catch (error) {
      if (ctrl.signal.aborted) return;
      setTestingTts("idle");
      setTtsTestStatus(
        error instanceof Error ? `Uji suara gagal: ${error.message}` : "Uji suara gagal.",
      );
    }
  }, [geminiTtsApiKeys, stopTtsPreview, testingTts, ttsDefaultVoiceId, ttsPrefs]);

  const [mcpServers, setMcpServers] = useState<
    Array<{
      id: string;
      name: string;
      url: string;
      enabled: boolean;
      tools: Array<{ name: string; description?: string }>;
      lastCheckedAt: number | null;
      lastError: string | null;
    }>
  >([]);
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpBusyId, setMcpBusyId] = useState<string | null>(null);
  const [mcpStatusMsg, setMcpStatusMsg] = useState<string | null>(null);
  const [customWorkflows, setCustomWorkflows] = useState<
    Array<{
      id: string;
      title: string;
      subtitle: string;
      defaultTopic: string;
      steps: Array<{ label: string; mode: ChatMode; promptTemplate: string }>;
    }>
  >([]);
  const [wfTitle, setWfTitle] = useState("");
  const [wfStep1, setWfStep1] = useState("");
  const [wfStep2, setWfStep2] = useState("");
  const [savedBenchmarks, setSavedBenchmarks] = useState<
    Array<{
      id: string;
      model: string;
      ttftMs: number | null;
      tokensPerSec: number;
      totalMs: number;
      qualityScore: number;
    }>
  >([]);
  const [asrTranscript, setAsrTranscript] = useState<string>("");
  const [asrBusy, setAsrBusy] = useState(false);
  const [asrRecording, setAsrRecording] = useState(false);
  const [asrRecSeconds, setAsrRecSeconds] = useState(0);
  const [asrStatus, setAsrStatus] = useState<string | null>(null);
  const wavRecorderRef = useRef<LocalWavRecorder | null>(null);
  const asrTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (asrTimerRef.current) {
        clearInterval(asrTimerRef.current);
        asrTimerRef.current = null;
      }
      wavRecorderRef.current?.cancel();
      wavRecorderRef.current = null;
    };
  }, []);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const asrInputRef = useRef<HTMLInputElement>(null);
  const [customPersonas, setCustomPersonas] = useState<
    Array<{
      id: string;
      name: string;
      shortName: string;
      description: string;
      recommendedMode: ChatMode;
      temperature: number;
      systemPrompt: string;
    }>
  >([]);
  const [cpName, setCpName] = useState("");
  const [cpPrompt, setCpPrompt] = useState("");
  const [automations, setAutomations] = useState<
    Array<{
      id: string;
      title: string;
      prompt: string;
      mode: ChatMode;
      intervalMinutes: number;
      enabled: boolean;
      lastRunAt: number | null;
    }>
  >([]);
  const [automationRuns, setAutomationRuns] = useState<
    Array<{
      id: string;
      automationId: string;
      automationTitle: string;
      status: string;
      output: string;
      createdAt: number;
    }>
  >([]);
  const [autoTitle, setAutoTitle] = useState("");
  const [autoPrompt, setAutoPrompt] = useState("");
  const [autoInterval, setAutoInterval] = useState("60");
  const [runningAutoId, setRunningAutoId] = useState<string | null>(null);

  const loadMcpServers = useCallback(async () => {
    try {
      const r = await fetch("/api/mcp", { cache: "no-store" });
      if (!r.ok) return;
      const data = (await r.json()) as {
        servers?: Array<{
          id: string;
          name: string;
          url: string;
          enabled: boolean;
          tools: Array<{ name: string; description?: string }>;
          lastCheckedAt: number | null;
          lastError: string | null;
        }>;
      };
      if (Array.isArray(data.servers)) setMcpServers(data.servers);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!open || activeTab !== "telemetry") return;
    let active = true;
    void fetch("/api/network", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) setNetworkInfo(data);
      })
      .catch(() => {});
    void fetch("/api/system", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: SystemTelemetry | null) => {
        if (active && data) setSysTelemetry(data);
      })
      .catch(() => {});
    void fetch("/api/mcp", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { servers?: typeof mcpServers } | null) => {
        if (active && data && Array.isArray(data.servers)) setMcpServers(data.servers);
      })
      .catch(() => {});
    void fetch("/api/workflows", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { workflows?: typeof customWorkflows } | null) => {
        if (active && data && Array.isArray(data.workflows)) setCustomWorkflows(data.workflows);
      })
      .catch(() => {});
    void fetch("/api/benchmarks", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { runs?: typeof savedBenchmarks } | null) => {
        if (active && data && Array.isArray(data.runs)) setSavedBenchmarks(data.runs);
      })
      .catch(() => {});
    void fetch("/api/automations", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { automations?: typeof automations; runs?: typeof automationRuns } | null) => {
        if (!active || !data) return;
        if (Array.isArray(data.automations)) setAutomations(data.automations);
        if (Array.isArray(data.runs)) setAutomationRuns(data.runs);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, activeTab]);

  useEffect(() => {
    if (!open || activeTab !== "controls") return;
    let active = true;
    void fetch("/api/personas", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { personas?: typeof customPersonas } | null) => {
        if (active && data && Array.isArray(data.personas)) setCustomPersonas(data.personas);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, activeTab]);

  const handleSaveCustomPersona = async () => {
    const name = cpName.trim();
    const systemPrompt = cpPrompt.trim();
    if (!name || !systemPrompt) return;
    const res = await fetch("/api/personas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        systemPrompt,
        recommendedMode: settings.mode,
        temperature: settings.temperature,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { persona?: (typeof customPersonas)[number] };
      setCpName("");
      setCpPrompt("");
      if (data.persona) {
        setCustomPersonas((prev) => [data.persona!, ...prev]);
        onUpdateSettings({
          personaId: data.persona.id,
          systemPrompt: data.persona.systemPrompt,
        });
      }
    }
  };

  const handleDeleteCustomPersona = async (id: string) => {
    await fetch(`/api/personas/${id}`, { method: "DELETE" });
    setCustomPersonas((prev) => prev.filter((p) => p.id !== id));
  };

  const handleCreateAutomation = async () => {
    const title = autoTitle.trim();
    const prompt = autoPrompt.trim();
    if (!title || !prompt) return;
    const res = await fetch("/api/automations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        prompt,
        mode: "chat",
        intervalMinutes: Number(autoInterval) || 60,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { automation?: (typeof automations)[number] };
      setAutoTitle("");
      setAutoPrompt("");
      if (data.automation) setAutomations((prev) => [data.automation!, ...prev]);
    }
  };

  const handleRunAutomationNow = async (item: (typeof automations)[number]) => {
    setRunningAutoId(item.id);
    try {
      const res = await chromeOnDeviceFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: settings.model || "auto",
          mode: item.mode,
          messages: [{ role: "user", content: item.prompt }],
          maxTokens: 768,
        }),
      });
      let textOut = "";
      if (res.ok && res.body) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            const ev = parseStreamEventLine(line);
            if (ev?.type === "text") textOut += ev.delta;
            else if (ev?.type === "done" && ev.content && !textOut) textOut = ev.content;
          }
        }
      }
      const saved = await fetch("/api/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "record-run",
          automationId: item.id,
          automationTitle: item.title,
          status: textOut.trim() ? "ok" : "error",
          output: textOut.trim() || "Tidak ada output (pastikan LiteRT-LM aktif).",
        }),
      });
      if (saved.ok) {
        const d = (await saved.json()) as { run?: (typeof automationRuns)[number] };
        if (d.run) setAutomationRuns((prev) => [d.run!, ...prev].slice(0, 20));
      }
    } finally {
      setRunningAutoId(null);
    }
  };

  const handleSaveCustomWorkflow = async () => {
    const title = wfTitle.trim();
    const s1 = wfStep1.trim();
    const s2 = wfStep2.trim();
    if (!title || !s1) return;
    const steps: Array<{ label: string; mode: ChatMode; promptTemplate: string }> = [
      { label: "Tahap 1", mode: "agent", promptTemplate: s1 },
      ...(s2 ? [{ label: "Tahap 2", mode: "genui" as ChatMode, promptTemplate: s2 }] : []),
    ];
    const res = await fetch("/api/workflows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, steps }),
    });
    if (res.ok) {
      setWfTitle("");
      setWfStep1("");
      setWfStep2("");
      const listRes = await fetch("/api/workflows", { cache: "no-store" });
      if (listRes.ok) {
        const d = (await listRes.json()) as { workflows?: typeof customWorkflows };
        if (Array.isArray(d.workflows)) setCustomWorkflows(d.workflows);
      }
    }
  };

  const handleDeleteCustomWorkflow = async (id: string) => {
    await fetch(`/api/workflows/${id}`, { method: "DELETE" });
    setCustomWorkflows((prev) => prev.filter((w) => w.id !== id));
  };

  const transcribeWavBuffer = async (buf: ArrayBuffer) => {
    setAsrBusy(true);
    setAsrStatus(null);
    try {
      const res = await fetch("/api/asr", {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: buf,
      });
      const data = (await res.json()) as { text?: string; error?: { message?: string } | string };
      if (!res.ok) {
        const msg =
          typeof data.error === "string"
            ? data.error
            : data.error?.message || "Server ASR lokal belum aktif.";
        setAsrStatus(msg);
      } else {
        setAsrTranscript(data.text?.trim() || "(Tidak ada suara terdeteksi)");
        setAsrStatus("Transkripsi 100% offline selesai (sherpa-onnx-id).");
      }
    } catch {
      setAsrStatus("Gagal menghubungi server ASR lokal.");
    } finally {
      setAsrBusy(false);
    }
  };

  const handleUploadWavForAsr = async (file: File | undefined) => {
    if (!file) return;
    const buf = await file.arrayBuffer();
    await transcribeWavBuffer(buf);
  };

  const handleToggleMicAsr = async () => {
    if (asrRecording && wavRecorderRef.current) {
      if (asrTimerRef.current) {
        clearInterval(asrTimerRef.current);
        asrTimerRef.current = null;
      }
      setAsrRecording(false);
      const recorder = wavRecorderRef.current;
      wavRecorderRef.current = null;
      const wavBuf = await recorder.stop();
      await transcribeWavBuffer(wavBuf);
      return;
    }
    try {
      setAsrStatus(translateUi("Merekam suara dari mikrofon (16 kHz WAV lokal)..."));
      const recorder = await startLocalWavRecording();
      wavRecorderRef.current = recorder;
      setAsrRecSeconds(0);
      setAsrRecording(true);
      asrTimerRef.current = setInterval(() => {
        setAsrRecSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      setAsrStatus(
        translateUi(err instanceof Error ? err.message : "Gagal mengakses mikrofon."),
      );
    }
  };

  const handleRestoreBackupFile = async (file: File | undefined) => {
    if (!file) return;
    setBackupStatus(translateUi("Memulihkan backup..."));
    try {
      const text = await file.text();
      const res = await fetch("/api/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: text,
      });
      const data = (await res.json()) as {
        imported?: { memories: number; workflows: number; mcpServers: number; threads: number };
        error?: { message?: string };
      };
      if (!res.ok) {
        setBackupStatus(translateUi(data.error?.message || "Gagal memulihkan backup."));
      } else if (data.imported) {
        setBackupStatus(
          `${translateUi("Dipulihkan:")} ${data.imported.threads} chat, ${data.imported.memories} ${translateUi("memori")}, ${data.imported.workflows} workflow, ${data.imported.mcpServers} MCP.`,
        );
      }
    } catch {
      setBackupStatus(translateUi("File backup tidak valid."));
    }
  };

  const handleAddMcpServer = async () => {
    const name = mcpName.trim();
    const url = mcpUrl.trim();
    if (!name || !url) return;
    setMcpBusyId("add");
    setMcpStatusMsg(null);
    try {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "register", name, url }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setMcpStatusMsg(data.error?.message || "Gagal menambahkan server MCP lokal.");
      } else {
        setMcpName("");
        setMcpUrl("");
        setMcpStatusMsg("Server MCP lokal ditambahkan.");
        await loadMcpServers();
      }
    } catch {
      setMcpStatusMsg("Gagal terhubung ke API MCP.");
    } finally {
      setMcpBusyId(null);
    }
  };

  const handleDiscoverMcpTools = async (id: string) => {
    setMcpBusyId(id);
    setMcpStatusMsg(null);
    try {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "discover", id }),
      });
      const data = (await res.json()) as { tools?: unknown[]; error?: { message?: string } };
      if (!res.ok) {
        setMcpStatusMsg(data.error?.message || "Gagal memindai tools MCP.");
      } else {
        setMcpStatusMsg(`Ditemukan ${data.tools?.length ?? 0} tool lokal.`);
      }
      await loadMcpServers();
    } catch {
      setMcpStatusMsg("Gagal memindai server MCP.");
    } finally {
      setMcpBusyId(null);
    }
  };

  const handleToggleMcpServer = async (id: string, enabled: boolean) => {
    setMcpBusyId(id);
    try {
      await fetch(`/api/mcp/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      await loadMcpServers();
    } finally {
      setMcpBusyId(null);
    }
  };

  const handleDeleteMcpServer = async (id: string) => {
    setMcpBusyId(id);
    try {
      await fetch(`/api/mcp/${id}`, { method: "DELETE" });
      await loadMcpServers();
    } finally {
      setMcpBusyId(null);
    }
  };

  const handleRunModelBenchmark = async () => {
    const modelList = status?.models ?? [];
    if (modelList.length === 0 || benchRunning) return;
    setBenchRunning(true);
    setBenchResults([]);
    const results: Array<{
      model: string;
      ttftMs: number | null;
      tokensPerSec: number;
      totalMs: number;
      error?: string;
    }> = [];

    for (const m of modelList) {
      try {
        const res = await chromeOnDeviceFetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-litertlm-model": m },
          body: JSON.stringify({
            model: m,
            mode: "chat",
            temperature: 0.2,
            maxTokens: 128,
            useLocalRag: false,
            useLocalTools: false,
            useLocalMemory: false,
            messages: [
              {
                role: "user",
                content: "Tuliskan 3 poin singkat manfaat AI berjalan 100% lokal di perangkat.",
              },
            ],
          }),
        });
        if (!res.ok || !res.body) {
          results.push({ model: m, ttftMs: null, tokensPerSec: 0, totalMs: 0, error: `HTTP ${res.status}` });
          setBenchResults([...results]);
          continue;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        type BenchMetric = { ttftMs: number | null; tokensPerSec: number; totalMs: number };
        let doneMetrics: BenchMetric | null = null;
        const parseLineMetrics = (line: string): BenchMetric | null => {
          const ev = parseStreamEventLine(line);
          if (ev?.type === "done") {
            return {
              ttftMs: ev.metrics.ttftMs,
              tokensPerSec: ev.metrics.tokensPerSec,
              totalMs: ev.metrics.totalMs,
            };
          }
          if (ev?.type === "error") {
            throw new Error(ev.message);
          }
          return null;
        };
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            const parsed = parseLineMetrics(line);
            if (parsed) doneMetrics = parsed;
          }
        }
        buf += decoder.decode();
        if (buf.trim()) {
          const parsed = parseLineMetrics(buf);
          if (parsed) doneMetrics = parsed;
        }
        if (doneMetrics) {
          results.push({ model: m, ...doneMetrics });
          void fetch("/api/benchmarks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              model: m,
              suite: "standard",
              ttftMs: doneMetrics.ttftMs,
              tokensPerSec: doneMetrics.tokensPerSec,
              totalMs: doneMetrics.totalMs,
              qualityScore: Math.min(100, Math.round(doneMetrics.tokensPerSec * 4)),
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((saved: { run?: (typeof savedBenchmarks)[number] } | null) => {
              if (saved?.run) {
                setSavedBenchmarks((prev) => [saved.run!, ...prev].slice(0, 20));
              }
            })
            .catch(() => {});
        } else {
          results.push({ model: m, ttftMs: null, tokensPerSec: 0, totalMs: 0, error: "Tanpa metrik" });
        }
      } catch (err) {
        results.push({
          model: m,
          ttftMs: null,
          tokensPerSec: 0,
          totalMs: 0,
          error: err instanceof Error ? err.message : "Gagal",
        });
      }
      setBenchResults([...results]);
    }
    setBenchRunning(false);
  };

  const tempId = useId();
  const maxTokId = useId();
  const topPId = useId();
  const sysId = useId();
  const personaId = useId();
  const ttsVoiceId = useId();
  const ttsSpeedId = useId();
  const ttsStyleId = useId();

  const currentArtifact = useMemo(() => {
    if (artifacts.length === 0) return null;
    return artifacts.find((a) => a.id === selectedArtifactId) ?? artifacts.at(-1) ?? null;
  }, [artifacts, selectedArtifactId]);

  const artifactViewMode: "preview" | "code" | "diff" = currentArtifact
    ? (artifactViewModeMap[currentArtifact.id] ?? "preview")
    : "preview";

  const setArtifactViewMode = useCallback(
    (
      updater:
        | "preview"
        | "code"
        | "diff"
        | ((prev: "preview" | "code" | "diff") => "preview" | "code" | "diff"),
    ) => {
      if (!currentArtifact) return;
      const artId = currentArtifact.id;
      setArtifactViewModeMap((prev) => {
        const current = prev[artId] ?? "preview";
        const next = typeof updater === "function" ? updater(current) : updater;
        return { ...prev, [artId]: next };
      });
    },
    [currentArtifact],
  );

  const displayedAstInfo =
    currentArtifact && openUIAstInfo?.artifactId === currentArtifact.id
      ? openUIAstInfo
      : null;

  const openUIInitialState = useMemo(() => {
    if (!currentArtifact) return undefined;
    return loadOpenUIState(currentArtifact.messageId);
  }, [currentArtifact]);

  const effectiveArtifactContent = currentArtifact
    ? (editedContentMap[currentArtifact.id] ?? currentArtifact.content)
    : "";

  const openUIValidation = useMemo(() => {
    if (!currentArtifact || currentArtifact.kind !== "openui") return null;
    return validateOpenUISource(effectiveArtifactContent);
  }, [currentArtifact, effectiveArtifactContent]);

  const toolProvider = useMemo(() => createOpenUIToolProvider(threadId), [threadId]);
  const handleRendererError = useCallback(() => {
    // Handled gracefully by validation guard & error UI without console noise
  }, []);

  const sessionStats = useMemo(() => {
    const assistantMetrics = messages
      .filter((m) => m.role === "assistant" && m.metrics)
      .map((m) => m.metrics!);
    if (assistantMetrics.length === 0) {
      return { avgSpeed: 0, bestTtft: 0, totalTokens: 0, turns: 0 };
    }
    const totalTokens = assistantMetrics.reduce((s, m) => s + m.outputTokens, 0);
    const avgSpeed =
      assistantMetrics.reduce((s, m) => s + m.tokensPerSec, 0) / assistantMetrics.length;
    const ttfts = assistantMetrics
      .map((m) => m.ttftMs)
      .filter((v): v is number => typeof v === "number" && v > 0);
    const bestTtft = ttfts.length > 0 ? Math.min(...ttfts) : 0;
    return {
      avgSpeed: Number(avgSpeed.toFixed(1)),
      bestTtft,
      totalTokens,
      turns: assistantMetrics.length,
    };
  }, [messages]);

  const handleCopyArtifact = async () => {
    if (!currentArtifact) return;
    if (await copyTextToClipboard(effectiveArtifactContent)) {
      setCopiedArtifact(true);
      setTimeout(() => setCopiedArtifact(false), 1800);
    }
  };

  const handleDownloadArtifact = () => {
    if (!currentArtifact) return;
    const extMap: Record<string, string> = {
      html: "html",
      svg: "svg",
      mermaid: "mmd",
      chart: "json",
      markdown: "md",
      openui: "openui.txt",
    };
    const ext =
      extMap[currentArtifact.kind] ??
      (currentArtifact.language && currentArtifact.language !== "text"
        ? currentArtifact.language
        : "txt");
    const safeName = currentArtifact.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const blob = new Blob([effectiveArtifactContent], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeName || "artifact"}.${ext}`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSaveArtifactSnapshot = () => {
    if (!currentArtifact) return;
    setArtifactSnapshots((prev) => {
      const existing = prev[currentArtifact.id] ?? [currentArtifact.content];
      if (existing[existing.length - 1] === effectiveArtifactContent) return prev;
      return {
        ...prev,
        [currentArtifact.id]: [...existing.slice(-7), effectiveArtifactContent],
      };
    });
  };

  const handleExportStandaloneHtml = () => {
    if (!currentArtifact) return;
    const safeName =
      currentArtifact.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "canvas-export";
    const bodyHtml =
      currentArtifact.kind === "html"
        ? effectiveArtifactContent
        : currentArtifact.kind === "svg"
          ? `<!doctype html><html lang="id"><head><meta charset="utf-8"/><title>${currentArtifact.title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1020;}</style></head><body>${effectiveArtifactContent}</body></html>`
          : `<!doctype html><html lang="id"><head><meta charset="utf-8"/><title>${currentArtifact.title}</title><style>body{max-width:860px;margin:40px auto;padding:0 20px;font-family:-apple-system,BlinkMacSystemFont,sans-serif;line-height:1.6;color:#111827;}pre{background:#0f172a;color:#e2e8f0;padding:16px;border-radius:12px;overflow:auto;}</style></head><body><h1>${currentArtifact.title}</h1><pre>${effectiveArtifactContent.replace(/</g, "&lt;")}</pre></body></html>`;
    const blob = new Blob([bodyHtml], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeName}.html`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleOpenUIAction = useCallback(
    (event: LibraryActionEvent<typeof library>) => {
      if (event.type === BuiltinActionType.ContinueConversation && onFollowUpAction) {
        const parts: string[] = [];
        if (event.humanFriendlyMessage) parts.push(event.humanFriendlyMessage);
        if (event.formState && Object.keys(event.formState).length > 0) {
          parts.push(`Data pilihan: ${JSON.stringify(event.formState)}`);
        }
        const prompt = parts.join("\n").trim();
        if (prompt) onFollowUpAction(prompt);
        return;
      }
      if (event.type === BuiltinActionType.OpenUrl) {
        const url = event.params["url"];
        if (typeof url === "string" && isSafeHttpUrl(url)) {
          window.open(url, "_blank", "noopener,noreferrer");
        }
        return;
      }
      if (event.type === "Speak" && onSpeakText) {
        const text = event.params.text;
        if (typeof text === "string" && text.trim()) onSpeakText(text.trim());
      } else if (event.type === "SaveMemory") {
        const memContent = event.params.content;
        const category: MemoryCategory = event.params.category ?? "fakta";
        if (typeof memContent === "string" && memContent.trim()) {
          void onCreateMemory(memContent.trim(), category);
        }
      } else if (event.type === "OpenPodcast" && onOpenPodcast) {
        onOpenPodcast();
      } else if (event.type === "CopyText") {
        const text = event.params.text;
        if (typeof text === "string") {
          if (onCopyText) onCopyText(text);
          else void copyTextToClipboard(text);
        }
      }
    },
    [onFollowUpAction, onSpeakText, onCreateMemory, onOpenPodcast, onCopyText],
  );

  const handleOpenUIParseResult = useCallback(
    (result: ParseResult | null) => {
      if (!result || !currentArtifact) {
        setOpenUIAstInfo(null);
        return;
      }
      const raw = result as unknown as {
        meta?: { statementCount?: number; errors?: unknown[] };
        queryStatements?: unknown[];
        mutationStatements?: unknown[];
        stateBindings?: Record<string, unknown>;
      };
      const queries = Array.isArray(raw.queryStatements) ? raw.queryStatements.length : 0;
      const mutations = Array.isArray(raw.mutationStatements) ? raw.mutationStatements.length : 0;
      const stateVars = raw.stateBindings ? Object.keys(raw.stateBindings).length : 0;
      const errors = Array.isArray(raw.meta?.errors) ? raw.meta.errors.length : 0;
      const statements = Number(raw.meta?.statementCount ?? 0);
      setOpenUIAstInfo({
        artifactId: currentArtifact.id,
        statements,
        queries,
        mutations,
        stateVars,
        errors,
      });
    },
    [currentArtifact],
  );

  return (
    <aside
      aria-label={translateUi("Panel Inspector dan Artifacts")}
      className={`ws-inspector ${open ? "" : "ws-inspector--closed"} ${wideCanvas ? "ws-inspector--wide" : ""}`}
    >
      <div className="ws-inspector__tabs" role="tablist" aria-label={translateUi("Tab Inspector")}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "artifacts"}
          className={`ws-tab-btn ${activeTab === "artifacts" ? "ws-tab-btn--active" : ""}`}
          onClick={() => onTabChange("artifacts")}
        >
          <LayersIcon size={14} />
          <span>{translateUi("Canvas")}</span>
          {artifacts.length > 0 && <span className="ws-badge">{artifacts.length}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "memory"}
          className={`ws-tab-btn ${activeTab === "memory" ? "ws-tab-btn--active" : ""}`}
          onClick={() => onTabChange("memory")}
        >
          <DatabaseIcon size={14} />
          <span>{translateUi("Memori")}</span>
          {memories.filter((m) => m.enabled).length > 0 && (
            <span className="ws-badge">{memories.filter((m) => m.enabled).length}</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "controls"}
          className={`ws-tab-btn ${activeTab === "controls" ? "ws-tab-btn--active" : ""}`}
          onClick={() => onTabChange("controls")}
        >
          <SlidersIcon size={14} />
          <span>{translateUi("Kontrol")}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "telemetry"}
          className={`ws-tab-btn ${activeTab === "telemetry" ? "ws-tab-btn--active" : ""}`}
          onClick={() => onTabChange("telemetry")}
        >
          <ActivityIcon size={14} />
          <span>{translateUi("Server")}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "openui"}
          className={`ws-tab-btn ${activeTab === "openui" ? "ws-tab-btn--active" : ""}`}
          onClick={() => onTabChange("openui")}
        >
          <SparklesIcon size={14} />
          <span>{translateUi("OpenUI")}</span>
          {openUIInspectRecords.length > 0 && (
            <span className="ws-badge">{openUIInspectRecords.length}</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "features"}
          className={`ws-tab-btn ${activeTab === "features" ? "ws-tab-btn--active" : ""}`}
          onClick={() => onTabChange("features")}
          title={translateUi("Ringkasan Fitur, Manfaat & Hints")}
        >
          <SparklesIcon size={14} />
          <span>{translateUi("Fitur")}</span>
        </button>
        <button
          type="button"
          className={`ws-icon-btn ${wideCanvas ? "ws-icon-btn--active" : ""}`}
          aria-label={translateUi(
            wideCanvas ? "Kecilkan panel Canvas" : "Perluas Studio Canvas (Split-Screen)",
          )}
          title={translateUi(wideCanvas ? "Ukuran normal" : "Mode Split-Screen Lebar")}
          onClick={() => setWideCanvas((w) => !w)}
        >
          <PanelRightIcon size={14} />
        </button>
        <button
          type="button"
          className="ws-icon-btn"
          aria-label={translateUi("Tutup panel inspector")}
          onClick={onClose}
        >
          <CloseIcon size={15} />
        </button>
      </div>

      <div className="ws-inspector__body">
        {activeTab === "features" && (
          <FeaturesGuidePanel
            onNavigateTab={onTabChange}
            onTryPrompt={onFollowUpAction}
          />
        )}

        {activeTab === "artifacts" && (
          <>
            {artifacts.length === 0 || !currentArtifact ? (
              <div className="ws-panel-card">
                <p className="ws-panel-card__title">{translateUi("Artifacts &amp; Canvas")}</p>
                <p style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                  {translateUi("Blok kode, halaman HTML/SVG, dan komponen Generative UI dari percakapan akan otomatis muncul di sini agar bisa dipratinjau, disalin, atau diunduh secara terpisah.")}</p>
              </div>
            ) : (
              <>
                {artifacts.length > 1 && (
                  <div className="ws-artifact-tabs" aria-label={translateUi("Daftar artifact")}>
                    {artifacts.map((art) => (
                      <button
                        key={art.id}
                        type="button"
                        className={`ws-artifact-chip ${
                          art.id === currentArtifact.id ? "ws-artifact-chip--active" : ""
                        }`}
                        onClick={() => onSelectArtifact(art.id)}
                      >
                        {art.title}
                      </button>
                    ))}
                  </div>
                )}

                <div className="ws-panel-card">
                  <div className="ws-field__row">
                    <div>
                      <strong style={{ fontSize: "13.5px" }}>{currentArtifact.title}</strong>
                      <div style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
                        {currentArtifact.kind.toUpperCase()} {translateUi(" · ")}{effectiveArtifactContent.split("\n").length} {translateUi(" baris")}{editedContentMap[currentArtifact.id] !== undefined ? " · Diedit" : ""}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: "4px" }}>
                      {(currentArtifact.kind === "html" ||
                        currentArtifact.kind === "svg" ||
                        currentArtifact.kind === "mermaid" ||
                        currentArtifact.kind === "chart" ||
                        currentArtifact.kind === "markdown" ||
                        currentArtifact.kind === "openui") && (
                        <button
                          type="button"
                          className="ws-btn-ghost-xs"
                          onClick={() =>
                            setArtifactViewMode((v) => (v === "preview" ? "code" : "preview"))
                          }
                        >
                          {artifactViewMode === "preview" ? "Edit Kode" : "Pratinjau"}
                        </button>
                      )}
                      {(editedContentMap[currentArtifact.id] !== undefined ||
                        (artifactSnapshots[currentArtifact.id]?.length ?? 0) > 1) && (
                        <button
                          type="button"
                          className={`ws-btn-ghost-xs ${artifactViewMode === "diff" ? "ws-btn-autoread-on" : ""}`}
                          onClick={() =>
                            setArtifactViewMode((v) => (v === "diff" ? "preview" : "diff"))
                          }
                        >
                          {translateUi("Diff")}</button>
                      )}
                      <button
                        type="button"
                        className="ws-icon-btn"
                        aria-label={translateUi("Salin konten artifact")}
                        onClick={handleCopyArtifact}
                      >
                        {copiedArtifact ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                      </button>
                      <button
                        type="button"
                        className="ws-icon-btn"
                        aria-label={translateUi("Unduh file artifact")}
                        onClick={handleDownloadArtifact}
                      >
                        <DownloadIcon size={14} />
                      </button>
                    </div>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: "6px",
                      margin: "8px 0",
                    }}
                  >
                    <button
                      type="button"
                      className="ws-btn-ghost-xs"
                      onClick={handleSaveArtifactSnapshot}
                      title={translateUi("Simpan versi snapshot saat ini")}
                    >
                      {translateUi("+ Simpan v")}{(artifactSnapshots[currentArtifact.id]?.length ?? 1) + 1}
                    </button>
                    {(artifactSnapshots[currentArtifact.id] ?? [currentArtifact.content]).map(
                      (snap, sIdx) => (
                        <button
                          key={`snap-${currentArtifact.id}-${sIdx}`}
                          type="button"
                          className={`ws-btn-ghost-xs ${
                            snap === effectiveArtifactContent ? "ws-btn-autoread-on" : ""
                          }`}
                          onClick={() =>
                            setEditedContentMap((prev) => ({
                              ...prev,
                              [currentArtifact.id]: snap,
                            }))
                          }
                        >
                          {translateUi("v")}{sIdx + 1}
                        </button>
                      ),
                    )}
                    <button
                      type="button"
                      className="ws-btn-ghost-xs"
                      onClick={handleExportStandaloneHtml}
                      title={translateUi("Ekspor sebagai file HTML standalone")}
                    >
                      {translateUi("Ekspor HTML")}</button>
                    {onFixCode && (
                      <button
                        type="button"
                        className="ws-btn-ghost-xs"
                        onClick={() =>
                          onFixCode(
                            currentArtifact.kind,
                            "Periksa bug, rapikan struktur, dan tingkatkan kualitas/interaktivitas kode ini.",
                            effectiveArtifactContent,
                          )
                        }
                        title={translateUi("Minta AI menyempurnakan & memperbaiki artifact ini")}
                      >
                        {translateUi("✦ Auto-Fix AI")}</button>
                    )}
                  </div>

                  {artifactViewMode === "preview" && currentArtifact.kind === "html" ? (
                    <HtmlLiveCard
                      code={effectiveArtifactContent}
                      theme={resolvedTheme}
                      height={440}
                      embedded
                      onFixCode={onFixCode}
                    />
                  ) : artifactViewMode === "preview" && currentArtifact.kind === "mermaid" ? (
                    <MermaidCard
                      code={effectiveArtifactContent}
                      theme={resolvedTheme}
                      compact
                      embedded
                      onFixCode={onFixCode}
                    />
                  ) : artifactViewMode === "preview" && currentArtifact.kind === "chart" ? (
                    <ChartLiveCard
                      code={effectiveArtifactContent}
                      theme={resolvedTheme}
                      embedded
                      onFixCode={onFixCode}
                    />
                  ) : artifactViewMode === "preview" && currentArtifact.kind === "svg" ? (
                    <SvgLiveCard
                      code={effectiveArtifactContent}
                      theme={resolvedTheme}
                      embedded
                    />
                  ) : artifactViewMode === "preview" && currentArtifact.kind === "markdown" ? (
                    <div style={{ maxHeight: "62vh", overflowY: "auto", padding: "4px 2px" }}>
                      <MessageRenderer
                        content={effectiveArtifactContent}
                        messageId={`canvas-${currentArtifact.id}`}
                        threadId={threadId}
                        isStreaming={false}
                        theme={resolvedTheme}
                        onFollowUpAction={onFollowUpAction}
                        onFixCode={onFixCode}
                        onSpeakText={onSpeakText}
                        onSaveMemory={(c, cat) => void onCreateMemory(c, cat)}
                        onOpenPodcast={onOpenPodcast}
                        onCopyText={onCopyText}
                      />
                    </div>
                  ) : artifactViewMode === "preview" && currentArtifact.kind === "openui" ? (
                    openUIValidation?.valid ? (
                      <div style={{ padding: "8px 0", display: "flex", flexDirection: "column", gap: "10px" }}>
                        {displayedAstInfo && (
                          <div className="ws-oui-ast-bar" aria-label={translateUi("OpenUI Live AST Diagnostics")}>
                            <span className="ws-badge ws-badge--accent">{translateUi("OpenUI AST")}</span>
                            <span>{displayedAstInfo.statements} {translateUi(" stmt")}</span>
                            {displayedAstInfo.stateVars > 0 && (
                              <span>{translateUi("· ")}{displayedAstInfo.stateVars} {translateUi(" $state")}</span>
                            )}
                            {displayedAstInfo.queries > 0 && (
                              <span>{translateUi("· ")}{displayedAstInfo.queries} {translateUi(" Query")}</span>
                            )}
                            {displayedAstInfo.mutations > 0 && (
                              <span>{translateUi("· ")}{displayedAstInfo.mutations} {translateUi(" Mutation")}</span>
                            )}
                            {displayedAstInfo.errors === 0 ? (
                              <span style={{ color: "var(--ok)", marginLeft: "auto" }}>{translateUi("✓ Valid")}</span>
                            ) : (
                              <span style={{ color: "var(--warn)", marginLeft: "auto" }}>
                                {displayedAstInfo.errors} {translateUi(" catatan")}</span>
                            )}
                          </div>
                        )}
                        <Renderer
                          key={currentArtifact.id}
                          response={openUIValidation.source}
                          library={library}
                          isStreaming={false}
                          toolProvider={toolProvider}
                          initialState={openUIInitialState}
                          onStateUpdate={(st) => saveOpenUIState(currentArtifact.messageId, st)}
                          onParseResult={handleOpenUIParseResult}
                          onAction={handleOpenUIAction}
                          onError={handleRendererError}
                        >
                          <Renderer.QueryLoading>
                            <div className="ws-oui-query-bar" role="status">
                              <span className="ws-pulse-dot ws-pulse-dot--xs" />
                              <span>{translateUi("Menjalankan query lokal...")}</span>
                            </div>
                          </Renderer.QueryLoading>
                          <Renderer.QueryError>
                            <div className="ws-oui-query-bar ws-oui-query-bar--error" role="alert">
                              <span>{translateUi("Gagal memuat data tool lokal.")}</span>
                              <Renderer.Retry className="ws-btn-ghost-xs">{translateUi("Coba Lagi")}</Renderer.Retry>
                            </div>
                          </Renderer.QueryError>
                          <Renderer.Content />
                        </Renderer>
                      </div>
                    ) : (
                      <div className="ws-genui-fallback">
                        <p className="ws-genui-fallback__note">
                          {translateUi("Pratinjau Generative UI tidak dapat dirender karena output model belum memenuhi skema komponen:")}{openUIValidation?.errors[0] ? ` ${openUIValidation.errors[0]}` : ""}
                        </p>
                        <pre className="ws-code-block__pre" style={{ maxHeight: "48vh" }}>
                          <code>{effectiveArtifactContent}</code>
                        </pre>
                      </div>
                    )
                  ) : artifactViewMode === "diff" ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "11.5px", color: "var(--text-muted)" }}>
                        <span>{translateUi("Perbandingan dengan versi awal artifact")}</span>
                        <button
                          type="button"
                          className="ws-btn-ghost-xs"
                          onClick={() => {
                            setEditedContentMap((prev) => {
                              const next = { ...prev };
                              delete next[currentArtifact.id];
                              return next;
                            });
                            setArtifactViewMode("preview");
                          }}
                        >
                          {translateUi("Pulihkan Versi Awal")}</button>
                      </div>
                      <pre className="ws-code-block__pre" style={{ maxHeight: "48vh", fontSize: "11.5px", lineHeight: 1.5 }}>
                        <code>
                          {computeLineDiff(currentArtifact.content, effectiveArtifactContent).map((line, i) => (
                            <span
                              key={i}
                              style={{
                                display: "block",
                                padding: "0 6px",
                                background:
                                  line.type === "add"
                                    ? "rgba(48, 209, 88, 0.16)"
                                    : line.type === "del"
                                      ? "rgba(255, 69, 58, 0.16)"
                                      : "transparent",
                                color:
                                  line.type === "add"
                                    ? "var(--ok)"
                                    : line.type === "del"
                                      ? "var(--danger)"
                                      : "inherit",
                              }}
                            >
                              {line.type === "add" ? "+ " : line.type === "del" ? "- " : "  "}
                              {line.text}
                            </span>
                          ))}
                        </code>
                      </pre>
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                      <label htmlFor="canvas-live-editor" className="visually-hidden">
                        {translateUi("Editor Kode Live Canvas")}</label>
                      <textarea
                        id="canvas-live-editor"
                        className="ws-textarea-sm"
                        style={{
                          minHeight: "340px",
                          fontFamily: "var(--font-mono)",
                          fontSize: "12px",
                        }}
                        value={effectiveArtifactContent}
                        onChange={(e) =>
                          setEditedContentMap((prev) => ({
                            ...prev,
                            [currentArtifact.id]: e.target.value,
                          }))
                        }
                      />
                      {(currentArtifact.kind === "html" ||
                        currentArtifact.kind === "svg" ||
                        currentArtifact.kind === "mermaid" ||
                        currentArtifact.kind === "chart" ||
                        currentArtifact.kind === "markdown" ||
                        currentArtifact.kind === "openui") && (
                        <button
                          type="button"
                          className="ws-btn-primary"
                          onClick={() => {
                            setArtifactSnapshots((prev) => {
                              const list = prev[currentArtifact.id] ?? [currentArtifact.content];
                              if (list[list.length - 1] === effectiveArtifactContent) return prev;
                              return { ...prev, [currentArtifact.id]: [...list, effectiveArtifactContent].slice(-6) };
                            });
                            setArtifactViewMode("preview");
                          }}
                        >
                          <PlayIcon size={12} />
                          <span>{translateUi("Simpan Versi &amp; Jalankan Pratinjau")}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Artifact Version Snapshots */}
                  {(artifactSnapshots[currentArtifact.id]?.length ?? 0) > 1 && (
                    <div style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap", paddingTop: "4px" }}>
                      <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{translateUi("Versi:")}</span>
                      {artifactSnapshots[currentArtifact.id]!.map((snap, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className={`ws-btn-ghost-xs ${effectiveArtifactContent === snap ? "ws-btn-autoread-on" : ""}`}
                          onClick={() =>
                            setEditedContentMap((prev) => ({ ...prev, [currentArtifact.id]: snap }))
                          }
                        >
                          {translateUi("v")}{idx + 1}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* AI Inline Refine Bar inside Studio Canvas */}
                  {onFollowUpAction && (
                    <div className="ws-canvas-refine">
                      <div className="ws-quick-chips">
                        {(currentArtifact.kind === "mermaid" || currentArtifact.kind === "chart"
                          ? [
                              { label: "✨ Lebih Ringkas", instr: "Sederhanakan label dan struktur visualisasi ini agar lebih mudah dibaca." },
                              { label: "📊 Tambah Detail", instr: "Perkaya detail node/seri dan keterangannya tanpa mengarang data baru." },
                              { label: "🔄 Ubah Gaya Visual", instr: "Ubah tipe/orientasi tata letak visualisasi agar lebih efektif." },
                              { label: "🐛 Perbaiki Sintaks", instr: "Periksa dan pastikan sintaks Mermaid/Chart.js 100% valid." },
                            ]
                          : currentArtifact.kind === "code"
                            ? [
                                { label: "✨ Refactor Clean", instr: "Refactor kode ini agar lebih bersih, modular, dan mudah dibaca." },
                                { label: "🛡 Error Handling", instr: "Tambahkan validasi input dan penanganan error/edge-case yang aman." },
                                { label: "🧪 Tambah Unit Test", instr: "Tambahkan contoh unit test untuk memverifikasi perilaku fungsi utama." },
                                { label: "⚡ Optimalkan", instr: "Optimalkan kompleksitas, alokasi memori, dan efisiensi kode ini." },
                              ]
                            : [
                                { label: "✨ Rapikan & Sempurnakan", instr: "Rapikan struktur, desain, dan keterbacaan UI/kode ini." },
                                { label: "🎨 Gaya Apple Glass", instr: "Ubah tampilannya menjadi gaya Apple macOS/iOS Liquid Glass yang elegan." },
                                { label: "📱 Responsif & Interaktif", instr: "Tambahkan responsivitas mobile serta filter/interaksi berguna." },
                                { label: "🐛 Debug & Optimalkan", instr: "Periksa bug sintaks, edge case, dan optimalkan performanya." },
                              ]
                        ).map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            className="ws-quick-chip"
                            onClick={() => {
                              const langTag =
                                currentArtifact.kind === "code"
                                  ? currentArtifact.language || ""
                                  : currentArtifact.kind === "chart"
                                    ? "chartjs"
                                    : currentArtifact.kind;
                              onFollowUpAction(
                                `${preset.instr}\n\nArtifact (${currentArtifact.title}):\n\`\`\`${langTag}\n${effectiveArtifactContent.slice(0, 12000)}\n\`\`\`\n\nKembalikan versi lengkap yang sudah disempurnakan.`,
                                currentArtifact.kind === "openui" ? "genui" : "chat",
                              );
                            }}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <div style={{ display: "flex", gap: "6px" }}>
                        <input
                          type="text"
                          className="ws-input-sm"
                          style={{ flex: 1 }}
                          placeholder={translateUi("Minta AI ubah artifact ini (mis. tambah tombol dark mode / export CSV)...")}
                          value={refineInput}
                          onChange={(e) => setRefineInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && refineInput.trim()) {
                              e.preventDefault();
                              const instr = refineInput.trim();
                              setRefineInput("");
                              const langTag =
                                currentArtifact.kind === "code"
                                  ? currentArtifact.language || ""
                                  : currentArtifact.kind === "chart"
                                    ? "chartjs"
                                    : currentArtifact.kind;
                              onFollowUpAction(
                                `Ubah artifact "${currentArtifact.title}" sesuai instruksi berikut: ${instr}\n\nKode saat ini:\n\`\`\`${langTag}\n${effectiveArtifactContent.slice(0, 12000)}\n\`\`\`\n\nKembalikan versi lengkap yang sudah diperbarui.`,
                                currentArtifact.kind === "openui" ? "genui" : "chat",
                              );
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="ws-btn-primary"
                          disabled={!refineInput.trim()}
                          onClick={() => {
                            const instr = refineInput.trim();
                            if (!instr) return;
                            setRefineInput("");
                            const langTag =
                              currentArtifact.kind === "code"
                                ? currentArtifact.language || ""
                                : currentArtifact.kind === "chart"
                                  ? "chartjs"
                                  : currentArtifact.kind;
                            onFollowUpAction(
                              `Ubah artifact "${currentArtifact.title}" sesuai instruksi berikut: ${instr}\n\nKode saat ini:\n\`\`\`${langTag}\n${effectiveArtifactContent.slice(0, 12000)}\n\`\`\`\n\nKembalikan versi lengkap yang sudah diperbarui.`,
                              currentArtifact.kind === "openui" ? "genui" : "chat",
                            );
                          }}
                        >
                          <SparklesIcon size={12} />
                          <span>{translateUi("Revisi AI")}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
            <DataStudioCard
              onAnalyzeWithAI={
                onFollowUpAction ? (prompt) => onFollowUpAction(prompt, "genui") : undefined
              }
            />
            <DiffCompareCard
              onAskAI={
                onFollowUpAction ? (prompt) => onFollowUpAction(prompt, "chat") : undefined
              }
            />
          </>
        )}

        {activeTab === "openui" && (
          <>
            <div className="ws-panel-card">
              <MiniAppShelf
                threadId={threadId}
                onFollowUpAction={
                  onFollowUpAction ? (prompt) => onFollowUpAction(prompt) : undefined
                }
                onSpeakText={onSpeakText}
                onSaveMemory={(content, category) => void onCreateMemory(content, category)}
                onOpenPodcast={onOpenPodcast}
              />
            </div>
            <div className="ws-panel-card">
              <div className="ws-field__row">
                <p className="ws-panel-card__title">{translateUi("OpenUI Inspect Lokal")}</p>
                <button
                  type="button"
                  className="ws-btn-ghost-xs"
                  disabled={openUIInspectRecords.length === 0}
                  onClick={() => {
                    openUIInspectRecordsRef.current = [];
                    setOpenUIInspectRecords([]);
                  }}
                >
                  <TrashIcon size={13} />
                  <span>{translateUi("Bersihkan")}</span>
                </button>
              </div>
              <p style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                {translateUi("Maksimal 60 event disimpan sementara di memori. Isi respons dan detail error tidak ditampilkan atau dikirim ke layanan luar.")}</p>
            </div>
            {openUIInspectRecords.length === 0 ? (
              <div className="ws-panel-card">
                <p className="ws-panel-card__title">{translateUi("Belum ada event OpenUI")}</p>
                <p style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  {translateUi("Event GenUI akan muncul di sini saat OpenUI merender atau memproses stream.")}</p>
              </div>
            ) : (
              <div className="ws-openui-inspect-list" aria-live="polite">
                {openUIInspectRecords.map((record) => (
                  <article className="ws-openui-inspect-event" key={record.id}>
                    <div className="ws-field__row">
                      <strong>{record.message}</strong>
                      <span
                        className={`ws-badge ${
                          record.level === "info" ? "ws-badge--ok" : "ws-badge--warn"
                        }`}
                      >
                        {record.level === "warning" ? "warning" : record.level}
                      </span>
                    </div>
                    <div className="ws-openui-inspect-meta">
                      <code>{record.kind}</code>
                      <time dateTime={new Date(record.timestamp).toISOString()}>
                        {new Date(record.timestamp).toLocaleTimeString()}
                      </time>
                    </div>
                    <div className="ws-openui-inspect-stats">
                      {record.phase && <span className="ws-telemetry-pill">{record.phase}</span>}
                      {record.updateIndex !== undefined && (
                        <span className="ws-telemetry-pill">
                          {translateUi("update ")}{record.updateIndex}
                        </span>
                      )}
                      {record.responseLength !== undefined && (
                        <span className="ws-telemetry-pill">
                          {record.responseLength} {translateUi(" karakter")}</span>
                      )}
                      {record.durationMs !== undefined && (
                        <span className="ws-telemetry-pill">{record.durationMs} {translateUi(" ms")}</span>
                      )}
                      {record.componentCount !== undefined && (
                        <span className="ws-telemetry-pill">
                          {record.componentCount} {translateUi(" komponen")}</span>
                      )}
                      {record.errorCount !== undefined && record.errorCount > 0 && (
                        <span className="ws-telemetry-pill">
                          {record.errorCount} {translateUi(" error")}</span>
                      )}
                      {record.parser?.statementCount !== undefined && (
                        <span className="ws-telemetry-pill">
                          {record.parser.statementCount} {translateUi(" statement")}</span>
                      )}
                      {record.parser?.unresolved !== undefined &&
                        record.parser.unresolved > 0 && (
                          <span className="ws-telemetry-pill">
                            {record.parser.unresolved} {translateUi(" unresolved")}</span>
                        )}
                      {record.parser?.incomplete && (
                        <span className="ws-telemetry-pill">{translateUi("incomplete")}</span>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}

        {activeTab === "memory" && (
          <>
            <KnowledgeGraphCard
              memories={memories}
              documents={documents}
              onAskAboutNode={
                onFollowUpAction ? (prompt) => onFollowUpAction(prompt, "chat") : undefined
              }
            />

            <div className="ws-panel-card">
              <div className="ws-field__row">
                <p className="ws-panel-card__title">{translateUi("Memori Lokal Lintas-Chat")}</p>
                <span className="ws-badge ws-badge--ok">{translateUi("SQLite Lokal")}</span>
              </div>
              <p style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                {translateUi("Simpan preferensi, gaya bahasa, atau konteks proyek agar otomatis diingat di semua percakapan (100% offline).")}</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
                <div style={{ display: "flex", gap: "6px" }}>
                  <select
                    aria-label={translateUi("Kategori memori")}
                    className="ws-select"
                    style={{ maxWidth: "128px" }}
                    value={newMemoryCat}
                    onChange={(e) => setNewMemoryCat(e.target.value as MemoryCategory)}
                  >
                    <option value="preferensi">{translateUi("Preferensi")}</option>
                    <option value="proyek">{translateUi("Proyek")}</option>
                    <option value="profil">{translateUi("Profil")}</option>
                    <option value="fakta">{translateUi("Fakta")}</option>
                  </select>
                  <input
                    type="text"
                    className="ws-input-sm"
                    style={{ flex: 1 }}
                    placeholder={translateUi("Contoh: Selalu jawab ringkas dengan TypeScript...")}
                    value={newMemoryText}
                    onChange={(e) => setNewMemoryText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && newMemoryText.trim()) {
                        e.preventDefault();
                        const text = newMemoryText.trim();
                        setNewMemoryText("");
                        void onCreateMemory(text, newMemoryCat);
                      }
                    }}
                  />
                </div>
                <button
                  type="button"
                  className="ws-btn-primary"
                  disabled={!newMemoryText.trim()}
                  onClick={() => {
                    const text = newMemoryText.trim();
                    if (!text) return;
                    setNewMemoryText("");
                    void onCreateMemory(text, newMemoryCat);
                  }}
                >
                  <PlusIcon size={13} />
                  <span>{translateUi("Simpan ke Memori Lokal")}</span>
                </button>
              </div>

              {memories.length === 0 ? (
                <p className="ws-empty-note" style={{ padding: "8px 0" }}>
                  {translateUi("Belum ada memori tersimpan.")}</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  {memories.map((mem) => (
                    <div
                      key={mem.id}
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        justifyContent: "space-between",
                        gap: "8px",
                        padding: "8px 10px",
                        borderRadius: "var(--radius-sm)",
                        background: "var(--bg-surface-2)",
                        border: "1px solid var(--border-subtle)",
                        opacity: mem.enabled ? 1 : 0.55,
                      }}
                    >
                      <label style={{ display: "flex", alignItems: "flex-start", gap: "8px", flex: 1, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={mem.enabled}
                          onChange={(e) => void onToggleMemory(mem.id, e.target.checked)}
                          style={{ marginTop: "3px" }}
                        />
                        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                          <span className="ws-badge" style={{ alignSelf: "flex-start", fontSize: "10px" }}>
                            {mem.category}
                          </span>
                          <span style={{ fontSize: "12.5px", color: "var(--text-primary)" }}>{mem.content}</span>
                        </div>
                      </label>
                      <button
                        type="button"
                        className="ws-icon-btn"
                        aria-label={translateUi("Hapus memori")}
                        onClick={() => void onDeleteMemory(mem.id)}
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="ws-panel-card">
              <div className="ws-field__row">
                <p className="ws-panel-card__title">{translateUi("Pustaka Prompt &amp; Macro (/)")}</p>
                <button
                  type="button"
                  className="ws-btn-ghost-xs"
                  onClick={() => setShowAddTpl((v) => !v)}
                >
                  <PlusIcon size={12} />
                  <span>{translateUi(showAddTpl ? "Tutup" : "Baru")}</span>
                </button>
              </div>
              <p style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                {translateUi("Gunakan variabel ")}<code>{"{{topik}}"}</code> {translateUi(" dan panggil langsung lewat ")}<code>/shortcut</code> {translateUi(" di composer.")}</p>

              {showAddTpl && (
                <div style={{ display: "flex", flexDirection: "column", gap: "7px", padding: "10px", borderRadius: "var(--radius-sm)", background: "var(--bg-surface-2)", border: "1px solid var(--border-subtle)" }}>
                  <input
                    type="text"
                    className="ws-input-sm"
                    placeholder={translateUi("Judul template (mis. Review PR)")}
                    value={newTplTitle}
                    onChange={(e) => setNewTplTitle(e.target.value)}
                  />
                  <div style={{ display: "flex", gap: "6px" }}>
                    <input
                      type="text"
                      className="ws-input-sm"
                      style={{ flex: 1 }}
                      placeholder={translateUi("/review-pr")}
                      value={newTplShortcut}
                      onChange={(e) => setNewTplShortcut(e.target.value)}
                    />
                    <select
                      aria-label={translateUi("Mode default template")}
                      className="ws-select"
                      style={{ maxWidth: "120px" }}
                      value={newTplMode}
                      onChange={(e) => setNewTplMode(e.target.value as ChatMode)}
                    >
                      <option value="genui">{translateUi("GenUI")}</option>
                      <option value="chat">{translateUi("Chat")}</option>
                      <option value="agent">{translateUi("Agent")}</option>
                      <option value="council">{translateUi("Tim Agen")}</option>
                    </select>
                  </div>
                  <textarea
                    className="ws-textarea-sm"
                    placeholder={translateUi("Isi prompt template, gunakan {{topik}} sebagai placeholder...")}
                    value={newTplBody}
                    onChange={(e) => setNewTplBody(e.target.value)}
                  />
                  <button
                    type="button"
                    className="ws-btn-primary"
                    disabled={!newTplTitle.trim() || !newTplShortcut.trim() || !newTplBody.trim()}
                    onClick={() => {
                      void onCreatePromptTemplate({
                        title: newTplTitle.trim(),
                        shortcut: newTplShortcut.trim(),
                        category: "Kustom",
                        mode: newTplMode,
                        template: newTplBody.trim(),
                      }).then(() => {
                        setNewTplTitle("");
                        setNewTplShortcut("");
                        setNewTplBody("");
                        setShowAddTpl(false);
                      });
                    }}
                  >
                    <span>{translateUi("Simpan Template")}</span>
                  </button>
                </div>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
                {promptTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    style={{
                      padding: "9px 10px",
                      borderRadius: "var(--radius-sm)",
                      background: "var(--bg-surface-2)",
                      border: "1px solid var(--border-subtle)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "5px",
                    }}
                  >
                    <div className="ws-field__row">
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                        <code className="ws-inline-code">{tpl.shortcut}</code>
                        <strong style={{ fontSize: "12.5px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {translateUi(tpl.title)}
                        </strong>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "3px" }}>
                        <button
                          type="button"
                          className="ws-btn-ghost-xs"
                          onClick={() => onUsePromptTemplate(tpl)}
                        >
                          <PlayIcon size={11} />
                          <span>{translateUi("Pakai")}</span>
                        </button>
                        <button
                          type="button"
                          className="ws-icon-btn"
                          aria-label={`${translateUi("Hapus template ")}${translateUi(tpl.title)}`}
                          onClick={() => void onDeletePromptTemplate(tpl.id)}
                        >
                          <TrashIcon size={12} />
                        </button>
                      </div>
                    </div>
                    <p style={{ fontSize: "11.5px", color: "var(--text-secondary)", lineHeight: 1.45 }}>
                      {translateUi(tpl.template)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
            <div className="ws-panel-card">
              <div className="ws-field__row">
                <p className="ws-panel-card__title">{translateUi("Kutipan Favorit (Bookmarks)")}</p>
                <span className="ws-badge">{bookmarks.length}</span>
              </div>
              {bookmarks.length === 0 ? (
                <p className="ws-empty-note" style={{ padding: "4px 0" }}>
                  {translateUi("Klik tombol ")}<strong>{translateUi("Favorit")}</strong> {translateUi(" di bawah jawaban AI untuk menyimpan kutipan penting di sini.")}</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
                  {bookmarks.map((bm) => (
                    <div
                      key={bm.id}
                      style={{
                        padding: "8px 10px",
                        borderRadius: "var(--radius-sm)",
                        background: "var(--bg-surface-2)",
                        border: "1px solid var(--border-subtle)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "5px",
                      }}
                    >
                      <div className="ws-field__row">
                        <button
                          type="button"
                          className="ws-btn-ghost-xs"
                          style={{ padding: 0, fontWeight: 620, color: "var(--accent)" }}
                          onClick={() => onOpenBookmarkThread(bm.threadId)}
                        >
                          {bm.threadTitle}
                        </button>
                        <button
                          type="button"
                          className="ws-icon-btn"
                          aria-label={translateUi("Hapus kutipan favorit")}
                          onClick={() => void onDeleteBookmark(bm.id)}
                        >
                          <TrashIcon size={12} />
                        </button>
                      </div>
                      <p style={{ fontSize: "12px", color: "var(--text-primary)", lineHeight: 1.45 }}>
                        {bm.snippet.slice(0, 180)}
                        {bm.snippet.length > 180 ? "…" : ""}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === "controls" && (
          <>
            {onUseGalleryPrompt && <PromptGalleryCard onUsePrompt={onUseGalleryPrompt} />}
            <div className="ws-panel-card">
              <div className="ws-field__row">
                <p className="ws-panel-card__title">{translateUi("Suara &amp; Engine TTS Global")}</p>
                <VolumeIcon size={14} style={{ color: "var(--text-muted)" }} />
              </div>
              <p style={{ fontSize: "12px", color: "var(--text-secondary)", marginBottom: "10px" }}>
                {translateUi("Berlaku untuk tombol ")}<strong>{translateUi("Bacakan")}</strong>{translateUi(", ")}<strong>{translateUi("Auto-Read")}</strong>{translateUi(", kartu suara, dan Mode Live.")}</p>

              <div className="ws-field">
                <label htmlFor={ttsVoiceId} style={{ fontSize: "12.5px", fontWeight: 550 }}>
                  {translateUi("Suara Default")}</label>
                <select
                  id={ttsVoiceId}
                  className="ws-select"
                  style={{ maxWidth: "100%" }}
                  value={ttsPrefs.voiceId || ttsDefaultVoiceId || "gemma4:citra"}
                  onChange={(e) => setTtsPrefs(saveTtsPreferences({ voiceId: e.target.value }))}
                >
                  <optgroup label={translateUi("Neural Lokal — Cepat (ONNX)")}>
                    {ttsVoices
                      .filter(
                        (v) =>
                          v.id === "gemma4:piper-news" || v.id.startsWith("gemma4:mengetik-"),
                      )
                      .map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label={translateUi("Neural Lokal — VITS")}>
                    {ttsVoices
                      .filter(
                        (v) =>
                          v.id.startsWith("gemma4:") &&
                          v.id !== "gemma4:piper-news" &&
                          !v.id.startsWith("gemma4:mengetik-"),
                      )
                      .map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                  </optgroup>
                  {ttsVoices.some((v) => v.engine === "macos-say") && (
                    <optgroup label={translateUi("macOS Offline")}>
                      {ttsVoices
                        .filter((v) => v.engine === "macos-say")
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                    </optgroup>
                  )}
                  <optgroup label={translateUi("Browser (Web Speech)")}>
                    {ttsVoices
                      .filter((v) => v.engine === "browser")
                      .map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label={translateUi("Gemini TTS Online")}>
                    {GEMINI_TTS_VOICE_OPTIONS.map((v) => {
                      const hasKey = geminiTtsApiKeys.some((k) => k.trim().length > 0);
                      return (
                        <option key={`gemini:${v.id}`} value={`gemini:${v.id}`} disabled={!hasKey}>
                          {translateUi("Gemini · ")}{v.label}
                          {!hasKey ? translateUi(" (tambah API key di bawah)") : ""}
                        </option>
                      );
                    })}
                  </optgroup>
                </select>
              </div>

              <div className="ws-field">
                <div className="ws-field__row">
                  <label htmlFor={ttsSpeedId}>{translateUi("Kecepatan Suara")}</label>
                  <span className="ws-field__val">{ttsPrefs.speed.toFixed(2)}{translateUi("x")}</span>
                </div>
                <input
                  id={ttsSpeedId}
                  type="range"
                  className="ws-range"
                  min={0.75}
                  max={1.5}
                  step={0.05}
                  value={ttsPrefs.speed}
                  onChange={(e) =>
                    setTtsPrefs(saveTtsPreferences({ speed: Number(e.target.value) }))
                  }
                />
              </div>

              <div className="ws-field">
                <label htmlFor={ttsStyleId} style={{ fontSize: "12.5px", fontWeight: 550 }}>
                  {translateUi("Gaya Bicara")}</label>
                <div className="ws-field__row" style={{ gap: "8px" }}>
                  <select
                    id={ttsStyleId}
                    className="ws-select"
                    style={{ flex: 1 }}
                    value={ttsPrefs.style}
                    onChange={(e) => setTtsPrefs(saveTtsPreferences({ style: e.target.value }))}
                  >
                    <option value="natural">{translateUi("Natural")}</option>
                    <option value="cheerful">{translateUi("Ceria")}</option>
                    <option value="formal">{translateUi("Formal")}</option>
                    <option value="calm">{translateUi("Tenang")}</option>
                    <option value="expressive">{translateUi("Ekspresif")}</option>
                  </select>
                  <button
                    type="button"
                    className={`ws-btn-outline ${testingTts !== "idle" ? "ws-btn-outline--active" : ""}`}
                    onClick={() => void handleTestTtsVoice()}
                  >
                    {testingTts !== "idle" ? <StopIcon size={12} /> : <PlayIcon size={12} />}
                    <span>
                      {testingTts === "loading"
                        ? "Menyintesis..."
                        : testingTts === "playing"
                          ? "Hentikan"
                          : "Uji Suara"}
                    </span>
                  </button>
                </div>
              </div>

              {ttsTestStatus && (
                <p role="status" style={{ fontSize: "11.5px", color: "var(--warn)", marginTop: "6px" }}>
                  {ttsTestStatus}
                </p>
              )}
            </div>

            <div className="ws-panel-card">
              <div className="ws-field__row">
                <p className="ws-panel-card__title">{translateUi("Gemini TTS Online")}</p>
                <span className="ws-badge">{geminiTtsApiKeys.filter((key) => key.trim()).length} {translateUi(" key")}</span>
              </div>
              <p style={{ fontSize: "12px", color: "var(--text-secondary)", marginBottom: "10px" }}>
                {translateUi("Tambahkan beberapa API key untuk rotasi otomatis. Setelah disimpan, suara Gemini Online tersedia untuk Chat (Bacakan / Auto-Read), Mode Live, dan Podcast Studio dengan fallback otomatis ke TTS lokal.")}</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
                {geminiTtsApiKeys.map((key, index) => (
                  <div key={index} className="ws-field__row" style={{ gap: "6px" }}>
                    <input
                      type="password"
                      className="ws-input-sm"
                      aria-label={`API key Gemini TTS ${index + 1}`}
                      autoComplete="new-password"
                      spellCheck={false}
                      placeholder={translateUi("Tempel API key Gemini")}
                      value={key}
                      onChange={(event) => {
                        const next = [...geminiTtsApiKeys];
                        next[index] = event.target.value;
                        updateGeminiTtsApiKeys(next);
                      }}
                    />
                    <button
                      type="button"
                      className="ws-icon-btn"
                      aria-label={`Hapus API key Gemini TTS ${index + 1}`}
                      onClick={() =>
                        updateGeminiTtsApiKeys(geminiTtsApiKeys.filter((_, i) => i !== index))
                      }
                    >
                      <TrashIcon size={12} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="ws-btn-outline"
                  disabled={geminiTtsApiKeys.length >= GEMINI_TTS_MAX_API_KEYS}
                  onClick={() => updateGeminiTtsApiKeys([...geminiTtsApiKeys, ""])}
                >
                  <PlusIcon size={13} />
                  <span>{translateUi("Tambah API key")}</span>
                </button>
              </div>
              <p style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "9px" }}>
                {translateUi("Disimpan di localStorage browser ini tanpa enkripsi, tidak di basis data aplikasi, dan dikirim ke server aplikasi lalu Google saat mode Gemini dipilih. Gunakan key yang dibatasi untuk Gemini API.")}</p>
              {geminiTtsKeyError && (
                <p role="alert" style={{ fontSize: "12px", color: "var(--warn)", marginTop: "7px" }}>
                  {geminiTtsKeyError}
                </p>
              )}
            </div>

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Persona &amp; System Prompt")}</p>
              <div className="ws-field">
                <label htmlFor={personaId} style={{ fontSize: "12.5px", fontWeight: 550 }}>
                  {translateUi("Preset Persona")}</label>
                <select
                  id={personaId}
                  className="ws-select"
                  style={{ maxWidth: "100%" }}
                  value={settings.personaId}
                  onChange={(e) => {
                    const preset =
                      PERSONA_PRESETS.find((p) => p.id === e.target.value) ??
                      customPersonas.find((p) => p.id === e.target.value);
                    if (preset) {
                      onUpdateSettings({
                        personaId: preset.id,
                        systemPrompt: preset.systemPrompt,
                        temperature: preset.temperature,
                        mode: preset.recommendedMode,
                      });
                    }
                  }}
                >
                  {PERSONA_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  {customPersonas.length > 0 && (
                    <optgroup label={translateUi("Persona Kustom (SQLite)")}>
                      {customPersonas.map((cp) => (
                        <option key={cp.id} value={cp.id}>
                          {translateUi("✦ ")}{cp.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div className="ws-field">
                <label htmlFor={sysId} style={{ fontSize: "12.5px", fontWeight: 550 }}>
                  {translateUi("Instruksi Sistem")}</label>
                <textarea
                  id={sysId}
                  className="ws-textarea-sm"
                  value={settings.systemPrompt}
                  onChange={(e) => onUpdateSettings({ systemPrompt: e.target.value })}
                  placeholder={translateUi("Tulis gaya jawaban, peran, atau aturan khusus model...")}
                />
              </div>

              <div
                style={{
                  marginTop: "8px",
                  paddingTop: "8px",
                  borderTop: "1px solid var(--border-subtle)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                }}
              >
                <span style={{ fontSize: "12px", fontWeight: 600 }}>
                  {translateUi("Buat Persona / Roleplay Kustom (SQLite)")}</span>
                <input
                  type="text"
                  className="ws-input"
                  placeholder={translateUi("Nama persona (mis. Pewawancara HRD / Mentor IELTS)")}
                  value={cpName}
                  onChange={(e) => setCpName(e.target.value)}
                />
                <textarea
                  className="ws-textarea-sm"
                  placeholder={translateUi("Instruksi peran, karakter, gaya bicara, & aturan main...")}
                  value={cpPrompt}
                  onChange={(e) => setCpPrompt(e.target.value)}
                />
                <button
                  type="button"
                  className="ws-btn ws-btn--primary"
                  disabled={!cpName.trim() || !cpPrompt.trim()}
                  onClick={() => void handleSaveCustomPersona()}
                >
                  {translateUi("Simpan Persona Kustom")}</button>
                {customPersonas.length > 0 && (
                  <div className="ws-mcp-list">
                    {customPersonas.map((cp) => (
                      <div key={cp.id} className="ws-mcp-item">
                        <div className="ws-mcp-item__head">
                          <span className="ws-mcp-item__name">{translateUi("✦ ")}{cp.name}</span>
                          <div style={{ display: "flex", gap: "4px" }}>
                            <button
                              type="button"
                              className="ws-btn ws-btn--sm"
                              onClick={() =>
                                onUpdateSettings({
                                  personaId: cp.id,
                                  systemPrompt: cp.systemPrompt,
                                  temperature: cp.temperature,
                                  mode: cp.recommendedMode,
                                })
                              }
                            >
                              {translateUi("Pakai")}</button>
                            <button
                              type="button"
                              className="ws-btn ws-btn--sm ws-btn--danger"
                              onClick={() => void handleDeleteCustomPersona(cp.id)}
                            >
                              {translateUi("Hapus")}</button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Parameter Generasi")}</p>

              <div className="ws-field">
                <div className="ws-field__row">
                  <label htmlFor={tempId}>{translateUi("Temperature (Kreativitas)")}</label>
                  <span className="ws-field__val">{settings.temperature.toFixed(2)}</span>
                </div>
                <input
                  id={tempId}
                  type="range"
                  className="ws-range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={settings.temperature}
                  onChange={(e) => onUpdateSettings({ temperature: Number(e.target.value) })}
                />
              </div>

              <div className="ws-field">
                <div className="ws-field__row">
                  <label htmlFor={maxTokId}>{translateUi("Max Output Tokens")}</label>
                  <span className="ws-field__val">{settings.maxTokens}</span>
                </div>
                <input
                  id={maxTokId}
                  type="range"
                  className="ws-range"
                  min={256}
                  max={8192}
                  step={128}
                  value={settings.maxTokens}
                  onChange={(e) => onUpdateSettings({ maxTokens: Number(e.target.value) })}
                />
              </div>

              <div className="ws-field">
                <div className="ws-field__row">
                  <label htmlFor={topPId}>{translateUi("Top P")}</label>
                  <span className="ws-field__val">{settings.topP.toFixed(2)}</span>
                </div>
                <input
                  id={topPId}
                  type="range"
                  className="ws-range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={settings.topP}
                  onChange={(e) => onUpdateSettings({ topP: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Kapabilitas Lokal")}</p>
              <label className="ws-toggle-row">
                <span>{translateUi("Memori Lokal Lintas-Chat")}</span>
                <input
                  type="checkbox"
                  checked={settings.useLocalMemory !== false}
                  onChange={(e) => onUpdateSettings({ useLocalMemory: e.target.checked })}
                />
              </label>
              <label className="ws-toggle-row">
                <span>{translateUi("Auto-RAG Dokumen Lokal")}</span>
                <input
                  type="checkbox"
                  checked={settings.useLocalRag}
                  onChange={(e) => onUpdateSettings({ useLocalRag: e.target.checked })}
                />
              </label>
              {settings.useLocalRag && (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "6px",
                    padding: "8px 10px",
                    borderRadius: "10px",
                    background: "var(--bg-surface-2)",
                    border: "1px solid var(--border-subtle)",
                    fontSize: "12px",
                  }}
                >
                  <div className="ws-field__row">
                    <span>{translateUi("Presisi RAG (Top-K Potongan)")}</span>
                    <strong style={{ fontFamily: "var(--font-mono)" }}>
                      {settings.ragTopK ?? 4} {translateUi(" chunk")}</strong>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={10}
                    step={1}
                    value={settings.ragTopK ?? 4}
                    onChange={(e) => onUpdateSettings({ ragTopK: Number(e.target.value) })}
                  />
                  <div style={{ display: "flex", gap: "5px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className={`ws-btn-ghost-xs ${(settings.ragTopK ?? 4) <= 3 ? "ws-btn-autoread-on" : ""}`}
                      onClick={() => onUpdateSettings({ ragTopK: 3 })}
                    >
                      {translateUi("Presisi Kode/Fakta (3)")}</button>
                    <button
                      type="button"
                      className={`ws-btn-ghost-xs ${(settings.ragTopK ?? 4) >= 6 ? "ws-btn-autoread-on" : ""}`}
                      onClick={() => onUpdateSettings({ ragTopK: 7 })}
                    >
                      {translateUi("Narasi/Riset Luas (7)")}</button>
                  </div>
                  <div className="ws-field__row" style={{ marginTop: "2px" }}>
                    <span>{translateUi("Cakupan Dokumen")}</span>
                    <select
                      className="ws-select"
                      style={{ maxWidth: "150px" }}
                      value={settings.ragScope ?? "thread"}
                      onChange={(e) =>
                        onUpdateSettings({
                          ragScope: e.target.value === "all" ? "all" : "thread",
                        })
                      }
                    >
                      <option value="thread">{translateUi("Sesi Ini + Global")}</option>
                      <option value="all">{translateUi("Semua Dokumen")}</option>
                    </select>
                  </div>
                </div>
              )}
              <label className="ws-toggle-row">
                <span>{translateUi("Tools Agent Lokal (Mode Agent)")}</span>
                <input
                  type="checkbox"
                  checked={settings.useLocalTools}
                  onChange={(e) => onUpdateSettings({ useLocalTools: e.target.checked })}
                />
              </label>
            </div>

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Tema Tampilan")}</p>
              <div className="ws-segmented" style={{ width: "100%" }}>
                {(["system", "light", "dark"] as ThemePreference[]).map((pref) => (
                  <button
                    key={pref}
                    type="button"
                    style={{ flex: 1, justifyContent: "center" }}
                    className={`ws-segmented__btn ${
                      themePreference === pref ? "ws-segmented__btn--active" : ""
                    }`}
                    onClick={() => onThemeChange(pref)}
                  >
                    {pref === "system"
                      ? `Sistem (${systemTheme === "dark" ? "Gelap" : "Terang"})`
                      : pref === "light"
                        ? "Terang"
                        : "Gelap"}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {activeTab === "telemetry" && (
          <>
            <div className="ws-panel-card">
              <div className="ws-field__row">
                <p className="ws-panel-card__title">{translateUi("Status LM")}</p>
                <button
                  type="button"
                  className="ws-btn-ghost-xs"
                  onClick={onRefreshStatus}
                  disabled={isCheckingStatus}
                >
                  <RefreshIcon size={13} />
                  <span>{translateUi(isCheckingStatus ? "Memeriksa..." : "Cek ulang")}</span>
                </button>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                <span
                  className={`ws-dot ${status?.online ? "ws-dot--online" : "ws-dot--offline"}`}
                />
                <strong>
                  {translateUi(status?.online ? "Server Lokal Aktif" : "Server Tidak Terjangkau")}
                </strong>
                {status?.latencyMs !== null && status?.latencyMs !== undefined && (
                  <span className="ws-badge ws-badge--ok">{status.latencyMs} {translateUi(" ms")}</span>
                )}
              </div>
              <div style={{ fontSize: "12px", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
                {status?.baseURL ?? "chrome://on-device-internals"}
              </div>
              {status?.error && (
                <p style={{ fontSize: "12.5px", color: "var(--danger)" }}>
                  {translateUi(status.error)}
                </p>
              )}
              <div>
                <a
                  href="/cek-requirement-chrome.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ws-btn-outline"
                  style={{ display: "inline-flex", fontSize: "12px", textDecoration: "none" }}
                >
                  {translateUi("Cek Requirement Chrome & Unduh Model")}
                </a>
              </div>
              {status?.models && status.models.length > 0 && (
                <div>
                  <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginBottom: "6px" }}>
                    {translateUi("Model Terdaftar (")}{status.models.length}{translateUi("):")}</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {status.models.map((m) => (
                      <span key={m} className="ws-badge ws-badge--accent">
                        {m}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Telemetri Sesi Ini")}</p>
              <div className="ws-stat-grid">
                <div className="ws-stat-box">
                  <div className="ws-stat-box__label">{translateUi("Rata-rata Kecepatan")}</div>
                  <div className="ws-stat-box__value">{sessionStats.avgSpeed} {translateUi(" tok/s")}</div>
                </div>
                <div className="ws-stat-box">
                  <div className="ws-stat-box__label">{translateUi("TTFT Tercepat")}</div>
                  <div className="ws-stat-box__value">
                    {sessionStats.bestTtft ? `${sessionStats.bestTtft} ms` : "—"}
                  </div>
                </div>
                <div className="ws-stat-box">
                  <div className="ws-stat-box__label">{translateUi("Total Output Token")}</div>
                  <div className="ws-stat-box__value">{sessionStats.totalTokens}</div>
                </div>
                <div className="ws-stat-box">
                  <div className="ws-stat-box__label">{translateUi("Respons Selesai")}</div>
                  <div className="ws-stat-box__value">{sessionStats.turns}</div>
                </div>
              </div>
            </div>

            <div className="ws-panel-card">
              <div className="ws-field__row">
                <p className="ws-panel-card__title">{translateUi("Benchmark Model Lokal")}</p>
                <button
                  type="button"
                  className="ws-btn-primary"
                  style={{ minHeight: "28px", padding: "0 10px", fontSize: "11.5px" }}
                  disabled={benchRunning || !status?.online || (status?.models.length ?? 0) === 0}
                  onClick={() => void handleRunModelBenchmark()}
                >
                  <CpuIcon size={12} />
                  <span>{translateUi(benchRunning ? "Menguji..." : "Uji Semua Model")}</span>
                </button>
              </div>
              {benchResults.length === 0 ? (
                <p style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  {translateUi("Bandingkan kecepatan ")}<code>tok/s</code> {translateUi(" dan ")}<code>TTFT</code> {translateUi(" semua model LiteRT-LM yang terpasang di Mac ini dalam 1 klik.")}</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {(() => {
                    const maxTps = Math.max(1, ...benchResults.map((r) => r.tokensPerSec));
                    return benchResults.map((r) => (
                      <div key={r.model} style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                        <div className="ws-field__row" style={{ fontSize: "12px" }}>
                          <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {r.model}
                          </strong>
                          <span style={{ fontFamily: "var(--font-mono)", fontSize: "11.5px", color: r.error ? "var(--danger)" : "var(--ok)" }}>
                            {r.error ? r.error : `${r.tokensPerSec} tok/s · TTFT ${r.ttftMs ?? "—"}ms`}
                          </span>
                        </div>
                        <div className="ws-bench-track">
                          <div
                            className="ws-bench-fill"
                            style={{ width: `${Math.max(4, Math.round((r.tokensPerSec / maxTps) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ));
                  })()}
                </div>
              )}
            </div>

            {sysTelemetry && (
              <div className="ws-panel-card">
                <div className="ws-field__row">
                  <p className="ws-panel-card__title">{translateUi("Hardware &amp; Database Lokal")}</p>
                  <span className="ws-badge">{sysTelemetry.arch}</span>
                </div>
                <div style={{ fontSize: "12px", color: "var(--text-primary)", fontWeight: 600 }}>
                  {sysTelemetry.cpuModel} {translateUi(" (")}{sysTelemetry.cpuCores} {translateUi(" core)")}</div>
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <div className="ws-field__row" style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>
                    <span>{translateUi("RAM Terpakai")}</span>
                    <span style={{ fontFamily: "var(--font-mono)" }}>
                      {sysTelemetry.usedMemGB} {translateUi(" / ")}{sysTelemetry.totalMemGB} {translateUi(" GB (")}{sysTelemetry.memUsedPct}{translateUi("%)")}</span>
                  </div>
                  <div className="ws-bench-track">
                    <div className="ws-bench-fill" style={{ width: `${sysTelemetry.memUsedPct}%` }} />
                  </div>
                </div>
                <div className="ws-telemetry-pills">
                  <span className="ws-telemetry-pill">{translateUi("Load ")}{sysTelemetry.loadAvg1m}</span>
                  <span className="ws-telemetry-pill">
                    {translateUi("DB ")}{(sysTelemetry.dbSizeBytes / 1024).toFixed(0)} {translateUi(" KB")}</span>
                  <span className="ws-telemetry-pill">{sysTelemetry.counts.threads} {translateUi(" chat")}</span>
                  <span className="ws-telemetry-pill">{sysTelemetry.counts.messages} {translateUi(" pesan")}</span>
                  <span className="ws-telemetry-pill">{sysTelemetry.counts.documents} {translateUi(" RAG")}</span>
                  <span className="ws-telemetry-pill">{sysTelemetry.counts.memories} {translateUi(" memori")}</span>
                </div>
                <button
                  type="button"
                  className="ws-btn ws-btn--danger"
                  onClick={() => {
                    const bridge = (
                      window as unknown as {
                        webkit?: {
                          messageHandlers?: {
                            litertNative?: { postMessage: (message: unknown) => void };
                          };
                        };
                      }
                    ).webkit?.messageHandlers?.litertNative;
                    if (bridge) {
                      bridge.postMessage({ action: "resetNativeSession" });
                      return;
                    }
                    if (window.confirm("Hapus seluruh percakapan milik sesi browser ini?")) {
                      void fetch("/api/threads", { method: "DELETE", cache: "no-store" })
                        .then((response) => {
                          if (response.ok) window.location.reload();
                        });
                    }
                  }}
                >
                  {translateUi("Hapus Database Sesi Ini")}</button>
              </div>
            )}

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("MCP Hub Lokal (Model Context Protocol)")}</p>
              <p style={{ margin: "0 0 8px", fontSize: "12px", color: "var(--text-secondary)" }}>
                {translateUi("Sambungkan server MCP HTTP lokal (khusus localhost / LAN) untuk memperluas alat Agent.")}</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <input
                  type="text"
                  className="ws-input"
                  placeholder={translateUi("Nama server (mis. Filesystem MCP)")}
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                />
                <input
                  type="url"
                  className="ws-input"
                  placeholder={translateUi("http://127.0.0.1:8080/mcp")}
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                />
                <button
                  type="button"
                  className="ws-btn ws-btn--primary"
                  disabled={mcpBusyId === "add" || !mcpName.trim() || !mcpUrl.trim()}
                  onClick={() => void handleAddMcpServer()}
                >
                  {translateUi(mcpBusyId === "add" ? "Menambahkan..." : "Tambah Server MCP")}
                </button>
              </div>
              {mcpStatusMsg && (
                <div style={{ marginTop: "6px", fontSize: "11.5px", color: "var(--text-secondary)" }}>
                  {mcpStatusMsg}
                </div>
              )}
              {mcpServers.length > 0 && (
                <div className="ws-mcp-list">
                  {mcpServers.map((srv) => (
                    <div key={srv.id} className="ws-mcp-item">
                      <div className="ws-mcp-item__head">
                        <span className="ws-mcp-item__name" title={srv.name}>
                          {srv.name}
                        </span>
                        <div style={{ display: "flex", gap: "4px" }}>
                          <button
                            type="button"
                            className="ws-btn ws-btn--sm"
                            disabled={mcpBusyId === srv.id}
                            onClick={() => void handleToggleMcpServer(srv.id, !srv.enabled)}
                          >
                            {srv.enabled ? "Aktif" : "Mati"}
                          </button>
                          <button
                            type="button"
                            className="ws-btn ws-btn--sm"
                            disabled={mcpBusyId === srv.id}
                            onClick={() => void handleDiscoverMcpTools(srv.id)}
                          >
                            {translateUi("Scan")}</button>
                          <button
                            type="button"
                            className="ws-btn ws-btn--sm ws-btn--danger"
                            disabled={mcpBusyId === srv.id}
                            onClick={() => void handleDeleteMcpServer(srv.id)}
                          >
                            {translateUi("Hapus")}</button>
                        </div>
                      </div>
                      <div className="ws-mcp-item__url" title={srv.url}>
                        {srv.url}
                      </div>
                      {srv.lastError && (
                        <div style={{ fontSize: "11px", color: "var(--danger)" }}>
                          {srv.lastError}
                        </div>
                      )}
                      {srv.tools.length > 0 && (
                        <div className="ws-mcp-tools">
                          {srv.tools.map((t) => (
                            <span
                              key={t.name}
                              className="ws-mcp-tool-badge"
                              title={t.description || t.name}
                            >
                              {t.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Voice-to-Notes (ASR 100% Offline)")}</p>
              <p style={{ margin: "0 0 8px", fontSize: "12px", color: "var(--text-secondary)" }}>
                {translateUi("Rekam langsung dari mikrofon atau unggah file WAV lokal untuk transkripsi 100% offline via")}{" "}
                <code>sherpa-onnx-zipformer2-id</code>{translateUi(".")}</p>
              <input
                ref={asrInputRef}
                type="file"
                accept=".wav,audio/wav"
                style={{ display: "none" }}
                onChange={(e) => {
                  void handleUploadWavForAsr(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`ws-btn ${asrRecording ? "ws-btn--danger" : "ws-btn--primary"}`}
                  disabled={asrBusy}
                  onClick={() => void handleToggleMicAsr()}
                >
                  {asrRecording
                    ? `⏹ ${translateUi("Selesai & Transkripsi")} (${String(Math.floor(asrRecSeconds / 60)).padStart(2, "0")}:${String(asrRecSeconds % 60).padStart(2, "0")})`
                    : translateUi("🎙 Rekam Langsung")}
                </button>
                <button
                  type="button"
                  className="ws-btn"
                  disabled={asrBusy || asrRecording}
                  onClick={() => asrInputRef.current?.click()}
                >
                  {translateUi(asrBusy ? "Mentranskripsi..." : "Unggah WAV")}
                </button>
              </div>
              {asrStatus && (
                <div style={{ marginTop: "6px", fontSize: "11.5px", color: "var(--text-secondary)" }}>
                  {translateUi(asrStatus)}
                </div>
              )}
              {asrTranscript && (
                <div style={{ marginTop: "8px", display: "flex", flexDirection: "column", gap: "6px" }}>
                  <div
                    style={{
                      padding: "8px",
                      borderRadius: "10px",
                      background: "var(--bg-surface-2)",
                      fontSize: "12px",
                      maxHeight: "120px",
                      overflowY: "auto",
                    }}
                  >
                    {asrTranscript}
                  </div>
                  {onFollowUpAction && (
                    <button
                      type="button"
                      className="ws-btn ws-btn--sm"
                      onClick={() =>
                        onFollowUpAction(
                          `Buat ringkasan eksekutif & daftar action items dari transkrip audio berikut:\n\n${asrTranscript}`,
                          "chat",
                        )
                      }
                    >
                      {translateUi("✦ Ringkas &amp; Action Items")}</button>
                  )}
                </div>
              )}
            </div>

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Custom Workflow Builder (SQLite)")}</p>
              <p style={{ margin: "0 0 8px", fontSize: "12px", color: "var(--text-secondary)" }}>
                {translateUi("Buat alur multi-tahap kustom Anda sendiri (gunakan ")}<code>{"{{topic}}"}</code> {translateUi(" sebagai variabel topik).")}</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <input
                  type="text"
                  className="ws-input"
                  placeholder={translateUi("Nama Workflow (mis. Review Paper → Kuis)")}
                  value={wfTitle}
                  onChange={(e) => setWfTitle(e.target.value)}
                />
                <input
                  type="text"
                  className="ws-input"
                  placeholder={translateUi("Prompt Tahap 1 (Agent), mis. Rangkum {{topic}}")}
                  value={wfStep1}
                  onChange={(e) => setWfStep1(e.target.value)}
                />
                <input
                  type="text"
                  className="ws-input"
                  placeholder={translateUi("Prompt Tahap 2 (GenUI, opsional)")}
                  value={wfStep2}
                  onChange={(e) => setWfStep2(e.target.value)}
                />
                <button
                  type="button"
                  className="ws-btn ws-btn--primary"
                  disabled={!wfTitle.trim() || !wfStep1.trim()}
                  onClick={() => void handleSaveCustomWorkflow()}
                >
                  {translateUi("Simpan Workflow Kustom")}</button>
              </div>
              {customWorkflows.length > 0 && (
                <div className="ws-mcp-list">
                  {customWorkflows.map((wf) => (
                    <div key={wf.id} className="ws-mcp-item">
                      <div className="ws-mcp-item__head">
                        <span className="ws-mcp-item__name">{wf.title}</span>
                        <div style={{ display: "flex", gap: "4px" }}>
                          {onRunCustomWorkflow && (
                            <button
                              type="button"
                              className="ws-btn ws-btn--sm ws-btn--primary"
                              onClick={() => onRunCustomWorkflow(wf)}
                            >
                              {translateUi("Jalankan")}</button>
                          )}
                          <button
                            type="button"
                            className="ws-btn ws-btn--sm ws-btn--danger"
                            onClick={() => void handleDeleteCustomWorkflow(wf.id)}
                          >
                            {translateUi("Hapus")}</button>
                        </div>
                      </div>
                      <div className="ws-mcp-item__url">{wf.steps.length} {translateUi(" tahap tersimpan")}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {savedBenchmarks.length > 0 && (
              <div className="ws-panel-card">
                <div className="ws-field__row" style={{ marginBottom: "6px" }}>
                  <p className="ws-panel-card__title" style={{ margin: 0 }}>
                    {translateUi("Leaderboard Benchmark Tersimpan")}</p>
                  <button
                    type="button"
                    className="ws-btn-ghost-xs"
                    onClick={() => {
                      void fetch("/api/benchmarks", { method: "DELETE" });
                      setSavedBenchmarks([]);
                    }}
                  >
                    {translateUi("Bersihkan")}</button>
                </div>
                <div className="ws-mcp-list">
                  {savedBenchmarks.slice(0, 6).map((b) => (
                    <div key={b.id} className="ws-mcp-item">
                      <div className="ws-mcp-item__head">
                        <span className="ws-mcp-item__name">{b.model}</span>
                        <span className="ws-telemetry-pill">{b.tokensPerSec} {translateUi(" tok/s")}</span>
                      </div>
                      <div className="ws-mcp-item__url">
                        {translateUi("TTFT ")}{b.ttftMs ?? "—"} {translateUi(" ms · Total ")}{Math.round(b.totalMs)} {translateUi(" ms")}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Automasi Berkala Lokal &amp; Inbox")}</p>
              <p style={{ margin: "0 0 8px", fontSize: "12px", color: "var(--text-secondary)" }}>
                {translateUi("Simpan tugas AI berkala (mis. briefing proyek/RAG) dan jalankan kapan saja ke Inbox lokal.")}</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <input
                  type="text"
                  className="ws-input"
                  placeholder={translateUi("Judul automasi (mis. Daily Briefing Proyek)")}
                  value={autoTitle}
                  onChange={(e) => setAutoTitle(e.target.value)}
                />
                <input
                  type="text"
                  className="ws-input"
                  placeholder={translateUi("Prompt tugas otomatis...")}
                  value={autoPrompt}
                  onChange={(e) => setAutoPrompt(e.target.value)}
                />
                <div style={{ display: "flex", gap: "6px" }}>
                  <select
                    className="ws-select"
                    value={autoInterval}
                    onChange={(e) => setAutoInterval(e.target.value)}
                  >
                    <option value="30">{translateUi("Tiap 30 menit")}</option>
                    <option value="60">{translateUi("Tiap 1 jam")}</option>
                    <option value="360">{translateUi("Tiap 6 jam")}</option>
                    <option value="1440">{translateUi("Harian (24 jam)")}</option>
                  </select>
                  <button
                    type="button"
                    className="ws-btn ws-btn--primary"
                    disabled={!autoTitle.trim() || !autoPrompt.trim()}
                    onClick={() => void handleCreateAutomation()}
                  >
                    {translateUi("Tambah")}</button>
                </div>
              </div>
              {automations.length > 0 && (
                <div className="ws-mcp-list">
                  {automations.map((a) => (
                    <div key={a.id} className="ws-mcp-item">
                      <div className="ws-mcp-item__head">
                        <span className="ws-mcp-item__name">{a.title}</span>
                        <div style={{ display: "flex", gap: "4px" }}>
                          <button
                            type="button"
                            className="ws-btn ws-btn--sm ws-btn--primary"
                            disabled={runningAutoId === a.id}
                            onClick={() => void handleRunAutomationNow(a)}
                          >
                            {runningAutoId === a.id ? "Jalan..." : "Jalankan"}
                          </button>
                          <button
                            type="button"
                            className="ws-btn ws-btn--sm ws-btn--danger"
                            onClick={() => {
                              void fetch(`/api/automations/${a.id}`, { method: "DELETE" });
                              setAutomations((prev) => prev.filter((x) => x.id !== a.id));
                            }}
                          >
                            {translateUi("Hapus")}</button>
                        </div>
                      </div>
                      <div className="ws-mcp-item__url">
                        {translateUi("Interval ")}{a.intervalMinutes} {translateUi(" mnt · ")}{a.prompt.slice(0, 60)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {automationRuns.length > 0 && (
                <div style={{ marginTop: "8px", display: "flex", flexDirection: "column", gap: "6px" }}>
                  <span style={{ fontSize: "11.5px", fontWeight: 600, color: "var(--text-secondary)" }}>
                    {translateUi("Inbox Hasil Terbaru (")}{automationRuns.length}{translateUi(")")}</span>
                  {automationRuns.slice(0, 4).map((run) => (
                    <div key={run.id} className="ws-mcp-item">
                      <div className="ws-mcp-item__head">
                        <span className="ws-mcp-item__name">{run.automationTitle}</span>
                        <span className="ws-telemetry-pill">{run.status}</span>
                      </div>
                      <div
                        style={{
                          fontSize: "11.5px",
                          color: "var(--text-secondary)",
                          whiteSpace: "pre-wrap",
                          maxHeight: "90px",
                          overflowY: "auto",
                        }}
                      >
                        {run.output.slice(0, 320)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Backup &amp; Restore Workspace Penuh")}</p>
              <p style={{ margin: "0 0 8px", fontSize: "12px", color: "var(--text-secondary)" }}>
                {translateUi("Ekspor atau pulihkan seluruh chat, memori, workflow kustom, dan server MCP dalam 1 file JSON lokal.")}</p>
              <input
                ref={backupInputRef}
                type="file"
                accept=".json,application/json"
                style={{ display: "none" }}
                onChange={(e) => {
                  void handleRestoreBackupFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <a href="/api/backup" download className="ws-btn ws-btn--primary" style={{ textDecoration: "none" }}>
                  {translateUi("Unduh Backup (.json)")}</a>
                <button
                  type="button"
                  className="ws-btn"
                  onClick={() => backupInputRef.current?.click()}
                >
                  {translateUi("Pulihkan Backup")}</button>
              </div>
              {backupStatus && (
                <div style={{ marginTop: "6px", fontSize: "11.5px", color: "var(--text-secondary)" }}>
                  {translateUi(backupStatus)}
                </div>
              )}
            </div>

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Berbagi Jaringan Wi-Fi / LAN")}</p>
              {networkInfo && networkInfo.addresses.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                    {translateUi("Buka dari HP, iPad, atau laptop di Wi-Fi yang sama (")}{networkInfo.hostname}{translateUi("):")}</div>
                  {networkInfo.addresses.map((addr) => {
                    const preferredUrl = addr.httpsUrl;
                    return (
                      <div
                        key={`${addr.interfaceName}-${addr.ip}`}
                        style={{
                          padding: "8px 10px",
                          borderRadius: "var(--radius-sm)",
                          background: "var(--bg-surface-2)",
                          border: "1px solid var(--border-subtle)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "4px",
                        }}
                      >
                        <div className="ws-field__row">
                          <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
                            {addr.interfaceName} {translateUi(" · ")}{networkInfo.httpsActive ? "HTTPS Aktif (Kamera/Mic)" : "HTTPS belum aktif"}
                          </span>
                          <button
                            type="button"
                            className="ws-btn-ghost-xs"
                            disabled={!networkInfo.httpsActive}
                            onClick={async () => {
                              if (await copyTextToClipboard(preferredUrl)) {
                                setCopiedLanUrl(preferredUrl);
                                setTimeout(() => setCopiedLanUrl(null), 1600);
                              }
                            }}
                          >
                            {copiedLanUrl === preferredUrl ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                            <span>{copiedLanUrl === preferredUrl ? "Tersalin" : "Salin"}</span>
                          </button>
                        </div>
                        <code style={{ fontSize: "12px", fontFamily: "var(--font-mono)", wordBreak: "break-all" }}>
                          {preferredUrl}
                        </code>
                        {networkInfo.httpsActive && (
                          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "4px", marginTop: "6px" }}>
                            <LanQrCode url={preferredUrl} size={148} />
                            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                              {translateUi("Pindai QR dari HP/tablet di Wi-Fi yang sama")}
                            </span>
                          </div>
                        )}
                        {!networkInfo.httpsActive && (
                          <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                            {translateUi("HTTPS LAN belum aktif; tautan tidak dapat disalin. Jalankan aplikasi dalam mode berbagi LAN untuk mengaktifkan port HTTPS.")}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p style={{ fontSize: "12.5px", color: "var(--text-muted)" }}>
                  {translateUi("Tidak ada antarmuka Wi-Fi/LAN aktif terdeteksi.")}</p>
              )}
            </div>

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Ekspor Percakapan")}</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
                <div style={{ display: "flex", gap: "8px" }}>
                  <button
                    type="button"
                    className="ws-btn-outline"
                    style={{ flex: 1, justifyContent: "center" }}
                    onClick={onExportMarkdown}
                    disabled={messages.length === 0}
                  >
                    <DownloadIcon size={14} />
                    <span>{translateUi("Markdown")}</span>
                  </button>
                  <button
                    type="button"
                    className="ws-btn-outline"
                    style={{ flex: 1, justifyContent: "center" }}
                    onClick={onExportJson}
                    disabled={messages.length === 0}
                  >
                    <DownloadIcon size={14} />
                    <span>{translateUi("JSON")}</span>
                  </button>
                </div>
                <button
                  type="button"
                  className="ws-btn-primary"
                  style={{ width: "100%", justifyContent: "center" }}
                  onClick={onExportPdf}
                  disabled={messages.length === 0}
                >
                  <DownloadIcon size={14} />
                  <span>{translateUi("Cetak / Simpan PDF (WYSIWYG)")}</span>
                </button>
                <button
                  type="button"
                  className="ws-btn-outline"
                  style={{ width: "100%", justifyContent: "center" }}
                  onClick={onExportWord}
                  disabled={messages.length === 0}
                >
                  <DownloadIcon size={14} />
                  <span>{translateUi("Word (.doc)")}</span>
                </button>
                <p style={{ margin: 0, fontSize: "11px", lineHeight: 1.45, color: "var(--text-muted)" }}>
                  {translateUi("Mermaid, SVG, grafik, dan rumus ikut diekspor. Skrip pada pratinjau HTML tidak dijalankan; PDF paling mendekati tampilan chat.")}</p>
                <button
                  type="button"
                  className="ws-btn-outline"
                  style={{ width: "100%", justifyContent: "center" }}
                  onClick={onExportHtml}
                  disabled={messages.length === 0}
                >
                  <DownloadIcon size={14} />
                  <span>{translateUi("Ekspor Laporan HTML")}</span>
                </button>
              </div>
            </div>

            <div className="ws-panel-card">
              <p className="ws-panel-card__title">{translateUi("Developer")}</p>
              <DeveloperCard />
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
