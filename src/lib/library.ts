import { CUSTOM_OPENUI_COMPONENTS } from "@/components/openui-custom-components";
import { intelligentComponents } from "@openuidev/intelligent-ui-library";
import {
  createLibrary,
  defineAction,
  type PromptOptions,
  type ToolDescriptor,
} from "@openuidev/react-lang";
import { z } from "zod";

// ─── Custom Host Actions (@Speak, @SaveMemory, @OpenPodcast, @CopyText) ────

export const SpeakAction = defineAction({
  name: "Speak",
  description: "Membacakan teks secara langsung memakai Neural TTS Indonesia 100% lokal.",
  params: z.object({
    text: z.string().describe("Teks yang ingin dibacakan oleh suara lokal."),
  }),
});

export const SaveMemoryAction = defineAction({
  name: "SaveMemory",
  description: "Menyimpan fakta atau preferensi penting ke Memori Lokal SQLite lintas-percakapan.",
  params: z.object({
    content: z.string().describe("Kalimat ringkas yang akan diingat."),
    category: z
      .enum(["profil", "preferensi", "proyek", "fakta"])
      .optional()
      .describe("Kategori memori."),
  }),
});

export const OpenPodcastAction = defineAction({
  name: "OpenPodcast",
  description: "Membuka Studio Podcast 2 Host lokal untuk membahas topik atau percakapan aktif.",
  params: z.object({
    topic: z.string().optional().describe("Topik opsional untuk podcast."),
  }),
});

export const CopyTextAction = defineAction({
  name: "CopyText",
  description: "Menyalin teks atau potongan kode ke clipboard perangkat pengguna.",
  params: z.object({
    text: z.string().describe("Teks yang akan disalin."),
  }),
});

export const PinMiniAppAction = defineAction({
  name: "PinMiniApp",
  description: "Menyimpan aplikasi mini Generative UI aktif ke Rak Mini-App Lokal (SQLite).",
  params: z.object({
    title: z.string().optional().describe("Nama opsional untuk Mini-App yang disimpan."),
  }),
});

export const ExportReportAction = defineAction({
  name: "ExportReport",
  description: "Mengunduh ringkasan atau laporan sebagai file Markdown (.md) lokal.",
  params: z.object({
    title: z.string().describe("Judul/nama file laporan."),
    markdown: z.string().describe("Isi laporan dalam format Markdown."),
  }),
});

export const CUSTOM_OPENUI_ACTIONS = [
  SpeakAction,
  SaveMemoryAction,
  OpenPodcastAction,
  CopyTextAction,
  PinMiniAppAction,
  ExportReportAction,
];

// ─── Component Groups (Built-in + Unlocked + Custom Apple Glass Components) ─

const componentGroups = [
  {
    name: "Layout",
    components: ["Col", "Row", "Grid", "Card", "Carousel", "Popover", "Divider", "Spacer"],
    notes: [
      "Selalu gunakan Col sebagai root. Gunakan Grid, Row, atau Carousel untuk kartu berdampingan yang ringkas.",
      "Gunakan argumen posisi sesuai urutan signature, mis. Col([Text(\"...\")]); jangan menulis argumen bernama seperti children: [...].",
    ],
  },
  {
    name: "Content",
    components: [
      "Title",
      "Text",
      "Caption",
      "Label",
      "Badge",
      "Link",
      "Markdown",
      "Quote",
      "Code",
      "Math",
      "Icon",
      "HtmlView",
    ],
    notes: [
      "Untuk pertanyaan pengetahuan sederhana, cukup gunakan Col([Markdown(\"...\")]) atau jawab langsung dengan teks ringkas.",
      "Gunakan Code untuk potongan kode dan Math untuk rumus matematika.",
    ],
  },
  {
    name: "Data & Visualization",
    components: ["StatCard", "Table", "Chart", "MermaidDiagram", "List", "ListItem"],
    notes: [
      "Gunakan Grid([StatCard(...), StatCard(...)], columns, 280) untuk ringkasan KPI/metrik utama agar kolom turun otomatis pada layar menengah/kecil.",
      "Gunakan MermaidDiagram untuk flowchart/arsitektur interaktif dengan pan/zoom.",
      "Table WAJIB memiliki 2 argumen terpisah: argumen 1 array nama kolom, argumen 2 array baris data. Contoh: Table([\"Sumber\", \"Biaya\"], [[\"Surya\", \"Sedang\"], [\"Angin\", \"Rendah\"]]).",
    ],
  },
  {
    name: "Learning, Media & Utility",
    components: [
      "Flashcard",
      "Timer",
      "Celebration",
      "AudioSpeakCard",
      "InteractiveQuiz",
      "KanbanBoard",
    ],
    notes: [
      "Gunakan InteractiveQuiz untuk kuis pilihan ganda interaktif dengan skor otomatis, KanbanBoard untuk papan tugas/roadmap yang bisa dipindah antar kolom, Flashcard untuk kartu hafalan, Timer untuk fokus, AudioSpeakCard untuk ringkasan suara lokal, dan Celebration saat menyelesaikan latihan.",
    ],
  },
  {
    name: "Forms & Controls",
    components: [
      "Form",
      "Input",
      "TextArea",
      "Select",
      "SegmentedControl",
      "Checkbox",
      "RadioGroup",
      "Slider",
      "DatePicker",
      "Button",
      "IconButton",
    ],
    notes: [
      "Gunakan $variabel untuk state reaktif 2 arah (mis. $tab = \"ringkas\", $nilai = 10) dan @Set / @Reset pada Button.",
      "Setiap Form dapat memakai Button dengan @ToAssistant(\"...\"), @Speak(\"...\"), @SaveMemory(\"...\"), @OpenPodcast(), @CopyText(\"...\"), @PinMiniApp(\"...\"), atau @ExportReport(\"judul\", \"isi markdown\").",
    ],
  },
];

const allowedBuiltinNames = new Set(componentGroups.flatMap((group) => group.components));
const builtinComponents = intelligentComponents.filter((component) =>
  allowedBuiltinNames.has(component.name),
);

export const library = createLibrary({
  id: "litert-studio-openui",
  root: "Col",
  components: [...builtinComponents, ...CUSTOM_OPENUI_COMPONENTS],
  componentGroups,
  actions: CUSTOM_OPENUI_ACTIONS,
});

// ─── Local ToolSpecs for Live Reactive Query() & Mutation() ────────────────

export const LOCAL_OPENUI_TOOLS: ToolDescriptor[] = [
  {
    name: "calculate",
    description: "Menghitung ekspresi matematika, bunga majemuk, dan fungsi ilmiah secara live lokal.",
    inputSchema: {
      type: "object",
      properties: {
        expression: { type: "string", description: "Ekspresi matematika, mis. '10000000 * pow(1.08, 10)'" },
      },
      required: ["expression"],
    },
    outputSchema: {
      type: "object",
      properties: {
        expression: { type: "string" },
        value: { type: "number" },
        result: { type: "number" },
        formatted: { type: "string" },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "analyze_dataset",
    description: "Menganalisis dataset CSV/Excel/JSON lokal untuk jumlah baris, kolom, statistik numerik, dan agregasi grup.",
    inputSchema: {
      type: "object",
      properties: {
        documentName: { type: "string", description: "Nama dokumen CSV/Excel/JSON di Knowledge Base" },
        rawData: { type: "string", description: "Teks CSV/JSON langsung" },
        groupBy: { type: "string", description: "Nama kolom opsional untuk agregasi grup" },
      },
    },
    outputSchema: {
      type: "object",
      properties: {
        source: { type: "string" },
        rowCount: { type: "number" },
        columns: { type: "array", items: { type: "string" } },
        numericStats: { type: "object" },
        sampleRows: { type: "array", items: { type: "object" } },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "search_knowledge",
    description: "Mencari informasi secara live di dokumen RAG lokal (PDF/Word/Excel/Markdown) tersimpan.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Kata kunci pencarian dokumen lokal" },
        limit: { type: "number", description: "Jumlah hasil maksimal (1-8)" },
      },
      required: ["query"],
    },
    outputSchema: {
      type: "object",
      properties: {
        hits: {
          type: "array",
          items: {
            type: "object",
            properties: {
              docName: { type: "string" },
              snippet: { type: "string" },
              score: { type: "number" },
            },
          },
        },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "inspect_workspace",
    description: "Melihat daftar folder atau membaca file sumber di workspace lokal.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "read"] },
        targetPath: { type: "string", description: "Path relatif workspace, mis. 'src/components'" },
      },
      required: ["action", "targetPath"],
    },
    outputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        entries: { type: "array", items: { type: "object" } },
        content: { type: "string" },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "search_workspace",
    description: "Mencari simbol atau teks kode di seluruh file sumber workspace lokal.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Kata kunci kode yang dicari" },
        subDir: { type: "string", description: "Folder awal opsional, mis. 'src'" },
      },
      required: ["query"],
    },
    outputSchema: {
      type: "object",
      properties: {
        count: { type: "number" },
        matches: { type: "array", items: { type: "object" } },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "run_local_js",
    description: "Menjalankan kode JavaScript murni di sandbox lokal aman untuk simulasi data/algoritma.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "Kode JS murni" },
      },
      required: ["code"],
    },
    outputSchema: {
      type: "object",
      properties: {
        ok: { type: "boolean" },
        result: {},
        logs: { type: "array", items: { type: "string" } },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "get_local_datetime",
    description: "Mendapatkan tanggal, jam, dan zona waktu lokal komputer saat ini.",
    inputSchema: { type: "object", properties: {} },
    outputSchema: {
      type: "object",
      properties: {
        formattedId: { type: "string" },
        timezone: { type: "string" },
        iso: { type: "string" },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "save_memory",
    description: "Menyimpan fakta atau preferensi penting ke Memori Lokal SQLite lewat Mutation.",
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string", description: "Fakta atau preferensi yang ingin diingat" },
        category: { type: "string", enum: ["profil", "preferensi", "proyek", "fakta"] },
      },
      required: ["content"],
    },
    outputSchema: {
      type: "object",
      properties: { ok: { type: "boolean" } },
    },
    annotations: { readOnlyHint: false },
  },
];

export const promptOptions: PromptOptions = {
  bindings: true,
  toolCalls: true,
  builtinFunctions: true,
  inlineMode: true,
  editMode: true,
  tools: LOCAL_OPENUI_TOOLS,
  additionalRules: [
    "Jawab dalam bahasa Indonesia kecuali pengguna meminta bahasa lain. Buat UI ringkas dan gunakan hanya komponen yang tersedia.",
    "Dalam inlineMode, Anda dapat langsung menulis kode OpenUI Lang murni ATAU menggabungkan penjelasan Markdown singkat dengan blok ```openui-lang untuk aplikasi mini/visualisasi interaktif.",
    "Dalam editMode, saat pengguna meminta revisi terhadap UI OpenUI sebelumnya, cukup keluarkan statement yang berubah agar hemat token dan digabungkan otomatis.",
    "Manfaatkan Grid([StatCard(...)], columns, 280) untuk ringkasan metrik responsif, MermaidDiagram untuk arsitektur/alur, InteractiveQuiz untuk kuis otomatis, KanbanBoard untuk papan rencana, AudioSpeakCard untuk ringkasan suara lokal, dan $variabel + Query(...) untuk aplikasi mini reaktif live.",
    "Table selalu memakai dua argumen: Table([\"Kolom 1\", \"Kolom 2\"], [[\"isi 1\", \"isi 2\"]]). Jangan pernah menggabungkan header dan baris dalam satu array tunggal.",
    "Gunakan aksi kustom @Speak, @SaveMemory, @OpenPodcast, @CopyText, @PinMiniApp, @ExportReport, atau @ToAssistant saat relevan agar tombol langsung interaktif.",
  ],
  examples: [
    `root = Col([Title("Energi Terbarukan", "lg"), Grid([StatCard("Surya", "Rp 1.200/kWh", "-18% YoY", "positive"), StatCard("Angin", "Rp 1.050/kWh", "-12% YoY", "accent")], 2, 280), Table(["Sumber", "Keunggulan"], [["Surya", "Mudah dipasang"], ["Angin", "Emisi rendah"]])])`,
    `root = Col([Title("Pilih Rencana Belajar", "lg"), Form([Select($level, ["Pemula", "Menengah"], "Tingkat"), Button("Buat Rencana", @ToAssistant("Buatkan rencana belajar untuk saya"))])])`,
  ],
  toolExamples: [
    `$q = "ringkasan"\nresults = Query("search_knowledge", { query: $q, limit: 5 }, { hits: [] })\nroot = Col([Title("Pencarian Dokumen RAG Lokal", "lg"), Input($q, "Cari kata kunci di dokumen lokal..."), List(["Hasil live akan tampil saat kata kunci ditemukan."])])`,
    `$expr = "10000000 * pow(1.08, 10)"\ncalc = Query("calculate", { expression: $expr }, { formatted: "..." })\nroot = Col([Title("Kalkulator Finansial Live", "lg"), Input($expr, "Ekspresi matematika"), StatCard("Hasil Perhitungan", calc.formatted, $expr, "accent"), Button("Bacakan Hasil", @Speak("Hasil perhitungannya adalah " + calc.formatted))])`,
  ],
};
