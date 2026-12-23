import type { ArtifactItem, StoredMessage } from "./types";

const FENCE_REGEX = /```([a-zA-Z0-9_.-]*)\s*\n?([\s\S]*?)```/g;

export function isChartCodeLanguage(language: string): boolean {
  return ["chart", "chartjs", "chart.js", "chart-js"].includes(language.toLowerCase().trim());
}

export function normalizeFencedCode(code: string): string {
  return code.replace(/\n$/, "");
}

/**
 * Mendeteksi apakah isi blok `json` / `js` adalah objek konfigurasi Chart.js yang valid
 * sehingga tetap terender otomatis sebagai grafik interaktif meski model lupa memakai tag ```chartjs.
 */
function looksLikeChartJsConfig(lang: string, trimmed: string): boolean {
  if (!["", "json", "jsonc", "javascript", "js", "ts", "typescript", "text"].includes(lang)) {
    return false;
  }
  if (!trimmed.startsWith("{") && !/^(?:const|let|var|export)\s+/.test(trimmed)) {
    return false;
  }
  const hasChartType =
    /["']?type["']?\s*:\s*["'](?:bar|line|pie|doughnut|donut|radar|polarArea|scatter|bubble)["']/i.test(
      trimmed,
    );
  const hasDataShape =
    /["']?datasets["']?\s*:/.test(trimmed) &&
    (/["']?data["']?\s*:/.test(trimmed) || /["']?labels["']?\s*:/.test(trimmed));
  return hasChartType && hasDataShape;
}

export function classifyVisualCodeBlock(
  langRaw: string,
  code: string,
): "mermaid" | "html" | "svg" | "chart" | "markdown" | null {
  const lang = langRaw.toLowerCase().trim();
  const trimmed = code.trim();
  if (lang === "markdown" || lang === "md") {
    const hasMarkdownStructure =
      /^#{1,6}\s/.test(trimmed) ||
      /^[-*+]\s/.test(trimmed) ||
      /^\d+\.\s/.test(trimmed) ||
      /^\|.*\|$/m.test(trimmed) ||
      /^>\s/.test(trimmed) ||
      /```/.test(trimmed) ||
      /\$\$/.test(trimmed);
    if (hasMarkdownStructure || trimmed.length > 0) return "markdown";
  }
  if (
    lang === "mermaid" ||
    /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|mindmap|timeline|gitGraph)\b/i.test(
      trimmed,
    )
  ) {
    return "mermaid";
  }
  if (isChartCodeLanguage(lang) || looksLikeChartJsConfig(lang, trimmed)) return "chart";
  if (lang === "html" || /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return "html";
  }
  if (lang === "svg" || /^<svg[\s>]/i.test(trimmed)) return "svg";
  return null;
}

export function extractOpenUISource(content: string): {
  isOpenUI: boolean;
  source: string;
  beforeText?: string;
  afterText?: string;
} {
  const fencedRegex = /```(?:openui-lang|openui_lang|openui)\s*\n?([\s\S]*?)```/i;
  const fenced = fencedRegex.exec(content);
  if (fenced?.[1]) {
    const startIdx = fenced.index;
    const endIdx = startIdx + fenced[0].length;
    const beforeText = content.slice(0, startIdx).trim();
    const afterText = content.slice(endIdx).trim();
    return {
      isOpenUI: true,
      source: fenced[1].trim(),
      beforeText: beforeText || undefined,
      afterText: afterText || undefined,
    };
  }

  // Unclosed streaming OpenUI fence
  const openFenceRegex = /```(?:openui-lang|openui_lang|openui)\s*\n?([\s\S]+)$/i;
  const openFenced = openFenceRegex.exec(content);
  if (openFenced?.[1]) {
    const beforeText = content.slice(0, openFenced.index).trim();
    return {
      isOpenUI: true,
      source: openFenced[1].trim(),
      beforeText: beforeText || undefined,
    };
  }

  const trimmed = content.trim();
  if (
    /^root\s*=\s*[A-Z][A-Za-z0-9_]*\s*\(/.test(trimmed) ||
    (/(?:^|\n)root\s*=\s*[A-Z][A-Za-z0-9_]*\s*\(/.test(trimmed) &&
      /^(\$[a-zA-Z_][a-zA-Z0-9_]*\s*=|[a-zA-Z_][a-zA-Z0-9_]*\s*=\s*(?:Query|Mutation|[A-Z]))/.test(
        trimmed,
      ))
  ) {
    return { isOpenUI: true, source: trimmed };
  }
  return { isOpenUI: false, source: content };
}

export function extractArtifactsFromMessages(messages: StoredMessage[]): ArtifactItem[] {
  const artifacts: ArtifactItem[] = [];

  for (const msg of messages) {
    if (msg.role !== "assistant" || !msg.content.trim()) continue;

    // 1. Check OpenUI Generative UI block
    const openui = extractOpenUISource(msg.content);
    if (openui.isOpenUI && openui.source.length > 12) {
      const titleMatch = openui.source.match(/Title\(\s*"([^"]+)"/);
      artifacts.push({
        id: `${msg.id}-openui`,
        messageId: msg.id,
        title: titleMatch?.[1] ?? "Komponen Generative UI",
        kind: "openui",
        language: "openui-lang",
        content: openui.source,
      });
    }

    // 2. Check fenced code / html / svg blocks
    let blockIdx = 0;
    for (const match of msg.content.matchAll(FENCE_REGEX)) {
      const lang = (match[1] ?? "").toLowerCase().trim();
      const code = normalizeFencedCode(match[2] ?? "");
      if (!code.trim() || lang === "openui-lang" || lang === "openui_lang" || lang === "openui") continue;

      blockIdx++;
      const visualKind = classifyVisualCodeBlock(lang, code);
      let kind: ArtifactItem["kind"] = visualKind ?? "code";
      let title = lang ? `Kode ${lang.toUpperCase()} #${blockIdx}` : `Cuplikan Kode #${blockIdx}`;

      if (kind === "mermaid") {
        title = `Diagram Mermaid #${blockIdx}`;
      } else if (kind === "chart") {
        title = `Grafik Chart.js #${blockIdx}`;
      } else if (kind === "html") {
        const hTitle = code.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim();
        title = hTitle || `Pratinjau HTML #${blockIdx}`;
      } else if (kind === "svg") {
        title = `Grafis SVG #${blockIdx}`;
      } else if (lang === "markdown" || lang === "md") {
        kind = "markdown";
        const heading = code.match(/^#\s+(.+)$/m)?.[1]?.trim();
        title = heading || `Dokumen Markdown #${blockIdx}`;
      }

      if (
        code.split("\n").length >= 3 ||
        kind === "html" ||
        kind === "svg" ||
        kind === "mermaid" ||
        kind === "chart"
      ) {
        artifacts.push({
          id: `${msg.id}-block-${blockIdx}`,
          messageId: msg.id,
          title,
          kind,
          language: lang || "text",
          content: code,
        });
      }
    }
  }

  return artifacts;
}

export function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function exportThreadAsMarkdown(
  title: string,
  messages: StoredMessage[],
): string {
  const lines: string[] = [
    `# ${title}`,
    "",
    `_Diekspor dari EduVis Chrome On-Device AI Studio pada ${new Intl.DateTimeFormat("id-ID", { dateStyle: "full", timeStyle: "short" }).format(new Date())}_`,
    "",
    "---",
    "",
  ];

  for (const msg of messages) {
    const roleLabel = msg.role === "user" ? "## Pengguna" : "## Asisten Chrome On-Device AI";
    lines.push(roleLabel);
    if (msg.metrics) {
      lines.push(
        `> Model: \`${msg.metrics.model}\` · Mode: \`${msg.metrics.mode}\` · ${msg.metrics.tokensPerSec} tok/s · ${msg.metrics.outputTokens} token`,
      );
      lines.push("");
    }
    if (msg.attachments.length > 0) {
      lines.push(
        `Lampiran: ${msg.attachments.map((a) => `\`${a.name}\``).join(", ")}`,
      );
      lines.push("");
    }
    if (msg.reasoning) {
      lines.push("<details><summary>Proses Penalaran</summary>");
      lines.push("");
      lines.push(msg.reasoning);
      lines.push("");
      lines.push("</details>");
      lines.push("");
    }
    lines.push(msg.content);
    lines.push("");
    lines.push("---");
    lines.push("");
  }

  return lines.join("\n");
}
