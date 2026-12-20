import type { ChatMode } from "./types";

/** Identitas virtual untuk mengaktifkan pemilihan model otomatis per giliran. */
export const AUTO_MODEL_ID = "auto";

/** Hasil keputusan pemilihan model otomatis beserta alasan singkat untuk badge UI. */
export interface AutoModelDecision {
  model: string;
  reason: string;
}

/** Mendeteksi keluarga model Gemma 4 yang mendukung input multimodal/vision. */
function isGemma4(id: string): boolean {
  return /gemma[-_]?4/i.test(id);
}

/** Memberi peringkat kapasitas model dari nama tag ukuran agar perbandingan konsisten. */
function modelSizeRank(id: string): number {
  const lower = id.toLowerCase();
  if (/(27b|32b|70b)/.test(lower)) return 60;
  if (/(12b|14b)/.test(lower)) return 50;
  if (/(8b|9b)/.test(lower)) return 40;
  if (/(e4b|4b)/.test(lower)) return 30;
  if (/(3b)/.test(lower)) return 22;
  if (/(e2b|2b)/.test(lower)) return 18;
  if (/(1b|1\.5b|0\.5b)/.test(lower)) return 10;
  return 20;
}

/**
 * Picks the optimal local LiteRT-LM model per turn when the user selects "Auto (Cerdas)".
 */
export function selectAutoModel(input: {
  models: string[];
  defaultModel: string;
  mode: ChatMode;
  prompt: string;
  hasActiveImages: boolean;
}): AutoModelDecision {
  const { models, defaultModel, mode, prompt, hasActiveImages } = input;
  if (models.length === 0) {
    return { model: defaultModel, reason: "Default" };
  }
  if (models.length === 1) {
    return { model: models[0]!, reason: "Model tunggal tersedia" };
  }

  // Filter out duplicate .litertlm suffix if a clean alias exists
  const cleanModels = models.filter((m) => !m.endsWith(".litertlm") || !models.includes(m.replace(/\.litertlm$/, "")));
  const pool = cleanModels.length > 0 ? cleanModels : models;

  // 1. Vision turns strongly prefer Gemma 4 multimodal models
  if (hasActiveImages) {
    const gemma4 = pool.filter(isGemma4).sort((a, b) => modelSizeRank(b) - modelSizeRank(a));
    if (gemma4.length > 0) {
      return { model: gemma4[0]!, reason: "Vision multimodal" };
    }
  }

  // 2. Heavy reasoning, coding, architecture, or Multi-Agent Council -> largest capable model
  const needsHeavyReasoning =
    mode === "council" ||
    mode === "agent" ||
    prompt.length > 260 ||
    /(arsitektur|refactor|debug|algoritma|audit|analisis mendalam|bandingkan|roadmap|mermaid|```|sql|typescript|swift|python)/i.test(
      prompt,
    );

  const sortedBySize = [...pool].sort((a, b) => {
    const diff = modelSizeRank(b) - modelSizeRank(a);
    if (diff !== 0) return diff;
    return Number(isGemma4(b)) - Number(isGemma4(a));
  });

  if (needsHeavyReasoning) {
    return { model: sortedBySize[0]!, reason: "Penalaran mendalam" };
  }

  // 3. Fast everyday chat / quick GenUI -> prefer balanced fast Gemma 4 E2B (or smallest >= 2B)
  const fastGemma4 = pool
    .filter((m) => isGemma4(m) && modelSizeRank(m) <= 22)
    .sort((a, b) => modelSizeRank(b) - modelSizeRank(a));
  if (fastGemma4.length > 0) {
    return { model: fastGemma4[0]!, reason: "Respons cepat" };
  }

  const fastAny = [...pool]
    .filter((m) => modelSizeRank(m) >= 18)
    .sort((a, b) => modelSizeRank(a) - modelSizeRank(b));
  if (fastAny.length > 0) {
    return { model: fastAny[0]!, reason: "Respons cepat" };
  }

  return { model: defaultModel || pool[0]!, reason: "Default" };
}
