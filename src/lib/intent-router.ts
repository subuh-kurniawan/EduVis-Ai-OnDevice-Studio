import type { AttachmentItem, ChatMode } from "./types";

export interface IntentSuggestion {
  suggestedMode: ChatMode;
  reason: string;
}

/**
 * Lightweight <1ms deterministic client intent detector suggesting the optimal
 * workspace mode (`genui` | `chat` | `agent` | `council`) without adding LLM latency.
 */
export function detectPromptIntent(
  prompt: string,
  attachments: AttachmentItem[],
  activeDocsCount: number,
  currentMode: ChatMode,
): IntentSuggestion | null {
  const clean = prompt.trim();
  if (clean.length < 6) return null;
  const lower = clean.toLowerCase();

  const hasImage = attachments.some((a) => a.kind === "image");
  if (hasImage && currentMode === "genui") {
    return {
      suggestedMode: "chat",
      reason: "Analisis gambar/OCR lebih akurat di mode Chat.",
    };
  }

  // Interactive UI / dashboard / form / flashcard signals -> GenUI
  if (
    /\b(dashboard|kartu kpi|formulir|interaktif|kalkulator live|flashcard|kuis interaktif|ui mini)\b/i.test(
      lower,
    )
  ) {
    if (currentMode !== "genui") {
      return {
        suggestedMode: "genui",
        reason: "Cocok dirender sebagai komponen interaktif OpenUI.",
      };
    }
    return null;
  }

  // Exact computation / local file / RAG / CSV signals -> Agent
  if (
    /\b(hitung|kalkulasi|bunga majemuk|persen dari|rata-rata|median|cari di dokumen|isi file|workspace|jalankan js|simulasi dataset)\b/i.test(
      lower,
    ) ||
    (activeDocsCount > 0 && /\b(berdasarkan dokumen|menurut pdf|isi dokumen|pasal|halaman)\b/i.test(lower))
  ) {
    if (currentMode !== "agent") {
      return {
        suggestedMode: "agent",
        reason: "Agent dapat memakai kalkulator, analisis data & RAG lokal.",
      };
    }
    return null;
  }

  // Deep multi-perspective architecture / roadmap / audit -> Council
  if (
    /\b(roadmap|strategi|audit mendalam|bandingkan pro kontra|arsitektur lengkap|rencana 90 hari|studi kelayakan)\b/i.test(
      lower,
    )
  ) {
    if (currentMode !== "council") {
      return {
        suggestedMode: "council",
        reason: "Tim 3 Agen menghasilkan perencanaan & tinjauan lebih matang.",
      };
    }
    return null;
  }

  return null;
}
