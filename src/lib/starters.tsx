import type { ChatMode, KnowledgeDocument } from "./types";

export const OPENUI_LOGO = "/openui-logo.svg";

export interface WorkspaceStarter {
  id: string;
  title: string;
  description: string;
  badge: string;
  mode: ChatMode;
  prompt: string;
}

export const WORKSPACE_STARTERS: WorkspaceStarter[] = [
  {
    id: "genui-dashboard",
    title: "Dashboard Interaktif (Generative UI)",
    description: "Susun komponen KPI, diagram, & kartu audio interaktif langsung di dalam chat.",
    badge: "GenUI",
    mode: "genui",
    prompt:
      "Buatkan dashboard OpenUI interaktif berisi 3 kartu KPI penjualan kuartal ini, 1 tabel rincian kategori produk, dan ringkasan audio singkat.",
  },
  {
    id: "canvas-html",
    title: "Aplikasi web HTML interaktif live",
    description: "Auto-render aplikasi mini lengkap dengan pratinjau langsung, konsol JS, & live editor.",
    badge: "HTML Live",
    mode: "chat",
    prompt:
      "Buatkan satu blok kode ```html lengkap (self-contained dengan CSS modern & JS) berisi kalkulator simulasi KPR interaktif dengan slider bunga, tenor, dan hasil cicilan per bulan secara real-time.",
  },
  {
    id: "council-plan",
    title: "Tim Multi-Agen: Rancang strategi produk",
    description: "3 Agen lokal (Perencana → Eksekutor → Peninjau) bekerja berurutan secara transparan.",
    badge: "Tim Agen",
    mode: "council",
    prompt:
      "Rancang roadmap peluncuran aplikasi SaaS edukasi AI lokal untuk sekolah di Indonesia dalam 90 hari, lengkap dengan tabel milestone, arsitektur singkat, dan mitigasi risiko utama.",
  },
  {
    id: "agent-invest",
    title: "Hitung akurat dengan Agent & Tools",
    description: "Kalkulator lokal akurat, analisis dataset CSV/JSON, RAG dokumen, & inspeksi workspace.",
    badge: "Agent",
    mode: "agent",
    prompt:
      "Hitung menggunakan kalkulator lokal berapa nilai investasi awal Rp10.000.000 dengan imbal hasil 8.5% per tahun selama 20 tahun (compound tahunan), lalu buat ringkasan per 5 tahun dengan rumus LaTeX.",
  },
];

export function getContextualStarters(options: {
  mode: ChatMode;
  documents: KnowledgeDocument[];
}): WorkspaceStarter[] {
  const base = [...WORKSPACE_STARTERS];
  const latestDoc = options.documents[0];
  if (latestDoc) {
    base[3] = {
      id: "rag-latest-doc",
      title: `Analisis "${latestDoc.name.slice(0, 28)}"`,
      description: `Ringkas temuan utama & sitasi dari dokumen RAG (${latestDoc.chunkCount} bagian terindeks).`,
      badge: "RAG Lokal",
      mode: "agent",
      prompt: `Cari poin kunci, angka penting, dan ringkasan terstruktur dari dokumen "${latestDoc.name}" lengkap dengan sitasi [1], [2].`,
    };
  }
  // Surface starter matching user's currently active mode first
  return base.sort((a, b) => {
    const aMatch = a.mode === options.mode ? 0 : 1;
    const bMatch = b.mode === options.mode ? 0 : 1;
    return aMatch - bMatch;
  });
}
