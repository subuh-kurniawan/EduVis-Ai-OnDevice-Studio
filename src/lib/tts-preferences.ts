import { loadGeminiTtsApiKeys } from "@/lib/gemini-tts-settings";

export const TTS_VOICE_STORAGE_KEY = "eduvis_live_voice_id";
export const TTS_SPEED_STORAGE_KEY = "eduvis_tts_speed";
export const TTS_STYLE_STORAGE_KEY = "eduvis_tts_style";
export const TTS_PREFS_UPDATED_EVENT = "eduvis-tts-prefs-updated";

export interface TtsPreferences {
  voiceId: string;
  speed: number;
  style: string;
}

export interface TtsRequestPayload {
  text: string;
  voiceId: string;
  speed: number;
  style: string;
  engine?: "gemini-online";
  apiKeys?: string[];
  geminiVoiceId?: string;
}

const VALID_TTS_STYLES = new Set([
  "natural",
  "cheerful",
  "formal",
  "calm",
  "expressive",
]);

export function mapStyleForEngine(style: string | null | undefined, engine: "local" | "gemini"): string {
  const clean = (style ?? "").trim().toLowerCase();
  if (engine === "local") {
    if (clean === "berita" || clean === "eksekutif" || clean === "formal") return "formal";
    if (clean === "debat" || clean === "expressive") return "expressive";
    if (clean === "cheerful") return "cheerful";
    if (clean === "calm") return "calm";
    return "natural";
  }
  if (
    clean === "berita" ||
    clean === "debat" ||
    clean === "cheerful" ||
    clean === "formal" ||
    clean === "calm" ||
    clean === "expressive"
  ) {
    return clean;
  }
  return "natural";
}

export function clampTtsSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1.0;
  return Math.round(Math.min(1.5, Math.max(0.75, speed)) * 100) / 100;
}

function normalizeTtsStyle(style: string | null | undefined): string {
  const cleaned = (style ?? "").trim().toLowerCase();
  return VALID_TTS_STYLES.has(cleaned) ? cleaned : "natural";
}

export function loadTtsPreferences(): TtsPreferences {
  if (typeof window === "undefined") {
    return { voiceId: "", speed: 1.0, style: "natural" };
  }
  try {
    const voiceId =
      window.localStorage.getItem(TTS_VOICE_STORAGE_KEY) ??
      window.localStorage.getItem("litert_live_voice_id") ??
      "";
    const rawSpeed =
      window.localStorage.getItem(TTS_SPEED_STORAGE_KEY) ??
      window.localStorage.getItem("litert_tts_speed");
    const parsedSpeed = rawSpeed === null ? 1.0 : Number(rawSpeed);
    const rawStyle =
      window.localStorage.getItem(TTS_STYLE_STORAGE_KEY) ??
      window.localStorage.getItem("litert_tts_style");
    return {
      voiceId: voiceId.trim(),
      speed: clampTtsSpeed(parsedSpeed),
      style: normalizeTtsStyle(rawStyle),
    };
  } catch {
    return { voiceId: "", speed: 1.0, style: "natural" };
  }
}

export function saveTtsPreferences(patch: Partial<TtsPreferences>): TtsPreferences {
  const current = loadTtsPreferences();
  const next: TtsPreferences = {
    voiceId: patch.voiceId !== undefined ? patch.voiceId.trim() : current.voiceId,
    speed: patch.speed !== undefined ? clampTtsSpeed(patch.speed) : current.speed,
    style: patch.style !== undefined ? normalizeTtsStyle(patch.style) : current.style,
  };

  if (typeof window !== "undefined") {
    try {
      if (patch.voiceId !== undefined) {
        window.localStorage.setItem(TTS_VOICE_STORAGE_KEY, next.voiceId);
      }
      if (patch.speed !== undefined) {
        window.localStorage.setItem(TTS_SPEED_STORAGE_KEY, String(next.speed));
      }
      if (patch.style !== undefined) {
        window.localStorage.setItem(TTS_STYLE_STORAGE_KEY, next.style);
      }
      window.dispatchEvent(new Event(TTS_PREFS_UPDATED_EVENT));
    } catch {
      // ignore storage errors
    }
  }

  return next;
}

export function buildTtsRequestPayload(params: {
  text: string;
  voiceId?: string;
  speed?: number;
  style?: string;
  fallbackLocalVoiceId?: string;
  apiKeys?: readonly string[];
}): TtsRequestPayload {
  const voiceId = (params.voiceId ?? "").trim();
  const speed = clampTtsSpeed(params.speed ?? 1.0);
  const style = (params.style ?? "natural").trim() || "natural";

  if (voiceId.startsWith("gemini:")) {
    const rawKeys = params.apiKeys !== undefined ? params.apiKeys : loadGeminiTtsApiKeys();
    const apiKeys = [
      ...new Set(
        rawKeys
          .filter((key): key is string => typeof key === "string")
          .map((key) => key.trim())
          .filter(Boolean),
      ),
    ];

    if (apiKeys.length > 0) {
      return {
        text: params.text,
        voiceId: (params.fallbackLocalVoiceId ?? "").trim() || "gemma4:piper-news",
        speed,
        style,
        engine: "gemini-online",
        apiKeys,
        geminiVoiceId: voiceId.slice("gemini:".length).trim() || "Kore",
      };
    }

    return {
      text: params.text,
      voiceId: (params.fallbackLocalVoiceId ?? "").trim(),
      speed,
      style,
    };
  }

  return {
    text: params.text,
    voiceId,
    speed,
    style,
  };
}
