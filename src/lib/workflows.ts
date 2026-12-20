import type { ChatMode } from "./types";

/** Definisi satu tahap di dalam rantai workflow otomatis lokal. */
export interface WorkflowStep {
  label: string;
  mode: ChatMode;
  buildPrompt: (topic: string) => string;
}

/** Rantai workflow multi-tahap 1-klik yang tersedia di Command Palette (⌘K). */
export interface LocalWorkflowChain {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  defaultTopic: string;
  steps: WorkflowStep[];
}

/** Daftar workflow bawaan untuk studi RAG, blueprint produk, dan audit kode. */
export const LOCAL_WORKFLOW_CHAINS: LocalWorkflowChain[] = [
  {
    id: "rag-study-pack",
    title: "Paket Belajar Lengkap",
    subtitle: "Ringkas konsep kunci → Bangun dashboard & kuis interaktif GenUI",
    badge: "2 Tahap · GenUI",
    defaultTopic: "materi utama dari dokumen atau topik yang sedang kita bahas",
    steps: [
      {
        label: "Tahap 1/2 · Ekstraksi Konsep Kunci",
        mode: "agent",
        buildPrompt: (topic) =>
          `Analisis dan rangkum 5 konsep paling penting, definisi ringkas, serta contoh penerapannya untuk topik: ${topic}. Gunakan sumber dokumen RAG jika tersedia.`,
      },
      {
        label: "Tahap 2/2 · Dashboard & Kuis Interaktif",
        mode: "genui",
        buildPrompt: (topic) =>
          `Berdasarkan rangkuman konsep kunci di atas mengenai "${topic}", buat antarmuka OpenUI interaktif lengkap berisi kartu ringkasan KPI, daftar poin penting, dan 4 soal kuis/flashcard evaluasi.`,
      },
    ],
  },
  {
    id: "product-blueprint",
    title: "Blueprint Produk & Arsitektur",
    subtitle: "Tim Agen susun strategi → Diagram Mermaid & tabel roadmap 90 hari",
    badge: "2 Tahap · Tim Agen",
    defaultTopic: "aplikasi AI lokal untuk produktivitas tim",
    steps: [
      {
        label: "Tahap 1/2 · Strategi & Analisis Risiko",
        mode: "council",
        buildPrompt: (topic) =>
          `Rancang strategi produk, target pengguna, fitur MVP, dan mitigasi risiko utama untuk: ${topic}.`,
      },
      {
        label: "Tahap 2/2 · Diagram Arsitektur & Roadmap",
        mode: "chat",
        buildPrompt: (topic) =>
          `Berdasarkan strategi di atas untuk "${topic}", buat diagram arsitektur sistem dalam blok \`\`\`mermaid (flowchart TD) yang valid dan tabel roadmap 90 hari yang konkret.`,
      },
    ],
  },
  {
    id: "code-audit-chain",
    title: "Audit Kode & Rencana Uji",
    subtitle: "Temukan bug & bottleneck → Refactor bersih + checklist pengujian",
    badge: "2 Tahap · Coding",
    defaultTopic: "kode atau modul terakhir yang kita bahas",
    steps: [
      {
        label: "Tahap 1/2 · Audit Bug & Performa",
        mode: "agent",
        buildPrompt: (topic) =>
          `Lakukan audit teknis menyeluruh (bug potensial, keamanan, performa, dan maintainability) untuk: ${topic}.`,
      },
      {
        label: "Tahap 2/2 · Refactor & Test Checklist",
        mode: "chat",
        buildPrompt: (topic) =>
          `Berdasarkan hasil audit di atas untuk "${topic}", berikan versi kode yang sudah di-refactor bersih beserta checklist unit test dan edge-case utama.`,
      },
    ],
  },
];

/**
 * Lightweight local detector for user facts/preferences worth suggesting as Long-Term Memory.
 */
export function extractMemoryCandidate(text: string): { content: string; category: "fakta" | "preferensi" | "proyek" } | null {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length < 14 || clean.length > 260) return null;
  if (clean.startsWith("/")) return null;

  if (/\b(nama saya|panggil saya|saya bekerja sebagai|profesi saya|saya seorang)\b/i.test(clean)) {
    return { content: clean.slice(0, 180), category: "fakta" };
  }
  if (/\b(saya lebih suka|tolong selalu|biasakan menjawab|gunakan bahasa|preferensi saya)\b/i.test(clean)) {
    return { content: clean.slice(0, 180), category: "preferensi" };
  }
  if (/\b(proyek saya|sedang membangun|aplikasi saya|stack saya)\b/i.test(clean)) {
    return { content: clean.slice(0, 180), category: "proyek" };
  }
  return null;
}
