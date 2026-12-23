import { isChartCodeLanguage } from "./artifacts";
import type { StoredMessage } from "./types";

export interface ColumnProfile {
  name: string;
  type: "number" | "date" | "category" | "text";
  nonEmpty: number;
  missing: number;
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  stdDev?: number;
  sum?: number;
  outliers?: number;
  uniqueCount: number;
  topValues?: Array<{ value: string; count: number }>;
}

export interface TabularProfile {
  fileName: string;
  sheetName?: string;
  rowCount: number;
  colCount: number;
  columns: ColumnProfile[];
  sampleRows: string[][];
  suggestedChartJson?: string;
}

/**
 * Parses localized numeric strings cleanly across Indonesian (`Rp 1.500.000,50`,
 * `12,5%`, `(450.000)`), US (`$1,500,000.50`), and plain formats.
 */
export function parseLocalizedNumber(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;

  let negative = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/^(?:Rp|IDR|USD|\$|€|£)\s*/i, "").replace(/%$/, "").trim();
  if (!s) return null;
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }

  // Strip stray spaces
  s = s.replace(/\s+/g, "");
  if (!/^[0-9.,]+$/.test(s)) return null;

  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  let normalized = s;

  if (lastComma !== -1 && lastDot !== -1) {
    // Whichever appears last is the decimal separator
    if (lastComma > lastDot) {
      normalized = s.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = s.replace(/,/g, "");
    }
  } else if (lastComma !== -1) {
    const commaCount = (s.match(/,/g) ?? []).length;
    const afterComma = s.slice(lastComma + 1);
    if (commaCount === 1 && afterComma.length !== 3) {
      normalized = s.replace(",", ".");
    } else if (commaCount === 1 && s.startsWith("0,")) {
      normalized = s.replace(",", ".");
    } else {
      normalized = s.replace(/,/g, "");
    }
  } else if (lastDot !== -1) {
    const dotCount = (s.match(/\./g) ?? []).length;
    const afterDot = s.slice(lastDot + 1);
    if (
      dotCount > 1 ||
      (dotCount === 1 && afterDot.length === 3 && !s.startsWith("0.") && /^[1-9]\d{0,2}\.\d{3}$/.test(s))
    ) {
      // Indonesian thousands separator like "150.000" or "1.500.000" (but NOT "0.123")
      normalized = s.replace(/\./g, "");
    }
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  return negative ? -parsed : parsed;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function profileTabularText(fileName: string, rawText: string): TabularProfile | null {
  const rawLines = rawText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  // Extract first non-empty sheet when Excel/multi-sheet markers exist
  let activeSheetName: string | undefined;
  const lines: string[] = [];
  let collectedFirstSheet = false;

  for (const line of rawLines) {
    const bracketSheet = line.match(/^\[Sheet:\s*([^\]]+)\]$/i);
    const dashSheet = line.match(/^---\s*Sheet:\s*(.+?)\s*---$/i);
    if (bracketSheet || dashSheet) {
      if (collectedFirstSheet && lines.length >= 2) {
        break;
      }
      activeSheetName = (bracketSheet?.[1] || dashSheet?.[1] || "").trim();
      lines.length = 0;
      continue;
    }
    lines.push(line);
    if (lines.length >= 2) collectedFirstSheet = true;
  }

  if (lines.length < 2) return null;

  const first = lines[0]!;
  const commaCount = (first.match(/,/g) ?? []).length;
  const semiCount = (first.match(/;/g) ?? []).length;
  const tabCount = (first.match(/\t/g) ?? []).length;
  const pipeCount = (first.match(/\|/g) ?? []).length;

  let delimiter = ",";
  if (tabCount >= commaCount && tabCount >= semiCount && tabCount > 0) delimiter = "\t";
  else if (semiCount > commaCount && semiCount > 0) delimiter = ";";
  else if (pipeCount > commaCount && pipeCount >= 2) delimiter = "|";
  else if (commaCount === 0) return null;

  const rawHeaders = splitCsvLine(first, delimiter).filter((h, idx, arr) =>
    delimiter === "|" ? !(h === "" && (idx === 0 || idx === arr.length - 1)) : true,
  );
  if (rawHeaders.length < 2) return null;

  const dataRows: string[][] = [];
  for (let i = 1; i < Math.min(lines.length, 3500); i++) {
    const line = lines[i]!;
    if (delimiter === "|" && /^\|?[\s:-]+\|/.test(line)) continue;
    const row = splitCsvLine(line, delimiter).filter((c, idx, arr) =>
      delimiter === "|" ? !(c === "" && (idx === 0 || idx === arr.length - 1)) : true,
    );
    if (row.length >= 2) dataRows.push(row);
  }
  if (dataRows.length === 0) return null;

  const columns: ColumnProfile[] = rawHeaders.map((name, cIdx) => {
    const values = dataRows.map((r) => (r[cIdx] ?? "").trim());
    const nonEmptyVals = values.filter(Boolean);
    const nums = nonEmptyVals
      .map((v) => parseLocalizedNumber(v))
      .filter((n): n is number => n !== null);
    const isNumeric = nonEmptyVals.length > 0 && nums.length / nonEmptyVals.length >= 0.7;
    const uniqueCount = new Set(nonEmptyVals).size;

    if (isNumeric && nums.length > 0) {
      const sorted = [...nums].sort((a, b) => a - b);
      const min = sorted[0]!;
      const max = sorted[sorted.length - 1]!;
      let sum = 0;
      for (const n of nums) sum += n;
      const mean = sum / nums.length;
      const mid = Math.floor(sorted.length / 2);
      const median =
        sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;

      const variance =
        nums.reduce((acc, val) => acc + (val - mean) ** 2, 0) / Math.max(1, nums.length);
      const stdDev = Math.sqrt(variance);

      let outliers = 0;
      if (sorted.length >= 4) {
        const q1 = sorted[Math.floor(sorted.length * 0.25)]!;
        const q3 = sorted[Math.floor(sorted.length * 0.75)]!;
        const iqr = q3 - q1;
        if (iqr > 0) {
          const low = q1 - 1.5 * iqr;
          const high = q3 + 1.5 * iqr;
          outliers = nums.filter((n) => n < low || n > high).length;
        }
      }

      return {
        name: name || `Kolom ${cIdx + 1}`,
        type: "number",
        nonEmpty: nonEmptyVals.length,
        missing: dataRows.length - nonEmptyVals.length,
        min: Number(min.toFixed(2)),
        max: Number(max.toFixed(2)),
        mean: Number(mean.toFixed(2)),
        median: Number(median.toFixed(2)),
        stdDev: Number(stdDev.toFixed(2)),
        sum: Number(sum.toFixed(2)),
        outliers,
        uniqueCount,
      };
    }

    const dateHits = nonEmptyVals.filter((v) =>
      /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})/.test(v),
    ).length;
    const isDate = nonEmptyVals.length > 0 && dateHits / nonEmptyVals.length >= 0.7;

    const counts = new Map<string, number>();
    for (const val of nonEmptyVals) {
      counts.set(val, (counts.get(val) ?? 0) + 1);
    }
    const topValues = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([value, count]) => ({ value, count }));

    const isCategory =
      !isDate &&
      nonEmptyVals.length >= 3 &&
      uniqueCount <= Math.min(20, Math.ceil(nonEmptyVals.length * 0.55));

    return {
      name: name || `Kolom ${cIdx + 1}`,
      type: isDate ? "date" : isCategory ? "category" : "text",
      nonEmpty: nonEmptyVals.length,
      missing: dataRows.length - nonEmptyVals.length,
      uniqueCount,
      topValues,
    };
  });

  // Auto-generate an intelligent Chart.js preview (group-by category sum or time trend)
  const dateColIdx = columns.findIndex((c) => c.type === "date");
  const catColIdx = columns.findIndex((c) => c.type === "category");
  const labelColIdx = columns.findIndex((c) => c.type !== "number");
  const numColIdx = columns.findIndex((c) => c.type === "number");
  let suggestedChartJson: string | undefined;

  if (numColIdx !== -1) {
    let chartType: "bar" | "line" = "bar";
    let labels: string[] = [];
    let values: number[] = [];

    if (catColIdx !== -1 && columns[catColIdx]!.uniqueCount <= 12) {
      const grouped = new Map<string, number>();
      for (const r of dataRows) {
        const key = (r[catColIdx] || "(Kosong)").slice(0, 24);
        const val = parseLocalizedNumber(r[numColIdx] ?? "") ?? 0;
        grouped.set(key, (grouped.get(key) ?? 0) + val);
      }
      const topGroups = Array.from(grouped.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12);
      labels = topGroups.map(([k]) => k);
      values = topGroups.map(([, v]) => Number(v.toFixed(2)));
    } else {
      const slice = dataRows.slice(0, 12);
      if (dateColIdx !== -1) chartType = "line";
      const pickIdx = dateColIdx !== -1 ? dateColIdx : labelColIdx;
      labels = slice.map((r, idx) =>
        pickIdx !== -1 ? (r[pickIdx] || `Baris ${idx + 1}`).slice(0, 22) : `Baris ${idx + 1}`,
      );
      values = slice.map((r) => parseLocalizedNumber(r[numColIdx] ?? "") ?? 0);
    }

    suggestedChartJson = JSON.stringify({
      type: chartType,
      data: {
        labels,
        datasets: [
          {
            label: columns[numColIdx]!.name,
            data: values,
            backgroundColor: "rgba(10, 132, 255, 0.72)",
            borderColor: "#0a84ff",
            borderWidth: 2,
            borderRadius: chartType === "bar" ? 6 : 0,
            tension: chartType === "line" ? 0.3 : 0,
          },
        ],
      },
      options: {
        responsive: true,
        plugins: {
          legend: { display: true },
          title: { display: true, text: `${fileName} — ${columns[numColIdx]!.name}` },
        },
      },
    });
  }

  return {
    fileName,
    ...(activeSheetName ? { sheetName: activeSheetName } : {}),
    rowCount: dataRows.length,
    colCount: columns.length,
    columns,
    sampleRows: dataRows.slice(0, 5),
    suggestedChartJson,
  };
}

export function formatTabularProfileSummary(profile: TabularProfile): string {
  const numFmt = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
  const header = `[Statistik Lengkap ${profile.fileName}${profile.sheetName ? ` · Sheet "${profile.sheetName}"` : ""}: ${profile.rowCount} baris × ${profile.colCount} kolom]`;
  const colSummaries = profile.columns.slice(0, 8).map((c) => {
    if (c.type === "number") {
      return `- ${c.name} (angka): total=${numFmt.format(c.sum ?? 0)}, rata2=${numFmt.format(c.mean ?? 0)}, median=${numFmt.format(c.median ?? 0)}, min=${numFmt.format(c.min ?? 0)}, max=${numFmt.format(c.max ?? 0)}${c.outliers ? `, outlier=${c.outliers}` : ""}`;
    }
    if (c.type === "category" && c.topValues?.length) {
      const tops = c.topValues.slice(0, 3).map((t) => `${t.value}(${t.count})`).join(", ");
      return `- ${c.name} (${c.uniqueCount} kategori): top=${tops}`;
    }
    return `- ${c.name} (${c.type}): ${c.uniqueCount} nilai unik`;
  });
  return `${header}\n${colSummaries.join("\n")}`.slice(0, 750);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface StandaloneHtmlExportOptions {
  renderMath?: (tex: string, display: boolean) => string;
  katexCss?: string;
  renderChart?: (code: string) => string | undefined;
}

function renderInlineMarkdownHtml(
  text: string,
  renderMath?: StandaloneHtmlExportOptions["renderMath"],
): string {
  const protectedHtml: string[] = [];
  const protect = (html: string) => {
    const token = `\uE000${protectedHtml.length}\uE001`;
    protectedHtml.push(html);
    return token;
  };

  let source = text.replace(/`([^`\n]+)`/g, (_, code: string) =>
    protect(`<code>${escapeHtml(code)}</code>`),
  );
  if (renderMath) {
    source = source
      .replace(/\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (_, tex: string) =>
        protect(`<span class="math-inline">${renderMath(tex, false)}</span>`),
      )
      .replace(/\\\(([^)\n]+?)\\\)/g, (_, tex: string) =>
        protect(`<span class="math-inline">${renderMath(tex, false)}</span>`),
      );
  }
  source = source.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)(?:\s+"([^"]*)")?\)/gi,
    (match: string, label: string, href: string, title?: string) => {
      try {
        const url = new URL(href);
        if (url.protocol !== "http:" && url.protocol !== "https:") return match;
        const titleAttribute = title ? ` title="${escapeHtml(title)}"` : "";
        return protect(
          `<a href="${escapeHtml(url.href)}"${titleAttribute} rel="noopener noreferrer">${escapeHtml(label)}</a>`,
        );
      } catch {
        return match;
      }
    },
  );

  const rendered = escapeHtml(source)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__(.+?)__/g, "<strong>$1</strong>")
    .replace(/~~(.+?)~~/g, "<del>$1</del>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/(^|[^_])_([^_\n]+)_(?!_)/g, "$1<em>$2</em>");

  return rendered.replace(/\uE000(\d+)\uE001/g, (_, index: string) =>
    protectedHtml[Number(index)] ?? "",
  );
}

function splitMarkdownTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isMarkdownTableDivider(line: string): boolean {
  const cells = splitMarkdownTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isMarkdownBlockStart(lines: string[], index: number): boolean {
  const line = lines[index]!.trim();
  return (
    /^```/.test(line) ||
    /^#{1,6}\s/.test(line) ||
    /^>/.test(line) ||
    /^(?:-{3,}|\*{3,}|_{3,})$/.test(line) ||
    /^(?:[-*+]|\d+[.)])\s+/.test(line) ||
    (line.includes("|") &&
      index + 1 < lines.length &&
      isMarkdownTableDivider(lines[index + 1]!))
  );
}

function renderMarkdownHtml(
  markdown: string,
  options: StandaloneHtmlExportOptions,
): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index]!;
    const trimmed = line.trim();
    if (!trimmed) {
      index++;
      continue;
    }

    const fence = trimmed.match(/^```([a-zA-Z0-9_.-]*)/);
    if (fence) {
      const codeLines: string[] = [];
      index++;
      while (index < lines.length && !/^```\s*$/.test(lines[index]!.trim())) {
        codeLines.push(lines[index]!);
        index++;
      }
      if (index < lines.length) index++;
      const code = codeLines.join("\n");
      const language = (fence[1] ?? "").toLowerCase();
      const chartImage =
        isChartCodeLanguage(language) && options.renderChart
          ? options.renderChart(code)
          : undefined;
      if (chartImage) {
        blocks.push(
          `<figure class="chart-block"><img src="${escapeHtml(chartImage)}" alt="Grafik Chart.js"></figure>`,
        );
      } else {
        const languageClass = fence[1] ? ` class="language-${fence[1]}"` : "";
        blocks.push(`<pre><code${languageClass}>${escapeHtml(code)}</code></pre>`);
      }
      continue;
    }

    const displayMathStart = trimmed.startsWith("$$") || trimmed.startsWith("\\[");
    if (displayMathStart && options.renderMath) {
      const delimiter = trimmed.startsWith("$$") ? "$$" : "\\[";
      const closingDelimiter = delimiter === "$$" ? "$$" : "\\]";
      const firstClose = trimmed.indexOf(closingDelimiter, delimiter.length);
      let tex = "";
      if (firstClose !== -1) {
        tex = trimmed.slice(delimiter.length, firstClose);
        index++;
      } else {
        const mathLines = [trimmed.slice(delimiter.length)];
        index++;
        while (index < lines.length && !lines[index]!.includes(closingDelimiter)) {
          mathLines.push(lines[index]!);
          index++;
        }
        if (index < lines.length) {
          const closeIndex = lines[index]!.indexOf(closingDelimiter);
          mathLines.push(lines[index]!.slice(0, closeIndex));
          index++;
        }
        tex = mathLines.join("\n");
      }
      blocks.push(`<div class="math-block">${options.renderMath(tex.trim(), true)}</div>`);
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = heading[1]!.length;
      blocks.push(
        `<h${level}>${renderInlineMarkdownHtml(heading[2]!, options.renderMath)}</h${level}>`,
      );
      index++;
      continue;
    }

    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push("<hr>");
      index++;
      continue;
    }

    if (
      trimmed.includes("|") &&
      index + 1 < lines.length &&
      isMarkdownTableDivider(lines[index + 1]!)
    ) {
      const headers = splitMarkdownTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index]!.trim().includes("|")) {
        rows.push(splitMarkdownTableRow(lines[index]!));
        index++;
      }
      const headerHtml = headers
        .map((cell) => `<th scope="col">${renderInlineMarkdownHtml(cell, options.renderMath)}</th>`)
        .join("");
      const rowsHtml = rows
        .map(
          (row) =>
            `<tr>${headers
              .map(
                (_, column) =>
                  `<td>${renderInlineMarkdownHtml(row[column] ?? "", options.renderMath)}</td>`,
              )
              .join("")}</tr>`,
        )
        .join("");
      blocks.push(
        `<div class="table-wrap"><table><thead><tr>${headerHtml}</tr></thead><tbody>${rowsHtml}</tbody></table></div>`,
      );
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (index < lines.length && lines[index]!.trim().startsWith(">")) {
        quoteLines.push(lines[index]!.trim().replace(/^>\s?/, ""));
        index++;
      }
      blocks.push(
        `<blockquote><p>${renderInlineMarkdownHtml(quoteLines.join(" "), options.renderMath)}</p></blockquote>`,
      );
      continue;
    }

    const listMatch = trimmed.match(/^(?:([-*+])|(\d+)[.)])\s+(.+)$/);
    if (listMatch) {
      const ordered = Boolean(listMatch[2]);
      const items: string[] = [];
      while (index < lines.length) {
        const item = lines[index]!.trim().match(/^(?:([-*+])|(\d+)[.)])\s+(.+)$/);
        if (!item || Boolean(item[2]) !== ordered) break;
        items.push(`<li>${renderInlineMarkdownHtml(item[3]!, options.renderMath)}</li>`);
        index++;
      }
      const tag = ordered ? "ol" : "ul";
      blocks.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }

    const paragraph: string[] = [];
    while (
      index < lines.length &&
      lines[index]!.trim() &&
      !isMarkdownBlockStart(lines, index)
    ) {
      paragraph.push(lines[index]!.trim());
      index++;
    }
    if (paragraph.length > 0) {
      blocks.push(`<p>${renderInlineMarkdownHtml(paragraph.join(" "), options.renderMath)}</p>`);
    } else {
      blocks.push(`<p>${renderInlineMarkdownHtml(trimmed, options.renderMath)}</p>`);
      index++;
    }
  }

  return blocks.join("\n");
}

export function buildStandaloneHtmlExport(
  title: string,
  messages: StoredMessage[],
  options: StandaloneHtmlExportOptions = {},
): string {
  const body = messages
    .map((m) => {
      const roleLabel = m.role === "user" ? "Pengguna" : m.metrics?.model || "Chrome On-Device AI";
      const cls = m.role === "user" ? "msg msg-user" : "msg msg-assistant";
      const meta = m.metrics
        ? `<div class="meta">${m.metrics.tokensPerSec} tok/s · ${m.metrics.outputTokens} token${
            m.metrics.ttftMs ? ` · TTFT ${m.metrics.ttftMs}ms` : ""
          }</div>`
        : "";
      return `<article class="${cls}">
  <div class="role">${escapeHtml(roleLabel)}</div>
  <div class="content">${renderMarkdownHtml(m.content, options)}</div>
  ${meta}
</article>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)} — EduVis Chrome On-Device AI Studio</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
    background: #f5f5f7;
    color: #1d1d1f;
    line-height: 1.62;
  }
  .page { max-width: 820px; margin: 32px auto; padding: 0 24px 64px; }
  header {
    display: flex; align-items: center; justify-content: space-between; gap: 16px;
    padding-bottom: 18px; margin-bottom: 26px; border-bottom: 1px solid rgba(0,0,0,0.08);
  }
  h1 { margin: 0; font-size: 22px; letter-spacing: -0.02em; }
  .sub { font-size: 12.5px; color: #6e6e73; margin-top: 4px; }
  .print-btn {
    border: 0; border-radius: 999px; padding: 8px 16px; cursor: pointer;
    background: linear-gradient(135deg, #007aff, #5856d6); color: #fff;
    font-weight: 600; font-size: 13px;
  }
  .msg { margin-bottom: 18px; padding: 14px 18px; border-radius: 16px; }
  .msg-user {
    background: linear-gradient(135deg, #007aff, #5856d6); color: #fff;
    margin-left: 14%; border-bottom-right-radius: 5px;
  }
  .msg-assistant {
    background: #fff; border: 1px solid rgba(0,0,0,0.08);
    box-shadow: 0 2px 8px rgba(0,0,0,0.04);
  }
  .role { font-size: 11.5px; font-weight: 700; opacity: 0.72; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.04em; }
  .content { font-size: 14px; word-break: break-word; }
  .content > :first-child { margin-top: 0; }
  .content > :last-child { margin-bottom: 0; }
  .content h1, .content h2, .content h3, .content h4, .content h5, .content h6 {
    margin: 18px 0 8px; line-height: 1.3; letter-spacing: -0.02em;
  }
  .content h1 { font-size: 20px; }
  .content h2 { font-size: 18px; }
  .content h3 { font-size: 16px; }
  .content h4, .content h5, .content h6 { font-size: 14px; }
  .content p, .content ul, .content ol, .content blockquote, .content pre, .content .table-wrap {
    margin: 0 0 12px;
  }
  .content ul, .content ol { padding-left: 24px; }
  .content li + li { margin-top: 4px; }
  .content blockquote {
    padding: 2px 0 2px 12px; border-left: 3px solid #007aff; color: #515154;
  }
  .content blockquote p { margin: 0; }
  .content .table-wrap { overflow-x: auto; }
  .content table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .content th, .content td {
    padding: 7px 9px; border: 1px solid rgba(0,0,0,0.12); text-align: left; vertical-align: top;
  }
  .content th { background: #f0f0f2; font-weight: 650; }
  .content code {
    padding: 2px 5px; border-radius: 4px; background: #f0f0f2;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em;
  }
  .content pre {
    overflow: auto; padding: 12px; border-radius: 8px; background: #f0f0f2;
    white-space: pre-wrap; overflow-wrap: anywhere;
  }
  .content pre code { padding: 0; background: transparent; font-size: 12px; }
  .content a { color: #0066cc; text-decoration: underline; text-underline-offset: 2px; }
  .content hr { margin: 14px 0; border: 0; border-top: 1px solid rgba(0,0,0,0.12); }
  .content .math-inline { display: inline-block; vertical-align: middle; }
  .content .math-block { margin: 12px 0; overflow-x: auto; text-align: center; }
  .content .chart-block {
    margin: 16px 0; padding: 14px; border: 1px solid rgba(0,0,0,0.1);
    border-radius: 12px; background: #fff; break-inside: avoid;
  }
  .content .chart-block img { display: block; width: 100%; max-height: 520px; object-fit: contain; }
  .meta { font-size: 11px; color: #86868b; margin-top: 10px; font-family: ui-monospace, monospace; }
  @media print {
    body { background: #fff; }
    .print-btn { display: none; }
    .page { margin: 0; max-width: 100%; }
  }
</style>
${options.katexCss ? `<style>${options.katexCss}</style>` : ""}
</head>
<body>
  <div class="page">
    <header>
      <div>
        <h1>${escapeHtml(title)}</h1>
        <div class="sub">Diekspor dari EduVis Chrome On-Device AI Studio (100% Lokal) · ${new Date().toLocaleString("id-ID")}</div>
      </div>
      <button class="print-btn" onclick="window.print()">Cetak / Simpan PDF</button>
    </header>
    ${body}
  </div>
</body>
</html>`;
}
