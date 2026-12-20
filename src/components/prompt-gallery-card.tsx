"use client";
import { translateUi } from "@/lib/localization";

import type { ChatMode } from "@/lib/types";
import { useState } from "react";

interface PromptGalleryItem {
  id: string;
  title: string;
  category: "roleplay" | "coding" | "bisnis" | "edukasi";
  mode: ChatMode;
  personaId?: string;
  prompt: string;
}

const PROMPT_GALLERY: PromptGalleryItem[] = [
  {
    id: "rp-hrd",
    title: "Simulasi Wawancara Kerja (HRD)",
    category: "roleplay",
    mode: "chat",
    personaId: "roleplay",
    prompt:
      "Mulai roleplay wawancara kerja untuk posisi Senior Product Engineer. Kamu berperan sebagai pewawancara HRD/Tech Lead yang profesional namun kritis. Ajukan 1 pertanyaan per giliran, tunggu jawaban saya, lalu beri tanggapan realistis.",
  },
  {
    id: "rp-nego",
    title: "Latihan Negosiasi Klien",
    category: "roleplay",
    mode: "chat",
    personaId: "roleplay",
    prompt:
      "Mulai roleplay negosiasi harga proyek software. Kamu berperan sebagai klien yang ingin diskon 30% dan deadline lebih cepat, sementara saya adalah konsultan yang mempertahankan kualitas dan nilai proyek. Mulai dialog pertama.",
  },
  {
    id: "rp-english",
    title: "English Conversation Partner",
    category: "roleplay",
    mode: "chat",
    personaId: "roleplay",
    prompt:
      "Let's roleplay a friendly coffee shop conversation in English to practice my speaking fluency. Stay in character, keep replies concise (2-3 sentences), and at the very end add a brief '(Feedback: ...)' note in Indonesian if I make a grammar mistake.",
  },
  {
    id: "code-review",
    title: "Review Arsitektur & Keamanan Kode",
    category: "coding",
    mode: "agent",
    prompt:
      "Lakukan code review mendalam terhadap kode yang akan saya berikan: cari potensi bug, race condition, celah keamanan, dan berikan versi refactor yang lebih bersih serta mudah diuji.",
  },
  {
    id: "biz-prd",
    title: "Susun PRD & Roadmap 90 Hari",
    category: "bisnis",
    mode: "council",
    prompt:
      "Susun Product Requirements Document (PRD) ringkas lengkap dengan target pengguna, fitur MVP, metrik keberhasilan (KPI), mitigasi risiko, dan roadmap peluncuran 90 hari.",
  },
  {
    id: "edu-flashcard",
    title: "Materi + Kuis Interaktif (GenUI)",
    category: "edukasi",
    mode: "genui",
    prompt:
      "Jelaskan konsep inti dari topik yang saya berikan menggunakan analogi sederhana, lalu bangun antarmuka OpenUI interaktif berisi kartu ringkasan dan 4 soal kuis pilihan ganda.",
  },
];

interface PromptGalleryCardProps {
  onUsePrompt: (prompt: string, mode: ChatMode, personaId?: string) => void;
}

/** Galeri prompt & starter roleplay siap pakai dengan pengisian mode + persona otomatis. */
export function PromptGalleryCard({ onUsePrompt }: PromptGalleryCardProps) {
  const [cat, setCat] = useState<"semua" | PromptGalleryItem["category"]>("semua");

  const items = PROMPT_GALLERY.filter((p) => cat === "semua" || p.category === cat);

  return (
    <div className="ws-panel-card">
      <p className="ws-panel-card__title">{translateUi("Galeri Prompt &amp; Starter Roleplay")}</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "5px", marginBottom: "8px" }}>
        {(
          [
            { id: "semua", label: "Semua" },
            { id: "roleplay", label: "Roleplay" },
            { id: "coding", label: "Coding" },
            { id: "bisnis", label: "Bisnis" },
            { id: "edukasi", label: "Edukasi" },
          ] as const
        ).map((c) => (
          <button
            key={c.id}
            type="button"
            className={`ws-btn-ghost-xs ${cat === c.id ? "ws-btn-autoread-on" : ""}`}
            onClick={() => setCat(c.id)}
          >
            {translateUi(c.label)}
          </button>
        ))}
      </div>
      <div className="ws-mcp-list">
        {items.map((item) => (
          <div key={item.id} className="ws-mcp-item">
            <div className="ws-mcp-item__head">
              <span className="ws-mcp-item__name">{translateUi(item.title)}</span>
              <button
                type="button"
                className="ws-btn ws-btn--sm ws-btn--primary"
                onClick={() => onUsePrompt(translateUi(item.prompt), item.mode, item.personaId)}
              >
                {translateUi("Pakai")}</button>
            </div>
            <div className="ws-mcp-item__url">{translateUi(item.prompt)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
