import type { ChatMode } from "./types";

export interface ResponseTransformPreset {
  id: string;
  label: string;
  description: string;
  modeOverride?: ChatMode;
  buildPrompt: (sourceContent: string) => string;
}

function snippetForTransform(content: string): string {
  return content.trim().slice(0, 3_500);
}

export const RESPONSE_TRANSFORM_PRESETS: ResponseTransformPreset[] = [
  {
    id: "shorter",
    label: "Ringkas & Padat",
    description: "Padatkan menjadi poin-poin inti",
    buildPrompt: (src) =>
      `Ringkas jawaban berikut menjadi 3–5 poin inti yang paling penting, jelas, dan padat tanpa mengurangi makna utamanya:\n\n${snippetForTransform(src)}`,
  },
  {
    id: "detailed",
    label: "Perjelas & Detailkan",
    description: "Tambahkan contoh dan penjelasan mendalam",
    buildPrompt: (src) =>
      `Perjelas dan perdalam jawaban berikut dengan langkah konkret, contoh nyata, dan detail teknis yang relevan:\n\n${snippetForTransform(src)}`,
  },
  {
    id: "simpler",
    label: "Sederhanakan (ELI5)",
    description: "Bahasa awam & analogi sehari-hari",
    buildPrompt: (src) =>
      `Jelaskan ulang jawaban berikut dengan bahasa yang sangat sederhana, mudah dipahami pemula, dan gunakan analogi sehari-hari:\n\n${snippetForTransform(src)}`,
  },
  {
    id: "professional",
    label: "Gaya Profesional",
    description: "Nada formal siap untuk laporan/email",
    buildPrompt: (src) =>
      `Tulis ulang jawaban berikut dengan gaya bahasa formal, terstruktur, dan profesional sehingga siap dipakai untuk laporan atau presentasi kerja:\n\n${snippetForTransform(src)}`,
  },
  {
    id: "translate",
    label: "Terjemahkan (ID ⇄ EN)",
    description: "Otomatis ke Inggris atau Indonesia",
    buildPrompt: (src) =>
      `Deteksi bahasa utama teks berikut. Jika berbahasa Indonesia, terjemahkan ke bahasa Inggris yang natural; jika berbahasa Inggris atau bahasa lain, terjemahkan ke bahasa Indonesia yang natural dan akurat:\n\n${snippetForTransform(src)}`,
  },
  {
    id: "table",
    label: "Ubah ke Tabel",
    description: "Susun sebagai tabel perbandingan rapi",
    modeOverride: "chat",
    buildPrompt: (src) =>
      `Ubah informasi utama dari jawaban berikut menjadi tabel Markdown yang terstruktur rapi (dengan kolom yang jelas) diikuti 2 kalimat kesimpulan:\n\n${snippetForTransform(src)}`,
  },
  {
    id: "mermaid",
    label: "Ubah ke Diagram Mermaid",
    description: "Visualisasikan alur atau konsep",
    modeOverride: "chat",
    buildPrompt: (src) =>
      `Visualisasikan konsep atau alur dari jawaban berikut menjadi diagram \`\`\`mermaid (flowchart TD atau mindmap) yang rapi dan valid, pastikan setiap label dengan spasi/tanda kurung memakai tanda kutip ganda:\n\n${snippetForTransform(src)}`,
  },
  {
    id: "quiz",
    label: "Ubah ke Kuis Interaktif",
    description: "Buat InteractiveQuiz 5 soal dari materi ini",
    modeOverride: "genui",
    buildPrompt: (src) =>
      `Ubah materi dari jawaban berikut menjadi komponen InteractiveQuiz berisi 5 soal pilihan ganda lengkap dengan penjelasan singkat untuk setiap soal:\n\n${snippetForTransform(src)}`,
  },
];

/**
 * Strips Markdown formatting and code fences into clean plain text
 * suitable for pasting into Word, WhatsApp, or email.
 */
export function stripMarkdownToPlainText(markdown: string): string {
  return markdown
    .replace(/```[a-zA-Z0-9_.-]*\n([\s\S]*?)```/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Downloads a single AI response as a standalone .md or .html file.
 */
export function downloadSingleResponseFile(
  content: string,
  format: "md" | "html",
  titleHint = "respon-ai",
): void {
  const safeBase =
    titleHint
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "respon-ai";

  if (format === "md") {
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeBase}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }

  const htmlDoc = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(titleHint)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 820px; margin: 36px auto; padding: 0 20px; line-height: 1.65; color: #1f2937; background: #ffffff; }
    header { border-bottom: 1px solid #e5e7eb; padding-bottom: 12px; margin-bottom: 20px; }
    header h1 { font-size: 18px; margin: 0 0 4px; }
    header p { font-size: 12px; color: #6b7280; margin: 0; }
    pre { white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13.5px; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 12px; padding: 16px; }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(titleHint)}</h1>
    <p>Diekspor dari EduVis LiteRT Studio · ${new Date().toLocaleString("id-ID")}</p>
  </header>
  <pre>${escapeHtml(content)}</pre>
</body>
</html>`;

  const blob = new Blob([htmlDoc], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeBase}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
