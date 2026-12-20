export const GEMINI_TTS_API_KEYS_STORAGE_KEY = "litert_gemini_tts_api_keys";
export const GEMINI_TTS_KEYS_UPDATED_EVENT = "litert-gemini-keys-updated";

export function parseGeminiTtsApiKeys(raw: string | null): string[] {
  if (!raw) return [];

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((key): key is string => typeof key === "string")
      .map((key) => key.trim())
      .filter(Boolean))];
  } catch {
    return [];
  }
}

export function loadGeminiTtsApiKeys(): string[] {
  try {
    return parseGeminiTtsApiKeys(
      window.localStorage.getItem(GEMINI_TTS_API_KEYS_STORAGE_KEY),
    );
  } catch {
    return [];
  }
}

export function saveGeminiTtsApiKeys(keys: readonly string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      GEMINI_TTS_API_KEYS_STORAGE_KEY,
      JSON.stringify([...new Set(keys.map((key) => key.trim()).filter(Boolean))]),
    );
    window.dispatchEvent(new Event(GEMINI_TTS_KEYS_UPDATED_EVENT));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}
