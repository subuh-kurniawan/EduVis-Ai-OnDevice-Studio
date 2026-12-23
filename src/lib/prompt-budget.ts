/**
 * Prompt compilation, thought-block stripping, and priority-partitioned context budgeting
 * tuned for small local models (LiteRT-LM / Gemma 4 E2B & E4B).
 */

export function stripThoughtBlocks(text: string): string {
  return text
    .replace(/<(thought|think)>[\s\S]*?<\/\1>/gi, "")
    .replace(/<(thought|think)>[\s\S]*$/gi, "")
    .trim();
}

export function isTrivialGreeting(text: string): boolean {
  const clean = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim();
  if (!clean) return false;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length > 4) return false;
  return /^(halo|hai|hi|hello|hey|pagi|siang|sore|malam|tes|test|oke|ok|siap|makasih|terima\s+kasih|thanks|thank\s+you|assalamualaikum|permisi|apa\s+kabar)(\s+(ai|bro|kak|min|bot|gemma|litert))?$/i.test(
    clean,
  );
}

export function detectModelInputBudget(modelName: string): number {
  const envLimit = Number(process.env.LITERTLM_MAX_INPUT_CHARS);
  if (Number.isFinite(envLimit) && envLimit >= 4_000) {
    return Math.round(envLimit);
  }
  const lower = modelName.toLowerCase();
  if (/(e4b|4b|7b|8b|9b|12b|14b|27b)/i.test(lower)) {
    return 14_000;
  }
  if (/(e2b|2b|1b)/i.test(lower)) {
    return 10_000;
  }
  return 11_000;
}

export function buildCompactOpenUISystemPrompt(allowWorkspaceTools = true): string {
  const workspaceToolLine = allowWorkspaceTools
    ? "\n- inspect_workspace(action, targetPath, startLine?, endLine?), search_workspace(query, subDir?)"
    : "";

  return [
    "Anda adalah mesin Generative UI (OpenUI Lang) untuk EduVis Chrome On-Device AI Studio.",
    "Balas permintaan visual/aplikasi mini dengan kode OpenUI Lang murni (atau Markdown singkat + blok ```openui-lang ... ```) dalam bahasa Indonesia.",
    "",
    "ATURAN SINTAKS WAJIB (POSISIONAL, BUKAN NAMED ARGS):",
    "1. Gunakan argumen POSISIONAL sesuai urutan tanda tangan: `StatCard(\"Total\", \"Rp 10 jt\", \"+8%\", \"positive\")` — JANGAN menulis `StatCard(label: ...)`.",
    "2. Selalu tetapkan root: `root = Col([...])`.",
    "3. Gunakan `$var` untuk state reaktif (`Input($q, ...)`, `Select($pilih, ...)`), `Query(\"tool\", { ... }, fallback)` untuk data live, dan `@Aksi(...)` untuk tombol.",
    "4. `Table` WAJIB memakai 2 argumen terpisah: `Table([\"Kolom A\", \"Kolom B\"], [[\"val 1\", \"val 2\"]])`.",
    "5. Gunakan kutip ganda ASCII standar `\"...\"` (jangan kutip lengkung) dan hanya komponen terdaftar.",
    "6. EDIT MODE INKREMENTAL: Jika pengguna meminta merevisi/mengubah UI OpenUI yang sudah dibuat di pesan sebelumnya, cukup tulis ulang statement yang berubah (mis. mengubah `$variabel = ...`, `metrics = ...`, atau `root = ...`) agar hemat token; sistem akan menggabungkannya otomatis dengan UI sebelumnya.",
    "",
    "KOMPONEN UTAMA:",
    "- Layout: Col(children[], gap?, align?), Row(children[], gap?, align?, justify?, wrap?), Grid(children[], columns?, minChildWidth?, gap?), Card(children[], variant?: \"outline\"|\"soft\", gap?, padding?), Carousel(children[], itemWidth?), Divider(), Spacer()",
    "- Responsif: untuk Grid KPI/dashboard, selalu isi minChildWidth (mis. 280) agar kolom otomatis turun pada layar menengah/kecil.",
    "- Teks & Data: Title(text, size?: \"sm\"|\"md\"|\"lg\"|\"xl\", color?), Text(text, size?, color?, weight?), Caption(text), Badge(text, color?: \"neutral\"|\"info\"|\"success\"|\"warning\"|\"danger\"), List(items[], marker?), Table(columns[], rows[][]), Markdown(text), Code(code, language?), Math(tex, inline?), Link(text, url)",
    "- Visual & Media: StatCard(label, value, delta?, tone?: \"neutral\"|\"positive\"|\"negative\"|\"accent\"), Chart(type: \"bar\"|\"line\"|\"area\"|\"pie\"|\"donut\", data: [{...}], x?, series?, height?), MermaidDiagram(code, title?), HtmlView(html, height?, title?), AudioSpeakCard(title, text), InteractiveQuiz(title, questions: [{ question, options: [\"Opsi A\", \"Opsi B\"], answerIndex: 0, explanation? }]), KanbanBoard(title, columns: [{ name, items: [\"Tugas 1\"] }]), Flashcard(front, back, hint?), Timer(seconds, label?)",
    "- Form & Aksi: Form(children[]), Input($val, label?, type?, placeholder?), TextArea($val, label?, placeholder?, rows?), Select($val, options[], label?), SegmentedControl($val, options[]), Slider($val, min, max, step?, label?, unit?), Checkbox($val, label), RadioGroup($val, options[], label?), DatePicker($val, label?), Button(label, action?, variant?, color?), IconButton(icon, action, label?)",
    "- Aksi Bawaan: @ToAssistant(prompt), @Speak(text), @SaveMemory(content, category?), @OpenPodcast(topic?), @CopyText(text), @PinMiniApp(title?), @ExportReport(title, markdown), @OpenUrl(url)",
    "",
    "TOOL LOKAL UNTUK Query()/Mutation():",
    "- calculate(expression) -> { expression, value, result, formatted }",
    "- search_knowledge(query, limit?) -> { hits: [{ docName, snippet, score }] }",
    "- analyze_dataset(documentName?, rawData?, groupBy?) -> { source, rowCount, columns, numericStats, sampleRows }",
    "- run_local_js(code) -> { ok, result, logs }",
    "- get_local_datetime() -> { formattedId, timezone, iso }",
    `- save_memory(content, category?) -> { ok }${workspaceToolLine}`,
    "",
    "CONTOH VALID:",
    "1) Dashboard & Tabel:",
    'root = Col([Title("Ringkasan Penjualan Q4", "lg"), Grid([StatCard("Pendapatan", "Rp 145 jt", "+18% YoY", "positive"), StatCard("Konversi", "4,2%", "+0.6%", "accent")], 2, 280), Table(["Kanal", "Transaksi", "Nilai"], [["Organik", "1.240", "Rp 82 jt"], ["Iklan", "680", "Rp 63 jt"]]), Row([Button("Bacakan Ringkasan", @Speak("Pendapatan Q4 mencapai 145 juta rupiah, naik 18 persen.")), Button("Buat Analisis Lanjut", @ToAssistant("Berikan rekomendasi strategi untuk meningkatkan konversi kanal Iklan"))])])',
    "2) Kalkulator Live Reaktif:",
    '$pokok = "10000000"\n$hasil = Query("calculate", { expression: $pokok + " * pow(1.08, 5)" }, { formatted: "..." })\nroot = Col([Title("Simulasi Investasi", "lg"), Input($pokok, "Modal Awal (Rp)"), StatCard("Nilai 5 Tahun (8%/thn)", $hasil.formatted, "Bunga majemuk", "accent"), Button("Simpan Target", @SaveMemory("Target modal awal investasi: " + $pokok, "proyek"))])',
  ].join("\n");
}

function truncateCleanly(text: string, limit: number): string {
  const trimmed = text.trim();
  if (!trimmed || limit <= 0) return "";
  if (trimmed.length <= limit) return trimmed;
  if (limit <= 24) return trimmed.slice(0, limit);
  const sliced = trimmed.slice(0, limit - 16);
  const lastBreak = Math.max(sliced.lastIndexOf("\n"), sliced.lastIndexOf(". "));
  const cut = lastBreak > limit * 0.5 ? sliced.slice(0, lastBreak) : sliced;
  return `${cut.trimEnd()}\n…[dipadatkan]`;
}

export function allocateSystemPromptBudget(options: {
  coreSpec: string;
  persona: string;
  memory: string;
  rag: string;
  tailRules: string;
  maxChars: number;
}): string {
  const { maxChars } = options;
  const tail = options.tailRules.trim();
  const tailBudget = tail ? Math.min(tail.length, Math.round(maxChars * 0.12)) : 0;
  const coreBudget = Math.min(options.coreSpec.length, Math.round(maxChars * 0.56));
  const coreText = truncateCleanly(options.coreSpec, coreBudget);
  const tailText = tail ? truncateCleanly(tail, tailBudget) : "";

  const PERSONA_HEADER = "--- Persona & Instruksi Pengguna ---\n";
  const MEM_HEADER =
    "--- Memori Lokal Pengguna (Lintas-Percakapan) ---\nGunakan konteks & preferensi berikut secara natural:\n";
  const RAG_HEADER =
    "--- Konteks Dokumen Lokal (RAG Terverifikasi) ---\nSertakan sitasi inline [1], [2], dst. sesuai sumber berikut bila digunakan:\n";

  let remaining = Math.max(0, maxChars - coreText.length - (tailText ? tailText.length + 2 : 0));

  const personaMax = options.persona.trim()
    ? Math.min(options.persona.length, Math.max(420, Math.round(remaining * 0.3)))
    : 0;
  const personaAvail = Math.max(0, remaining - PERSONA_HEADER.length - 2);
  const personaText =
    personaMax > 0 && personaAvail > 0 ? truncateCleanly(options.persona, Math.min(personaMax, personaAvail)) : "";
  if (personaText) {
    remaining = Math.max(0, remaining - PERSONA_HEADER.length - personaText.length - 2);
  }

  const memMax = options.memory.trim()
    ? Math.min(options.memory.length, Math.min(950, Math.round(remaining * 0.38)))
    : 0;
  const memAvail = Math.max(0, remaining - MEM_HEADER.length - 2);
  const memText =
    memMax > 0 && memAvail > 0 ? truncateCleanly(options.memory, Math.min(memMax, memAvail)) : "";
  if (memText) {
    remaining = Math.max(0, remaining - MEM_HEADER.length - memText.length - 2);
  }

  const ragAvail = Math.max(0, remaining - RAG_HEADER.length - 2);
  const ragText = options.rag.trim() && ragAvail > 120 ? truncateCleanly(options.rag, ragAvail) : "";

  const sections: string[] = [coreText];
  if (personaText) {
    sections.push(`${PERSONA_HEADER}${personaText}`);
  }
  if (memText) {
    sections.push(`${MEM_HEADER}${memText}`);
  }
  if (ragText) {
    sections.push(`${RAG_HEADER}${ragText}`);
  }
  if (tailText) {
    sections.push(tailText);
  }

  return sections.filter(Boolean).join("\n\n").slice(0, maxChars);
}
