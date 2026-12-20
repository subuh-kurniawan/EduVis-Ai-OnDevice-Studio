import type { ArtifactItem, ChatMode, StoredMessage } from "./types";

export interface ContextualFollowUp {
  id: string;
  label: string;
  prompt?: string;
  modeOverride?: ChatMode;
  action?: "open-canvas" | "open-podcast" | "save-memory" | "pin-mini-app" | "export-md";
}

function extractTopicLabel(content: string): string {
  // 1. OpenUI Title("...") or InteractiveQuiz("...") or KanbanBoard("...")
  const ouiTitle = content.match(
    /\b(?:Title|InteractiveQuiz|KanbanBoard|AudioSpeakCard)\(\s*"([^"\n]{3,48})"/,
  );
  if (ouiTitle?.[1]) return ouiTitle[1].trim();

  // 2. First Markdown heading
  const mdHeading = content.match(/^#{1,3}\s+([^\n]{3,48})/m);
  if (mdHeading?.[1]) {
    return mdHeading[1].replace(/[*_`[\]]/g, "").trim();
  }

  // 3. First bold phrase
  const bold = content.match(/\*\*([^*\n]{3,36})\*\*/);
  if (bold?.[1]) return bold[1].trim();

  return "";
}

function shortTopic(topic: string, max = 22): string {
  const clean = topic.trim();
  if (!clean) return "";
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function isLikelyEnglish(content: string): boolean {
  const sample = content.replace(/```[\s\S]*?```/g, " ").toLowerCase();
  const enHits = (sample.match(/\b(the|and|with|that|from|this|which|should|because|however)\b/g) ?? []).length;
  const idHits = (sample.match(/\b(yang|dan|dengan|untuk|dari|ini|adalah|dapat|pada|sebagai)\b/g) ?? []).length;
  return enHits >= 6 && enHits > idHits * 2;
}

export function getContextualFollowUps(
  msg: StoredMessage,
  artifacts: ArtifactItem[],
  mode: ChatMode,
): ContextualFollowUp[] {
  const text = msg.content || "";
  const msgArtifacts = artifacts.filter((a) => a.messageId === msg.id);
  const firstArt = msgArtifacts[0];
  const topic = extractTopicLabel(text);
  const topicShort = shortTopic(topic);
  const topicSuffix = topicShort ? ` "${topicShort}"` : "";

  // ─── 1. OpenUI GenUI (Granular by Component Type) ──────────────────────
  if (firstArt?.kind === "openui") {
    const src = firstArt.content || text;

    if (/\bInteractiveQuiz\s*\(/.test(src)) {
      return [
        { id: "pin-app", label: "Pin ke Mini-App", action: "pin-mini-app" },
        {
          id: "harder-quiz",
          label: "+ 5 Soal Lebih Sulit",
          prompt: `Tambahkan 5 soal InteractiveQuiz tingkat lanjut (studi kasus & analisis) untuk topik${topicSuffix || " di atas"} lengkap dengan penjelasan.`,
          modeOverride: "genui",
        },
        {
          id: "flashcard",
          label: "Ubah ke Flashcard",
          prompt: `Buat kartu hafalan Flashcard interaktif dari konsep inti kuis${topicSuffix || " di atas"}.`,
          modeOverride: "genui",
        },
        {
          id: "summary-guide",
          label: "Ringkas Materi Kuis",
          prompt: `Buat lembar ringkasan belajar (cheat sheet) yang rapi untuk seluruh materi pada kuis${topicSuffix || " di atas"}.`,
          modeOverride: "chat",
        },
      ];
    }

    if (/\bKanbanBoard\s*\(/.test(src)) {
      return [
        { id: "pin-app", label: "Pin ke Mini-App", action: "pin-mini-app" },
        {
          id: "kanban-prio",
          label: "+ Prioritas & Estimasi",
          prompt:
            "Perbarui papan Kanban di atas (editMode) dengan menambahkan label prioritas [P1/P2] dan estimasi waktu pada tiap kartu.",
          modeOverride: "genui",
        },
        {
          id: "kanban-timeline",
          label: "Ubah ke Timeline Mermaid",
          prompt: `Konversikan rencana pada papan Kanban${topicSuffix || " di atas"} menjadi diagram alur \`\`\`mermaid flowchart LR per tahap.`,
          modeOverride: "chat",
        },
        { id: "export-md", label: "Ekspor Rencana (.md)", action: "export-md" },
      ];
    }

    if (/\b(?:Query|Mutation|Form|Slider|Input)\s*\(/.test(src)) {
      return [
        { id: "pin-app", label: "Pin ke Mini-App", action: "pin-mini-app" },
        {
          id: "add-scenario",
          label: "+ Skenario Perbandingan",
          prompt:
            "Tambahkan opsi perbandingan 2 skenario berdampingan (editMode) pada aplikasi mini interaktif di atas.",
          modeOverride: "genui",
        },
        { id: "canvas", label: "Buka di Canvas", action: "open-canvas" },
        {
          id: "explain-logic",
          label: "Jelaskan Rumus / Logika",
          prompt: `Jelaskan rumus dan logika di balik aplikasi mini${topicSuffix || " di atas"} secara ringkas.`,
          modeOverride: "chat",
        },
      ];
    }

    if (/\b(?:StatCard|Chart|Table)\s*\(/.test(src)) {
      return [
        { id: "pin-app", label: "Pin ke Mini-App", action: "pin-mini-app" },
        {
          id: "filter-patch",
          label: "+ Tambah Filter Interaktif",
          prompt:
            "Tambahkan kontrol SegmentedControl/Select dengan $variabel (editMode) agar dashboard di atas bisa difilter secara dinamis.",
          modeOverride: "genui",
        },
        {
          id: "insight",
          label: "Analisis Insight & Aksi",
          prompt: `Berikan 3 insight utama dan rekomendasi aksi prioritas dari data${topicSuffix || " di atas"}.`,
          modeOverride: "chat",
        },
        {
          id: "html",
          label: "Konversi ke HTML Live",
          prompt: "Konversikan dashboard OpenUI di atas menjadi halaman ```html standalone interaktif.",
          modeOverride: "chat",
        },
      ];
    }

    return [
      { id: "pin-app", label: "Pin ke Mini-App", action: "pin-mini-app" },
      { id: "canvas", label: "Buka di Canvas", action: "open-canvas" },
      {
        id: "filter",
        label: "+ Tambah Interaksi",
        prompt: "Tambahkan kontrol interaktif ($variabel atau tombol aksi) pada UI di atas secara inkremental.",
        modeOverride: "genui",
      },
      { id: "podcast", label: "Jadi Podcast 2 Host", action: "open-podcast" },
    ];
  }

  // ─── 2. Code / HTML Artifacts ──────────────────────────────────────────
  if (firstArt?.kind === "html" || firstArt?.kind === "code") {
    const isHtml = firstArt.kind === "html";
    return [
      { id: "canvas", label: "Buka di Canvas", action: "open-canvas" },
      {
        id: "test-or-responsive",
        label: isHtml ? "+ Mode Gelap & Responsif" : "+ Tulis Unit Test",
        prompt: isHtml
          ? "Sempurnakan halaman HTML di atas agar mendukung toggle tema terang/gelap dan responsif di layar HP."
          : "Tambahkan unit test dan penanganan edge-case untuk kode di atas.",
        modeOverride: "chat",
      },
      {
        id: "audit",
        label: "Audit Keamanan & Performa",
        prompt: "Tinjau kode di atas untuk potensi bug, celah keamanan, dan peluang optimasi performa.",
        modeOverride: "chat",
      },
      {
        id: "explain-code",
        label: "Jelaskan Alur Kode",
        prompt: "Jelaskan cara kerja kode di atas langkah demi langkah dengan diagram ```mermaid singkat.",
        modeOverride: "chat",
      },
    ];
  }

  // ─── 3. Mermaid / Chart Artifacts ──────────────────────────────────────
  if (firstArt?.kind === "mermaid" || firstArt?.kind === "chart") {
    const isMermaid = firstArt.kind === "mermaid";
    return [
      { id: "canvas", label: "Buka di Canvas", action: "open-canvas" },
      {
        id: "alt-viz",
        label: isMermaid ? "Ubah ke Tabel Peran" : "Analisis Tren & Anomali",
        prompt: isMermaid
          ? "Ringkas setiap komponen pada diagram di atas ke dalam tabel Markdown berisi peran, input/output, dan risikonya."
          : "Analisis tren utama, angka tertinggi/terendah, dan rekomendasi strategis dari grafik di atas.",
        modeOverride: "chat",
      },
      {
        id: "to-genui",
        label: "Buat Dashboard GenUI",
        prompt: `Ubah visualisasi${topicSuffix || " di atas"} menjadi dashboard interaktif OpenUI lengkap dengan StatCard dan tabel ringkas.`,
        modeOverride: "genui",
      },
      { id: "export-md", label: "Unduh (.md)", action: "export-md" },
    ];
  }

  // ─── 4. RAG-Cited Document Responses ───────────────────────────────────
  if (msg.metrics?.ragHits && msg.metrics.ragHits.length > 0) {
    return [
      {
        id: "rag-compare",
        label: "Bandingkan Antar Sumber",
        prompt: "Bandingkan poin-poin penting dari seluruh dokumen sumber di atas dalam bentuk tabel perbandingan bersitasi.",
        modeOverride: "chat",
      },
      {
        id: "rag-quiz",
        label: "Uji Pemahaman Dokumen",
        prompt: `Buat InteractiveQuiz 5 soal berdasarkan isi dokumen sumber${topicSuffix || " di atas"} lengkap dengan penjelasan.`,
        modeOverride: "genui",
      },
      { id: "export-md", label: "Ekspor Ringkasan (.md)", action: "export-md" },
      { id: "podcast", label: "Bahas di Podcast", action: "open-podcast" },
    ];
  }

  // ─── 5. Math / Formula Responses ───────────────────────────────────────
  if (/\$\$[\s\S]+?\$\$|\\frac|\\sum|\\int|\\sqrt/.test(text)) {
    return [
      {
        id: "math-steps",
        label: "Langkah Detail + Contoh",
        prompt: `Berikan 1 contoh soal nyata beserta langkah perhitungan bertahap untuk rumus${topicSuffix || " di atas"}.`,
        modeOverride: "chat",
      },
      {
        id: "math-calc",
        label: "Buat Kalkulator Live",
        prompt: `Buatkan aplikasi kalkulator interaktif OpenUI (dengan Input/Slider dan Query calculate) untuk menghitung rumus${topicSuffix || " di atas"}.`,
        modeOverride: "genui",
      },
      {
        id: "math-quiz",
        label: "Latihan 3 Soal (Kuis)",
        prompt: `Buat InteractiveQuiz 3 soal latihan perhitungan untuk materi${topicSuffix || " di atas"}.`,
        modeOverride: "genui",
      },
      { id: "memory", label: "+ Simpan Rumus ke Memori", action: "save-memory" },
    ];
  }

  // ─── 6. Markdown Table / Structured Data ───────────────────────────────
  if (/\|[^\n]+\|\n\|[\s:-]+\|/.test(text)) {
    return [
      {
        id: "table-chart",
        label: "Visualisasikan Grafik",
        prompt: "Ubah data pada tabel di atas menjadi grafik ```chartjs yang informatif.",
        modeOverride: "chat",
      },
      {
        id: "table-dashboard",
        label: "Buat Dashboard GenUI",
        prompt: `Ubah tabel${topicSuffix || " di atas"} menjadi dashboard OpenUI dengan StatCard dan Table interaktif.`,
        modeOverride: "genui",
      },
      { id: "export-md", label: "Unduh Tabel (.md)", action: "export-md" },
      { id: "memory", label: "+ Simpan ke Memori", action: "save-memory" },
    ];
  }

  // ─── 7. English-Dominant Responses ─────────────────────────────────────
  if (isLikelyEnglish(text)) {
    return [
      {
        id: "translate-id",
        label: "Terjemahkan ke Indonesia",
        prompt: "Terjemahkan jawaban Anda di atas ke bahasa Indonesia yang natural dan rapi.",
        modeOverride: "chat",
      },
      {
        id: "summarize-5",
        label: "Ringkas 5 Poin Inti",
        prompt: "Ringkas poin utama dari penjelasan di atas menjadi 5 butir singkat dalam bahasa Indonesia.",
        modeOverride: "chat",
      },
      {
        id: "en-quiz",
        label: "Buat Kuis Pemahaman",
        prompt: `Buat InteractiveQuiz 5 soal dari materi${topicSuffix || " di atas"}.`,
        modeOverride: "genui",
      },
      { id: "export-md", label: "Unduh (.md)", action: "export-md" },
    ];
  }

  // ─── 8. Long Explanatory / Study Content ───────────────────────────────
  if (text.length >= 850 || mode === "council") {
    return [
      {
        id: "quiz-topic",
        label: topicShort ? `Kuis "${topicShort}"` : "Uji Pemahaman (Kuis)",
        prompt: `Buat InteractiveQuiz 5 soal pilihan ganda untuk menguji pemahaman materi${topicSuffix || " di atas"} lengkap dengan penjelasan.`,
        modeOverride: "genui",
      },
      {
        id: "diagram-topic",
        label: "+ Peta Konsep Mermaid",
        prompt: `Buatkan diagram \`\`\`mermaid (flowchart atau mindmap) yang merangkum alur utama${topicSuffix || " dari penjelasan di atas"}.`,
        modeOverride: "chat",
      },
      {
        id: "tldr",
        label: "Ringkas 5 Poin Inti",
        prompt: "Padatkan penjelasan di atas menjadi 5 poin eksekutif yang paling penting untuk diingat.",
        modeOverride: "chat",
      },
      { id: "podcast", label: "Jadi Podcast 2 Host", action: "open-podcast" },
    ];
  }

  // ─── 9. Short / General Conversational Responses ───────────────────────
  return [
    {
      id: "deep-example",
      label: topicShort ? `Perdalam "${topicShort}"` : "Perdalam + Contoh Nyata",
      prompt: `Perdalam penjelasan${topicSuffix || " di atas"} dengan contoh kasus nyata dan langkah praktis.`,
      modeOverride: "chat",
    },
    {
      id: "diagram",
      label: "+ Visualisasikan Diagram",
      prompt: `Buatkan diagram alur \`\`\`mermaid untuk memvisualisasikan${topicSuffix || " penjelasan di atas"}.`,
      modeOverride: "chat",
    },
    {
      id: "to-kanban-or-quiz",
      label: "Buat Rencana / Kuis",
      prompt: `Ubah topik${topicSuffix || " di atas"} menjadi papan KanbanBoard rencana belajar atau InteractiveQuiz 4 soal.`,
      modeOverride: "genui",
    },
    { id: "memory", label: "+ Simpan ke Memori", action: "save-memory" },
  ];
}
