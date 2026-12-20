"use client";
import { chromeOnDeviceFetch } from "@/lib/chrome-ondevice-client";
import { translateUi } from "@/lib/localization";

import { useDialogBackdropDismiss } from "@/lib/dialog-dismiss";
import { parseStreamEventLine } from "@/lib/stream-event";
import { GEMINI_TTS_VOICE_OPTIONS } from "@/lib/gemini-tts-config";
import {
  GEMINI_TTS_KEYS_UPDATED_EVENT,
  loadGeminiTtsApiKeys,
} from "@/lib/gemini-tts-settings";
import { mergeWavBlobs } from "@/lib/local-audio";
import type { KnowledgeDocument, StoredMessage } from "@/lib/types";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  CloseIcon,
  DownloadIcon,
  PauseIcon,
  PlayIcon,
  RadioWaveIcon,
  SparklesIcon,
  StopIcon,
  VolumeIcon,
} from "./icons";

interface VoiceOption {
  id: string;
  name: string;
  engine: string;
  lang: string;
}

interface PodcastTurn {
  id: string;
  speaker: "Rani" | "Budi";
  text: string;
}

interface PodcastStudioModalProps {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  model: string;
  threadTitle: string;
  messages: StoredMessage[];
  documents: KnowledgeDocument[];
}

function parsePodcastScript(raw: string): PodcastTurn[] {
  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const turns: PodcastTurn[] = [];
  let idx = 0;

  for (const line of lines) {
    const clean = line.replace(/^\*\*|\*\*$/g, "").trim();
    const match = clean.match(/^(?:\*\*)?(Rani|Host\s*A|Host\s*1|Budi|Host\s*B|Host\s*2)(?:\*\*)?\s*:\s*(.+)$/i);
    if (match?.[1] && match[2]) {
      const who = /^(rani|host\s*a|host\s*1)$/i.test(match[1].trim()) ? "Rani" : "Budi";
      const text = match[2].replace(/\*\*/g, "").trim();
      if (text.length >= 4) {
        turns.push({ id: `turn-${idx++}`, speaker: who, text });
      }
    }
  }

  // Graceful fallback if model returned paragraphs without speaker prefixes
  if (turns.length === 0 && raw.trim().length > 20) {
    const paras = raw
      .split(/\n{2,}/)
      .map((p) => p.replace(/[#*_`]/g, "").trim())
      .filter((p) => p.length > 10)
      .slice(0, 10);
    paras.forEach((p, i) => {
      turns.push({
        id: `turn-${i}`,
        speaker: i % 2 === 0 ? "Rani" : "Budi",
        text: p,
      });
    });
  }

  return turns;
}

export function PodcastStudioModal({
  open,
  onClose,
  onOpenSettings,
  model,
  threadTitle,
  messages,
  documents,
}: PodcastStudioModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const activeTurnBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCacheRef = useRef<Map<string, string>>(new Map());
  const audioBlobCacheRef = useRef<Map<string, Blob>>(new Map());
  const inFlightAudioRef = useRef<Map<string, Promise<{ url: string; blob: Blob }>>>(new Map());
  const playingRef = useRef(false);
  const pausedRef = useRef(false);
  const playRunIdRef = useRef(0);
  const resumeResolverRef = useRef<(() => void) | null>(null);

  const [sourceKind, setSourceKind] = useState<"chat" | "doc" | "custom">("chat");
  const [selectedDocId, setSelectedDocId] = useState<string>("");
  const [customTopic, setCustomTopic] = useState("");
  const [style, setStyle] = useState<"santai" | "debat" | "eksekutif">("santai");
  const [depth, setDepth] = useState<"short" | "standard" | "deep">("standard");
  const [interjectInput, setInterjectInput] = useState("");
  const [isInterjecting, setIsInterjecting] = useState(false);

  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [voiceRani, setVoiceRani] = useState("");
  const [voiceBudi, setVoiceBudi] = useState("");
  const [geminiVoiceRani, setGeminiVoiceRani] = useState("Kore");
  const [geminiVoiceBudi, setGeminiVoiceBudi] = useState("Puck");
  const [ttsEngine, setTtsEngine] = useState<"local" | "gemini-online">("local");
  const [geminiApiKeyCount, setGeminiApiKeyCount] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.05);

  const [isGenerating, setIsGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);
  const [turns, setTurns] = useState<PodcastTurn[]>([]);
  const [activeTurnIdx, setActiveTurnIdx] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [turnProgress, setTurnProgress] = useState(0);
  const [synthesizingIdx, setSynthesizingIdx] = useState<number | null>(null);
  const [isExportingWav, setIsExportingWav] = useState(false);
  const [exportProgressText, setExportProgressText] = useState<string | null>(null);

  const stopAudio = useCallback(() => {
    playRunIdRef.current += 1;
    playingRef.current = false;
    pausedRef.current = false;
    setIsPlaying(false);
    setIsPaused(false);
    setTurnProgress(0);
    setSynthesizingIdx(null);
    if (resumeResolverRef.current) {
      const resolve = resumeResolverRef.current;
      resumeResolverRef.current = null;
      resolve();
    }
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.ontimeupdate = null;
      audioRef.current.pause();
      audioRef.current.removeAttribute("src");
    }
  }, []);

  const togglePause = useCallback(() => {
    if (!playingRef.current) return;
    if (pausedRef.current) {
      pausedRef.current = false;
      setIsPaused(false);
      if (resumeResolverRef.current) {
        const resolve = resumeResolverRef.current;
        resumeResolverRef.current = null;
        resolve();
      }
      if (audioRef.current && audioRef.current.src && audioRef.current.paused) {
        void audioRef.current.play().catch(() => {});
      }
    } else {
      pausedRef.current = true;
      setIsPaused(true);
      audioRef.current?.pause();
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const syncKeyCount = () => {
      setGeminiApiKeyCount(loadGeminiTtsApiKeys().length);
    };
    syncKeyCount();
    window.addEventListener("focus", syncKeyCount);
    window.addEventListener("storage", syncKeyCount);
    window.addEventListener(GEMINI_TTS_KEYS_UPDATED_EVENT, syncKeyCount);
    return () => {
      window.removeEventListener("focus", syncKeyCount);
      window.removeEventListener("storage", syncKeyCount);
      window.removeEventListener(GEMINI_TTS_KEYS_UPDATED_EVENT, syncKeyCount);
    };
  }, [open, ttsEngine]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      void fetch("/api/voice", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { voices?: VoiceOption[]; defaultVoiceId?: string } | null) => {
          if (!data?.voices) return;
          const usable = data.voices.filter((v) => v.engine !== "browser");
          const list = usable.length > 0 ? usable : data.voices;
          setVoices(list);
          const female =
            list.find((v) => v.id.includes("mengetik-id"))?.id ??
            list.find((v) => v.id.includes("gadis"))?.id ??
            list.find((v) => v.id.includes("Damayanti"))?.id ??
            list[0]?.id ??
            "";
          const male =
            list.find((v) => v.id.includes("mengetik-pria"))?.id ??
            list.find((v) => v.id.includes("piper-news"))?.id ??
            list.find((v) => v.id !== female)?.id ??
            female;
          setVoiceRani((prev) => prev || female);
          setVoiceBudi((prev) => prev || male);
        })
        .catch(() => {});
    } else if (dialog.open) {
      abortRef.current?.abort();
      exportAbortRef.current?.abort();
      stopAudio();
      dialog.close();
    }
  }, [open, stopAudio]);

  useEffect(() => {
    const cache = audioCacheRef.current;
    const blobCache = audioBlobCacheRef.current;
    return () => {
      abortRef.current?.abort();
      exportAbortRef.current?.abort();
      stopAudio();
      for (const url of cache.values()) {
        URL.revokeObjectURL(url);
      }
      cache.clear();
      blobCache.clear();
    };
  }, [stopAudio]);

  const fetchTurnAudio = useCallback(
    async (turn: PodcastTurn, signal?: AbortSignal): Promise<{ url: string; blob: Blob }> => {
      const isGemini = ttsEngine === "gemini-online";
      const voiceId = isGemini
        ? turn.speaker === "Rani"
          ? geminiVoiceRani
          : geminiVoiceBudi
        : turn.speaker === "Rani"
          ? voiceRani
          : voiceBudi;
      const cacheKey = `${ttsEngine}:${turn.id}:${voiceId}:${playbackSpeed}:${style}:${turn.text}`;
      const cachedUrl = audioCacheRef.current.get(cacheKey);
      const cachedBlob = audioBlobCacheRef.current.get(cacheKey);
      if (cachedUrl && cachedBlob) {
        return { url: cachedUrl, blob: cachedBlob };
      }
      const existingFlight = inFlightAudioRef.current.get(cacheKey);
      if (existingFlight) {
        return existingFlight;
      }

      const apiKeys = isGemini ? loadGeminiTtsApiKeys() : [];
      if (isGemini && apiKeys.length === 0) {
        throw new Error("Tambahkan API key Gemini TTS di Pengaturan sebelum memutar.");
      }

      const promise = (async () => {
        const res = await fetch("/api/voice?action=tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            text: turn.text,
            voiceId: isGemini
              ? turn.speaker === "Rani"
                ? voiceRani
                : voiceBudi
              : voiceId,
            speed: playbackSpeed,
            style:
              style === "eksekutif"
                ? "berita"
                : isGemini && style === "debat"
                  ? "debat"
                  : "natural",
            ...(isGemini
              ? {
                  engine: "gemini-online",
                  apiKeys,
                  geminiVoiceId: voiceId,
                }
              : {}),
          }),
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as
            | { error?: { message?: string } }
            | null;
          throw new Error(data?.error?.message || `Gagal membuat audio (HTTP ${res.status}).`);
        }
        if (res.headers.get("X-TTS-Fallback") === "gemini-online") {
          setTtsNotice("Gemini TTS gagal; segmen ini diputar menggunakan suara lokal.");
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        audioCacheRef.current.set(cacheKey, url);
        audioBlobCacheRef.current.set(cacheKey, blob);
        return { url, blob };
      })().finally(() => {
        inFlightAudioRef.current.delete(cacheKey);
      });

      inFlightAudioRef.current.set(cacheKey, promise);
      return promise;
    },
    [
      ttsEngine,
      voiceRani,
      voiceBudi,
      geminiVoiceRani,
      geminiVoiceBudi,
      playbackSpeed,
      style,
    ],
  );

  const playFromIndex = useCallback(
    async (startIdx: number, scriptTurns: PodcastTurn[]) => {
      stopAudio();
      if (startIdx < 0 || startIdx >= scriptTurns.length) return;
      const runId = playRunIdRef.current;
      playingRef.current = true;
      pausedRef.current = false;
      setIsPlaying(true);
      setIsPaused(false);
      setTurnProgress(0);

      // Prime shared audio element synchronously inside user click for mobile Safari/Chrome
      if (typeof window !== "undefined") {
        if (!audioRef.current) {
          audioRef.current = new Audio();
          audioRef.current.setAttribute("playsinline", "");
        }
        try {
          audioRef.current.src =
            "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
          const p = audioRef.current.play();
          if (p) {
            void p.then(() => audioRef.current?.pause()).catch(() => {});
          }
        } catch {
          // ignore
        }
      }

      for (let i = startIdx; i < scriptTurns.length; i++) {
        if (!playingRef.current || playRunIdRef.current !== runId) break;
        if (pausedRef.current) {
          await new Promise<void>((resolve) => {
            resumeResolverRef.current = resolve;
          });
          if (!playingRef.current || playRunIdRef.current !== runId) break;
        }

        const current = scriptTurns[i]!;
        setActiveTurnIdx(i);
        setTurnProgress(0);
        setSynthesizingIdx(i);

        let url: string | null;
        try {
          const item = await fetchTurnAudio(current);
          url = item.url;
        } catch (error) {
          if (playRunIdRef.current !== runId) break;
          setGenError(error instanceof Error ? error.message : "Gagal membuat audio podcast.");
          playingRef.current = false;
          setIsPlaying(false);
          setIsPaused(false);
          setActiveTurnIdx(-1);
          setSynthesizingIdx(null);
          break;
        }
        setSynthesizingIdx(null);
        if (!playingRef.current || playRunIdRef.current !== runId) break;

        if (pausedRef.current) {
          await new Promise<void>((resolve) => {
            resumeResolverRef.current = resolve;
          });
          if (!playingRef.current || playRunIdRef.current !== runId) break;
        }

        // Pre-warm next turn in background for zero-gap playback
        if (i + 1 < scriptTurns.length) {
          void fetchTurnAudio(scriptTurns[i + 1]!).catch(() => {});
        }

        if (!url) continue;

        let blockedAutoplay = false;
        await new Promise<void>((resolve) => {
          const audio = audioRef.current ?? new Audio();
          audio.setAttribute("playsinline", "");
          audioRef.current = audio;
          audio.src = url;
          audio.ontimeupdate = () => {
            if (playRunIdRef.current !== runId) return;
            if (audio.duration > 0 && Number.isFinite(audio.duration)) {
              setTurnProgress(Math.min(1, Math.max(0, audio.currentTime / audio.duration)));
            }
          };
          audio.onended = () => {
            audio.onended = null;
            audio.onerror = null;
            audio.ontimeupdate = null;
            if (playRunIdRef.current === runId) {
              setTurnProgress(1);
            }
            resolve();
          };
          audio.onerror = () => {
            audio.onended = null;
            audio.onerror = null;
            audio.ontimeupdate = null;
            resolve();
          };
          void audio.play().catch((err) => {
            audio.onended = null;
            audio.onerror = null;
            audio.ontimeupdate = null;
            if (err instanceof DOMException && err.name === "NotAllowedError") {
              blockedAutoplay = true;
            }
            resolve();
          });
        });

        if (playRunIdRef.current !== runId) break;

        if (blockedAutoplay) {
          setGenError("Browser memblokir autoplay audio. Ketuk segmen dialog secara langsung untuk memutar.");
          playingRef.current = false;
          setIsPlaying(false);
          setIsPaused(false);
          setActiveTurnIdx(-1);
          break;
        }
      }

      if (playingRef.current && playRunIdRef.current === runId) {
        playingRef.current = false;
        pausedRef.current = false;
        setIsPlaying(false);
        setIsPaused(false);
        setTurnProgress(0);
        setActiveTurnIdx(-1);
      }
    },
    [fetchTurnAudio, stopAudio],
  );

  const handleGenerateScript = async () => {
    stopAudio();
    exportAbortRef.current?.abort();
    setGenError(null);
    setTurns([]);
    setActiveTurnIdx(-1);
    for (const url of audioCacheRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    audioCacheRef.current.clear();
    audioBlobCacheRef.current.clear();

    let sourceMaterial = "";
    if (sourceKind === "chat") {
      sourceMaterial = messages
        .slice(-8)
        .map((m) => `${m.role === "user" ? "Pengguna" : "AI"}: ${m.content.slice(0, 900)}`)
        .join("\n\n");
      if (!sourceMaterial.trim()) {
        setGenError("Belum ada percakapan di thread ini. Pilih Dokumen atau Topik Kustom.");
        return;
      }
    } else if (sourceKind === "doc") {
      const targetDoc = documents.find((d) => d.id === selectedDocId) ?? documents[0];
      if (!targetDoc) {
        setGenError("Belum ada dokumen RAG lokal yang diunggah.");
        return;
      }
      let docBody = targetDoc.preview;
      try {
        const docRes = await fetch(`/api/documents/${encodeURIComponent(targetDoc.id)}`, {
          cache: "no-store",
        });
        if (docRes.ok) {
          const docData = (await docRes.json()) as { document?: { content?: string } };
          const fullText = docData.document?.content?.trim();
          if (fullText) {
            if (fullText.length <= 9_000) {
              docBody = fullText;
            } else {
              const intro = fullText.slice(0, 3_600);
              const midStart = Math.max(3_600, Math.floor(fullText.length / 2) - 1_500);
              const mid = fullText.slice(midStart, midStart + 3_000);
              const tail = fullText.slice(-2_400);
              docBody = `${intro}\n...\n${mid}\n...\n${tail}`;
            }
          }
        }
      } catch {
        // Fallback smoothly to preview if full fetch unavailable
      }
      sourceMaterial = `Dokumen: ${targetDoc.name}\nKonten:\n${docBody}`;
    } else {
      if (!customTopic.trim()) {
        setGenError("Masukkan topik atau catatan yang ingin dijadikan Podcast.");
        return;
      }
      sourceMaterial = customTopic.trim();
    }

    const styleDesc =
      style === "debat"
        ? "Gaya debat kritis namun ramah: Rani antusias pada peluang, Budi mengajukan pertanyaan kritis dan mitigasi risiko."
        : style === "eksekutif"
          ? "Gaya briefing eksekutif yang tajam, padat angka, dan langsung ke keputusan bisnis."
          : "Gaya obrolan podcast santai, natural, interaktif ala NotebookLM dalam Bahasa Indonesia.";

    const turnCountRange =
      depth === "short" ? "6 sampai 8" : depth === "deep" ? "12 sampai 16" : "8 sampai 10";

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setIsGenerating(true);

    try {
      const res = await chromeOnDeviceFetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(model ? { "x-litertlm-model": model } : {}),
        },
        body: JSON.stringify({
          model,
          mode: "chat",
          temperature: 0.72,
          maxTokens: depth === "deep" ? 1900 : 1400,
          useLocalRag: sourceKind === "doc",
          useLocalTools: false,
          useLocalMemory: false,
          messages: [
            {
              role: "user",
              content: `Buat naskah Audio Podcast 2 Host Bahasa Indonesia antara RANI dan BUDI (tepat ${turnCountRange} giliran dialog singkat, masing-masing 1-2 kalimat natural yang enak didengarkan).
${styleDesc}

ATURAN FORMAT WAJIB:
- Setiap baris HARUS diawali tepat dengan "Rani: " atau "Budi: " tanpa tanda bintang, tanpa nomor, tanpa efek suara dalam kurung.
- Jangan tulis pengantar atau penutup di luar dialog.

MATERI SUMBER:
${sourceMaterial.slice(0, 9000)}`,
            },
          ],
        }),
        signal: ctrl.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let fullText = "";

      const processLine = (line: string) => {
        const ev = parseStreamEventLine(line);
        if (!ev) return;
        if (ev.type === "text") {
          fullText += ev.delta;
          setTurns(parsePodcastScript(fullText));
        } else if (ev.type === "error") {
          throw new Error(ev.message);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          processLine(line);
        }
      }
      buf += decoder.decode();
      if (buf.trim()) {
        processLine(buf);
      }

      const parsed = parsePodcastScript(fullText);
      setTurns(parsed);
      if (parsed.length === 0) {
        setGenError("Model tidak menghasilkan dialog yang dapat diputar. Coba ulangi.");
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setGenError(err instanceof Error ? err.message : "Gagal membuat naskah podcast.");
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadScript = () => {
    if (turns.length === 0) return;
    const md = `# Podcast Audio Overview — ${threadTitle}\n\n${turns
      .map((t) => `**${t.speaker}:** ${t.text}`)
      .join("\n\n")}`;
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `podcast-${Date.now()}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadAudioWav = async () => {
    if (turns.length === 0 || isExportingWav) return;
    exportAbortRef.current?.abort();
    const ctrl = new AbortController();
    exportAbortRef.current = ctrl;
    setGenError(null);
    setIsExportingWav(true);
    try {
      const results: Array<Blob | null> = new Array(turns.length).fill(null);
      const concurrency = ttsEngine === "gemini-online" ? 2 : 1;
      let cursor = 0;
      let completed = 0;

      const worker = async () => {
        while (cursor < turns.length && !ctrl.signal.aborted) {
          const idx = cursor++;
          const { blob } = await fetchTurnAudio(turns[idx]!, ctrl.signal);
          results[idx] = blob;
          completed++;
          setExportProgressText(`Menyusun WAV (${completed}/${turns.length})...`);
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      const blobs = results.filter((b): b is Blob => Boolean(b));
      if (ctrl.signal.aborted || blobs.length !== turns.length) return;
      setExportProgressText("Menggabungkan audio...");
      const mergedBlob = await mergeWavBlobs(blobs, 280);
      if (ctrl.signal.aborted) return;
      const url = URL.createObjectURL(mergedBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `podcast-${Date.now()}.wav`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (error) {
      if (!ctrl.signal.aborted) {
        setGenError(
          error instanceof Error ? error.message : "Gagal mengekspor audio WAV podcast.",
        );
      }
    } finally {
      if (exportAbortRef.current === ctrl) {
        exportAbortRef.current = null;
      }
      setIsExportingWav(false);
      setExportProgressText(null);
    }
  };

  const handleDismiss = useCallback(() => {
    abortRef.current?.abort();
    exportAbortRef.current?.abort();
    stopAudio();
    onClose();
  }, [onClose, stopAudio]);

  const backdropDismiss = useDialogBackdropDismiss(dialogRef, handleDismiss);

  useEffect(() => {
    if (activeTurnIdx >= 0) {
      activeTurnBtnRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [activeTurnIdx]);

  return (
    <dialog
      ref={dialogRef}
      className="ws-arena-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        handleDismiss();
      }}
      onPointerDown={backdropDismiss.onPointerDown}
      onPointerUp={backdropDismiss.onPointerUp}
    >
      <div className="ws-arena-shell" style={{ maxWidth: "900px", margin: "0 auto" }}>
        <header className="ws-arena-header">
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div className="ws-assistant-avatar" aria-hidden="true">
              <RadioWaveIcon size={14} />
            </div>
            <div>
              <h2 id={titleId} style={{ fontSize: "15px", fontWeight: 680, letterSpacing: "-0.015em" }}>
                {translateUi("Podcast Audio Overview (")}{ttsEngine === "local" ? "100% Lokal" : "Gemini Online"}{translateUi(")")}</h2>
              <p style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                {translateUi("Ubah chat, PDF/dokumen, atau topik menjadi dialog audio 2 host (Rani &amp; Budi).")}</p>
            </div>
          </div>
          <button
            type="button"
            className="ws-icon-btn"
            aria-label={translateUi("Tutup Podcast Studio")}
            onClick={handleDismiss}
          >
            <CloseIcon size={16} />
          </button>
        </header>

        <div className="ws-podcast-controls">
          <div className="ws-podcast-row">
            <div className="ws-segmented" role="group" aria-label={translateUi("Sumber materi podcast")}>
              {(
                [
                  { id: "chat", label: `Chat Aktif (${messages.length})` },
                  { id: "doc", label: `Dokumen RAG (${documents.length})` },
                  { id: "custom", label: "Topik Kustom" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={sourceKind === opt.id}
                  className={`ws-segmented__btn ${sourceKind === opt.id ? "ws-segmented__btn--active" : ""}`}
                  onClick={() => setSourceKind(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              aria-label={translateUi("Gaya obrolan podcast")}
              className="ws-select"
              value={style}
              onChange={(e) => setStyle(e.target.value as typeof style)}
            >
              <option value="santai">{translateUi("Gaya: Santai &amp; Mengalir")}</option>
              <option value="debat">{translateUi("Gaya: Debat Kritis")}</option>
              <option value="eksekutif">{translateUi("Gaya: Briefing Eksekutif")}</option>
            </select>

            {isGenerating ? (
              <button
                type="button"
                className="ws-send-btn ws-send-btn--stop"
                onClick={() => abortRef.current?.abort()}
              >
                <StopIcon size={13} />
                <span>{translateUi("Batalkan")}</span>
              </button>
            ) : (
              <button
                type="button"
                className="ws-send-btn"
                onClick={() => void handleGenerateScript()}
              >
                <SparklesIcon size={13} />
                <span>{translateUi("Buat Podcast")}</span>
              </button>
            )}
          </div>

          {sourceKind === "doc" && (
            documents.length > 0 ? (
              <select
                aria-label={translateUi("Pilih dokumen RAG")}
                className="ws-select"
                style={{ maxWidth: "100%" }}
                value={selectedDocId || documents[0]!.id}
                onChange={(e) => setSelectedDocId(e.target.value)}
              >
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} {translateUi(" (")}{d.chunkCount} {translateUi(" bagian)")}</option>
                ))}
              </select>
            ) : (
              <p className="ws-empty-note">
                {translateUi("Belum ada dokumen RAG lokal. Unggah dokumen di sidebar kiri atau pilih sumber Chat / Topik Kustom.")}</p>
            )
          )}

          {sourceKind === "custom" && (
            <input
              type="text"
              className="ws-input-sm"
              aria-label={translateUi("Topik kustom podcast")}
              placeholder={translateUi("Masukkan topik atau tempel catatan singkat untuk didiskusikan Rani & Budi...")}
              value={customTopic}
              onChange={(e) => setCustomTopic(e.target.value)}
            />
          )}

          <div className="ws-podcast-row" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
            <div className="ws-segmented" role="group" aria-label={translateUi("Mode TTS podcast")}>
              <button
                type="button"
                className={`ws-segmented__btn ${ttsEngine === "local" ? "ws-segmented__btn--active" : ""}`}
                aria-pressed={ttsEngine === "local"}
                onClick={() => {
                  setTtsEngine("local");
                  setTtsNotice(null);
                  setGenError(null);
                }}
              >
                {translateUi("TTS Lokal")}</button>
              <button
                type="button"
                className={`ws-segmented__btn ${ttsEngine === "gemini-online" ? "ws-segmented__btn--active" : ""}`}
                aria-pressed={ttsEngine === "gemini-online"}
                onClick={() => {
                  setTtsEngine("gemini-online");
                  setTtsNotice(null);
                  setGenError(null);
                  try {
                    setGeminiApiKeyCount(loadGeminiTtsApiKeys().length);
                  } catch {
                    setGeminiApiKeyCount(0);
                    setTtsNotice("Penyimpanan browser tidak dapat diakses untuk membaca API key Gemini.");
                  }
                }}
              >
                {translateUi("Gemini Online")}</button>
            </div>

            {ttsEngine === "local" ? (
              <>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  <span>{translateUi("Suara Rani:")}</span>
                  <select
                    className="ws-select"
                    style={{ maxWidth: "190px" }}
                    value={voiceRani}
                    onChange={(e) => setVoiceRani(e.target.value)}
                  >
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  <span>{translateUi("Suara Budi:")}</span>
                  <select
                    className="ws-select"
                    style={{ maxWidth: "190px" }}
                    value={voiceBudi}
                    onChange={(e) => setVoiceBudi(e.target.value)}
                  >
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  <span>{translateUi("Suara Rani:")}</span>
                  <select
                    className="ws-select"
                    style={{ maxWidth: "190px" }}
                    value={geminiVoiceRani}
                    onChange={(e) => setGeminiVoiceRani(e.target.value)}
                  >
                    {GEMINI_TTS_VOICE_OPTIONS.map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {voice.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  <span>{translateUi("Suara Budi:")}</span>
                  <select
                    className="ws-select"
                    style={{ maxWidth: "190px" }}
                    value={geminiVoiceBudi}
                    onChange={(e) => setGeminiVoiceBudi(e.target.value)}
                  >
                    {GEMINI_TTS_VOICE_OPTIONS.map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {voice.label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}

            <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <span>{translateUi("Durasi:")}</span>
              <select
                aria-label={translateUi("Kedalaman episode podcast")}
                className="ws-select"
                style={{ maxWidth: "130px" }}
                value={depth}
                disabled={isGenerating}
                onChange={(e) => setDepth(e.target.value as "short" | "standard" | "deep")}
              >
                <option value="short">{translateUi("Ringkas (6–8)")}</option>
                <option value="standard">{translateUi("Standar (8–10)")}</option>
                <option value="deep">{translateUi("Mendalam (12–16)")}</option>
              </select>
            </label>

            <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <span>{translateUi("Kecepatan:")}</span>
              <select
                className="ws-select"
                style={{ maxWidth: "88px" }}
                value={playbackSpeed}
                onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
              >
                <option value={0.9}>{translateUi("0.9x")}</option>
                <option value={1.05}>{translateUi("1.05x")}</option>
                <option value={1.2}>{translateUi("1.2x")}</option>
                <option value={1.35}>{translateUi("1.35x")}</option>
              </select>
            </label>
          </div>
          {ttsEngine === "gemini-online" && (
            <div className="ws-field__row" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
              <span>
                {geminiApiKeyCount > 0
                  ? `${geminiApiKeyCount} API key tersimpan untuk rotasi; kegagalan Gemini akan mencoba TTS lokal.`
                  : "Belum ada API key Gemini TTS."}
              </span>
              {geminiApiKeyCount === 0 && (
                <button type="button" className="ws-btn-outline" onClick={onOpenSettings}>
                  {translateUi("Atur API key")}</button>
              )}
            </div>
          )}
        </div>

        <div className="ws-podcast-stage">
          {genError && <div className="ws-alert" role="alert">{genError}</div>}
          {ttsNotice && <div className="ws-alert ws-alert--info" role="status">{ttsNotice}</div>}

          {turns.length === 0 && isGenerating ? (
            <div className="ws-genui-loading" role="status" style={{ justifyContent: "center", padding: "48px 20px" }}>
              <span className="ws-pulse-dot" />
              <span>{translateUi("Menyusun naskah dialog 2 host (Rani &amp; Budi)...")}</span>
            </div>
          ) : turns.length === 0 ? (
            <div style={{ textAlign: "center", padding: "48px 20px", color: "var(--text-secondary)" }}>
              <RadioWaveIcon size={32} style={{ color: "var(--accent)", marginBottom: "10px" }} />
              <p style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>
                {translateUi("Siap Membuat Podcast Audio 2 Host")}</p>
              <p style={{ fontSize: "12.5px", marginTop: "6px" }}>
                {translateUi("Klik ")}<strong>{translateUi("Buat Podcast")}</strong> {translateUi(" agar LiteRT-LM menyusun dialog Rani &amp; Budi, lalu dengarkan dengan ")}{ttsEngine === "local" ? "Neural TTS lokal" : "Gemini TTS Online"}{translateUi(".")}</p>
            </div>
          ) : (
            <div className="ws-podcast-transcript">
              {turns.map((turn, idx) => {
                const isActive = idx === activeTurnIdx;
                return (
                  <button
                    key={turn.id}
                    ref={isActive ? activeTurnBtnRef : undefined}
                    type="button"
                    aria-current={isActive ? "true" : undefined}
                    className={`ws-podcast-line ${isActive ? "ws-podcast-line--active" : ""}`}
                    onClick={() => void playFromIndex(idx, turns)}
                  >
                    <span
                      className={`ws-podcast-avatar ${
                        turn.speaker === "Rani" ? "ws-podcast-avatar--a" : "ws-podcast-avatar--b"
                      }`}
                    >
                      {turn.speaker[0]}
                    </span>
                    <div style={{ flex: 1, textAlign: "left" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "2px" }}>
                        <strong style={{ fontSize: "12.5px" }}>{turn.speaker}</strong>
                        {isActive && (
                          <span className="ws-badge ws-badge--accent">
                            <VolumeIcon size={11} />
                            <span>{synthesizingIdx === idx ? "Mensintesis suara..." : "Sedang berbicara"}</span>
                          </span>
                        )}
                      </div>
                      <p style={{ fontSize: "13.5px", lineHeight: 1.55, color: "var(--text-primary)" }}>
                        {turn.text}
                      </p>
                    </div>
                  </button>
                );
              })}
              <div
                style={{
                  display: "flex",
                  gap: "6px",
                  marginTop: "10px",
                  paddingTop: "10px",
                  borderTop: "1px solid var(--border-subtle)",
                }}
              >
                <input
                  type="text"
                  className="ws-input-sm"
                  style={{ flex: 1 }}
                  aria-label={translateUi("Tanya host podcast")}
                  placeholder={translateUi("Interupsi & tanya Rani dan Budi (mis. 'Apa contoh nyatanya?')...")}
                  value={interjectInput}
                  disabled={isInterjecting || isGenerating}
                  onChange={(e) => setInterjectInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && interjectInput.trim() && !isInterjecting) {
                      e.preventDefault();
                      const q = interjectInput.trim();
                      setInterjectInput("");
                      setIsInterjecting(true);
                      void (async () => {
                        try {
                          const contextTail = turns.slice(-4).map((t) => `${t.speaker}: ${t.text}`).join("\n");
                          const res = await chromeOnDeviceFetch("/api/chat", {
                            method: "POST",
                            headers: { "Content-Type": "application/json", ...(model ? { "x-litertlm-model": model } : {}) },
                            body: JSON.stringify({
                              model,
                              mode: "chat",
                              temperature: 0.7,
                              maxTokens: 400,
                              useLocalRag: sourceKind === "doc",
                              useLocalTools: false,
                              useLocalMemory: false,
                              messages: [
                                {
                                  role: "user",
                                  content: `Lanjutan podcast:\n${contextTail}\n\nPendengar bertanya: "${q}"\n\nBuat tepat 2 baris balasan ("Rani: ..." lalu "Budi: ...") yang menjawab pertanyaan pendengar secara natural:`,
                                },
                              ],
                            }),
                          });
                          if (!res.ok || !res.body) return;
                          const reader = res.body.getReader();
                          const dec = new TextDecoder();
                          let buf = "";
                          let reply = "";
                          while (true) {
                            const { done, value } = await reader.read();
                            if (done) break;
                            buf += dec.decode(value, { stream: true });
                            const lines = buf.split("\n");
                            buf = lines.pop() ?? "";
                            for (const ln of lines) {
                              const ev = parseStreamEventLine(ln);
                              if (ev?.type === "text") reply += ev.delta;
                            }
                          }
                          const extra = parsePodcastScript(reply).map((t, idx) => ({
                            ...t,
                            id: `turn-q-${Date.now()}-${idx}`,
                          }));
                          if (extra.length > 0) {
                            setTurns((prev) => [...prev, ...extra]);
                          }
                        } finally {
                          setIsInterjecting(false);
                        }
                      })();
                    }
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {turns.length > 0 && (isPlaying || activeTurnIdx >= 0) && (
          <div
            role="progressbar"
            aria-label={translateUi("Progres pemutaran podcast")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(Math.min(100, ((Math.max(0, activeTurnIdx) + turnProgress) / Math.max(1, turns.length)) * 100))}
            style={{
              height: "3px",
              width: "100%",
              background: "var(--bg-surface-2)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${Math.min(100, ((Math.max(0, activeTurnIdx) + turnProgress) / Math.max(1, turns.length)) * 100)}%`,
                background: "var(--accent)",
                transition: "width 180ms linear",
              }}
            />
          </div>
        )}

        <footer className="ws-arena-col__foot" style={{ padding: "12px 18px", flexWrap: "wrap", gap: "10px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {isPlaying ? (
              <>
                <button type="button" className="ws-btn-outline" onClick={togglePause}>
                  {isPaused ? <PlayIcon size={13} /> : <PauseIcon size={13} />}
                  <span>{isPaused ? "Lanjutkan" : "Jeda"}</span>
                </button>
                <button type="button" className="ws-send-btn ws-send-btn--stop" onClick={stopAudio}>
                  <StopIcon size={13} />
                  <span>{translateUi("Hentikan")}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="ws-send-btn"
                disabled={turns.length === 0 || isGenerating}
                onClick={() => void playFromIndex(activeTurnIdx >= 0 ? activeTurnIdx : 0, turns)}
              >
                <PlayIcon size={13} />
                <span>{translateUi("Putar Podcast (")}{turns.length} {translateUi(" segmen)")}</span>
              </button>
            )}
            {activeTurnIdx >= 0 && (
              <span className="ws-badge">
                {translateUi("Segmen ")}{activeTurnIdx + 1} {translateUi(" / ")}{turns.length}
              </span>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="ws-btn-outline"
              disabled={turns.length === 0 || isGenerating || isExportingWav}
              onClick={() => void handleDownloadAudioWav()}
            >
              <DownloadIcon size={13} />
              <span>{exportProgressText || "Unduh Audio (.wav)"}</span>
            </button>

            <button
              type="button"
              className="ws-btn-outline"
              disabled={turns.length === 0}
              onClick={handleDownloadScript}
            >
              <DownloadIcon size={13} />
              <span>{translateUi("Unduh Naskah (.md)")}</span>
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  );
}
