"use client";
import { translateUi } from "@/lib/localization";

import { useMemo, useState } from "react";
import type { ChatMode } from "@/lib/types";

type FeatureCategory = "semua" | "ai" | "pengetahuan" | "canvas" | "macos";

interface FeatureGuideItem {
  id: string;
  title: string;
  badge: string;
  category: Exclude<FeatureCategory, "semua">;
  fungsi: string;
  manfaat: string;
  hint: string;
  actionLabel?: string;
  actionTab?: "artifacts" | "memory" | "controls" | "telemetry" | "openui";
  actionPrompt?: string;
  actionMode?: ChatMode;
}

const FEATURES_CATALOG: FeatureGuideItem[] = [
  {
    id: "auto-model",
    title: "Smart Auto-Model Router",
    badge: "✦ Auto",
    category: "ai",
    fungsi: "Memilih model LiteRT-LM lokal paling pas secara otomatis per pertanyaan (cepat, penalaran mendalam, atau Vision) dengan badge alasan transparan.",
    manfaat: "Tidak perlu gonta-ganti model manual—tetap responsif untuk chat singkat dan tajam untuk analisis berat.",
    hint: "Pilih opsi ✦ Auto (Cerdas) pada dropdown model di bar atas.",
  },
  {
    id: "mcp-hub",
    title: "MCP Hub Lokal & Agent Bridge",
    badge: "JSON-RPC · LAN",
    category: "ai",
    fungsi: "Menghubungkan server MCP HTTP lokal (khusus localhost/LAN) dan mengekspos seluruh tool-nya otomatis ke mode Agent & Tim Agen.",
    manfaat: "Memperluas kemampuan AI lokal untuk berinteraksi dengan data, database, atau automasi lokal tanpa cloud.",
    hint: "Tambahkan URL server MCP lokal lalu klik Scan di tab Server.",
    actionLabel: "Buka Tab Server",
    actionTab: "telemetry",
  },
  {
    id: "workflow-chains",
    title: "Workflow Chains & Custom Builder",
    badge: "⌘K · Multi-Tahap",
    category: "ai",
    fungsi: "Menjalankan rantai tugas multi-tahap otomatis (mis. Ekstraksi Konsep → Kuis GenUI) serta membuat workflow kustom sendiri di SQLite.",
    manfaat: "Menghemat waktu untuk pekerjaan berulang—cukup 1 klik untuk alur riset, blueprint produk, atau audit kode.",
    hint: "Tekan ⌘K lalu ketik 'Workflow', atau buat alur kustom dengan variabel {{topic}} di tab Server.",
    actionLabel: "Buat Workflow",
    actionTab: "telemetry",
  },
  {
    id: "hybrid-rag",
    title: "Hybrid RAG & Sitasi [1] Interaktif",
    badge: "BM25 + 3-Gram",
    category: "pengetahuan",
    fungsi: "Pencarian dokumen lokal tahan typo/beda imbuhan dengan pil sitasi [1], [2] yang bisa diklik langsung di dalam balasan AI.",
    manfaat: "Jawaban berbasis dokumen lebih akurat dan sumber aslinya bisa langsung diverifikasi dalam 1 klik.",
    hint: "Unggah PDF/Word/Excel/kode di sidebar kiri, lalu klik angka [1] pada balasan AI untuk melihat kutipan sumber.",
  },
  {
    id: "global-search",
    title: "Pencarian Global Lintas Chat",
    badge: "⌘K · SQLite",
    category: "pengetahuan",
    fungsi: "Mencari kata kunci di seluruh isi pesan yang pernah tersimpan di database SQLite lintas semua sesi percakapan.",
    manfaat: "Menemukan catatan, kode, atau keputusan lama dalam hitungan detik tanpa membuka chat satu per satu.",
    hint: "Tekan ⌘K dan ketik minimal 2 huruf untuk melihat hasil kategori 'Pesan Riwayat'.",
  },
  {
    id: "auto-memory",
    title: "Memori Jangka Panjang & Auto-Memory",
    badge: "1-Klik Simpan",
    category: "pengetahuan",
    fungsi: "Mendeteksi otomatis fakta, preferensi, atau info proyek dari pesan Anda dan menawarkan tombol Simpan ke Memori Lokal.",
    manfaat: "AI semakin personal dan konsisten memahami gaya kerja Anda tanpa perlu diulang di setiap chat baru.",
    hint: "Ketik '/remember <fakta>' atau klik tombol Simpan saat banner saran memori muncul di atas input.",
    actionLabel: "Kelola Memori",
    actionTab: "memory",
  },
  {
    id: "canvas-pro",
    title: "Canvas Studio Pro (Versi & Auto-Fix)",
    badge: "v1 → v2 · HTML",
    category: "canvas",
    fungsi: "Pratinjau langsung HTML/SVG/Mermaid/GenUI lengkap dengan snapshot versi (v1, v2, …), tombol Auto-Fix AI 1-klik, dan Ekspor HTML standalone.",
    manfaat: "Iterasi kode/desain lebih aman tanpa takut kehilangan versi lama dan siap dibagikan sebagai file HTML mandiri.",
    hint: "Klik '+ Simpan vN' sebelum merevisi kode agar bisa kembali ke versi sebelumnya kapan saja.",
    actionLabel: "Buka Canvas",
    actionTab: "artifacts",
  },
  {
    id: "data-studio",
    title: "Data Studio (CSV / TSV Explorer)",
    badge: "Tabel + GenUI",
    category: "canvas",
    fungsi: "Eksplorasi file CSV/TSV lokal dengan filter, sort kolom, statistik numerik otomatis (min/max/rata-rata), dan 1-klik grafik GenUI.",
    manfaat: "Analisis dataset instan tanpa perlu Excel atau menulis skrip Python terlebih dahulu.",
    hint: "Buka tab Canvas → klik 'Buka CSV' → lalu tekan '✦ Analisis & Grafik AI'.",
    actionLabel: "Buka Data Studio",
    actionTab: "artifacts",
  },
  {
    id: "voice-asr",
    title: "Voice-to-Notes (Mikrofon + WAV Offline)",
    badge: "ASR ONNX · TTS",
    category: "canvas",
    fungsi: "Rekam suara langsung dari mikrofon atau unggah file WAV untuk transkripsi 100% offline via sherpa-onnx-zipformer2-id.",
    manfaat: "Ubah catatan suara atau rekaman rapat menjadi transkrip, ringkasan eksekutif, dan action items secara privat tanpa internet.",
    hint: "Buka tab Server → Voice-to-Notes → klik '🎙 Rekam Langsung' (atau unggah .wav), lalu klik '✦ Ringkas & Action Items'.",
    actionLabel: "Buka Voice-to-Notes",
    actionTab: "telemetry",
  },
  {
    id: "macos-superpowers",
    title: "macOS Native: ⌥Space, Dock Drop & Menu Bar",
    badge: "⌥Space · Native",
    category: "macos",
    fungsi: "Pintasan global ⌥Space untuk Quick Ask HUD dari aplikasi mana saja, tarik file ke ikon Dock, serta Ringkas/Terjemahkan Clipboard dari Menu Bar.",
    manfaat: "Bekerja seperti asisten sistem macOS yang selalu siap tanpa perlu berpindah jendela.",
    hint: "Tekan ⌥Space saat membuka browser/dokumen lain, atau tarik file gambar/teks ke ikon aplikasi di Dock.",
  },
  {
    id: "pwa-sync",
    title: "PWA Mobile + Real-Time Multi-Device Sync",
    badge: "SSE · Offline SW",
    category: "macos",
    fungsi: "Bisa dipasang ke Home Screen HP/iPad lewat HTTPS LAN dengan Service Worker offline-first dan sinkronisasi chat real-time via SSE.",
    manfaat: "Mulai riset di Mac lalu lanjutkan di HP/iPad di Wi-Fi yang sama tanpa refresh manual.",
    hint: "Klik 'Bagikan LAN' di toolbar macOS, pindai QR dari HP, lalu pilih 'Add to Home Screen'.",
  },
  {
    id: "benchmark-backup",
    title: "Benchmark Leaderboard & Full Backup",
    badge: "SQLite · JSON",
    category: "macos",
    fungsi: "Menyimpan riwayat kecepatan model lokal (TTFT & tok/s) serta ekspor/pulihkan seluruh workspace ke 1 file JSON portabel.",
    manfaat: "Mudah memilih model tercepat untuk Mac Anda dan memindahkan seluruh data kerja dengan aman ke perangkat lain.",
    hint: "Jalankan benchmark atau unduh backup penuh (.json) langsung dari tab Server.",
    actionLabel: "Buka Benchmark & Backup",
    actionTab: "telemetry",
  },
  {
    id: "roleplay-custom-persona",
    title: "Persona Roleplay & Custom Agent Studio",
    badge: "Roleplay · SQLite",
    category: "ai",
    fungsi: "Preset khusus Roleplay & Simulasi Karakter (tetap in-character antar giliran) plus studio pembuat Persona/Agen kustom tersimpan di SQLite.",
    manfaat: "Ideal untuk latihan wawancara kerja, negosiasi, praktik bahasa, atau membuat asisten spesialis sesuai gaya Anda.",
    hint: "Pilih 'Roleplay & Simulasi Karakter' atau buat Persona Kustom di tab Kontrol.",
    actionLabel: "Buka Persona Studio",
    actionTab: "controls",
  },
  {
    id: "knowledge-graph",
    title: "Interactive Local Knowledge Graph",
    badge: "SVG · RAG + Memori",
    category: "pengetahuan",
    fungsi: "Memetakan keterkaitan antar Dokumen RAG dan Memori Lokal secara visual dalam graf interaktif 100% lokal.",
    manfaat: "Melihat gambaran besar pengetahuan Anda dan langsung bertanya ke AI tentang node mana saja dalam 1 klik.",
    hint: "Buka tab Memori untuk melihat graf interaktif dan klik node untuk menggali detailnya.",
    actionLabel: "Buka Knowledge Graph",
    actionTab: "memory",
  },
  {
    id: "response-versioning",
    title: "Response Versioning (◀ 1/2 ▶)",
    badge: "Regenerate Aman",
    category: "canvas",
    fungsi: "Menyimpan variasi jawaban sebelumnya setiap kali Anda menekan tombol 'Ulangi' sehingga bisa digeser bolak-balik (◀ 1/2 ▶).",
    manfaat: "Bebas mencoba ulang jawaban AI untuk membandingkan kualitas tanpa takut kehilangan jawaban sebelumnya.",
    hint: "Klik 'Ulangi' pada balasan AI mana saja, lalu gunakan tombol ◀ ▶ di sebelahnya.",
  },
  {
    id: "local-automations",
    title: "Local Scheduled Automations & Inbox",
    badge: "Tugas Berkala",
    category: "macos",
    fungsi: "Menyimpan dan menjalankan tugas AI lokal berkala (mis. briefing proyek/RAG) dengan Inbox hasil tersimpan di SQLite.",
    manfaat: "Otomatiskan ringkasan rutin dan baca hasilnya kapan saja langsung di tab Server.",
    hint: "Tambahkan tugas di tab Server → Automasi Berkala Lokal, lalu klik Jalankan.",
    actionLabel: "Buka Automasi",
    actionTab: "telemetry",
  },
  {
    id: "offline-dictation",
    title: "Dikte Mikrofon 100% Offline di Chat",
    badge: "ASR · Tanpa Internet",
    category: "ai",
    fungsi: "Tombol mikrofon di kolom chat utama langsung merekam dan mentranskripsi suara Bahasa Indonesia via sherpa-onnx lokal dengan fallback otomatis ke /api/asr.",
    manfaat: "Mengetik pesan panjang cukup dengan berbicara—100% privat tanpa bergantung pada layanan cloud browser.",
    hint: "Klik ikon mikrofon di kanan bawah kolom chat, bicara, lalu klik lagi untuk langsung masuk ke teks input.",
  },
  {
    id: "zen-mode",
    title: "Zen / Focus Mode & Ukuran Teks Baca",
    badge: "⌘⇧F · A-/A+",
    category: "macos",
    fungsi: "Menyembunyikan sidebar & panel kanan untuk tampilan fokus penuh (760px) ditambah slider ukuran teks percakapan (A- / A+).",
    manfaat: "Nyaman untuk membaca jawaban riset panjang, menulis dokumen, atau sesi roleplay imersif tanpa distraksi.",
    hint: "Tekan ⌘⇧F untuk masuk/keluar Zen Mode, dan klik ikon slider di header untuk mengatur ukuran huruf.",
  },
  {
    id: "prompt-gallery",
    title: "Galeri Prompt & Starter Roleplay 1-Klik",
    badge: "Roleplay · Coding · PRD",
    category: "ai",
    fungsi: "Koleksi prompt siap pakai per kategori (termasuk Simulasi Wawancara HRD, Negosiasi Klien, English Partner, Code Review, PRD, & Kuis GenUI).",
    manfaat: "Langsung memulai skenario kompleks atau roleplay berkualitas tinggi dalam 1 klik tanpa merangkai prompt dari nol.",
    hint: "Buka tab Kontrol → Galeri Prompt & Starter Roleplay → klik 'Pakai' pada skenario yang diinginkan.",
    actionLabel: "Buka Galeri Prompt",
    actionTab: "controls",
  },
  {
    id: "diff-comparator",
    title: "Text & Code Diff Comparator + AI",
    badge: "Diff · + / -",
    category: "canvas",
    fungsi: "Membandingkan 2 versi teks, kode, atau draf kontrak baris demi baris secara lokal dengan sorotan + hijau / - merah dan tombol analisis AI.",
    manfaat: "Mendeteksi perubahan penting secara cepat dan meminta AI menjelaskan dampak perbedaan dalam 1 klik.",
    hint: "Buka tab Canvas → gulir ke Text & Code Diff Comparator → tempel Versi A & B.",
    actionLabel: "Buka Diff Comparator",
    actionTab: "artifacts",
  },
  {
    id: "memo-60fps",
    title: "Streaming 60 FPS (Memo + content-visibility)",
    badge: "Optimasi UI",
    category: "canvas",
    fungsi: "Mengunci render pesan lama dengan React.memo + CSS content-visibility: auto agar hanya pesan aktif yang diproses browser saat streaming.",
    manfaat: "Scroll & animasi tetap mulus 60 FPS meski riwayat percakapan sudah puluhan pesan penuh tabel dan kode.",
    hint: "Aktif otomatis di seluruh percakapan baik di macOS native maupun browser HP.",
  },
  {
    id: "rag-precision",
    title: "RAG Precision Controls (Top-K & Cakupan)",
    badge: "Preset RAG",
    category: "pengetahuan",
    fungsi: "Mengatur jumlah potongan konteks (Top-K 2–10), preset cepat Kode/Fakta (3) vs Narasi Luas (7), dan cakupan dokumen (Sesi Ini vs Semua).",
    manfaat: "Menyeimbangkan presisi jawaban teknis vs keluasan konteks riset tanpa membebani jendela token model lokal.",
    hint: "Buka tab Kontrol → aktifkan Auto-RAG → pilih preset Kode/Fakta atau Narasi/Riset Luas.",
    actionLabel: "Atur Presisi RAG",
    actionTab: "controls",
  },
  {
    id: "model-mention",
    title: "@model Mention Langsung di Chat",
    badge: "@e4b · @auto",
    category: "ai",
    fungsi: "Ketik @e4b, @e2b, @auto, atau nama model di awal pesan untuk memanggil model spesifik hanya pada giliran tersebut.",
    manfaat: "Bisa meminta opini model besar (E4B) di tengah sesi cepat (E2B) tanpa harus mengganti dropdown model utama.",
    hint: "Contoh: ketik '@e4b bandingkan dua arsitektur ini secara kritis' lalu tekan Enter.",
  },
  {
    id: "batch-folder-rag",
    title: "Batch Folder Upload ke RAG (1-Klik)",
    badge: "+ Folder",
    category: "pengetahuan",
    fungsi: "Memilih 1 folder lokal sekaligus untuk mengindeks hingga 15 file dokumen & kode (PDF, DOCX, MD, CSV, TS, PY, dll.) ke Knowledge Base.",
    manfaat: "Memasukkan seluruh dokumentasi proyek atau materi kuliah dalam sekali klik tanpa unggah satu per satu.",
    hint: "Klik tombol '+ Folder' di bagian Dokumen Lokal (RAG) pada sidebar kiri.",
  },
  {
    id: "smart-fork",
    title: "Cabangkan Percakapan (Smart Fork) + Badge",
    badge: "↳ Cabang",
    category: "ai",
    fungsi: "Membuat cabang percakapan baru mulai dari pesan AI mana saja lengkap dengan badge asal cabang (↳ Cabang) di header.",
    manfaat: "Aman bereksperimen dengan arah diskusi atau skenario roleplay berbeda tanpa merusak alur percakapan utama.",
    hint: "Klik menu '•••' di bawah balasan AI mana saja → pilih 'Cabangkan dari sini'.",
  },
  {
    id: "dynamic-tokens",
    title: "Token Output Dinamis & Lanjutkan Kode",
    badge: "2K–8K Otomatis",
    category: "canvas",
    fungsi: "Menyesuaikan batas token output otomatis (2048 untuk tanya singkat, 4096–8192 untuk kode/HTML/GenUI/Tim Agen) + tombol 'Lanjutkan Kode' jika terpotong.",
    manfaat: "Kode panjang, aplikasi HTML lengkap, dan diagram tidak lagi sering terpotong di tengah jalan.",
    hint: "Berjalan otomatis; jika kuota tetap habis di tengah blok kode, klik tombol 'Lanjutkan Kode' di bawah pesan.",
  },
];

const QUICK_HINTS = [
  { keys: "⌥Space", text: "Panggil Quick Ask Liquid Glass HUD dari aplikasi macOS mana saja" },
  { keys: "@e4b / @auto", text: "Panggil model spesifik di awal pesan tanpa mengganti dropdown model" },
  { keys: "⌘⇧F", text: "Aktifkan / keluar Zen Focus Mode untuk baca & tulis bebas distraksi" },
  { keys: "⌘K", text: "Command Palette: cari pesan lintas chat & jalankan Workflow 1-Klik" },
  { keys: "⌘/", text: "Lihat daftar lengkap pintasan keyboard workspace" },
  { keys: "/remember", text: "Simpan fakta/preferensi langsung ke Memori Lokal SQLite" },
  { keys: "/summarize", text: "Ringkas eksekutif seluruh percakapan saat ini secara instan" },
  { keys: "/live · /arena", text: "Buka Mode Live Suara/Vision atau Arena perbandingan 2 model" },
];

interface FeaturesGuidePanelProps {
  onNavigateTab: (tab: "artifacts" | "memory" | "controls" | "telemetry" | "openui") => void;
  onTryPrompt?: (prompt: string, mode?: ChatMode) => void;
}

/**
 * Panel panduan fitur, manfaat, serta hints pintasan langsung di dalam Inspector.
 */
export function FeaturesGuidePanel({ onNavigateTab, onTryPrompt }: FeaturesGuidePanelProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<FeatureCategory>("semua");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FEATURES_CATALOG.filter((item) => {
      if (category !== "semua" && item.category !== category) return false;
      if (!q) return true;
      return (
        translateUi(item.title).toLowerCase().includes(q) ||
        translateUi(item.fungsi).toLowerCase().includes(q) ||
        translateUi(item.manfaat).toLowerCase().includes(q) ||
        translateUi(item.hint).toLowerCase().includes(q) ||
        translateUi(item.badge).toLowerCase().includes(q)
      );
    });
  }, [query, category]);

  return (
    <>
      <div className="ws-panel-card">
        <p className="ws-panel-card__title">{translateUi("Pintasan &amp; Hints Cepat")}</p>
        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          {QUICK_HINTS.map((h) => (
            <div
              key={h.keys}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "8px",
                fontSize: "12px",
                lineHeight: 1.45,
              }}
            >
              <span
                className="ws-telemetry-pill"
                style={{ flexShrink: 0, fontFamily: "var(--font-mono)", fontWeight: 600 }}
              >
                {h.keys}
              </span>
              <span style={{ color: "var(--text-secondary)" }}>{translateUi(h.text)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="ws-panel-card">
        <p className="ws-panel-card__title">
          {translateUi("Ringkasan Fitur &amp; Manfaat (")}{filtered.length}{translateUi("/")}{FEATURES_CATALOG.length}{translateUi(")")}</p>
        <input
          type="search"
          className="ws-input"
          placeholder={translateUi("Cari fitur, manfaat, atau tips...")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ marginBottom: "8px" }}
        />
        <div style={{ display: "flex", flexWrap: "wrap", gap: "5px", marginBottom: "10px" }}>
          {(
            [
              { id: "semua", label: "Semua" },
              { id: "ai", label: "AI & Agen" },
              { id: "pengetahuan", label: "Pengetahuan" },
              { id: "canvas", label: "Canvas & Data" },
              { id: "macos", label: "macOS & LAN" },
            ] as const
          ).map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`ws-btn-ghost-xs ${category === cat.id ? "ws-btn-autoread-on" : ""}`}
              onClick={() => setCategory(cat.id)}
            >
              {translateUi(cat.label)}
            </button>
          ))}
        </div>

        <div className="ws-mcp-list">
          {filtered.map((item) => (
            <div key={item.id} className="ws-mcp-item" style={{ gap: "7px", padding: "10px 11px" }}>
              <div className="ws-mcp-item__head">
                <strong style={{ fontSize: "12.5px", color: "var(--text-primary)" }}>
                  {translateUi(item.title)}
                </strong>
                <span className="ws-mcp-tool-badge">{translateUi(item.badge)}</span>
              </div>
              <div style={{ fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                <strong style={{ color: "var(--text-primary)" }}>{translateUi("Fungsi:")}</strong> {translateUi(item.fungsi)}
              </div>
              <div style={{ fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                <strong style={{ color: "var(--ok, #16a34a)" }}>{translateUi("Manfaat:")}</strong> {translateUi(item.manfaat)}
              </div>
              <div
                style={{
                  fontSize: "11.5px",
                  color: "var(--text-muted)",
                  padding: "6px 8px",
                  borderRadius: "8px",
                  background: "var(--bg-surface)",
                  border: "1px dashed var(--border-subtle)",
                  lineHeight: 1.45,
                }}
              >
                <strong>{translateUi("💡 Hint:")}</strong> {translateUi(item.hint)}
              </div>
              {item.actionLabel && (item.actionTab || (item.actionPrompt && onTryPrompt)) && (
                <div>
                  <button
                    type="button"
                    className="ws-btn ws-btn--sm"
                    onClick={() => {
                      if (item.actionTab) onNavigateTab(item.actionTab);
                      else if (item.actionPrompt && onTryPrompt) {
                        onTryPrompt(translateUi(item.actionPrompt), item.actionMode);
                      }
                    }}
                  >
                    {translateUi(item.actionLabel)}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
