import {
  GEMINI_TTS_MAX_API_KEYS,
  GEMINI_TTS_MODEL,
  GEMINI_TTS_VOICE_OPTIONS,
} from "@/lib/gemini-tts-config";

const GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const RETRYABLE_STATUS_CODES = new Set([401, 403, 429]);

interface GeminiAudioContent {
  type?: string;
  data?: string;
}

interface GeminiInteractionStep {
  type?: string;
  content?: GeminiAudioContent[];
}

interface GeminiInteractionResponse {
  output_audio?: { data?: string };
  steps?: GeminiInteractionStep[];
}

export interface GeminiTtsRequest {
  apiKeys: string[];
  text: string;
  voiceId: string;
  style: string;
  speed: number;
  signal?: AbortSignal;
}

export interface GeminiTtsResult {
  audioBase64: string;
}

export class GeminiTtsError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "GeminiTtsError";
  }
}

function getAudioBase64(data: GeminiInteractionResponse): string | null {
  if (typeof data.output_audio?.data === "string" && data.output_audio.data) {
    return data.output_audio.data;
  }

  const modelOutput = [...(data.steps ?? [])]
    .reverse()
    .find((step) => step.type === "model_output");
  const audio = modelOutput?.content?.find(
    (item) => item.type === "audio" && typeof item.data === "string",
  );
  return audio?.data || null;
}

function toSpeechStyle(style: string, speed: number): string {
  const clean = style.trim().toLowerCase();
  const deliveryMap: Record<string, string> = {
    berita: "Clear, composed newsreader delivery in Indonesian.",
    formal: "Clear, authoritative, articulate presentation delivery in Indonesian.",
    debat: "Lively, engaging Indonesian podcast debate delivery.",
    expressive: "Expressive, dynamic, emotionally engaging Indonesian delivery.",
    cheerful: "Bright, upbeat, friendly Indonesian delivery.",
    calm: "Soothing, calm, unhurried Indonesian delivery.",
    natural: "Warm, natural, conversational Indonesian delivery.",
  };
  const delivery = deliveryMap[clean] ?? deliveryMap.natural!;
  const pace =
    speed < 0.95
      ? "Speak slowly and clearly."
      : speed >= 1.3
        ? "Speak at a brisk pace."
        : speed >= 1.2
          ? "Speak at a slightly brisk pace."
          : "Speak at a relaxed, natural pace.";
  return `${delivery} ${pace}`;
}

export class GeminiTtsKeyRotator {
  private nextKeyIndex = 0;

  async synthesize(
    input: GeminiTtsRequest,
    fetchImpl: typeof fetch = fetch,
  ): Promise<GeminiTtsResult> {
    const apiKeys = [...new Set(input.apiKeys.map((key) => key.trim()).filter(Boolean))];
    if (apiKeys.length === 0) {
      throw new GeminiTtsError("Tambahkan API key Gemini TTS di Pengaturan.");
    }
    if (apiKeys.length > GEMINI_TTS_MAX_API_KEYS) {
      throw new GeminiTtsError(`Maksimal ${GEMINI_TTS_MAX_API_KEYS} API key Gemini TTS.`);
    }
    if (!GEMINI_TTS_VOICE_OPTIONS.some((voice) => voice.id === input.voiceId)) {
      throw new GeminiTtsError("Suara Gemini TTS yang dipilih tidak dikenal.");
    }

    const startIndex = this.nextKeyIndex % apiKeys.length;
    const nextStartIndex = (startIndex + 1) % apiKeys.length;
    this.nextKeyIndex = nextStartIndex;
    const failures: string[] = [];

    for (let attempt = 0; attempt < apiKeys.length; attempt++) {
      const keyIndex = (startIndex + attempt) % apiKeys.length;
      const apiKey = apiKeys[keyIndex]!;
      let response: Response;

      try {
        const timeoutSignal = AbortSignal.timeout(20_000);
        const signal = input.signal
          ? AbortSignal.any([input.signal, timeoutSignal])
          : timeoutSignal;
        response = await fetchImpl(GEMINI_INTERACTIONS_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            model: GEMINI_TTS_MODEL,
            input: [
              {
                type: "user_input",
                content: [
                  {
                    type: "text",
                    text: input.text,
                    annotations: [
                      {
                        type: "speech_metadata",
                        style: toSpeechStyle(input.style, input.speed),
                      },
                    ],
                  },
                ],
              },
            ],
            response_format: { type: "audio" },
            generation_config: {
              speech_config: [{ voice: input.voiceId }],
            },
          }),
          signal,
        });
      } catch (err) {
        if (input.signal?.aborted) {
          throw new GeminiTtsError("Sintesis Gemini TTS dibatalkan.");
        }
        const isTimeout = err instanceof DOMException && err.name === "TimeoutError";
        failures.push(isTimeout ? "Timeout" : "NetworkError");
        if (attempt < apiKeys.length - 1) {
          continue;
        }
        throw new GeminiTtsError(
          isTimeout
            ? "Koneksi ke Gemini TTS kehabisan waktu (timeout)."
            : "Tidak dapat terhubung ke layanan Gemini TTS.",
        );
      }

      if (!response.ok) {
        failures.push(`HTTP ${response.status}`);
        if (RETRYABLE_STATUS_CODES.has(response.status) || response.status >= 500) {
          continue;
        }
        throw new GeminiTtsError(`Permintaan Gemini TTS ditolak (HTTP ${response.status}).`, response.status);
      }

      let responseData: GeminiInteractionResponse;
      try {
        responseData = (await response.json()) as GeminiInteractionResponse;
      } catch {
        throw new GeminiTtsError("Respons Gemini TTS tidak berisi JSON yang valid.");
      }

      const audioBase64 = getAudioBase64(responseData);
      if (!audioBase64) {
        throw new GeminiTtsError("Gemini TTS tidak mengembalikan data audio.");
      }

      return { audioBase64 };
    }

    throw new GeminiTtsError(
      `Semua ${apiKeys.length} API key Gemini TTS gagal (${failures.join(", ")}).`,
    );
  }
}

export const geminiTtsKeyRotator = new GeminiTtsKeyRotator();
