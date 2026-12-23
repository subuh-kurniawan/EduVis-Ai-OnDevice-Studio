"use client";
import { chromeOnDeviceFetch } from "@/lib/chrome-ondevice-client";
import { translateUi } from "@/lib/localization";

import { useDialogBackdropDismiss } from "@/lib/dialog-dismiss";
import { optimizeCanvasToAttachment } from "@/lib/document-processor";
import { createBrowserUUID } from "@/lib/browser-session-client";
import { GEMINI_TTS_VOICE_OPTIONS } from "@/lib/gemini-tts-config";
import {
  GEMINI_TTS_KEYS_UPDATED_EVENT,
  loadGeminiTtsApiKeys,
} from "@/lib/gemini-tts-settings";
import {
  getMediaCaptureErrorMessage,
  getSecureLanHint,
  startOfflineMicRecording,
  type OfflineMicSession,
} from "@/lib/local-audio";
import { parseStreamEventLine } from "@/lib/stream-event";
import {
  buildTtsRequestPayload,
  loadTtsPreferences,
  saveTtsPreferences,
  TTS_PREFS_UPDATED_EVENT,
} from "@/lib/tts-preferences";
import type { AttachmentItem, StoredMessage, ThreadSettings } from "@/lib/types";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  CameraIcon,
  ChatIcon,
  CloseIcon,
  MicIcon,
  MicOffIcon,
  PlayIcon,
  ScreenShareIcon,
  SendIcon,
  SlidersIcon,
  SparklesIcon,
  VolumeIcon,
  VolumeOffIcon,
} from "./icons";

interface VoiceOption {
  id: string;
  name: string;
  engine: "gemma4-neural" | "macos-say" | "browser";
  lang: string;
  desc?: string;
}

interface VoiceCatalogResponse {
  localVoiceOnline: boolean;
  macosSayAvailable: boolean;
  canLaunchNeural: boolean;
  setupRequired: boolean;
  asrAvailable: boolean;
  asrError: string | null;
  baseURL: string;
  defaultVoiceId: string;
  voices: VoiceOption[];
}

interface TtsSetupResponse {
  state: "idle" | "running" | "completed" | "failed";
  message: string;
}

const CITRA_VOICE: VoiceOption = {
  id: "gemma4:citra",
  name: "Citra — Perempuan Ceria & Ekspresif (ID)",
  engine: "gemma4-neural",
  lang: "id-ID",
};

type LivePhase = "idle" | "listening" | "thinking" | "speaking";

interface LiveTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  hasFrame?: boolean;
}

interface SpeechQueueItem {
  text: string;
  voiceId: string;
  audioPromise?: Promise<Blob | Error>;
}

function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " kode telah ditampilkan. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\$\$[\s\S]*?\$\$/g, " rumus matematika. ")
    .replace(/\$[^$]+\$/g, "")
    .replace(/[#*_~>]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

interface GeminiLiveModalProps {
  open: boolean;
  onClose: () => void;
  threadId: string | null;
  threadMessages?: StoredMessage[];
  settings: ThreadSettings;
  onPersistExchange: (userText: string, assistantText: string, attachments?: AttachmentItem[]) => Promise<void>;
}

export function GeminiLiveModal({
  open,
  onClose,
  threadId,
  threadMessages = [],
  settings,
  onPersistExchange,
}: GeminiLiveModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const liveAvatarPortraitRef = useRef<HTMLSpanElement>(null);
  const titleId = useId();

  const [phase, setPhase] = useState<LivePhase>("idle");
  const [interimText, setInterimText] = useState("");
  const [liveReply, setLiveReply] = useState("");
  const [turns, setTurns] = useState<LiveTurn[]>([]);
  const [muted, setMuted] = useState(false);
  const [handsFree, setHandsFree] = useState(true);
  const [speechRate, setSpeechRate] = useState(0.9);
  const [videoMode, setVideoMode] = useState<"off" | "camera" | "screen">("off");
  const [statusNote, setStatusNote] = useState(
    "Mikrofon belum aktif. Tekan tombol mic untuk mulai; Auto-Dengar akan melanjutkan setelah jawaban.",
  );
  const [manualInput, setManualInput] = useState("");
  const [localVoiceOnline, setLocalVoiceOnline] = useState(false);
  const [canLaunchNeural, setCanLaunchNeural] = useState(false);
  const [ttsSetupRequired, setTtsSetupRequired] = useState(false);
  const [asrAvailable, setAsrAvailable] = useState(false);
  const [asrError, setAsrError] = useState<string | null>(null);
  const [asrStatus, setAsrStatus] = useState<"checking" | "available" | "unavailable">("checking");
  const [isLaunchingNeural, setIsLaunchingNeural] = useState(false);
  const [selectedVoiceId, setSelectedVoiceId] = useState("gemma4:citra");
  const [availableVoices, setAvailableVoices] = useState<VoiceOption[]>([CITRA_VOICE]);
  const [geminiKeyCount, setGeminiKeyCount] = useState(0);
  const [voiceStyle, setVoiceStyle] = useState("natural");
  const [showMobileTranscript, setShowMobileTranscript] = useState(false);
  const [showMobileSettings, setShowMobileSettings] = useState(false);

  const backdropDismiss = useDialogBackdropDismiss(dialogRef, onClose);
  const prevThreadIdRef = useRef<string | null>(threadId);

  const offlineMicRef = useRef<OfflineMicSession | null>(null);
  const offlineLevelRef = useRef(0);
  const micRequestIdRef = useRef(0);
  const lastFrameLumaRef = useRef<Uint8Array | null>(null);
  const videoModeRef = useRef(videoMode);
  const finishOfflineMicTurnRef = useRef<(statusMessage?: string) => Promise<void>>(async () => {});
  const videoStreamRef = useRef<MediaStream | null>(null);
  const sharedAudioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const speechQueueRef = useRef<SpeechQueueItem[]>([]);
  const speechRequestControllersRef = useRef(new Set<AbortController>());
  const speechRunRef = useRef(0);
  const speechTurnPendingRef = useRef(false);
  const isSpeakingQueueRef = useRef(false);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const currentAudioUrlRef = useRef<string | null>(null);
  const phaseRef = useRef<LivePhase>("idle");
  const handsFreeRef = useRef(handsFree);
  const mutedRef = useRef(muted);
  const manualStopRef = useRef(false);
  const speechRateRef = useRef(speechRate);
  const selectedVoiceRef = useRef(selectedVoiceId);
  const voiceStyleRef = useRef(voiceStyle);
  const turnsRef = useRef<LiveTurn[]>([]);
  const threadMessagesRef = useRef<StoredMessage[]>(threadMessages);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  useEffect(() => {
    handsFreeRef.current = handsFree;
  }, [handsFree]);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    speechRateRef.current = speechRate;
  }, [speechRate]);
  useEffect(() => {
    selectedVoiceRef.current = selectedVoiceId;
  }, [selectedVoiceId]);
  useEffect(() => {
    voiceStyleRef.current = voiceStyle;
  }, [voiceStyle]);
  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);
  useEffect(() => {
    threadMessagesRef.current = threadMessages;
  }, [threadMessages]);
  useEffect(() => {
    videoModeRef.current = videoMode;
    if (videoMode === "off") {
      lastFrameLumaRef.current = null;
    }
  }, [videoMode]);

  const stopVideoStream = useCallback(() => {
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach((t) => t.stop());
      videoStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setVideoMode("off");
  }, []);

  const primeAudioPlayback = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      if (!sharedAudioRef.current) {
        const audio = new Audio();
        audio.setAttribute("playsinline", "");
        sharedAudioRef.current = audio;
      }
      if (!isSpeakingQueueRef.current && sharedAudioRef.current.paused) {
        sharedAudioRef.current.src =
          "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
        const p = sharedAudioRef.current.play();
        if (p) {
          void p.then(() => {
            if (!isSpeakingQueueRef.current) sharedAudioRef.current?.pause();
          }).catch(() => {});
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const stopSpeech = useCallback(() => {
    speechRunRef.current += 1;
    speechQueueRef.current = [];
    isSpeakingQueueRef.current = false;
    for (const controller of speechRequestControllersRef.current) {
      controller.abort();
    }
    speechRequestControllersRef.current.clear();
    if (currentAudioRef.current) {
      currentAudioRef.current.onended = null;
      currentAudioRef.current.onerror = null;
      currentAudioRef.current.pause();
      currentAudioRef.current = null;
    }
    if (currentAudioUrlRef.current) {
      URL.revokeObjectURL(currentAudioUrlRef.current);
      currentAudioUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const stopListening = useCallback(() => {
    micRequestIdRef.current += 1;
    if (offlineMicRef.current) {
      offlineMicRef.current.cancel();
      offlineMicRef.current = null;
    }
    offlineLevelRef.current = 0;
  }, []);

  const stopAll = useCallback(() => {
    manualStopRef.current = true;
    abortRef.current?.abort();
    abortRef.current = null;
    speechTurnPendingRef.current = false;
    stopListening();
    stopSpeech();
    stopVideoStream();
    setPhase("idle");
    setInterimText("");
  }, [stopListening, stopSpeech, stopVideoStream]);

  /**
   * Menjadwalkan ulang aktivasi mikrofon pada mode Hands-Free setelah jeda singkat
   * dengan guard state agar tidak bertabrakan dengan playback TTS atau penutupan manual.
   */
  const scheduleHandsFreeListen = useCallback((delayMs = 320) => {
    if (!handsFreeRef.current || manualStopRef.current || !dialogRef.current?.open) return;
    setTimeout(() => {
      if (
        handsFreeRef.current &&
        !manualStopRef.current &&
        dialogRef.current?.open &&
        phaseRef.current === "idle" &&
        !isSpeakingQueueRef.current &&
        !speechTurnPendingRef.current
      ) {
        startListeningRef.current();
      }
    }, delayMs);
  }, []);

  // Keep the avatar subtly responsive to microphone and speech activity.
  useEffect(() => {
    if (!open) return;
    if (phase === "idle") {
      liveAvatarPortraitRef.current?.style.setProperty("--live-avatar-scale", "1");
      return;
    }
    let rafId = 0;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const updateAvatar = (time: number) => {
      let level = 0;
      if (phaseRef.current === "listening" && offlineLevelRef.current > 0) {
        level = Math.min(1, offlineLevelRef.current * 4.5);
      } else if (phaseRef.current === "speaking") {
        level = 0.2 + Math.abs(Math.sin(time * 0.004)) * 0.16;
      } else if (phaseRef.current === "thinking") {
        level = 0.12 + Math.abs(Math.sin(time * 0.002)) * 0.08;
      }

      liveAvatarPortraitRef.current?.style.setProperty(
        "--live-avatar-scale",
        (1 + Math.min(level, 1) * 0.07).toFixed(3),
      );

      if (!reducedMotion) {
        rafId = requestAnimationFrame(updateAvatar);
      }
    };

    rafId = requestAnimationFrame(updateAvatar);
    return () => cancelAnimationFrame(rafId);
  }, [open, phase]);

  useEffect(() => {
    if (prevThreadIdRef.current !== threadId) {
      prevThreadIdRef.current = threadId;
      const timer = window.setTimeout(() => {
        setTurns([]);
        setLiveReply("");
        setInterimText("");
        setShowMobileTranscript(false);
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [threadId]);

  const refreshVoiceCatalog = useCallback(async () => {
    const prefs = loadTtsPreferences();
    setGeminiKeyCount(loadGeminiTtsApiKeys().length);
    if (prefs.voiceId) setSelectedVoiceId(prefs.voiceId);
    if (prefs.style) setVoiceStyle(prefs.style);
    if (prefs.speed) setSpeechRate(prefs.speed);
    try {
      const res = await fetch("/api/voice", { cache: "no-store" });
      if (!res.ok) {
        setAsrAvailable(false);
        setAsrError(null);
        setAsrStatus("unavailable");
        setLocalVoiceOnline(false);
        setStatusNote("Status layanan suara tidak dapat dimuat. Gunakan input teks sampai layanan lokal tersedia.");
        return;
      }
      const data = (await res.json()) as VoiceCatalogResponse;
      setLocalVoiceOnline(Boolean(data.localVoiceOnline));
      setCanLaunchNeural(Boolean(data.canLaunchNeural));
      setTtsSetupRequired(Boolean(data.setupRequired));
      setAsrAvailable(Boolean(data.asrAvailable));
      setAsrError(data.asrError ?? null);
      setAsrStatus(data.asrAvailable ? "available" : "unavailable");
      if (data.voices && data.voices.length > 0) {
        setAvailableVoices(data.voices);
      }
      setSelectedVoiceId((cur) => {
        if (prefs.voiceId) return prefs.voiceId;
        if (cur && data.voices?.some((v) => v.id === cur)) return cur;
        return data.defaultVoiceId || data.voices?.[0]?.id || CITRA_VOICE.id;
      });
      if (data.setupRequired && !data.localVoiceOnline) {
        setStatusNote(
          "Neural TTS belum dipasang. Aktivasi pertama akan meminta persetujuan untuk mengunduh dan memasang komponennya.",
        );
      } else if (data.asrError) {
        setStatusNote(data.asrError);
      }
    } catch (error) {
      setLocalVoiceOnline(false);
      setAsrAvailable(false);
      setAsrError(null);
      setAsrStatus("unavailable");
      setStatusNote(
        error instanceof Error
          ? `Gagal memeriksa layanan suara lokal: ${error.message}`
          : "Gagal memeriksa layanan suara lokal. Gunakan input teks sampai layanan tersedia.",
      );
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const syncPrefs = () => {
      const prefs = loadTtsPreferences();
      if (prefs.voiceId) setSelectedVoiceId(prefs.voiceId);
      if (prefs.style) setVoiceStyle(prefs.style);
      setSpeechRate(prefs.speed);
      setGeminiKeyCount(loadGeminiTtsApiKeys().length);
    };
    window.addEventListener(TTS_PREFS_UPDATED_EVENT, syncPrefs);
    window.addEventListener(GEMINI_TTS_KEYS_UPDATED_EVENT, syncPrefs);
    return () => {
      window.removeEventListener(TTS_PREFS_UPDATED_EVENT, syncPrefs);
      window.removeEventListener(GEMINI_TTS_KEYS_UPDATED_EVENT, syncPrefs);
    };
  }, [open]);

  const handleLaunchNeuralTts = async () => {
    setIsLaunchingNeural(true);
    try {
      if (ttsSetupRequired) {
        const consent = window.confirm(
          "Setup Neural TTS akan mengunduh sekitar 366 MB aset model terverifikasi dan memasang dependensi Python yang membutuhkan beberapa GB ruang disk. " +
            "Model VITS Wikidepia berlisensi non-komersial; source TTS-Indonesia-Gratis berlisensi GPL-3.0; model Piper berlisensi MIT. " +
            "Preset Mengetik tidak disertakan. Setup memerlukan koneksi internet. Lanjutkan?",
        );
        if (!consent) {
          setStatusNote("Setup Neural TTS dibatalkan. Fitur AI lainnya tetap dapat digunakan.");
          return;
        }

        setStatusNote("Memulai setup Neural TTS dan mengunduh aset terverifikasi...");
        const setupResponse = await fetch("/api/voice?action=setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ consent: true }),
        });
        const setupData = (await setupResponse.json()) as {
          status?: TtsSetupResponse;
          error?: { message?: string };
        };
        if (!setupResponse.ok || !setupData.status) {
          throw new Error(setupData.error?.message || "Gagal memulai setup Neural TTS.");
        }

        let setupStatus = setupData.status;
        const setupDeadline = Date.now() + 45 * 60 * 1000;
        while (setupStatus.state === "running" && Date.now() < setupDeadline) {
          setStatusNote(`Menyiapkan Neural TTS: ${setupStatus.message}`);
          await new Promise((resolve) => window.setTimeout(resolve, 1500));
          const statusResponse = await fetch("/api/voice?action=setup-status", {
            cache: "no-store",
          });
          if (!statusResponse.ok) {
            throw new Error("Status setup Neural TTS tidak dapat diperiksa.");
          }
          setupStatus = (await statusResponse.json()) as TtsSetupResponse;
        }
        if (setupStatus.state === "failed") {
          throw new Error(setupStatus.message);
        }
        if (setupStatus.state !== "completed") {
          throw new Error("Setup masih berjalan. Tekan tombol aktivasi lagi untuk memeriksa progres.");
        }
        setTtsSetupRequired(false);
      }

      setStatusNote("Menyalakan Neural TTS lokal dan memuat model VITS...");
      const res = await fetch("/api/voice?action=start", { method: "POST" });
      const data = (await res.json()) as { ok?: boolean; starting?: boolean; error?: { message?: string } };
      if (!res.ok) {
        setStatusNote(data.error?.message || "Gagal menyalakan Neural TTS lokal.");
      } else {
        await refreshVoiceCatalog();
        setStatusNote(
          data.starting
            ? "Neural TTS sedang memuat model di latar belakang. Coba segarkan dalam beberapa detik."
            : "✓ Engine VITS lokal aktif! Profil Citra, Ardi, Wibowo, dan suara lain tersedia.",
        );
      }
    } catch (error) {
      setStatusNote(
        error instanceof Error
          ? error.message
          : "Gagal menghubungi endpoint launcher Neural TTS.",
      );
    } finally {
      setIsLaunchingNeural(false);
    }
  };

  // Sync dialog open/close and load local TTS voice catalog
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      void refreshVoiceCatalog();
    } else if (!open && dialog.open) {
      stopAll();
      dialog.close();
    }
  }, [open, stopAll, refreshVoiceCatalog]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = "";
      stopAll();
      onClose();
    };
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, [onClose, stopAll]);

  // Keep mobile/tablet screen awake (Android & iOS) while Live mode is open
  useEffect(() => {
    if (!open || typeof navigator === "undefined" || !("wakeLock" in navigator)) {
      return;
    }

    let cancelled = false;
    let sentinel: WakeLockSentinel | null = null;

    const requestWakeLock = async () => {
      if (cancelled || document.visibilityState !== "visible") return;
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (cancelled) {
          await lock.release().catch(() => {});
          return;
        }
        sentinel = lock;
        lock.addEventListener("release", () => {
          if (sentinel === lock) sentinel = null;
        });
      } catch {
        // Ignore if blocked by battery saver or browser policy
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && !sentinel) {
        void requestWakeLock();
      }
    };

    void requestWakeLock();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (sentinel) {
        const toRelease = sentinel;
        sentinel = null;
        void toRelease.release().catch(() => {});
      }
    };
  }, [open]);

  const startListeningRef = useRef<() => void>(() => {});

  const requestSpeechAudio = useCallback((item: SpeechQueueItem) => {
    const controller = new AbortController();
    speechRequestControllersRef.current.add(controller);
    item.audioPromise = (async () => {
      try {
        const payload = buildTtsRequestPayload({
          text: item.text,
          voiceId: item.voiceId,
          style: voiceStyleRef.current,
          speed: speechRateRef.current,
        });
        const res = await fetch("/api/voice?action=tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => null)) as
            | { error?: { message?: string } }
            | null;
          throw new Error(payload?.error?.message || `Local TTS gagal (HTTP ${res.status}).`);
        }
        if (res.headers.get("X-TTS-Fallback") === "gemini-online") {
          setStatusNote("Gemini TTS gagal; menggunakan fallback suara lokal.");
        }
        return await res.blob();
      } catch (error) {
        return error instanceof Error ? error : new Error("Local TTS gagal.");
      } finally {
        speechRequestControllersRef.current.delete(controller);
      }
    })();
    return item.audioPromise;
  }, []);

  const drainSpeechQueue = useCallback(function processQueue() {
    if (isSpeakingQueueRef.current || mutedRef.current) return;
    const item = speechQueueRef.current.shift();
    if (!item) {
      if (speechTurnPendingRef.current) {
        if (phaseRef.current === "speaking") {
          setPhase("thinking");
          setStatusNote("Menyiapkan kalimat berikutnya...");
        }
      } else if (phaseRef.current === "speaking" || phaseRef.current === "thinking") {
        setPhase("idle");
        setStatusNote(
          handsFreeRef.current
            ? "Siap mendengarkan lagi..."
            : "Ketuk mikrofon untuk melanjutkan.",
        );
        if (handsFreeRef.current && dialogRef.current?.open) {
          setTimeout(() => {
            if (phaseRef.current === "idle" && dialogRef.current?.open) {
              startListeningRef.current();
            }
          }, 550);
        }
      }
      return;
    }

    isSpeakingQueueRef.current = true;
    setPhase("speaking");
    setStatusNote("LiteRT-LM sedang berbicara... (ketuk orb untuk memotong)");

    // Pre-warm only the next queued sentence to cap concurrent TTS requests at 2
    const nextItem = speechQueueRef.current[0];
    if (
      nextItem &&
      !nextItem.audioPromise &&
      !nextItem.voiceId.startsWith("browser:") &&
      speechRequestControllersRef.current.size < 2
    ) {
      requestSpeechAudio(nextItem);
    }

    let sentenceFinished = false;
    const runId = speechRunRef.current;
    const finishSentence = () => {
      if (sentenceFinished || runId !== speechRunRef.current) return;
      sentenceFinished = true;
      isSpeakingQueueRef.current = false;
      processQueue();
    };

    // 1. Server-side offline TTS engine or macOS offline `say` WAV
    if (!item.voiceId.startsWith("browser:")) {
      void (async () => {
        let audioUrl: string | null = null;
        try {
          const result = await (item.audioPromise ?? requestSpeechAudio(item));
          if (runId !== speechRunRef.current) return;
          if (result instanceof Error) throw result;

          audioUrl = URL.createObjectURL(result);
          const audio = sharedAudioRef.current ?? new Audio();
          audio.setAttribute("playsinline", "");
          sharedAudioRef.current = audio;
          audio.src = audioUrl;
          currentAudioRef.current = audio;
          currentAudioUrlRef.current = audioUrl;
          const clearAudio = () => {
            audio.onended = null;
            audio.onerror = null;
            audio.pause();
            audio.removeAttribute("src");
            audio.load();
            if (audioUrl) URL.revokeObjectURL(audioUrl);
            if (currentAudioUrlRef.current === audioUrl) {
              currentAudioUrlRef.current = null;
              currentAudioRef.current = null;
            }
          };
          audio.onended = () => {
            clearAudio();
            finishSentence();
          };
          audio.onerror = () => {
            clearAudio();
            if (runId === speechRunRef.current && item.voiceId.startsWith("gemma4:")) {
              setStatusNote("Audio Neural TTS gagal diputar.");
            }
            finishSentence();
          };
          await audio.play();
          if (runId !== speechRunRef.current) {
            audio.pause();
            clearAudio();
          }
          return;
        } catch (error) {
          if (runId !== speechRunRef.current) return;
          if (audioUrl) {
            URL.revokeObjectURL(audioUrl);
            if (currentAudioUrlRef.current === audioUrl) {
              currentAudioUrlRef.current = null;
              currentAudioRef.current = null;
            }
          }
          if (error instanceof DOMException && error.name === "NotAllowedError") {
            setStatusNote("Browser memblokir autoplay suara. Ketuk tombol Tes atau mikrofon untuk mengizinkan audio.");
            finishSentence();
            return;
          }
          if (item.voiceId.startsWith("gemma4:")) {
            setStatusNote(error instanceof Error ? error.message : "Neural TTS lokal gagal.");
            finishSentence();
            return;
          }
        }
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
          const u = new SpeechSynthesisUtterance(item.text);
          u.lang = "id-ID";
          u.rate = speechRateRef.current;
          const bVoices = window.speechSynthesis.getVoices();
          const idVoice = bVoices.find((v) => v.lang.toLowerCase().startsWith("id"));
          if (idVoice) u.voice = idVoice;
          u.onend = finishSentence;
          u.onerror = finishSentence;
          window.speechSynthesis.speak(u);
        } else {
          finishSentence();
        }
      })();
      return;
    }

    // 2. Native Web SpeechSynthesis fallback
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const u = new SpeechSynthesisUtterance(item.text);
      u.lang = "id-ID";
      u.rate = speechRateRef.current;
      const voices = window.speechSynthesis.getVoices();
      const idVoice = voices.find((v) => v.lang.toLowerCase().startsWith("id"));
      if (idVoice) u.voice = idVoice;
      u.onend = finishSentence;
      u.onerror = finishSentence;
      window.speechSynthesis.speak(u);
    } else {
      finishSentence();
    }
  }, [requestSpeechAudio]);

  const enqueueSpeech = useCallback(
    (sentence: string) => {
      const clean = cleanTextForSpeech(sentence);
      if (!clean || mutedRef.current) return;
      const item = { text: clean, voiceId: selectedVoiceRef.current };
      if (!item.voiceId.startsWith("browser:") && speechRequestControllersRef.current.size < 2) {
        requestSpeechAudio(item);
      }
      speechQueueRef.current.push(item);
      drainSpeechQueue();
    },
    [drainSpeechQueue, requestSpeechAudio],
  );

  const captureActiveVideoFrame = useCallback(
    async (force = false): Promise<AttachmentItem | null> => {
      const video = videoRef.current;
      if (!video || !videoStreamRef.current || video.videoWidth === 0 || video.videoHeight === 0) {
        return null;
      }

      // Compute 32x32 grayscale frame signature to skip unchanged static frames
      const sigCanvas = document.createElement("canvas");
      sigCanvas.width = 32;
      sigCanvas.height = 32;
      const sigCtx = sigCanvas.getContext("2d");
      if (sigCtx) {
        sigCtx.drawImage(video, 0, 0, 32, 32);
        const pixels = sigCtx.getImageData(0, 0, 32, 32).data;
        const luma = new Uint8Array(32 * 32);
        let diffSum = 0;
        const prev = lastFrameLumaRef.current;
        for (let i = 0; i < luma.length; i++) {
          const p = i * 4;
          const y = Math.round((pixels[p]! * 3 + pixels[p + 1]! * 6 + pixels[p + 2]!) / 10);
          luma[i] = y;
          if (prev) diffSum += Math.abs(y - prev[i]!);
        }
        const mad = prev ? diffSum / luma.length : 255;
        if (!force && prev && mad < 5) {
          return null;
        }
        lastFrameLumaRef.current = luma;
      }

      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const isScreen = videoModeRef.current === "screen";
      return optimizeCanvasToAttachment(canvas, `live-frame-${Date.now()}.jpg`, {
        maxDimension: isScreen ? 1440 : 960,
        preset: isScreen ? "document-ocr" : "standard",
      });
    },
    [],
  );

  const sendLiveTurn = useCallback(
    async (spokenText: string) => {
      const prompt = spokenText.trim();
      if (!prompt) return;

      stopListening();
      stopSpeech();
      abortRef.current?.abort();
      setInterimText("");
      setLiveReply("");
      setPhase("thinking");
      setStatusNote("Memproses di LiteRT-LM lokal...");

      const forceFrame =
        /(lihat|gambar|layar|foto|kamera|baca|kode|error|tulisan|screen|what|see|read)/i.test(prompt);
      const frameAttachment = await captureActiveVideoFrame(forceFrame);
      const attachments = frameAttachment ? [frameAttachment] : [];

      const userTurn: LiveTurn = {
        id: createBrowserUUID(),
        role: "user",
        text: prompt,
        hasFrame: Boolean(frameAttachment),
      };
      const nextHistory = [...turnsRef.current, userTurn];
      setTurns(nextHistory);

      // Carry over recent turns from the active chat thread (before this Live session)
      // so switching between Text Chat and Live Voice keeps seamless session context.
      const priorLiveCount = turnsRef.current.length;
      const persistedThreadSlice =
        priorLiveCount > 0
          ? threadMessagesRef.current.slice(0, Math.max(0, threadMessagesRef.current.length - priorLiveCount))
          : threadMessagesRef.current;
      const threadPrefix = persistedThreadSlice
        .filter((m) => m.content.trim().length > 0)
        .slice(-6)
        .map((m) => ({
          role: m.role,
          content: m.content.slice(0, 1200),
          attachments: [] as AttachmentItem[],
        }));

      const liveSlice = nextHistory.slice(-10).map((t, idx, arr) => ({
        role: t.role,
        content: t.text,
        attachments: idx === arr.length - 1 ? attachments : [],
      }));

      const outbound = [...threadPrefix, ...liveSlice];

      const controller = new AbortController();
      abortRef.current = controller;
      speechTurnPendingRef.current = true;

      let fullReply = "";
      let sentenceBuf = "";

      try {
        const res = await chromeOnDeviceFetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            threadId,
            messages: outbound,
            model: settings.model,
            mode: "chat",
            systemPrompt:
              "Anda sedang dalam mode percakapan suara langsung (Gemini Live) bersama pengguna. Jawab dalam bahasa Indonesia secara alami, hangat, singkat (2-4 kalimat), dan mudah diucapkan. Hindari istilah bahasa Inggris, singkatan, angka digit, dan Markdown yang tidak diperlukan; gunakan padanan Bahasa Indonesia dan tulis angka dengan kata-kata. Pertahankan nama produk atau istilah asing hanya jika penting.",
            temperature: settings.temperature,
            maxTokens: Math.min(768, settings.maxTokens),
            topP: settings.topP,
            useLocalRag: settings.useLocalRag,
            useLocalTools: false,
          }),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          throw new Error(`LiteRT-LM tidak merespons (HTTP ${res.status}).`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let lineBuf = "";

        const processLine = (line: string) => {
          const ev = parseStreamEventLine(line);
          if (!ev) return;
          if (ev.type === "queue") {
            setStatusNote(
              ev.position > 0
                ? `Menunggu giliran server AI (antrean #${ev.position})...`
                : "Memproses di LiteRT-LM lokal...",
            );
          } else if (ev.type === "text") {
            fullReply += ev.delta;
            sentenceBuf += ev.delta;
            setLiveReply(fullReply);

            // Flush sentence-by-sentence with abbreviation & code-fence awareness
            const openFences = (sentenceBuf.match(/```/g) ?? []).length;
            if (openFences % 2 === 0) {
              const boundary = sentenceBuf.match(
                /^([\s\S]*?(?<!\b(?:Dr|Mr|Mrs|Ms|No|Rp|Jl|Prof|St))[.!?]\s+|\S[\s\S]*?\n)/,
              );
              if (boundary?.[1] && boundary[1].trim().length >= 16) {
                enqueueSpeech(boundary[1]);
                sentenceBuf = sentenceBuf.slice(boundary[1].length);
              }
            }
          } else if (ev.type === "error") {
            throw new Error(ev.message);
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          lineBuf += decoder.decode(value, { stream: true });
          const lines = lineBuf.split("\n");
          lineBuf = lines.pop() ?? "";

          for (const line of lines) {
            processLine(line);
          }
        }
        lineBuf += decoder.decode();
        if (lineBuf.trim()) {
          processLine(lineBuf);
        }

        if (sentenceBuf.trim()) {
          enqueueSpeech(sentenceBuf);
        }

        if (fullReply.trim()) {
          setTurns((prev) => [
            ...prev,
            { id: createBrowserUUID(), role: "assistant", text: fullReply.trim() },
          ]);
          void onPersistExchange(prompt, fullReply.trim(), attachments);
        }

        speechTurnPendingRef.current = false;
        if (mutedRef.current) {
          setPhase("idle");
          setStatusNote(
            handsFreeRef.current
              ? "Selesai (audio bisu). Mendengarkan giliran Anda berikutnya..."
              : "Selesai. Ketuk mikrofon untuk berbicara lagi.",
          );
          scheduleHandsFreeListen(350);
        } else {
          drainSpeechQueue();
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          speechTurnPendingRef.current = false;
          if (isSpeakingQueueRef.current || speechQueueRef.current.length > 0) {
            setStatusNote(
              err instanceof Error ? err.message : "Gagal terhubung ke LiteRT-LM lokal.",
            );
            drainSpeechQueue();
          } else {
            setPhase("idle");
            setStatusNote(
              err instanceof Error ? err.message : "Gagal terhubung ke LiteRT-LM lokal.",
            );
          }
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [
      captureActiveVideoFrame,
      drainSpeechQueue,
      enqueueSpeech,
      onPersistExchange,
      scheduleHandsFreeListen,
      settings.maxTokens,
      settings.model,
      settings.temperature,
      settings.topP,
      settings.useLocalRag,
      stopListening,
      stopSpeech,
      threadId,
    ],
  );

  const finishOfflineMicTurn = useCallback(async (statusMessage?: string) => {
    const requestId = micRequestIdRef.current;
    const session = offlineMicRef.current;
    offlineMicRef.current = null;
    offlineLevelRef.current = 0;
    if (!session) {
      setPhase("idle");
      return;
    }
    setPhase("thinking");
    setStatusNote(statusMessage ?? "Mentranskripsi suara lokal...");
    try {
      const wavBlob = await session.stop();
      if (requestId !== micRequestIdRef.current || !dialogRef.current?.open) return;
      const sttCtrl = new AbortController();
      abortRef.current = sttCtrl;
      const res = await fetch("/api/voice?action=stt", {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: await wavBlob.arrayBuffer(),
        signal: sttCtrl.signal,
      });
      if (abortRef.current === sttCtrl) abortRef.current = null;
      if (requestId !== micRequestIdRef.current || !dialogRef.current?.open) return;
      let data: {
        text?: string;
        error?: string | { message?: string };
      };
      try {
        data = (await res.json()) as typeof data;
      } catch (error) {
        setPhase("idle");
        setStatusNote(
          error instanceof Error
            ? `Respons ASR lokal tidak valid: ${error.message}`
            : "Respons ASR lokal tidak valid.",
        );
        return;
      }
      const transcript = data.text?.trim();
      if (!res.ok) {
        const errMsg =
          typeof data.error === "string"
            ? data.error
            : data.error?.message || `ASR lokal gagal (HTTP ${res.status}).`;
        setPhase("idle");
        setStatusNote(errMsg);
      } else if (transcript) {
        await sendLiveTurn(transcript);
      } else {
        setPhase("idle");
        if (handsFreeRef.current && !manualStopRef.current && dialogRef.current?.open) {
          setStatusNote("Ucapan belum dikenali. Mendengarkan ulang otomatis; coba bicara lebih jelas atau dekat mikrofon.");
          scheduleHandsFreeListen(320);
        } else {
          setStatusNote("Ucapan belum dikenali. Periksa mikrofon lalu ketuk untuk mencoba lagi.");
        }
      }
    } catch (err) {
      if (requestId !== micRequestIdRef.current || !dialogRef.current?.open) return;
      setPhase("idle");
      setStatusNote(
        err instanceof Error
          ? `Gagal mengirim audio ke ASR lokal: ${err.message}`
          : "Gagal mengirim audio ke ASR lokal.",
      );
    }
  }, [scheduleHandsFreeListen, sendLiveTurn]);

  const startListening = useCallback(() => {
    // Barge-in: interrupt AI speech or ongoing generation immediately
    manualStopRef.current = false;
    abortRef.current?.abort();
    speechTurnPendingRef.current = false;
    stopSpeech();
    primeAudioPlayback();

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusNote(
        getSecureLanHint() ??
          "Akses mikrofon tidak tersedia di browser ini. Gunakan kotak teks di bawah untuk berbicara.",
      );
      return;
    }
    if (!asrAvailable) {
      setStatusNote(
        asrError ??
          "ASR lokal belum tersedia. Mikrofon tidak dikirim ke pengenalan cloud; gunakan input teks atau siapkan layanan ASR lokal.",
      );
      return;
    }

    stopListening();
    const requestId = micRequestIdRef.current;
    offlineLevelRef.current = 0;
    setPhase("listening");
    setInterimText("");
    setStatusNote("Meminta izin mikrofon untuk ASR lokal...");
    void startOfflineMicRecording({
      onSpeechStart: () => {
        setStatusNote(
          handsFreeRef.current
            ? "Ucapan terdeteksi; otomatis dikirim setelah jeda hening."
            : "Ucapan terdeteksi; tekan mikrofon lagi untuk mengirim.",
        );
      },
      onLevel: (rms) => {
        offlineLevelRef.current = rms;
      },
      onSilenceAutoStop: () => {
        if (handsFreeRef.current) {
          void finishOfflineMicTurnRef.current();
        }
      },
      onMaxDuration: () => {
        void finishOfflineMicTurnRef.current("Batas rekaman tercapai; memproses ucapan...");
      },
      maxRecordingMs: 60_000,
    })
      .then((session) => {
        if (requestId !== micRequestIdRef.current || !dialogRef.current?.open) {
          session.cancel();
          return;
        }
        offlineMicRef.current = session;
        setStatusNote(
          handsFreeRef.current
            ? "Mendengarkan lokal; ucapan dikirim otomatis setelah jeda hening."
            : "Mode Manual aktif; tekan mikrofon lagi untuk mengirim ucapan.",
        );
      })
      .catch((error) => {
        if (requestId !== micRequestIdRef.current) return;
        offlineLevelRef.current = 0;
        setPhase("idle");
        setStatusNote(getMediaCaptureErrorMessage(error, "microphone"));
      });
  }, [asrAvailable, asrError, primeAudioPlayback, stopListening, stopSpeech]);

  useEffect(() => {
    startListeningRef.current = startListening;
    finishOfflineMicTurnRef.current = finishOfflineMicTurn;
  }, [startListening, finishOfflineMicTurn]);

  const toggleVideoSource = async (target: "camera" | "screen") => {
    if (videoMode === target) {
      stopVideoStream();
      setStatusNote(target === "camera" ? "Kamera Live dimatikan." : "Berbagi layar dihentikan.");
      return;
    }
    stopVideoStream();
    if (!navigator.mediaDevices) {
      setStatusNote(
        getSecureLanHint() ?? "Browser ini tidak mendukung akses kamera atau berbagi layar.",
      );
      return;
    }
    if (target === "camera" && !navigator.mediaDevices.getUserMedia) {
      setStatusNote(getSecureLanHint() ?? "Kamera tidak tersedia di browser ini.");
      return;
    }
    if (target === "screen" && !navigator.mediaDevices.getDisplayMedia) {
      setStatusNote(getSecureLanHint() ?? "Berbagi layar tidak didukung di browser ini.");
      return;
    }
    try {
      const stream =
        target === "camera"
          ? await navigator.mediaDevices.getUserMedia({
              video: { facingMode: "user", width: { ideal: 960 }, height: { ideal: 540 } },
              audio: false,
            })
          : await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });

      videoStreamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.onended = () => stopVideoStream();
      }
      setVideoMode(target);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => {});
      }
      setStatusNote(
        target === "camera"
          ? "Kamera Live aktif — Gemma 4 akan melihat frame saat Anda berbicara."
          : "Berbagi Layar aktif — Gemma 4 akan melihat layar Anda saat Anda berbicara.",
      );
    } catch (error) {
      setStatusNote(getMediaCaptureErrorMessage(error, target));
    }
  };

  // Attach active camera/screen stream once the PiP <video> element mounts after setVideoMode
  useEffect(() => {
    if (videoMode === "off") return;
    const videoEl = videoRef.current;
    const stream = videoStreamRef.current;
    if (!videoEl || !stream) return;
    if (videoEl.srcObject !== stream) {
      videoEl.srcObject = stream;
    }
    void videoEl.play().catch(() => {});
  }, [videoMode]);

  // Ensure all media streams, timers, and fetches stop cleanly on unmount
  useEffect(() => {
    return () => {
      stopAll();
    };
  }, [stopAll]);

  return (
    <dialog
      ref={dialogRef}
      className="ws-live-dialog"
      aria-labelledby={titleId}
      onPointerDown={backdropDismiss.onPointerDown}
      onPointerUp={backdropDismiss.onPointerUp}
    >
      <div className="ws-live-shell">
        <header className="ws-live-top">
          <div className="ws-live-top__brand">
            <span
              className="ws-dot"
              aria-hidden="true"
              title={
                phase === "idle"
                  ? "Mikrofon tidak aktif"
                  : phase === "listening"
                    ? "Mikrofon aktif"
                    : phase === "thinking"
                      ? "Asisten sedang memproses"
                      : "Asisten sedang berbicara"
              }
              style={{
                background:
                  phase === "listening"
                    ? "var(--ok)"
                    : phase === "thinking"
                      ? "var(--warn)"
                      : phase === "speaking"
                        ? "var(--accent)"
                        : "var(--text-muted)",
                boxShadow:
                  phase === "thinking"
                    ? "0 0 0 3px var(--warn-soft)"
                    : phase === "speaking"
                      ? "0 0 0 3px var(--accent-soft)"
                        : phase === "listening"
                          ? "0 0 0 3px var(--ok-soft)"
                          : "none",
              }}
            />
            <div className="ws-live-top__titles">
              <h2 id={titleId} className="ws-live-top__title">
                {translateUi("LiteRT Live · Suara &amp; Vision Real-Time")}</h2>
              <div className="ws-live-top__sub">
                {translateUi("Model: ")}{settings.model || "LiteRT-LM"} {translateUi(" · TTS:")}{" "}
                {selectedVoiceId.startsWith("gemini:")
                  ? "Gemini Online"
                  : selectedVoiceId.startsWith("gemma4:")
                    ? "Neural Offline"
                    : selectedVoiceId.startsWith("macos:")
                      ? "macOS Offline"
                      : "Browser"}
                {" · ASR lokal: "}
                {asrStatus === "checking"
                  ? "memeriksa"
                  : asrStatus === "available"
                    ? "siap"
                    : "tidak tersedia"}
              </div>
            </div>
          </div>

          <div className="ws-live-top__quick">
            <button
              type="button"
              className={`ws-icon-btn ws-live-settings-toggle ${showMobileSettings ? "ws-icon-btn--active" : ""}`}
              aria-label={translateUi("Pengaturan suara dan kecepatan Live")}
              aria-expanded={showMobileSettings}
              onClick={() => setShowMobileSettings((v) => !v)}
            >
              <SlidersIcon size={15} />
            </button>
            {turns.length > 0 && (
              <button
                type="button"
                className={`ws-btn-outline ws-live-transcript-btn ${showMobileTranscript ? "ws-btn-outline--active" : ""}`}
                aria-pressed={showMobileTranscript}
                onClick={() => setShowMobileTranscript((v) => !v)}
              >
                <ChatIcon size={12} />
                <span className="ws-live-transcript-btn__label">{translateUi("Transkrip")}</span>
                <span>{translateUi("(")}{turns.length}{translateUi(")")}</span>
              </button>
            )}
            <button
              type="button"
              className="ws-icon-btn"
              aria-label={translateUi("Keluar dari Mode Live")}
              onClick={onClose}
            >
              <CloseIcon size={16} />
            </button>
          </div>

          <div
            className={`ws-live-top__actions ${showMobileSettings ? "ws-live-top__actions--mobile-open" : ""}`}
          >
            {canLaunchNeural && !localVoiceOnline && (
              <button
                type="button"
                className="ws-btn-outline ws-btn-outline--active"
                disabled={isLaunchingNeural}
                onClick={() => void handleLaunchNeuralTts()}
              >
                <SparklesIcon size={13} />
                <span>
                  {isLaunchingNeural
                    ? ttsSetupRequired
                      ? "Menyiapkan..."
                      : "Menyalakan..."
                    : "Aktifkan Neural TTS"}
                </span>
              </button>
            )}

            <div className="ws-live-top__group" role="group" aria-label={translateUi("Pengaturan suara")}>
              <select
                aria-label={translateUi("Pilih suara TTS")}
                className="ws-select ws-live-voice-select"
                value={selectedVoiceId}
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedVoiceId(next);
                  saveTtsPreferences({ voiceId: next });
                }}
              >
                {availableVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
                {geminiKeyCount > 0 && (
                  <optgroup label={translateUi("Gemini TTS Online")}>
                    {GEMINI_TTS_VOICE_OPTIONS.map((v) => (
                      <option key={`gemini:${v.id}`} value={`gemini:${v.id}`}>
                        {translateUi("Gemini · ")}{v.label}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>

              {(selectedVoiceId.startsWith("gemma4:") || selectedVoiceId.startsWith("gemini:")) && (
                <select
                  aria-label={translateUi("Gaya bicara TTS")}
                  className="ws-select"
                  value={voiceStyle}
                  onChange={(e) => {
                    const next = e.target.value;
                    setVoiceStyle(next);
                    saveTtsPreferences({ style: next });
                  }}
                >
                  <option value="natural">{translateUi("Natural")}</option>
                  <option value="cheerful">{translateUi("Ceria")}</option>
                  <option value="formal">{translateUi("Formal")}</option>
                  <option value="calm">{translateUi("Tenang")}</option>
                  <option value="expressive">{translateUi("Ekspresif")}</option>
                </select>
              )}

              <button
                type="button"
                className="ws-btn-outline"
                title={translateUi("Uji suara TTS lokal saat ini")}
                onClick={() => {
                  primeAudioPlayback();
                  stopSpeech();
                  enqueueSpeech("Halo! Saya EduVis Chrome On-Device AI Studio dengan suara lokal offline siap membantu Anda.");
                }}
              >
                <PlayIcon size={11} />
                <span>{translateUi("Tes")}</span>
              </button>
            </div>

            <div className="ws-live-top__group" role="group" aria-label={translateUi("Mode percakapan dan kecepatan bicara")}>
              <button
                type="button"
                className={`ws-btn-outline ${handsFree ? "ws-btn-outline--active" : ""}`}
                aria-pressed={handsFree}
                disabled={phase === "listening"}
                title={translateUi("Auto: kirim ucapan setelah jeda hening dan dengarkan lagi setelah jawaban.")}
                onClick={() => setHandsFree(true)}
              >
                {translateUi("Auto")}</button>
              <button
                type="button"
                className={`ws-btn-outline ${!handsFree ? "ws-btn-outline--active" : ""}`}
                aria-pressed={!handsFree}
                disabled={phase === "listening"}
                title={translateUi("Manual: tekan mikrofon lagi untuk mengirim; tidak lanjut mendengarkan otomatis.")}
                onClick={() => setHandsFree(false)}
              >
                {translateUi("Manual")}</button>
              <select
                aria-label={translateUi("Kecepatan bicara")}
                className="ws-select"
                value={speechRate}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setSpeechRate(next);
                  saveTtsPreferences({ speed: next });
                }}
              >
                <option value={0.75}>{translateUi("0.75x")}</option>
                <option value={0.85}>{translateUi("0.85x")}</option>
                <option value={0.9}>{translateUi("0.9x")}</option>
                <option value={1.0}>{translateUi("1.0x")}</option>
                <option value={1.15}>{translateUi("1.15x")}</option>
                <option value={1.25}>{translateUi("1.25x")}</option>
                <option value={1.35}>{translateUi("1.35x")}</option>
                <option value={1.5}>{translateUi("1.5x")}</option>
                {![0.75, 0.85, 0.9, 1.0, 1.15, 1.25, 1.35, 1.5].includes(speechRate) && (
                  <option value={speechRate}>{speechRate.toFixed(2)}{translateUi("x")}</option>
                )}
              </select>
            </div>
          </div>
        </header>

        <div className="ws-live-stage">
          <div className="ws-live-center">
            <button
              type="button"
              className="ws-live-avatar-btn"
              aria-label={
                phase === "listening"
                  ? "Selesaikan ucapan dan kirim"
                  : phase === "speaking" || phase === "thinking"
                    ? "Potong jawaban dan mulai berbicara"
                    : "Mulai berbicara"
              }
              onClick={() => {
                if (phase === "listening") {
                  if (offlineMicRef.current) {
                    void finishOfflineMicTurn();
                  } else {
                    manualStopRef.current = true;
                    stopListening();
                    setPhase("idle");
                  }
                } else {
                  startListening();
                }
              }}
            >
              <span className={`ws-live-avatar ws-live-avatar--${phase}`} aria-hidden="true">
                <span className="ws-live-avatar__ring ws-live-avatar__ring--outer" />
                <span className="ws-live-avatar__ring ws-live-avatar__ring--inner" />
                <span className="ws-live-avatar__portrait" ref={liveAvatarPortraitRef}>
                  <SparklesIcon size={48} />
                  <span className="ws-live-avatar__label">{translateUi("AI")}</span>
                </span>
              </span>
            </button>

            <div className={`ws-live-status ws-live-status--${phase}`}>
              <span
                role="status"
                aria-live="polite"
                className={`ws-badge ws-live-status__badge ws-live-status__badge--${phase}`}
                style={{ textTransform: "uppercase" }}
              >
                {phase === "listening"
                  ? "Mendengarkan"
                  : phase === "thinking"
                    ? "Menalar"
                    : phase === "speaking"
                      ? "Berbicara"
                      : "Siap"}
              </span>
              <p className="ws-live-subtitle">
                {interimText
                  ? `"${interimText}"`
                  : liveReply
                    ? liveReply
                    : statusNote}
              </p>
            </div>

            {videoMode !== "off" && (
              <div className="ws-live-pip">
                <video ref={videoRef} playsInline muted className="ws-live-pip__video" />
                <span className="ws-live-pip__tag">
                  {videoMode === "camera" ? "Kamera Live" : "Layar Live"}
                </span>
              </div>
            )}
          </div>

          {turns.length > 0 && (
            <aside
              className={`ws-live-transcript ${showMobileTranscript ? "ws-live-transcript--mobile-open" : ""}`}
              aria-label={translateUi("Transkrip percakapan langsung")}
            >
              <div className="ws-nav-section__label">
                <span>{translateUi("Transkrip Sesi Live (")}{turns.length}{translateUi(")")}</span>
                {showMobileTranscript && (
                  <button
                    type="button"
                    className="ws-icon-btn"
                    aria-label={translateUi("Tutup transkrip")}
                    onClick={() => setShowMobileTranscript(false)}
                  >
                    <CloseIcon size={14} />
                  </button>
                )}
              </div>
              <div className="ws-live-transcript__list">
                {turns.map((t) => (
                  <div
                    key={t.id}
                    className={`ws-live-turn ws-live-turn--${t.role}`}
                  >
                    <strong>{t.role === "user" ? "Anda" : "LiteRT-LM"}</strong>
                    {t.hasFrame && <span className="ws-badge ws-badge--ok"> {translateUi(" + Vision")}</span>}
                    <p>{t.text}</p>
                  </div>
                ))}
              </div>
            </aside>
          )}
        </div>

        <footer className="ws-live-controls">
          <form
            className="ws-live-textform"
            onSubmit={(e) => {
              e.preventDefault();
              if (!manualInput.trim()) return;
              primeAudioPlayback();
              const txt = manualInput;
              setManualInput("");
              void sendLiveTurn(txt);
            }}
          >
            <input
              type="text"
              className="ws-input-sm"
              style={{ flex: 1 }}
              aria-label={translateUi("Ketik pesan di mode Live")}
              placeholder={translateUi("Atau ketik pesan langsung di sini...")}
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
            />
            <button
              type="submit"
              className="ws-icon-btn"
              disabled={!manualInput.trim() || phase === "thinking"}
              aria-label={translateUi("Kirim teks ke Live")}
            >
              <SendIcon size={15} />
            </button>
          </form>

          <div className="ws-live-btnrow">
            <button
              type="button"
              className={`ws-live-ctrl ${videoMode === "camera" ? "ws-live-ctrl--active" : ""}`}
              aria-pressed={videoMode === "camera"}
              aria-label={translateUi("Aktifkan atau matikan Kamera Live")}
              onClick={() => void toggleVideoSource("camera")}
            >
              <CameraIcon size={18} />
            </button>

            <button
              type="button"
              className={`ws-live-ctrl ${videoMode === "screen" ? "ws-live-ctrl--active" : ""}`}
              aria-pressed={videoMode === "screen"}
              aria-label={translateUi("Bagikan Layar untuk Vision Live")}
              onClick={() => void toggleVideoSource("screen")}
            >
              <ScreenShareIcon size={18} />
            </button>

            <button
              type="button"
              className={`ws-live-mic ${phase === "listening" ? "ws-live-mic--active" : ""}`}
              aria-pressed={phase === "listening"}
              title={
                phase === "listening"
                  ? "Selesaikan ucapan dan kirim"
                  : phase === "speaking" || phase === "thinking"
                    ? "Potong jawaban asisten dan mulai bicara"
                    : "Mulai mendengarkan"
              }
              aria-label={
                phase === "listening"
                  ? "Selesaikan ucapan dan kirim"
                  : phase === "speaking" || phase === "thinking"
                    ? "Potong jawaban dan mulai bicara"
                    : "Mulai bicara"
              }
              onClick={() => {
                if (phase === "listening") {
                  if (offlineMicRef.current) {
                    void finishOfflineMicTurn();
                  } else {
                    manualStopRef.current = true;
                    stopListening();
                    setPhase("idle");
                  }
                } else {
                  startListening();
                }
              }}
            >
              {phase === "listening" ? <MicOffIcon size={22} /> : <MicIcon size={22} />}
            </button>

            <button
              type="button"
              className={`ws-live-ctrl ${muted ? "ws-live-ctrl--danger" : ""}`}
              aria-pressed={muted}
              aria-label={muted ? "Aktifkan suara asisten" : "Bisukan suara asisten"}
              onClick={() => {
                const nextMuted = !muted;
                setMuted(nextMuted);
                if (nextMuted) {
                  stopSpeech();
                  if (!speechTurnPendingRef.current) {
                    setPhase("idle");
                  }
                }
              }}
            >
              {muted ? <VolumeOffIcon size={18} /> : <VolumeIcon size={18} />}
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  );
}
