"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { englishUiMessages } from "./localization-messages";

export type AppLocale = "id" | "en";

interface LocaleContextValue {
  locale: AppLocale;
  setLocale: (locale: AppLocale) => void;
}

const STORAGE_KEY = "litert_openui_locale";
let activeLocale: AppLocale = "id";

const englishCopy: Record<string, string> = {
  ", kartu suara, dan Mode Live.": ", voice cards, and Live Mode.",
  "(Anonim — pilih pemenang untuk buka)": "(Anonymous — choose a winner to reveal)",
  "). Model A dan Model B akan menjalankan model yang sama.": "). Model A and Model B will run the same model.",
  "+ Simpan v": "+ Save version",
  "+ Tambah": "+ Add",
  "+ Tambah item...": "+ Add item...",
  "✦ Jelaskan Perbedaan dengan AI": "✦ Explain the Differences with AI",
  "✦ Tanya AI tentang Node Ini": "✦ Ask AI About This Node",
  "100% Lokal": "100% Local",
  "100% lokal di perangkat — cocok untuk OCR dokumen, papan tulis, atau objek nyata": "100% local on-device — ideal for document OCR, whiteboards, or real-world objects",
  "A Lebih Baik": "A Is Better",
  "Abaikan saran memori": "Dismiss memory suggestion",
  "agar LiteRT-LM menyusun dialog Rani & Budi, lalu dengarkan dengan": "to have LiteRT-LM compose a dialogue between Rani and Budi, then listen with",
  "AI belum menyertakan baris data untuk tabel ini.": "The AI did not include any data rows for this table.",
  "Aksi cepat untuk lampiran": "Quick actions for attachments",
  "Aksi lainnya": "More actions",
  "Aktifkan atau matikan Kamera Live": "Toggle the live camera",
  "Ambil foto kamera untuk Gemma 4 Vision": "Capture a photo for Gemma 4 Vision",
  "Ambil Foto untuk Analisis Vision LiteRT-LM": "Capture a photo for LiteRT-LM vision analysis",
  "Ambil lewat kamera perangkat": "Capture with the device camera",
  "Area percakapan": "Conversation area",
  "Arena Model Lokal (A/B Side-by-Side)": "Local Model Arena (A/B Side-by-Side)",
  "Arena model: bandingkan jawaban dari dua model lokal untuk prompt yang sama.": "Model arena: compare answers from two local models using the same prompt.",
  "Arena Perbandingan 2 Model Lokal": "Local Two-Model Comparison Arena",
  "Atau ketik pesan langsung di sini...": "Or type a message here...",
  "Auto-Baca TTS aktif · Klik untuk hentikan suara": "TTS auto-read is on · Click to stop playback",
  "Auto-RAG Dokumen Lokal": "Local Document Auto-RAG",
  "Auto: kirim ucapan setelah jeda hening dan dengarkan lagi setelah jawaban.": "Automatic: send speech after a pause and resume listening after the reply.",
  "Automasi Berkala Lokal & Inbox": "Local Scheduled Automations & Inbox",
  "B Lebih Baik": "B Is Better",
  "Bagikan Layar untuk Vision Live": "Share your screen for live vision",
  "Bandingkan 2 model LiteRT-LM berurutan lengkap dengan benchmark TTFT & tok/s.": "Compare two LiteRT-LM models sequentially, including TTFT and tokens/second benchmarks.",
  "Batal": "Cancel",
  "Batal (Esc)": "Cancel (Esc)",
  "Batalkan": "Cancel",
  "Belum ada dokumen RAG lokal. Unggah dokumen di sidebar kiri atau pilih sumber Chat / Topik Kustom.": "No local RAG documents yet. Upload documents in the left sidebar or choose Chat / Custom Topic as the source.",
  "Belum ada event OpenUI": "No OpenUI events yet",
  "Belum ada memori tersimpan.": "No memories saved yet.",
  "Belum ada Mini-App yang dipin. Klik tombol": "No Mini-Apps are pinned yet. Click the button",
  "Belum ada output console dari sandbox HTML.": "No console output from the HTML sandbox yet.",
  "Belum ada riwayat tersimpan. Mulai chat baru di sebelah kanan.": "No saved conversations yet. Start a new chat on the right.",
  "Belum ada sesi pengguna terdaftar.": "No registered user sessions yet.",
  "Benchmark Model Lokal": "Local Model Benchmark",
  "Berbagi Jaringan Wi-Fi / LAN": "Wi-Fi / LAN Sharing",
  "Berlaku untuk tombol": "Applies to the button",
  "Blok kode, halaman HTML/SVG, dan komponen Generative UI dari percakapan akan otomatis muncul di sini agar bisa dipratinjau, disalin, atau diunduh secara terpisah.": "Code blocks, HTML/SVG pages, and Generative UI components from conversations appear here automatically so you can preview, copy, or download them individually.",
  "Buat alur multi-tahap kustom Anda sendiri (gunakan": "Create your own multi-step workflow (use",
  "Buka / Tutup Studio Canvas & Inspector": "Open / Close Canvas & Inspector Studio",
  "Buka Command Palette (Command K)": "Open Command Palette (Command K)",
  "Buka dari HP, iPad, atau laptop di Wi-Fi yang sama (": "Open on a phone, iPad, or laptop on the same Wi-Fi network (",
  "Buka di Canvas": "Open in Canvas",
  "Buka diagram dalam popup": "Open diagram in a popup",
  "Buka kamera": "Open camera",
  "Cakupan Dokumen": "Document Scope",
  "Cari fitur, manfaat, atau tips...": "Search features, benefits, or tips...",
  "Cari percakapan...": "Search conversations...",
  "Cari perintah, model, persona, atau riwayat percakapan": "Search commands, models, personas, or conversation history",
  "Cari riwayat percakapan": "Search conversation history",
  "Cetak / Simpan PDF (WYSIWYG)": "Print / Save PDF (WYSIWYG)",
  "Cetak atau simpan percakapan sebagai PDF": "Print or save the conversation as a PDF",
  "Coba lagi": "Try again",
  "Coba Lagi": "Try Again",
  "Coba Model Lain": "Try Another Model",
  "Contoh: Selalu jawab ringkas dengan TypeScript...": "Example: Always respond concisely using TypeScript...",
  "dan": "and",
  "dan panggil langsung lewat": "and call it directly using",
  "Data yang ditampilkan pada grafik": "Data displayed in the chart",
  "di bawah jawaban AI untuk menyimpan kutipan penting di sini.": "below an AI response to save important quotes here.",
  "di composer.": "in the composer.",
  "Dihentikan": "Stopped",
  "Dikte suara offline": "Offline voice dictation",
  "Dikte suara offline (Indonesian ASR ONNX)": "Offline voice dictation (Indonesian ASR ONNX)",
  "Disimpan di localStorage browser ini tanpa enkripsi, tidak di basis data aplikasi, dan dikirim ke server aplikasi lalu Google saat mode Gemini dipilih. Gunakan key yang dibatasi untuk Gemini API.": "Stored unencrypted in this browser's localStorage, not in the app database, and sent to the app server and then Google when Gemini mode is selected. Use an API key restricted to the Gemini API.",
  "dokumen ·": "documents ·",
  "Dokumen Lokal (RAG)": "Local Documents (RAG)",
  "Dokumen OCR": "OCR Document",
  "Editor perbaikan lokal OpenUI": "Local OpenUI Repair Editor",
  "EduVis Chrome On-Device AI Studio · Percakapan": "EduVis Chrome On-Device AI Studio · Conversation",
  "Eksekusi dihentikan sebelum model menghasilkan jawaban.": "Execution stopped before the model generated a response.",
  "Ekspor atau pulihkan seluruh chat, memori, workflow kustom, dan server MCP dalam 1 file JSON lokal.": "Export or restore all chats, memories, custom workflows, and MCP servers in a single local JSON file.",
  "Ekspor Percakapan": "Export Conversation",
  "Ekspor percakapan (.md)": "Export conversation (.md)",
  "Ekspor percakapan sebagai Markdown": "Export conversation as Markdown",
  "Event GenUI akan muncul di sini saat OpenUI merender atau memproses stream.": "GenUI events will appear here when OpenUI renders or processes a stream.",
  "Filter folder percakapan": "Filter conversation folders",
  "Gagal memuat data tool lokal.": "Failed to load local tool data.",
  "Gagal merender detail grafik:": "Failed to render chart details:",
  "Gagal merender grafik:": "Failed to render chart:",
  "Gagal merender Mermaid:": "Failed to render Mermaid:",
  "Ganti kamera depan / belakang": "Switch front / rear camera",
  "Hanya 1 model aktif (": "Only one model is active (",
  "Hapus": "Delete",
  "Hapus Database Sesi Ini": "Delete This Session Database",
  "Hapus kutipan favorit": "Remove favorite quote",
  "Hapus memori": "Delete memory",
  "Hapus Mini-App": "Delete Mini-App",
  "Hapus percakapan ini": "Delete this conversation",
  "Hapus semua percakapan, bookmark, dokumen RAG, dan memori sesi ini?": "Delete all conversations, bookmarks, RAG documents, and memories in this session?",
  "Hapus sesi": "Delete session",
  "Hardware & Database Lokal": "Local Hardware & Database",
  "HTTPS LAN belum aktif; tautan tidak dapat disalin. Jalankan aplikasi dalam mode berbagi LAN untuk mengaktifkan port HTTPS.": "HTTPS LAN is not active, so the link cannot be copied. Run the app in LAN sharing mode to enable the HTTPS port.",
  "Jalankan": "Run",
  "Kapabilitas Lokal": "Local Capabilities",
  "Kategori memori": "Memory category",
  "Kecepatan Suara": "Speech Speed",
  "Kelola percakapan, dokumen RAG, dan memori yang terisolasi per browser atau perangkat LAN.": "Manage conversations, RAG documents, and memories isolated per browser or LAN device.",
  "Kelola sesi percakapan pengguna": "Manage user conversation sessions",
  "Keluar dari Mode Fokus / Zen (⌘⇧F)": "Exit Focus / Zen Mode (⌘⇧F)",
  "Keluar dari Mode Live": "Exit Live Mode",
  "Keluar Zen": "Exit Zen",
  "Kembali ke Sesi Natif": "Back to Native Session",
  "Ketik perintah, ganti model, atau cari riwayat chat...": "Type a command, switch models, or search chat history...",
  "Ketik pesan di mode Live": "Type a message in Live Mode",
  "Kirim pesan": "Send message",
  "Kirim pesan (Enter)": "Send message (Enter)",
  "Kirim teks ke Live": "Send text to Live",
  "Klik": "Click",
  "Klik panah untuk memindahkan kartu": "Click an arrow to move the card",
  "Klik tombol": "Click the button",
  "Klik untuk melihat diagram lebih besar": "Click to view a larger diagram",
  "Klik untuk melihat grafik lebih detail": "Click to view the chart in more detail",
  "Klik untuk menghapus gambar": "Click to remove image",
  "Knowledge Graph Lokal (": "Local Knowledge Graph (",
  "Lampirkan dokumen atau gambar": "Attach a document or image",
  "Lampirkan gambar untuk uji model Vision": "Attach an image to test the vision model",
  "Lampirkan PDF, Word, Excel, PPTX, kode, atau gambar": "Attach a PDF, Word, Excel, PPTX, code, or image",
  "Lebih Cepat": "Faster",
  "Lepaskan File untuk Dianalisis Lokal": "Drop files for local analysis",
  "Lihat status server LiteRT-LM lokal": "View local LiteRT-LM server status",
  "LiteRT Live · Suara & Vision Real-Time": "LiteRT Live · Real-Time Voice & Vision",
  "Live: percakapan suara langsung dengan dukungan mikrofon dan kamera.": "Live: real-time voice conversation with microphone and camera support.",
  "Maksimal 60 event disimpan sementara di memori. Isi respons dan detail error tidak ditampilkan atau dikirim ke layanan luar.": "Up to 60 events are temporarily kept in memory. Response contents and error details are not shown or sent to external services.",
  "Manual: tekan mikrofon lagi untuk mengirim; tidak lanjut mendengarkan otomatis.": "Manual: press the microphone again to send; listening does not resume automatically.",
  "Masukkan 1 prompt untuk dibandingkan oleh 2 model lokal...": "Enter one prompt to compare across two local models...",
  "Masukkan topik atau tempel catatan singkat untuk didiskusikan Rani & Budi...": "Enter a topic or paste brief notes for Rani and Budi to discuss...",
  "Interupsi & tanya Rani dan Budi (mis. 'Apa contoh nyatanya?')...": "Interrupt and ask Rani and Budi (e.g. 'What's a real-world example?')...",
  "MCP Hub Lokal (Model Context Protocol)": "Local MCP Hub (Model Context Protocol)",
  "memori": "memories",
  "Memori": "Memories",
  "Memori Lokal Lintas-Chat": "Cross-Chat Local Memories",
  "Memuat Mini-App tersimpan...": "Loading saved Mini-Apps...",
  "Memuat sesi...": "Loading sessions...",
  "Muat ulang daftar model LiteRT-LM": "Reload the LiteRT-LM model list",
  "Muat ulang daftar model": "Reload the model list",
  "Dipilih otomatis oleh Auto-Model Router": "Automatically selected by the Auto-Model Router",
  "Model Terdaftar (": "Registered Models (",
  "Nama server (mis. Filesystem MCP)": "Server name (e.g. Filesystem MCP)",
  "Neural Lokal — Cepat (ONNX)": "Local Neural Voice — Fast (ONNX)",
  "Neural Lokal — VITS": "Local Neural Voice — VITS",
  "Komponen mengalami error runtime:": "Component runtime error:",
  "Error JS:": "JS error:",
  "Lihat output mentah model": "View raw model output",
  "Adu 2 Model": "Compare Two Models",
  "Penalaran Model": "Model Reasoning",
  "Terakhir aktif": "Last active",
  "Sesi aktif": "Active session",
  "Menghasilkan respons dari": "Generating response from",
  "Menginisialisasi kamera...": "Initializing camera...",
  "Meninjau percakapan dari sesi:": "Viewing conversations from session:",
  "Menjalankan query lokal...": "Running local query...",
  "Menunggu giliran setelah Model A selesai...": "Waiting for Model A to finish...",
  "Mermaid, SVG, grafik, dan rumus ikut diekspor. Skrip pada pratinjau HTML tidak dijalankan; PDF paling mendekati tampilan chat.": "Mermaid, SVG, charts, and formulas are included in exports. Scripts in HTML previews are not executed; PDF best preserves the chat layout.",
  "Minta AI menyempurnakan & memperbaiki artifact ini": "Ask AI to refine and repair this artifact",
  "Minta AI ubah artifact ini (mis. tambah tombol dark mode / export CSV)...": "Ask AI to edit this artifact (e.g. add a dark-mode button / CSV export)...",
  "Mode percakapan dan kecepatan bicara": "Conversation mode and speaking speed",
  "Mode Percakapan Suara & Vision Live": "Live Voice & Vision Conversation Mode",
  "Muat file CSV/TSV lokal untuk eksplorasi tabel, statistik kolom otomatis, dan 1-klik grafik GenUI.": "Load a local CSV/TSV file to explore tables, generate column statistics, and create a GenUI chart in one click.",
  "Navigasi Percakapan dan Dokumen Lokal": "Conversation and Local Document Navigation",
  "OpenUI Inspect Lokal": "Local OpenUI Inspector",
  "Output Generative UI belum memenuhi skema:": "Generative UI output does not match the schema:",
  "Output mencapai batas token dan terpotong sebelum selesai.": "Output reached the token limit and was truncated before completion.",
  "pada kartu Generative UI mana pun di chat untuk menyimpannya di sini beserta state": "on any Generative UI card in chat to save it here along with its state",
  "Panel Inspector dan Artifacts": "Inspector & Artifacts Panel",
  "PDF, Word (.docx), Excel (.xlsx), CSV, PowerPoint, Gambar (Vision), atau Kode": "PDF, Word (.docx), Excel (.xlsx), CSV, PowerPoint, images (vision), or code",
  "Pengaturan suara": "Voice settings",
  "Pengaturan suara dan kecepatan Live": "Live voice and speed settings",
  "Perbaikan lokal belum valid:": "The local repair is not valid:",
  "Perbaiki Diagram otomatis": "Repair diagram automatically",
  "Perbaiki Error JS": "Fix JS Error",
  "Perbaiki JS": "Fix JS",
  "Perbaiki JSON Grafik": "Fix Chart JSON",
  "Perbaiki lokal": "Repair locally",
  "Perbaiki Otomatis": "Auto-fix",
  "Perbaiki UI otomatis": "Auto-fix UI",
  "Perbandingan dengan versi awal artifact": "Comparison with the original artifact version",
  "Percakapan": "Conversations",
  "percakapan ·": "conversations ·",
  "Peta Knowledge Graph Lokal": "Local Knowledge Graph Map",
  "Pilih dokumen RAG": "Choose RAG documents",
  "Pilih Jawaban Ini": "Choose This Answer",
  "Pilih model lalu klik": "Choose a model, then click",
  "Pilih Model LiteRT-LM": "Select LiteRT-LM Model",
  "Pilih suara TTS": "Select TTS voice",
  "Pindah": "Move",
  "Pindah ke kolom kanan": "Move to the right column",
  "Pindah ke kolom kiri": "Move to the left column",
  "Pintasan &amp; Hints Cepat": "Shortcuts & Quick Tips",
  "Podcast audio: ubah percakapan atau dokumen menjadi dialog 2 host dengan TTS lokal.": "Audio podcast: turn a conversation or document into a two-host dialogue with local TTS.",
  "Pratinjau Generative UI tidak dapat dirender karena output model belum memenuhi skema komponen:": "The Generative UI preview cannot render because the model output does not match the component schema:",
  "Prompt untuk perbandingan Arena": "Prompt for the Arena comparison",
  "Rak Mini-App Lokal (SQLite)": "Local Mini-App Shelf (SQLite)",
  "Rekam langsung dari mikrofon atau unggah file WAV lokal untuk transkripsi 100% offline via": "Record from the microphone or upload a local WAV file for fully offline transcription using",
  "Riwayat percakapan": "Conversation history",
  "Sambungkan server MCP HTTP lokal (khusus localhost / LAN) untuk memperluas alat Agent.": "Connect a local MCP HTTP server (localhost / LAN only) to extend Agent tools.",
  "Semua Dokumen": "All Documents",
  "semua model LiteRT-LM yang terpasang di Mac ini dalam 1 klik.": "all LiteRT-LM models installed on this Mac in one click.",
  "Server LiteRT-LM belum aktif atau belum memiliki model yang dimuat.": "The LiteRT-LM server is not running or has no loaded model.",
  "Sesi Ini": "This Session",
  "Sesi Ini + Global": "This Session + Global",
  "Sesi ini belum memiliki percakapan.": "This session has no conversations.",
  "Simpan": "Save",
  "Simpan &amp; Kirim Ulang (⌘↵)": "Save & Resend (⌘↵)",
  "Simpan ke Memori (": "Save to Memory (",
  "Simpan ke Memori Lokal": "Save to Local Memory",
  "Simpan ke Memori Lokal: &ldquo;": "Save to Local Memory: “",
  "Simpan ke RAG": "Save to RAG",
  "Simpan Persona Kustom": "Save Custom Persona",
  "Simpan preferensi, gaya bahasa, atau konteks proyek agar otomatis diingat di semua percakapan (100% offline).": "Save preferences, writing style, or project context to remember automatically across conversations (fully offline).",
  "Simpan sebagai Mini-App Lokal di SQLite": "Save as a Local Mini-App in SQLite",
  "Simpan Template": "Save Template",
  "Simpan tugas AI berkala (mis. briefing proyek/RAG) dan jalankan kapan saja ke Inbox lokal.": "Save recurring AI tasks (e.g. project/RAG briefings) and run them anytime into the local Inbox.",
  "Simpan Versi &amp; Jalankan Pratinjau": "Save Version & Run Preview",
  "Simpan versi snapshot saat ini": "Save the current snapshot version",
  "Simpan Workflow Kustom": "Save Custom Workflow",
  "SQLite Lokal": "Local SQLite",
  "Suara &amp; Engine TTS Global": "Global Voice & TTS Engine",
  "Suara Budi:": "Budi voice:",
  "Suara Default": "Default Voice",
  "Suara Rani:": "Rani voice:",
  "Sumber sitasi dokumen": "Document citation source",
  "Tambah": "Add",
  "Tambah API key": "Add API key",
  "Tambahkan beberapa API key untuk rotasi otomatis. Setelah disimpan, suara Gemini Online tersedia untuk Chat (Bacakan / Auto-Read), Mode Live, dan Podcast Studio dengan fallback otomatis ke TTS lokal.": "Add multiple API keys for automatic rotation. Once saved, Gemini Online voices are available for Chat (Read Aloud / Auto-Read), Live Mode, and Podcast Studio, with automatic fallback to local TTS.",
  "Tambahkan memori atau unggah dokumen RAG untuk memetakan hubungan pengetahuan secara visual.": "Add memories or upload RAG documents to visualize knowledge relationships.",
  "Tanyakan langsung ke AI: &ldquo;": "Ask AI directly: “",
  "Telemetri Sesi Ini": "This Session's Telemetry",
  "Tema Tampilan": "Appearance Theme",
  "Tempel 2 versi teks, kode, atau draf dokumen untuk melihat perbedaan baris demi baris &amp; analisis AI 1-klik.": "Paste two versions of text, code, or a document draft to compare line by line and run one-click AI analysis.",
  "Tidak ada antarmuka Wi-Fi/LAN aktif terdeteksi.": "No active Wi-Fi/LAN interface detected.",
  "Tidak ada perintah atau percakapan yang cocok.": "No matching commands or conversations.",
  "Tools Agent Lokal (Mode Agent)": "Local Agent Tools (Agent Mode)",
  "Transkrip percakapan langsung": "Live conversation transcript",
  "TTS Auto-Baca sedang berbunyi. Klik untuk menghentikan suara.": "TTS auto-read is playing. Click to stop playback.",
  "TTS Lokal": "Local TTS",
  "Tulis gaya jawaban, peran, atau aturan khusus model...": "Write an answer style, role, or custom model instructions...",
  "Tulis pesan untuk LiteRT-LM": "Write a message to LiteRT-LM",
  "Tutup": "Close",
  "Tutup Arena Model": "Close Model Arena",
  "Tutup Command Palette": "Close Command Palette",
  "Tutup kamera": "Close camera",
  "Tutup manajemen sesi": "Close session management",
  "Tutup navigasi": "Close navigation",
  "Tutup panel inspector": "Close inspector panel",
  "Tutup pesan error": "Dismiss error message",
  "Tutup pintasan": "Close shortcuts",
  "Tutup Podcast Studio": "Close Podcast Studio",
  "Tutup popup": "Close popup",
  "Tutup pratinjau gambar": "Close image preview",
  "Tutup saran mode": "Close mode suggestion",
  "Tutup transkrip": "Close transcript",
  "Ubah ▾": "Edit ▾",
  "Ubah chat, PDF/dokumen, atau topik menjadi dialog audio 2 host (Rani & Budi).": "Turn a chat, PDF/document, or topic into a two-host audio dialogue (Rani & Budi).",
  "Ubah judul percakapan": "Rename conversation",
  "Ubah ukuran teks percakapan": "Change conversation text size",
  "Ubah, ringkas, terjemahkan, atau konversi jawaban": "Edit, summarize, translate, or convert the response",
  "Uji suara TTS lokal saat ini": "Test the current local TTS voice",
  "Ukuran teks percakapan": "Conversation text size",
  "Unduh .html": "Download .html",
  "Unduh .md": "Download .md",
  "Unduh Backup (.json)": "Download Backup (.json)",
  "Unduh file artifact": "Download artifact file",
  "Unduh file HTML": "Download HTML file",
  "Unduh gambar": "Download image",
  "Unduh Naskah (.md)": "Download Script (.md)",
  "Unggah 1 folder dokumen sekaligus ke RAG": "Upload an entire document folder to RAG",
  "Unggah PDF, Word (.docx), Excel (.xlsx), PPTX, CSV, JSON, atau kode untuk RAG lokal 100% offline.": "Upload PDF, Word (.docx), Excel (.xlsx), PPTX, CSV, JSON, or code for fully offline local RAG.",
  "untuk melihat perbandingan live di sini.": "to see a live comparison here.",
  "Versi jawaban berikutnya": "Next response version",
  "Voice-to-Notes (ASR 100% Offline)": "Voice-to-Notes (Fully Offline ASR)",
  "Workspace AI lokal berbasis LiteRT-LM dengan Generative UI, Agent, RAG dokumen, dan Canvas interaktif. Privat 100% di perangkat Anda.": "A local LiteRT-LM AI workspace with Generative UI, Agent, document RAG, and an interactive Canvas. Local workspace data stays on your device; optional cloud features are separate.",
};

const LocaleContext = createContext<LocaleContextValue | null>(null);

const htmlEntities: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&ldquo;": "“",
  "&rdquo;": "”",
  "&hellip;": "…",
  "&nbsp;": "\u00a0",
  "&#39;": "'",
};

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|apos|ldquo|rdquo|hellip|nbsp|#39);/g, (entity) => htmlEntities[entity] ?? entity);
}

export function translateUi(text: string, locale: AppLocale = activeLocale): string {
  if (locale === "en") {
    const leading = text.match(/^\s*/)?.[0] ?? "";
    const trailing = text.match(/\s*$/)?.[0] ?? "";
    const key = text.trim();
    const decoded = decodeHtmlEntities(key);
    const translated =
      englishCopy[text] ??
      englishCopy[key] ??
      englishCopy[decoded] ??
      englishUiMessages[text] ??
      englishUiMessages[key] ??
      englishUiMessages[decoded];
    if (translated) return `${leading}${translated}${trailing}`;
  }
  return decodeHtmlEntities(text);
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<AppLocale>("id");

  const setLocale = useCallback((nextLocale: AppLocale) => {
    activeLocale = nextLocale;
    document.documentElement.lang = nextLocale;
    try {
      window.localStorage.setItem(STORAGE_KEY, nextLocale);
    } catch (error) {
      console.error("Could not save the selected language.", error);
    }
    setLocaleState(nextLocale);
  }, []);

  useEffect(() => {
    let storedLocale: string | null = null;
    try {
      storedLocale = window.localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      console.error("Could not read the saved language.", error);
    }
    if (storedLocale !== "id" && storedLocale !== "en") return;
    const restoredLocale: AppLocale = storedLocale;
    const restoreLocale = window.setTimeout(() => {
      activeLocale = restoredLocale;
      setLocaleState(restoredLocale);
    }, 0);
    return () => window.clearTimeout(restoreLocale);
  }, []);

  useEffect(() => {
    activeLocale = locale;
    document.documentElement.lang = locale;
  }, [locale]);

  const value = useMemo(() => ({ locale, setLocale }), [locale, setLocale]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const value = useContext(LocaleContext);
  if (!value) {
    throw new Error("useLocale must be used within LocaleProvider.");
  }
  return value;
}
