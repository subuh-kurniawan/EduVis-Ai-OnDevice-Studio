"use client";
import { translateUi } from "@/lib/localization";

import { jsonrepair } from "jsonrepair";
import { copyTextToClipboard } from "@/lib/clipboard";
import type { ArtifactItem } from "@/lib/types";
import { createPortal } from "react-dom";
import {
  buildJsRunnerHtmlDoc,
  buildSandboxedHtmlDoc,
  ensureChartJs,
  ensureHighlightJs,
  ensureKatex,
  ensureMermaid,
  runMermaidTask,
  type ChartJsInstance,
} from "@/lib/vendor-loader";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  CheckIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  LayersIcon,
  PlayIcon,
  RefreshIcon,
  CloseIcon,
  TerminalIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "./icons";

export interface SandboxLogEntry {
  id: string;
  level: "log" | "info" | "warn" | "error";
  text: string;
}

function downloadBlob(filename: string, content: string | Blob, mime = "text/plain;charset=utf-8") {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function VisualPreviewDialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
  }>({ active: false, moved: false, sx: 0, sy: 0, ox: 0, oy: 0 });

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const updateZoom = (delta: number) => {
    setZoom((current) => Math.min(4, Math.max(0.35, Number((current + delta).toFixed(2)))));
  };

  return createPortal(
    <div
      className="ws-zoom-dialog-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="ws-zoom-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="ws-zoom-dialog__bar">
          <strong id={titleId} className="ws-zoom-dialog__title">{title}</strong>
          <div className="ws-zoom-dialog__actions">
            <button type="button" className="ws-icon-btn" aria-label={translateUi("Perkecil")} onClick={() => updateZoom(-0.2)}>
              <ZoomOutIcon size={15} />
            </button>
            <span className="ws-zoom-dialog__zoom">{Math.round(zoom * 100)}{translateUi("%")}</span>
            <button type="button" className="ws-icon-btn" aria-label={translateUi("Perbesar")} onClick={() => updateZoom(0.2)}>
              <ZoomInIcon size={15} />
            </button>
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
            >
              {translateUi("Reset")}</button>
            <button type="button" className="ws-icon-btn" aria-label={translateUi("Tutup popup")} onClick={onClose}>
              <CloseIcon size={15} />
            </button>
          </div>
        </header>
        <div
          className="ws-zoom-dialog__viewport"
          onWheel={(event) => {
            event.preventDefault();
            updateZoom(event.deltaY < 0 ? 0.12 : -0.12);
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            dragRef.current = {
              active: true,
              moved: false,
              sx: event.clientX,
              sy: event.clientY,
              ox: pan.x,
              oy: pan.y,
            };
          }}
          onPointerMove={(event) => {
            if (!dragRef.current.active) return;
            if (!dragRef.current.moved) {
              if (Math.hypot(event.clientX - dragRef.current.sx, event.clientY - dragRef.current.sy) <= 5) {
                return;
              }
              dragRef.current.moved = true;
              event.currentTarget.setPointerCapture(event.pointerId);
            }
            setPan({
              x: dragRef.current.ox + (event.clientX - dragRef.current.sx),
              y: dragRef.current.oy + (event.clientY - dragRef.current.sy),
            });
          }}
          onPointerUp={() => {
            dragRef.current.active = false;
            dragRef.current.moved = false;
          }}
          onPointerCancel={() => {
            dragRef.current.active = false;
            dragRef.current.moved = false;
          }}
        >
          <div
            className="ws-zoom-dialog__content"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          >
            {children}
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
}

async function exportSvgMarkupToPng(svgMarkup: string, filename: string, darkBg: boolean) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, "image/svg+xml");
  const svgEl = doc.querySelector("svg");
  if (!svgEl) return;

  let width = 960;
  let height = 640;
  const vb = svgEl.getAttribute("viewBox");
  if (vb) {
    const parts = vb.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2]! > 0 && parts[3]! > 0) {
      width = Math.ceil(parts[2]!);
      height = Math.ceil(parts[3]!);
    }
  } else {
    const wAttr = parseFloat(svgEl.getAttribute("width") ?? "");
    const hAttr = parseFloat(svgEl.getAttribute("height") ?? "");
    if (wAttr > 0 && hAttr > 0) {
      width = Math.ceil(wAttr);
      height = Math.ceil(hAttr);
    }
  }

  svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  svgEl.setAttribute("width", String(width));
  svgEl.setAttribute("height", String(height));

  const serialized = new XMLSerializer().serializeToString(svgEl);
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;

  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Gagal merender SVG ke PNG."));
    img.src = dataUrl;
  });

  const scale = 2; // Retina 2x export
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(4096, width * scale);
  canvas.height = Math.min(4096, height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = darkBg ? "#0f131c" : "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / width, canvas.height / height);
  ctx.drawImage(img, 0, 0, width, height);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/png"),
  );
  if (blob) downloadBlob(filename, blob, "image/png");
}

type MermaidVisualStyle = "modern" | "neo" | "sketch";

function buildMermaidInitConfig(
  theme: "light" | "dark",
  htmlLabels: boolean,
  visualStyle: MermaidVisualStyle = "modern",
): Record<string, unknown> {
  const isDark = theme === "dark";
  const isNeoGradient = visualStyle === "neo";
  const isSketch = visualStyle === "sketch";

  const mermaidTheme = isNeoGradient
    ? isDark
      ? "neo-dark"
      : "neo"
    : isDark
      ? "redux-dark-color"
      : "redux-color";

  const baseVars = isDark
    ? {
        darkMode: true,
        background: "transparent",
        mainBkg: "#1b2232",
        primaryColor: "#1e293b",
        primaryBorderColor: "#60a5fa",
        primaryTextColor: "#f1f5f9",
        secondaryColor: "#252142",
        secondaryBorderColor: "#a78bfa",
        secondaryTextColor: "#ede9fe",
        tertiaryColor: "#151a27",
        tertiaryBorderColor: "#334155",
        tertiaryTextColor: "#cbd5e1",
        nodeBorder: "#60a5fa",
        textColor: "#f1f5f9",
        lineColor: "#94a3b8",
        edgeLabelBackground: "#1c2231",
        clusterBkg: "#141925",
        clusterBorder: "#3b4761",
        actorBkg: "#1e293b",
        actorBorder: "#60a5fa",
        actorTextColor: "#f1f5f9",
        signalColor: "#94a3b8",
        signalTextColor: "#f1f5f9",
        noteBkgColor: "#2a2310",
        noteBorderColor: "#eab308",
        noteTextColor: "#fef08a",
        borderColorArray: [
          "#60a5fa",
          "#a78bfa",
          "#34d399",
          "#fbbf24",
          "#f472b6",
          "#22d3ee",
          "#818cf8",
          "#fb7185",
        ],
        bkgColorArray: [
          "#172554",
          "#2e1065",
          "#064e3b",
          "#451a03",
          "#500724",
          "#083344",
          "#1e1b4b",
          "#4c0519",
        ],
        pie1: "#60a5fa",
        pie2: "#818cf8",
        pie3: "#34d399",
        pie4: "#fbbf24",
        pie5: "#f472b6",
        pie6: "#22d3ee",
      }
    : {
        darkMode: false,
        background: "transparent",
        mainBkg: "#f8faff",
        primaryColor: "#eff6ff",
        primaryBorderColor: "#3b82f6",
        primaryTextColor: "#0f172a",
        secondaryColor: "#f5f3ff",
        secondaryBorderColor: "#8b5cf6",
        secondaryTextColor: "#1e1b4b",
        tertiaryColor: "#f8fafc",
        tertiaryBorderColor: "#cbd5e1",
        tertiaryTextColor: "#334155",
        nodeBorder: "#3b82f6",
        textColor: "#0f172a",
        lineColor: "#64748b",
        edgeLabelBackground: "#ffffff",
        clusterBkg: "#f8fafc",
        clusterBorder: "#cbd5e1",
        actorBkg: "#eff6ff",
        actorBorder: "#3b82f6",
        actorTextColor: "#0f172a",
        signalColor: "#475569",
        signalTextColor: "#0f172a",
        noteBkgColor: "#fefce8",
        noteBorderColor: "#eab308",
        noteTextColor: "#422006",
        borderColorArray: [
          "#3b82f6",
          "#8b5cf6",
          "#10b981",
          "#f59e0b",
          "#ec4899",
          "#06b6d4",
          "#6366f1",
          "#f43f5e",
        ],
        bkgColorArray: [
          "#eff6ff",
          "#f5f3ff",
          "#ecfdf5",
          "#fffbeb",
          "#fdf2f8",
          "#ecfeff",
          "#eef2ff",
          "#fff1f2",
        ],
        pie1: "#3b82f6",
        pie2: "#6366f1",
        pie3: "#10b981",
        pie4: "#f59e0b",
        pie5: "#ec4899",
        pie6: "#06b6d4",
      };

  return {
    startOnLoad: false,
    suppressErrorRendering: true,
    securityLevel: "strict",
    theme: mermaidTheme,
    look: isSketch ? "handDrawn" : "neo",
    handDrawnSeed: 42,
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif',
    fontSize: 13.5,
    flowchart: {
      useMaxWidth: true,
      htmlLabels,
      curve: "basis",
      padding: 18,
      nodeSpacing: 36,
      rankSpacing: 46,
    },
    sequence: {
      useMaxWidth: true,
      actorMargin: 46,
      boxMargin: 12,
      messageMargin: 38,
      mirrorActors: false,
    },
    themeVariables: {
      ...baseVars,
      radius: 14,
      strokeWidth: isNeoGradient ? 1.75 : 1.5,
      useGradient: isNeoGradient,
      gradientStart: isDark ? "#60a5fa" : "#2563eb",
      gradientStop: isDark ? "#a78bfa" : "#7c3aed",
      nodeShadow: !isSketch,
    },
    themeCSS: `
      .node rect:not([rx]), .node rect[rx="0"], .node rect[rx="3"], .node rect[rx="5"] { rx: 14px; ry: 14px; }
      .node rect, .node polygon, .node circle, .node ellipse, .node path { stroke-width: ${isNeoGradient ? "1.75px" : "1.5px"}; }
      .node polygon { stroke-linejoin: round; }
      .cluster rect { rx: 18px; ry: 18px; stroke-width: 1.35px; stroke-dasharray: ${isSketch ? "none" : "5 3"}; }
      .edgePath .path { stroke-width: 1.75px; stroke-linecap: round; stroke-linejoin: round; opacity: 0.88; }
      .edgeLabel rect { rx: 999px; ry: 999px; opacity: 0.96; }
      .edgeLabel span.edgeLabel { padding: 3px 10px; border-radius: 999px; font-size: 12px; }
      .nodeLabel, .label, .edgeLabel { font-weight: 540; letter-spacing: -0.01em; line-height: 1.4; }
      .cluster-label .nodeLabel { font-weight: 660; font-size: 12px; letter-spacing: 0.015em; }
      .actor { rx: 12px; ry: 12px; }
      .messageLine0, .messageLine1 { stroke-width: 1.65px; stroke-linecap: round; }
    `,
  };
}

function getMermaidTypeLabel(code: string): string {
  const first = code.trim();
  if (/^mindmap\b/i.test(first)) return "MINDMAP";
  if (/^sequenceDiagram\b/i.test(first)) return "SEQUENCE";
  if (/^erDiagram\b/i.test(first)) return "ERD";
  if (/^classDiagram\b/i.test(first)) return "CLASS";
  if (/^stateDiagram\b/i.test(first)) return "STATE";
  if (/^gantt\b/i.test(first)) return "GANTT";
  if (/^pie\b/i.test(first)) return "PIE";
  if (/^timeline\b/i.test(first)) return "TIMELINE";
  if (/^(flowchart|graph)\b/i.test(first)) return "FLOWCHART";
  return "MERMAID";
}

function normalizeFlowchartSeparators(source: string): string {
  return source
    .split("\n")
    .flatMap((line) => {
      if (line.trimStart().startsWith("%%")) return [line];

      const indent = line.match(/^\s*/)?.[0] ?? "";
      const statements: string[] = [];
      let start = 0;
      let depth = 0;
      let quote: "'" | '"' | null = null;
      let escaped = false;

      for (let index = 0; index < line.length; index++) {
        const char = line[index]!;
        const next = line[index + 1];

        if (quote) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === quote) quote = null;
          continue;
        }

        if (char === "%" && next === "%") break;
        if (
          char === '"' ||
          (char === "'" && (index === 0 || /[\[({|]\s*$/.test(line.slice(0, index))))
        ) {
          quote = char;
        }
        else if (char === "[" || char === "(" || char === "{") depth++;
        else if ((char === "]" || char === ")" || char === "}") && depth > 0) depth--;
        else if (char === ";" && depth === 0) {
          const statement = line.slice(start, index).trim();
          if (statement) statements.push(`${indent}${statement}`);
          start = index + 1;
        }
      }

      if (start === 0) return [line];
      const remainder = line.slice(start).trim();
      if (remainder) statements.push(`${indent}${remainder}`);
      return statements.length > 0 ? statements : [""];
    })
    .join("\n");
}

let mermaidRenderSequence = 0;

/**
 * Automatically repairs common Mermaid syntax errors produced by generated diagrams:
 * 1. `subgraph Frontend (Klien Pengguna)` -> `subgraph sg_1["Frontend (Klien Pengguna)"]`
 * 2. Unquoted node labels with parentheses/colons/slashes: `A[API (Auth)]` -> `A["API (Auth)"]`
 * 3. Unquoted edge labels with parentheses: `-->|Request (HTTPS)|` -> `-->|"Request (HTTPS)"|`
 * 4. Smart quotes / curly dashes / markdown artifacts
 * 5. Missing Gantt task separator: `Task a1, ...` -> `Task :a1, ...`
 * 6. Inline subgraph closing: `Node --> Other; end` -> separate `end` line
 * 7. Branch-style link indices: `linkStyle 3a` -> numeric Mermaid edge indices
 * 8. Inline group transition: `...; end graph Name` -> close and start a subgraph
 */
export function sanitizeMermaidSource(raw: string): string {
  let sgCounter = 0;
  const unescaped =
    !raw.includes("\n") && raw.includes("\\n") ? raw.replace(/\\n/g, "\n") : raw;
  let normalized = unescaped
    .replace(/\r\n/g, "\n")
    .replace(/^```(?:mermaid)?\s*\n?/i, "")
    .replace(/\n?\s*```\s*$/i, "")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/—/g, "-")
    .trim();

  // Auto-append TD direction to bare flowchart / graph header
  normalized = normalized.replace(/^(flowchart|graph)[ \t]*\n/i, "$1 TD\n");

  // Quote unquoted edge labels containing parentheses/brackets/colons: -->|Label (x)| -> -->|"Label (x)"|
  normalized = normalized.replace(
    /(-->|==>|-\.->|---)\|([^|"\n]*[():\[\]][^|"\n]*)\|/g,
    (_, arrow: string, label: string) => `${arrow}|"${label.trim()}"|`,
  );

  const isFlowOrGraph = /^(flowchart|graph)\b/i.test(normalized);
  const isGantt = /^gantt\b/i.test(normalized);
  const isPie = /^pie\b/i.test(normalized);
  const flowSource = isFlowOrGraph
    ? normalized.replace(
        /^([ \t]*)(.+?);[ \t]*end[ \t]+graph[ \t]+(.+)$/gim,
        "$1$2\n$1end\n$1subgraph $3",
      )
    : normalized;
  const normalizedFlowSource = isFlowOrGraph
    ? normalizeFlowchartSeparators(flowSource)
    : flowSource;
  const sourceLines = normalizedFlowSource.split("\n");
  const linkStyleSuffixRanks = new Map<number, number>();
  if (isFlowOrGraph) {
    for (const line of sourceLines) {
      const match = line.match(/^\s*linkStyle\s+(\d+)([a-z])(?=\s|$)/i);
      if (!match) continue;
      const base = Number(match[1]);
      const rank = match[2]!.toLowerCase().charCodeAt(0) - 97;
      linkStyleSuffixRanks.set(base, Math.max(linkStyleSuffixRanks.get(base) ?? 0, rank));
    }
  }
  const flowchartEdgePattern =
    /<-->|<==>|o--o|x--x|o-->|x-->|<--o|<--x|-->o|-->x|-->|--o|--x|---|==>|===|-.->|-\.-/g;
  const flowchartEdgeCount = isFlowOrGraph
    ? sourceLines.reduce((count, line) => {
        const flowLine = line.replace(/%%.*$/, "").replace(/"[^"]*"|'[^']*'/g, "");
        return count + (flowLine.match(flowchartEdgePattern)?.length ?? 0);
      }, 0)
    : 0;
  const linkStyleOffset = (index: number) =>
    [...linkStyleSuffixRanks].reduce(
      (offset, [base, rank]) => offset + (base < index ? rank : 0),
      0,
    );
  const source = isFlowOrGraph
    ? sourceLines
        .map((line) => {
          const aliased = line.match(/^(\s*linkStyle\s+)(\d+)([a-z])(?=\s|$)(.*)$/i);
          if (aliased) {
            const base = Number(aliased[2]);
            const rank = aliased[3]!.toLowerCase().charCodeAt(0) - 97;
            const index = base + linkStyleOffset(base) + rank;
            return index < flowchartEdgeCount
              ? `${aliased[1]}${index}${aliased[4]}`
              : "";
          }

          const numeric = line.match(/^(\s*linkStyle\s+)(\d+)(?=\s|$)(.*)$/i);
          if (numeric) {
            const index = Number(numeric[2]);
            const normalizedIndex = index + linkStyleOffset(index);
            return normalizedIndex < flowchartEdgeCount
              ? `${numeric[1]}${normalizedIndex}${numeric[3]}`
              : "";
          }

          return line;
        })
        .join("\n")
        .replace(/;[ \t]*(end)\b([ \t]*(?:%%.*)?)$/gim, "\n$1$2")
    : normalized;
  let inGanttSection = false;

  const lines = source.split("\n").map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("%%")) return line;

    // LLMs sometimes repeat "subgraph TD" or "graph TD" between phases.
    // Mermaid already has one direction declaration at the top.
    if (/^subgraph\s+TD(?:\s+(.+))?$/i.test(trimmed)) {
      const continuation = trimmed.match(/^subgraph\s+TD(?:\s+(.+))$/i)?.[1];
      return continuation ? `${line.match(/^\s*/)?.[0] ?? ""}${continuation}` : "";
    }
    if (/^graph\s+TD(?:\s+(.+))?$/i.test(trimmed)) {
      const continuation = trimmed.match(/^graph\s+TD(?:\s+(.+))$/i)?.[1];
      return continuation ? `${line.match(/^\s*/)?.[0] ?? ""}${continuation}` : "";
    }

    // 1. Fix `subgraph ...` with unquoted special characters or parentheses
    const sgMatch = line.match(/^(\s*subgraph\s+)(.+)$/i);
    if (sgMatch) {
      const prefix = sgMatch[1]!;
      const rest = sgMatch[2]!.trim();
      // Already valid `id["Label"]` or `"Label"`
      if (/^[A-Za-z0-9_-]+\s*\["[^"]*"\]$/.test(rest) || /^"[^"]*"$/.test(rest)) {
        return line;
      }
      // `id [Label with (parens)]`
      const idBracket = rest.match(/^([A-Za-z0-9_-]+)\s*\[([^\]]+)\]$/);
      if (idBracket) {
        const cleanLabel = idBracket[2]!.replace(/"/g, "'").trim();
        return `${prefix}${idBracket[1]}["${cleanLabel}"]`;
      }
      // Plain `subgraph Frontend (Klien Pengguna)` or `subgraph Bagian 1: Auth`
      if (/[():/&,[\]'"<>]/.test(rest) || /\s/.test(rest)) {
        sgCounter++;
        const cleanLabel = rest.replace(/"/g, "'");
        return `${prefix}sg_${sgCounter}["${cleanLabel}"]`;
      }
      return line;
    }

    if (isPie) {
      return line.replace(/(:\s*\d+(?:\.\d+)?)\s*%/g, "$1");
    }

    if (isGantt) {
      if (/^section\b/i.test(trimmed)) {
        inGanttSection = true;
        return line;
      }
      if (!inGanttSection) return line;

      const taskWithoutSeparator = line.match(
        /^(\s*)(.+?)\s+([A-Za-z_][A-Za-z0-9_-]*,\s*(?:after\s+[A-Za-z_][A-Za-z0-9_-]*|[\w.-]+)(?:\s*,\s*[\w.-]+)?)\s*$/,
      );
      if (taskWithoutSeparator) {
        return `${taskWithoutSeparator[1]}${taskWithoutSeparator[2]!.trimEnd()} :${taskWithoutSeparator[3]}`;
      }
      return line;
    }

    if (!isFlowOrGraph) return line;

    let fixed = line;

    // Quote round-node labels while respecting nested parentheses in formulas.
    // Example: B(Bunga Majemuk: FV = PV * (1+r)^n) -> B("Bunga Majemuk: FV = PV * (1+r)^n")
    fixed = (() => {
      let output = "";
      let cursor = 0;
      const idPattern = /\b[A-Za-z0-9_-]+\(/g;
      let match: RegExpExecArray | null;

      while ((match = idPattern.exec(fixed)) !== null) {
        const matched = match[0];
        const id = matched.slice(0, -1);
        const openIndex = match.index + matched.length - 1;
        if (fixed[openIndex + 1] === "[" || fixed[openIndex + 1] === "(") continue;

        let depth = 1;
        let closeIndex = -1;
        for (let i = openIndex + 1; i < fixed.length; i++) {
          if (fixed[i] === "(") depth++;
          if (fixed[i] === ")") {
            depth--;
            if (depth === 0) {
              closeIndex = i;
              break;
            }
          }
        }
        if (closeIndex === -1) continue;

        const label = fixed.slice(openIndex + 1, closeIndex).trim();
        if (!label || /^["']/.test(label) && /["']$/.test(label)) continue;

        output += fixed.slice(cursor, match.index);
        const cleanLabel = label.replace(/"/g, "'");
        output += `${id}("${cleanLabel}")`;
        cursor = closeIndex + 1;
        idPattern.lastIndex = cursor;
      }
      return cursor ? output + fixed.slice(cursor) : fixed;
    })();

    // 2. Quote unquoted inline `-- Label -->` arrow labels with special characters
    fixed = fixed.replace(/--\s+([^->"\n]+?)\s+-->/g, (_m, inner: string) => {
      const t = inner.trim();
      if (/[():/&,[\]<>']/.test(t)) {
        return `-->|"${t.replace(/"/g, "'")}"|`;
      }
      return `-- ${t} -->`;
    });

    // 3. Quote unquoted edge labels containing special characters: |Label (info)| -> |"Label (info)"|
    fixed = fixed.replace(/\|([^|"]+)\|/g, (_m, inner: string) => {
      const t = inner.trim();
      if (/[():/&,[\]<>']/.test(t)) {
        return `|"${t.replace(/"/g, "'")}"|`;
      }
      return `|${inner}|`;
    });

    // 4. Quote unquoted cylinder node labels: DB1[(Database Pengguna/Auth)] -> DB1[("Database Pengguna/Auth")]
    fixed = fixed.replace(
      /(\b[A-Za-z0-9_-]+)\[\(([^\]"]+?)\)\]/g,
      (full, id: string, label: string) => {
        const t = label.trim();
        if (/[():/&,<>']/.test(t)) {
          return `${id}[("${t.replace(/"/g, "'")}")]`;
        }
        return full;
      },
    );

    // 5. Quote unquoted square-bracket node labels containing parentheses, colons, slashes, or quotes:
    //    NodeId[Label (Extra)] -> NodeId["Label (Extra)"]
    fixed = fixed.replace(
      /(\b[A-Za-z0-9_-]+)\[([^\]"]+)\]/g,
      (full, id: string, label: string) => {
        const t = label.trim();
        // Skip stadium/subroutine/cylindrical double brackets like [[...]] or [(...)]
        if (t.startsWith("[") || t.startsWith("(") || t.startsWith("/")) return full;
        if (/[():/&,<>']/.test(t)) {
          return `${id}["${t.replace(/"/g, "'")}"]`;
        }
        return full;
      },
    );

    // 6. Quote unquoted curly-brace diamond labels containing parentheses/colons:
    //    Dec{Valid (Y/N)?} -> Dec{"Valid (Y/N)?"}
    fixed = fixed.replace(
      /(\b[A-Za-z0-9_-]+)\{([^\}"]+)\}/g,
      (full, id: string, label: string) => {
        const t = label.trim();
        if (t.startsWith("{")) return full;
        if (/[():/&,<>?'"]/.test(t)) {
          return `${id}{"${t.replace(/"/g, "'")}"}`;
        }
        return full;
      },
    );

    return fixed;
  });

  if (isFlowOrGraph) {
    let subgraphDepth = 0;
    for (const l of lines) {
      const t = l.trim();
      if (/^subgraph\b/i.test(t)) subgraphDepth++;
      else if (/^end\b/i.test(t) && subgraphDepth > 0) subgraphDepth--;
    }
    while (subgraphDepth > 0) {
      lines.push("end");
      subgraphDepth--;
    }
  }

  return lines.join("\n");
}

/* ─── 1. Mermaid Interactive Pan & Zoom Card ────────────────────────── */
export function MermaidCard({
  code,
  theme,
  artifactId,
  messageId,
  compact = false,
  embedded = false,
  onOpenArtifact,
  onFixCode,
}: {
  code: string;
  theme: "light" | "dark";
  artifactId?: string;
  messageId?: string;
  compact?: boolean;
  embedded?: boolean;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
  onFixCode?: (kind: string, error: string, brokenCode: string) => void;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const stageRef = useRef<HTMLDivElement>(null);
  const [svgMarkup, setSvgMarkup] = useState<string>("");
  const [renderError, setRenderError] = useState<string | null>(null);
  const [autoRepaired, setAutoRepaired] = useState(false);
  const [view, setView] = useState<"preview" | "code">("preview");
  const [visualStyle, setVisualStyle] = useState<MermaidVisualStyle>("modern");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [copied, setCopied] = useState(false);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
  }>({
    active: false,
    moved: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
  });

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setZoom((z) =>
          Math.min(3, Math.max(0.4, Number((z + (e.deltaY < 0 ? 0.12 : -0.12)).toFixed(2)))),
        );
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [svgMarkup, view, renderError]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await runMermaidTask(async () => {
          if (cancelled) return null;

          const mermaid = await ensureMermaid();
          mermaid.initialize(buildMermaidInitConfig(theme, true, visualStyle));

          const rawTrimmed = code.trim();
          const candidates = [...new Set([rawTrimmed, sanitizeMermaidSource(rawTrimmed)])];
          let lastError: unknown;

          for (const [candidateIndex, source] of candidates.entries()) {
            if (cancelled) return null;
            try {
              if (typeof mermaid.parse === "function") {
                await mermaid.parse(source);
              }

              const renderId = `mmd_${uid}_${++mermaidRenderSequence}_${candidateIndex}`;
              const rendered = await mermaid.render(renderId, source);
              return { svg: rendered.svg, wasRepaired: candidateIndex > 0 };
            } catch (error) {
              lastError = error;
            }
          }

          const detail = lastError instanceof Error ? lastError.message : String(lastError);
          throw new Error(`Diagram tetap tidak valid setelah perbaikan otomatis: ${detail}`);
        });

        if (cancelled || !result) return;
        setSvgMarkup(result.svg);
        setRenderError(null);
        setAutoRepaired(result.wasRepaired);
      } catch (err) {
        if (cancelled) return;
        setSvgMarkup("");
        setAutoRepaired(false);
        setRenderError(err instanceof Error ? err.message : "Sintaks Mermaid tidak valid.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, theme, uid, visualStyle]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      moved: false,
      sx: e.clientX,
      sy: e.clientY,
      ox: pan.x,
      oy: pan.y,
    };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    if (Math.hypot(e.clientX - dragRef.current.sx, e.clientY - dragRef.current.sy) > 5) {
      dragRef.current.moved = true;
    }
    setPan({
      x: dragRef.current.ox + (e.clientX - dragRef.current.sx),
      y: dragRef.current.oy + (e.clientY - dragRef.current.sy),
    });
  };

  const onPointerUp = () => {
    dragRef.current.active = false;
  };

  const label = getMermaidTypeLabel(code);

  const handleExportPng = async () => {
    if (!svgMarkup) return;
    try {
      const svg = await runMermaidTask(async () => {
        const mermaid = await ensureMermaid();
        mermaid.initialize(buildMermaidInitConfig(theme, false, visualStyle));
        const expId = `mmd_exp_${uid}_${++mermaidRenderSequence}`;
        const src = autoRepaired ? sanitizeMermaidSource(code.trim()) : code.trim();
        const rendered = await mermaid.render(expId, src);
        return rendered.svg;
      });
      await exportSvgMarkupToPng(svg, "diagram.png", theme === "dark");
    } catch {
      await exportSvgMarkupToPng(svgMarkup, "diagram.png", theme === "dark");
    }
  };

  return (
    <>
    <div className={`ws-visual-card ${embedded ? "ws-card--embedded" : ""}`}>
      <div className="ws-visual-card__bar">
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <span className="ws-badge ws-badge--accent">{label}</span>
          {autoRepaired && <span className="ws-badge ws-badge--ok">{translateUi("Auto-repaired")}</span>}
          <span style={{ fontSize: "11.5px", color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
            {Math.round(zoom * 100)}{translateUi("%")}</span>
          {view === "preview" && svgMarkup && (
            <button
              type="button"
              className="ws-icon-btn"
              aria-label={translateUi("Buka diagram dalam popup")}
              title={translateUi("Buka diagram dalam popup")}
              onClick={() => setPreviewOpen(true)}
            >
              <ZoomInIcon size={14} />
            </button>
          )}
        </div>
        <div className="ws-code-block__actions">
          {view === "preview" && svgMarkup && (
            <>
              <div className="ws-segmented" style={{ padding: "2px" }} aria-label={translateUi("Gaya visual diagram")}>
                {(
                  [
                    { id: "modern", label: "Modern" },
                    { id: "neo", label: "Neo" },
                    { id: "sketch", label: "Sketch" },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`ws-segmented__btn ${
                      visualStyle === preset.id ? "ws-segmented__btn--active" : ""
                    }`}
                    style={{ minHeight: "22px", padding: "0 7px", fontSize: "11px" }}
                    onClick={() => setVisualStyle(preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="ws-icon-btn"
                aria-label={translateUi("Perkecil diagram")}
                onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.2).toFixed(2))))}
              >
                <ZoomOutIcon size={14} />
              </button>
              <button
                type="button"
                className="ws-icon-btn"
                aria-label={translateUi("Perbesar diagram")}
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.2).toFixed(2))))}
              >
                <ZoomInIcon size={14} />
              </button>
              <button
                type="button"
                className="ws-btn-ghost-xs"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              >
                {translateUi("Reset")}</button>
              <button
                type="button"
                className="ws-btn-ghost-xs"
                onClick={() => void handleExportPng()}
              >
                <DownloadIcon size={12} />
                <span>{translateUi("PNG")}</span>
              </button>
              <button
                type="button"
                className="ws-btn-ghost-xs"
                onClick={() => downloadBlob("diagram.svg", svgMarkup, "image/svg+xml;charset=utf-8")}
              >
                <span>{translateUi("SVG")}</span>
              </button>
            </>
          )}
          {!embedded && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() => setView((v) => (v === "preview" ? "code" : "preview"))}
            >
              <CodeIcon size={13} />
              <span>{view === "preview" ? "Kode" : "Diagram"}</span>
            </button>
          )}
          {!embedded && onOpenArtifact && artifactId && messageId && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() =>
                onOpenArtifact({
                  id: artifactId,
                  messageId,
                  title: `Diagram ${label}`,
                  kind: "mermaid",
                  language: "mermaid",
                  content: code,
                })
              }
            >
              <LayersIcon size={13} />
              <span>{translateUi("Canvas")}</span>
            </button>
          )}
          {!embedded && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              aria-label={translateUi("Salin kode Mermaid")}
              onClick={async () => {
                if (await copyTextToClipboard(code)) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                }
              }}
            >
              {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
            </button>
          )}
        </div>
      </div>

      {view === "code" ? (
        <pre className="ws-code-block__pre">
          <code>{code}</code>
        </pre>
      ) : renderError ? (
        <div className="ws-genui-fallback" style={{ border: 0, borderRadius: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
            <p className="ws-genui-fallback__note">
              {translateUi("Gagal merender Mermaid: ")}<strong>{renderError.slice(0, 180)}</strong>
            </p>
            {onFixCode && (
              <button
                type="button"
                className="ws-btn-outline"
                onClick={() => onFixCode("mermaid", renderError, code)}
              >
                <RefreshIcon size={13} />
                <span>{translateUi("Perbaiki Diagram otomatis")}</span>
              </button>
            )}
          </div>
          <pre className="ws-code-block__pre">
            <code>{code}</code>
          </pre>
        </div>
      ) : !svgMarkup ? (
        <div className="ws-genui-loading" style={{ border: 0 }}>
          <span className="ws-pulse-dot" />
          <span>{translateUi("Merender diagram Mermaid...")}</span>
        </div>
      ) : (
        <div
          ref={stageRef}
          className={`ws-mermaid-stage${compact ? " ws-mermaid-stage--compact" : ""}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          role="button"
          tabIndex={0}
          aria-label={translateUi("Klik untuk melihat diagram lebih besar")}
          onClick={() => {
            if (!dragRef.current.moved) setPreviewOpen(true);
            dragRef.current.moved = false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setPreviewOpen(true);
            }
          }}
        >
          <div
            className="ws-mermaid-inner"
            style={
              zoom === 1 && pan.x === 0 && pan.y === 0
                ? undefined
                : { transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }
            }
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />
        </div>
      )}
    </div>
    <VisualPreviewDialog
      open={previewOpen && Boolean(svgMarkup)}
      title={`Diagram ${label}`}
      onClose={() => setPreviewOpen(false)}
    >
      <div
        className="ws-mermaid-inner ws-zoom-dialog__mermaid"
        dangerouslySetInnerHTML={{ __html: svgMarkup }}
      />
    </VisualPreviewDialog>
    </>
  );
}

/* ─── 2. Auto-Rendered Live HTML Sandbox Card ───────────────────────── */
export function HtmlLiveCard({
  code,
  theme = "light",
  artifactId,
  messageId,
  height = 360,
  embedded = false,
  onOpenArtifact,
  onFixCode,
}: {
  code: string;
  theme?: "light" | "dark";
  artifactId?: string;
  messageId?: string;
  height?: number;
  embedded?: boolean;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
  onFixCode?: (kind: string, error: string, brokenCode: string) => void;
}) {
  const sandboxId = useId();
  const [tab, setTab] = useState<"preview" | "code" | "console">("preview");
  const [viewport, setViewport] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [reloadKey, setReloadKey] = useState(0);
  const [logs, setLogs] = useState<SandboxLogEntry[]>([]);
  const [copied, setCopied] = useState(false);

  const srcDoc = useMemo(() => buildSandboxedHtmlDoc(code, sandboxId, theme), [code, sandboxId, theme]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const data = e.data as {
        __litertSandbox?: boolean;
        sandboxId?: string;
        level?: SandboxLogEntry["level"];
        text?: string;
      };
      if (!data?.__litertSandbox || data.sandboxId !== sandboxId) return;
      setLogs((prev) => [
        ...prev.slice(-49),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          level: data.level ?? "log",
          text: String(data.text ?? ""),
        },
      ]);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [sandboxId]);

  const errorLogs = logs.filter((l) => l.level === "error");
  const htmlTitle = code.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() || "Pratinjau HTML Live";

  return (
    <div className={`ws-visual-card ${embedded ? "ws-card--embedded" : ""}`}>
      <div className="ws-visual-card__bar">
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <span className="ws-badge ws-badge--ok">{translateUi("HTML LIVE")}</span>
          <div className="ws-segmented" style={{ padding: "2px" }}>
            <button
              type="button"
              className={`ws-segmented__btn ${tab === "preview" ? "ws-segmented__btn--active" : ""}`}
              style={{ minHeight: "22px", padding: "0 8px", fontSize: "11.5px" }}
              onClick={() => setTab("preview")}
            >
              {translateUi("Pratinjau")}</button>
            {!embedded && (
              <button
                type="button"
                className={`ws-segmented__btn ${tab === "code" ? "ws-segmented__btn--active" : ""}`}
                style={{ minHeight: "22px", padding: "0 8px", fontSize: "11.5px" }}
                onClick={() => setTab("code")}
              >
                {translateUi("Kode")}</button>
            )}
            <button
              type="button"
              className={`ws-segmented__btn ${tab === "console" ? "ws-segmented__btn--active" : ""}`}
              style={{ minHeight: "22px", padding: "0 8px", fontSize: "11.5px" }}
              onClick={() => setTab("console")}
            >
              <TerminalIcon size={11} />
              <span>{translateUi("Konsol")}{logs.length > 0 ? ` (${logs.length})` : ""}</span>
            </button>
          </div>
        </div>

        <div className="ws-code-block__actions">
          {tab === "preview" && (
            <div className="ws-segmented" style={{ padding: "2px" }} aria-label={translateUi("Ukuran layar pratinjau")}>
              {(["desktop", "tablet", "mobile"] as const).map((vp) => (
                <button
                  key={vp}
                  type="button"
                  className={`ws-segmented__btn ${viewport === vp ? "ws-segmented__btn--active" : ""}`}
                  style={{ minHeight: "22px", padding: "0 6px", fontSize: "11px" }}
                  onClick={() => setViewport(vp)}
                >
                  {vp === "desktop" ? "Full" : vp === "tablet" ? "Tab" : "HP"}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="ws-icon-btn"
            aria-label={translateUi("Muat ulang pratinjau HTML")}
            onClick={() => {
              setLogs([]);
              setReloadKey((k) => k + 1);
            }}
          >
            <RefreshIcon size={13} />
          </button>
          {!embedded && (
            <button
              type="button"
              className="ws-icon-btn"
              aria-label={translateUi("Unduh file HTML")}
              onClick={() => downloadBlob("preview.html", code, "text/html;charset=utf-8")}
            >
              <DownloadIcon size={13} />
            </button>
          )}
          {!embedded && onOpenArtifact && artifactId && messageId && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() =>
                onOpenArtifact({
                  id: artifactId,
                  messageId,
                  title: htmlTitle,
                  kind: "html",
                  language: "html",
                  content: code,
                })
              }
            >
              <LayersIcon size={13} />
              <span>{translateUi("Canvas")}</span>
            </button>
          )}
          {!embedded && (
            <button
              type="button"
              className="ws-icon-btn"
              aria-label={translateUi("Salin kode HTML")}
              onClick={async () => {
                if (await copyTextToClipboard(code)) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                }
              }}
            >
              {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
            </button>
          )}
        </div>
      </div>

      {errorLogs.length > 0 && (
        <div className="ws-sandbox-errbar">
          <span>{translateUi("Error JS: ")}{errorLogs[0]!.text.slice(0, 140)}</span>
          {onFixCode && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              style={{ color: "inherit", fontWeight: 650 }}
              onClick={() =>
                onFixCode(
                  "html",
                  errorLogs.map((l) => l.text).join("\n"),
                  code,
                )
              }
            >
              <RefreshIcon size={12} />
              <span>{translateUi("Perbaiki Error JS")}</span>
            </button>
          )}
        </div>
      )}

      {tab === "preview" ? (
        <div className="ws-html-stage">
          <iframe
            key={`${sandboxId}-${reloadKey}`}
            title={htmlTitle}
            sandbox="allow-scripts"
            srcDoc={srcDoc}
            className={`ws-html-iframe ws-html-iframe--${viewport}`}
            style={{ height: `${height}px` }}
          />
        </div>
      ) : tab === "code" ? (
        <pre className="ws-code-block__pre" style={{ maxHeight: "420px" }}>
          <code>{code}</code>
        </pre>
      ) : (
        <div className="ws-console-box">
          {logs.length === 0 ? (
            <div style={{ color: "var(--text-muted)" }}>
              {translateUi("Belum ada output console dari sandbox HTML.")}</div>
          ) : (
            logs.map((entry) => (
              <div key={entry.id} className={`ws-console-line ws-console-line--${entry.level}`}>
                <span className="ws-console-level">{translateUi("[")}{entry.level.toUpperCase()}{translateUi("]")}</span>{" "}
                <span>{entry.text}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/* ─── 3. Auto-Rendered SVG Card ─────────────────────────────────────── */
export function SvgLiveCard({
  code,
  theme,
  artifactId,
  messageId,
  embedded = false,
  onOpenArtifact,
}: {
  code: string;
  theme: "light" | "dark";
  artifactId?: string;
  messageId?: string;
  embedded?: boolean;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
}) {
  const [view, setView] = useState<"preview" | "code">("preview");
  const [copied, setCopied] = useState(false);

  const srcDoc = useMemo(
    () =>
      `<!doctype html><html><body style="margin:0;min-height:100vh;display:grid;place-items:center;padding:12px;background:${
        theme === "dark" ? "#151923" : "#ffffff"
      }">${code}</body></html>`,
    [code, theme],
  );

  return (
    <div className={`ws-visual-card ${embedded ? "ws-card--embedded" : ""}`}>
      <div className="ws-visual-card__bar">
        <span className="ws-badge ws-badge--accent">{translateUi("SVG LIVE")}</span>
        <div className="ws-code-block__actions">
          <button
            type="button"
            className="ws-btn-ghost-xs"
            onClick={() => void exportSvgMarkupToPng(code, "graphic.png", theme === "dark")}
          >
            <DownloadIcon size={12} />
            <span>{translateUi("PNG")}</span>
          </button>
          <button
            type="button"
            className="ws-btn-ghost-xs"
            onClick={() => downloadBlob("graphic.svg", code, "image/svg+xml;charset=utf-8")}
          >
            <span>{translateUi("SVG")}</span>
          </button>
          {!embedded && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() => setView((v) => (v === "preview" ? "code" : "preview"))}
            >
              <CodeIcon size={13} />
              <span>{view === "preview" ? "Kode" : "Pratinjau"}</span>
            </button>
          )}
          {!embedded && onOpenArtifact && artifactId && messageId && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() =>
                onOpenArtifact({
                  id: artifactId,
                  messageId,
                  title: "Grafis SVG",
                  kind: "svg",
                  language: "svg",
                  content: code,
                })
              }
            >
              <LayersIcon size={13} />
              <span>{translateUi("Canvas")}</span>
            </button>
          )}
          {!embedded && (
            <button
              type="button"
              className="ws-icon-btn"
              aria-label={translateUi("Salin SVG")}
              onClick={async () => {
                if (await copyTextToClipboard(code)) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                }
              }}
            >
              {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
            </button>
          )}
        </div>
      </div>

      {view === "preview" ? (
        <iframe
          title={translateUi("Pratinjau SVG")}
          sandbox=""
          srcDoc={srcDoc}
          className="ws-html-iframe ws-html-iframe--desktop"
          style={{ height: "280px" }}
        />
      ) : (
        <pre className="ws-code-block__pre">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

/* ─── 4. Auto-Rendered Chart.js Card ────────────────────────────────── */

const CHART_PALETTE_LIGHT = [
  "rgba(0, 122, 255, 0.78)",
  "rgba(88, 86, 214, 0.78)",
  "rgba(52, 199, 89, 0.78)",
  "rgba(255, 149, 0, 0.78)",
  "rgba(255, 59, 48, 0.78)",
  "rgba(90, 200, 250, 0.78)",
];

const CHART_PALETTE_DARK = [
  "rgba(10, 132, 255, 0.82)",
  "rgba(94, 92, 230, 0.82)",
  "rgba(48, 209, 88, 0.82)",
  "rgba(255, 159, 10, 0.82)",
  "rgba(255, 69, 58, 0.82)",
  "rgba(100, 210, 255, 0.82)",
];

function isEmbeddedSingleQuote(input: string, index: number): boolean {
  const next = input[index + 1] ?? "";
  if (/[A-Za-z0-9_$]/.test(next)) return true;
  if (!/\s/.test(next)) return false;

  let lookahead = index + 1;
  while (lookahead < input.length && /\s/.test(input[lookahead]!)) lookahead++;
  return /[A-Za-z0-9_$]/.test(input[lookahead] ?? "");
}

function stripJsCommentsOutsideStrings(input: string): string {
  let out = "";
  let inStr: string | null = null;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    const next = input[i + 1] ?? "";
    if (inStr) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (
        ch === inStr &&
        !(inStr === "'" && isEmbeddedSingleQuote(input, i))
      ) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < input.length && input[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) i++;
      i++;
      continue;
    }
    out += ch;
  }
  return out;
}

function stripTrailingCommasOutsideStrings(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ",") {
      let next = i + 1;
      while (next < input.length && /\s/.test(input[next]!)) next++;
      if (input[next] === "}" || input[next] === "]") continue;
    }
    out += ch;
  }
  return out;
}

function normalizeJsLikeChartConfig(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (ch === '"') {
      const start = i;
      let escaped = false;
      for (i++; i < input.length; i++) {
        const current = input[i]!;
        if (escaped) escaped = false;
        else if (current === "\\") escaped = true;
        else if (current === '"') break;
      }
      out += input.slice(start, i + 1);
      continue;
    }

    if (ch === "'" || ch === "`") {
      let value = "";
      let closed = false;
      for (i++; i < input.length; i++) {
        const current = input[i]!;
        if (current === "\\" && i + 1 < input.length) {
          const next = input[i + 1]!;
          if (next === ch) {
            value += ch;
          } else {
            value += current + next;
          }
          i++;
          continue;
        }
        if (current === ch && !(ch === "'" && isEmbeddedSingleQuote(input, i))) {
          closed = true;
          break;
        }
        value += current;
      }
      if (!closed) {
        throw new Error("Konfigurasi Chart.js memiliki string yang tidak ditutup.");
      }
      out += JSON.stringify(value);
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let previous = i - 1;
      while (previous >= 0 && /\s/.test(input[previous]!)) previous--;
      if (input[previous] === "{" || input[previous] === ",") {
        let end = i + 1;
        while (end < input.length && /[A-Za-z0-9_$]/.test(input[end]!)) end++;
        let colon = end;
        while (colon < input.length && /\s/.test(input[colon]!)) colon++;
        if (input[colon] === ":") {
          out += JSON.stringify(input.slice(i, end));
          i = end - 1;
          continue;
        }
      }
    }

    out += ch;
  }
  return out;
}

/**
 * Normalizes JS-like Chart.js config snippets produced by small local models
 * (unquoted keys, single quotes, comments, trailing commas, `donut`, top-level `labels`)
 * into a clean Chart.js config object with harmonious colors.
 */
export function sanitizeChartJsConfig(
  raw: string,
  theme: "light" | "dark" = "light",
): Record<string, unknown> {
  // Lepas fence markdown ganda/tersisa (mis. ```json atau ```) serta kutip backtick nyasar
  let cleaned = raw
    .trim()
    .replace(/^`{1,3}(?:[a-zA-Z0-9_.-]+)?\s*\n?/, "")
    .replace(/\n?\s*`{1,3}\s*$/, "")
    .trim()
    .replace(/^(?:const|let|var)\s+[a-zA-Z_$][\w$]*\s*=\s*/i, "")
    .replace(/^export\s+default\s+/i, "")
    .replace(/;\s*$/, "");

  // Jika model tetap membungkus dengan `new Chart(ctx, { ... })`, ambil objek `{ ... }` terluar
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  cleaned = stripJsCommentsOutsideStrings(cleaned);

  // Strip simple JS callback functions that aren't valid JSON
  cleaned = cleaned.replace(
    /,\s*[a-zA-Z_$][\w$]*\s*:\s*(?:function\s*\([^)]*\)\s*\{[^}]*\}|\([^)]*\)\s*=>\s*\{?[^},]+\}?)/g,
    "",
  );

  // Try direct JSON first, then JS-object normalization (termasuk backtick & single quote)
  let parsed: Record<string, unknown> | null = null;
  const direct = stripTrailingCommasOutsideStrings(cleaned);
  try {
    parsed = JSON.parse(direct) as Record<string, unknown>;
  } catch {
    try {
      const jsonified = stripTrailingCommasOutsideStrings(normalizeJsLikeChartConfig(cleaned));
      parsed = JSON.parse(jsonified) as Record<string, unknown>;
    } catch {
      parsed = JSON.parse(jsonrepair(cleaned)) as Record<string, unknown>;
    }
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Konfigurasi Chart.js harus berupa objek JSON.");
  }

  // Unwrap { chart: {...} } or { config: {...} } wrappers emitted by small models
  if (!("type" in parsed) && !("data" in parsed)) {
    const inner = (parsed.chart ?? parsed.config) as Record<string, unknown> | undefined;
    if (inner && typeof inner === "object" && !Array.isArray(inner)) {
      parsed = inner;
    }
  }

  if (!parsed.type && typeof parsed.chartType === "string") {
    parsed.type = parsed.chartType;
    delete parsed.chartType;
  }

  // Normalize flat array data: [{ label/name/x, value/y/count }]
  if (Array.isArray(parsed.data)) {
    const rows = parsed.data as Array<Record<string, unknown>>;
    parsed.data = {
      labels: rows.map((r, i) => String(r?.label ?? r?.name ?? r?.category ?? r?.x ?? `#${i + 1}`)),
      datasets: [
        {
          label: typeof parsed.title === "string" ? parsed.title : "Data",
          data: rows.map((r) => Number(r?.value ?? r?.y ?? r?.count ?? r?.total ?? 0)),
        },
      ],
    };
  }

  // Wrap top-level { type, labels, datasets/series/values } into { type, data: { labels, datasets } }
  if (!parsed.data && (Array.isArray(parsed.labels) || Array.isArray(parsed.datasets) || Array.isArray(parsed.series))) {
    const rawDatasets = Array.isArray(parsed.datasets)
      ? parsed.datasets
      : Array.isArray(parsed.series)
        ? parsed.series
        : Array.isArray(parsed.values)
          ? [{ label: "Data", data: parsed.values }]
          : [];
    parsed = {
      ...parsed,
      data: {
        labels: parsed.labels ?? [],
        datasets: rawDatasets,
      },
    };
    delete parsed.labels;
    delete parsed.datasets;
    delete parsed.series;
    delete parsed.values;
  }

  if (parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)) {
    const d = parsed.data as Record<string, unknown>;
    if (!Array.isArray(d.datasets) && Array.isArray(d.series)) {
      d.datasets = d.series;
      delete d.series;
    }
    if (Array.isArray(d.datasets)) {
      d.datasets = (d.datasets as Array<Record<string, unknown>>).map((ds) => {
        if (!ds || typeof ds !== "object") return ds;
        const normalizedDs = { ...ds };
        if (!normalizedDs.label && typeof normalizedDs.name === "string") {
          normalizedDs.label = normalizedDs.name;
        }
        if (!Array.isArray(normalizedDs.data) && Array.isArray(normalizedDs.values)) {
          normalizedDs.data = normalizedDs.values;
        }
        return normalizedDs;
      });
    }
  }

  const rawType = typeof parsed.type === "string" ? parsed.type.trim().toLowerCase() : "";
  if (rawType === "donut") parsed.type = "doughnut";
  else if (rawType === "column" || rawType === "horizontalbar") parsed.type = "bar";
  else if (rawType === "area" || rawType === "spline") parsed.type = "line";
  else if (!rawType && parsed.data && typeof parsed.data === "object") parsed.type = "bar";

  if (!("type" in parsed) || !("data" in parsed)) {
    throw new Error("Konfigurasi Chart.js harus memiliki properti 'type' dan 'data'.");
  }

  // Inject colors when datasets omit them
  const palette = theme === "dark" ? CHART_PALETTE_DARK : CHART_PALETTE_LIGHT;
  const dataObj = parsed.data as { datasets?: Array<Record<string, unknown>> };
  if (dataObj && Array.isArray(dataObj.datasets)) {
    const isPieLike = parsed.type === "pie" || parsed.type === "doughnut" || parsed.type === "polarArea";
    dataObj.datasets = dataObj.datasets.map((ds, idx) => {
      const color = palette[idx % palette.length]!;
      return {
        ...ds,
        backgroundColor: ds.backgroundColor ?? (isPieLike ? palette : color),
        borderColor: ds.borderColor ?? (isPieLike ? "#ffffff22" : color.replace(/0\.\d+\)$/, "1)")),
        borderWidth: ds.borderWidth ?? (parsed?.type === "line" ? 2.5 : 1.5),
      };
    });
  }

  return parsed;
}

function chartConfigToCsv(config: Record<string, unknown>): string {
  const data = config.data as {
    labels?: unknown[];
    datasets?: Array<{ label?: string; data?: unknown[] }>;
  };
  const labels = Array.isArray(data?.labels) ? data.labels : [];
  const datasets = Array.isArray(data?.datasets) ? data.datasets : [];
  const header = ["Label", ...datasets.map((d, i) => String(d.label ?? `Seri ${i + 1}`))];
  const rowCount = Math.max(labels.length, ...datasets.map((d) => (Array.isArray(d.data) ? d.data.length : 0)), 0);
  const esc = (v: unknown) => {
    const s = String(v ?? "");
    return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.map(esc).join(",")];
  for (let i = 0; i < rowCount; i++) {
    lines.push([esc(labels[i] ?? `#${i + 1}`), ...datasets.map((d) => esc(d.data?.[i] ?? ""))].join(","));
  }
  return lines.join("\n");
}

export function buildChartDataTable(config: Record<string, unknown> | null): {
  headers: string[];
  rows: string[][];
} | null {
  const rawData = config?.data;
  if (!rawData || typeof rawData !== "object") return null;

  const data = rawData as { labels?: unknown[]; datasets?: unknown[] };
  const labels = Array.isArray(data.labels) ? data.labels : [];
  const datasets = Array.isArray(data.datasets)
    ? data.datasets.filter(
        (dataset): dataset is Record<string, unknown> =>
          typeof dataset === "object" && dataset !== null && !Array.isArray(dataset),
      )
    : [];
  const series = datasets.map((dataset, index) => ({
    label: typeof dataset.label === "string" && dataset.label.trim()
      ? dataset.label
      : `Seri ${index + 1}`,
    values: Array.isArray(dataset.data) ? dataset.data : [],
  }));
  const rowCount = Math.max(labels.length, ...series.map((item) => item.values.length), 0);

  if (rowCount === 0 || series.length === 0) return null;

  const formatCell = (value: unknown) => {
    if (value === null || value === undefined) return "";
    if (typeof value === "object") return JSON.stringify(value) ?? "";
    return String(value);
  };

  return {
    headers: ["Kategori", ...series.map((item) => item.label)],
    rows: Array.from({ length: rowCount }, (_, index) => [
      formatCell(labels[index]) || `#${index + 1}`,
      ...series.map((item) => formatCell(item.values[index])),
    ]),
  };
}

function buildChartDisplayConfig(
  parsed: Record<string, unknown>,
  theme: "light" | "dark",
): Record<string, unknown> {
  const textColor = theme === "dark" ? "#cbd5e1" : "#334155";
  const gridColor = theme === "dark" ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)";
  const opts =
    parsed.options && typeof parsed.options === "object"
      ? parsed.options as Record<string, unknown>
      : {};
  const rawPlugins =
    opts.plugins && typeof opts.plugins === "object"
      ? opts.plugins as Record<string, unknown>
      : {};
  const rawLegend =
    rawPlugins.legend && typeof rawPlugins.legend === "object"
      ? rawPlugins.legend as Record<string, unknown>
      : {};
  const rawLegendLabels =
    rawLegend.labels && typeof rawLegend.labels === "object"
      ? rawLegend.labels as Record<string, unknown>
      : {};
  const rawScales =
    opts.scales && typeof opts.scales === "object"
      ? opts.scales as Record<string, Record<string, unknown>>
      : {};

  const mergeAxisTheme = (axis?: Record<string, unknown>) => ({
    ...axis,
    ticks: {
      color: textColor,
      ...(axis?.ticks && typeof axis.ticks === "object"
        ? axis.ticks as Record<string, unknown>
        : {}),
    },
    grid: {
      color: gridColor,
      ...(axis?.grid && typeof axis.grid === "object"
        ? axis.grid as Record<string, unknown>
        : {}),
    },
  });
  const mergedScales =
    parsed.type === "pie" || parsed.type === "doughnut" || parsed.type === "polarArea"
      ? undefined
      : {
          ...rawScales,
          x: mergeAxisTheme(rawScales.x),
          y: mergeAxisTheme(rawScales.y),
        };

  return {
    ...parsed,
    options: {
      responsive: true,
      maintainAspectRatio: false,
      ...opts,
      plugins: {
        ...rawPlugins,
        legend: {
          ...rawLegend,
          labels: {
            color: textColor,
            ...rawLegendLabels,
          },
        },
      },
      ...(mergedScales ? { scales: mergedScales } : {}),
    },
  };
}

export function ChartLiveCard({
  code,
  theme,
  artifactId,
  messageId,
  embedded = false,
  onOpenArtifact,
  onFixCode,
}: {
  code: string;
  theme: "light" | "dark";
  artifactId?: string;
  messageId?: string;
  embedded?: boolean;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
  onFixCode?: (kind: string, error: string, brokenCode: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const instanceRef = useRef<ChartJsInstance | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewInstanceRef = useRef<ChartJsInstance | null>(null);
  const [view, setView] = useState<"preview" | "code">("preview");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [chartTypeOverride, setChartTypeOverride] = useState<"bar" | "line" | "doughnut" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const dataTableId = useId();

  const parsedPreview = useMemo(() => {
    try {
      return sanitizeChartJsConfig(code, theme);
    } catch {
      return null;
    }
  }, [code, theme]);

  useEffect(() => {
    if (view !== "preview") return;
    let cancelled = false;

    void (async () => {
      try {
        const ChartCtor = await ensureChartJs();
        const sanitizedObj = sanitizeChartJsConfig(code, theme);
        const parsed = chartTypeOverride
          ? { ...sanitizedObj, type: chartTypeOverride }
          : sanitizedObj;
        if (cancelled || !canvasRef.current) return;

        instanceRef.current?.destroy();
        instanceRef.current = new ChartCtor(
          canvasRef.current,
          buildChartDisplayConfig(parsed, theme),
        );
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Konfigurasi Chart.js tidak valid.");
      }
    })();

    return () => {
      cancelled = true;
      instanceRef.current?.destroy();
      instanceRef.current = null;
    };
  }, [code, theme, view, chartTypeOverride]);

  useEffect(() => {
    if (!previewOpen || view !== "preview") return;
    let cancelled = false;

    void (async () => {
      try {
        const ChartCtor = await ensureChartJs();
        const sanitizedObj = sanitizeChartJsConfig(code, theme);
        const parsed = chartTypeOverride
          ? { ...sanitizedObj, type: chartTypeOverride }
          : sanitizedObj;
        if (cancelled || !previewCanvasRef.current) return;

        previewInstanceRef.current?.destroy();
        previewInstanceRef.current = new ChartCtor(
          previewCanvasRef.current,
          buildChartDisplayConfig(parsed, theme),
        );
        setPreviewError(null);
      } catch (previewErr) {
        if (cancelled) return;
        setPreviewError(
          previewErr instanceof Error
            ? previewErr.message
            : "Gagal menyiapkan tampilan detail grafik.",
        );
      }
    })();

    return () => {
      cancelled = true;
      previewInstanceRef.current?.destroy();
      previewInstanceRef.current = null;
    };
  }, [code, theme, previewOpen, view, chartTypeOverride]);

  const activeType = chartTypeOverride ?? (typeof parsedPreview?.type === "string" ? parsedPreview.type : "bar");
  const chartDataTable = useMemo(() => buildChartDataTable(parsedPreview), [parsedPreview]);

  return (
    <>
    <div className={`ws-visual-card ${embedded ? "ws-card--embedded" : ""}`}>
      <div className="ws-visual-card__bar">
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          <span className="ws-badge ws-badge--accent">{translateUi("CHART.JS LIVE")}</span>
          {view === "preview" && !error && (
            <div className="ws-segmented" style={{ padding: "2px" }}>
              {(["bar", "line", "doughnut"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`ws-segmented__btn ${activeType === t ? "ws-segmented__btn--active" : ""}`}
                  style={{ minHeight: "20px", padding: "0 7px", fontSize: "10.5px" }}
                  onClick={() => setChartTypeOverride(t)}
                >
                  {t === "bar" ? "Bar" : t === "line" ? "Line" : "Donat"}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="ws-code-block__actions">
          {view === "preview" && !error && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() => setPreviewOpen(true)}
            >
              <ZoomInIcon size={13} />
              <span>{translateUi("Perbesar")}</span>
            </button>
          )}
          {view === "preview" && !error && parsedPreview && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() => {
                const csv = chartConfigToCsv(parsedPreview);
                const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "chart-data.csv";
                a.click();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              <DownloadIcon size={12} />
              <span>{translateUi("CSV")}</span>
            </button>
          )}
          {view === "preview" && !error && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() => {
                const url = instanceRef.current?.toBase64Image("image/png", 1);
                if (!url) return;
                const a = document.createElement("a");
                a.href = url;
                a.download = "chart.png";
                a.click();
              }}
            >
              <DownloadIcon size={12} />
              <span>{translateUi("PNG")}</span>
            </button>
          )}
          {!embedded && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() => setView((v) => (v === "preview" ? "code" : "preview"))}
            >
              <CodeIcon size={13} />
              <span>{view === "preview" ? "JSON" : "Grafik"}</span>
            </button>
          )}
          {!embedded && onOpenArtifact && artifactId && messageId && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() =>
                onOpenArtifact({
                  id: artifactId,
                  messageId,
                  title: "Grafik Chart.js",
                  kind: "chart",
                  language: "chartjs",
                  content: code,
                })
              }
            >
              <LayersIcon size={13} />
              <span>{translateUi("Canvas")}</span>
            </button>
          )}
          {!embedded && (
            <button
              type="button"
              className="ws-icon-btn"
              aria-label={translateUi("Salin JSON Chart.js")}
              onClick={async () => {
                if (await copyTextToClipboard(code)) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                }
              }}
            >
              {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
            </button>
          )}
        </div>
      </div>

      {view === "code" ? (
        <pre className="ws-code-block__pre">
          <code>{code}</code>
        </pre>
      ) : error ? (
        <div className="ws-genui-fallback" style={{ border: 0, borderRadius: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
            <p className="ws-genui-fallback__note">{translateUi("Gagal merender grafik: ")}{error}</p>
            {onFixCode && (
              <button
                type="button"
                className="ws-btn-outline"
                onClick={() => onFixCode("chartjs", error, code)}
              >
                <RefreshIcon size={13} />
                <span>{translateUi("Perbaiki JSON Grafik")}</span>
              </button>
            )}
          </div>
          <pre className="ws-code-block__pre">
            <code>{code}</code>
          </pre>
        </div>
      ) : (
        <>
          <div
            className="ws-chart-canvas ws-chart-canvas--expandable"
            role="button"
            tabIndex={0}
            aria-label={`Klik untuk memperbesar grafik ${activeType}`}
            title={translateUi("Klik untuk melihat grafik lebih detail")}
            onClick={() => setPreviewOpen(true)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                setPreviewOpen(true);
              }
            }}
          >
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={`Grafik ${activeType}`}
              aria-describedby={chartDataTable ? dataTableId : undefined}
            />
          </div>
          {chartDataTable && (
            <details className="ws-chart-data" id={dataTableId}>
              <summary>{translateUi("Jelajahi data sebagai tabel")}</summary>
              <div className="ws-md-table-wrap">
                <table className="ws-md-table" aria-label={translateUi("Data yang ditampilkan pada grafik")}>
                  <thead>
                    <tr>
                      {chartDataTable.headers.map((header, index) => (
                        <th key={index} scope="col">{header}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {chartDataTable.rows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {row.map((cell, cellIndex) => (
                          cellIndex === 0
                            ? <th key={cellIndex} scope="row">{cell}</th>
                            : <td key={cellIndex}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
    </div>
    <VisualPreviewDialog
      open={previewOpen && view === "preview" && !error}
      title={`Grafik ${activeType}`}
      onClose={() => setPreviewOpen(false)}
    >
      {previewError ? (
        <p className="ws-zoom-dialog__error" role="alert">
          {translateUi("Gagal merender detail grafik: ")}{previewError}
        </p>
      ) : (
        <div className="ws-chart-canvas ws-chart-canvas--popup">
          <canvas
            ref={previewCanvasRef}
            role="img"
            aria-label={`Grafik ${activeType} diperbesar`}
          />
        </div>
      )}
    </VisualPreviewDialog>
    </>
  );
}

/* ─── 5. Highlight.js Syntax-Highlighted Code + Optional JS Runner ─── */
export function HighlightedCodeCard({
  code,
  language,
  artifactId,
  messageId,
  isStreaming = false,
  onOpenArtifact,
  onFixCode,
}: {
  code: string;
  language: string;
  artifactId: string;
  messageId: string;
  isStreaming?: boolean;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
  onFixCode?: (kind: string, error: string, brokenCode: string) => void;
}) {
  const runnerId = useId();
  const [highlightedHtml, setHighlightedHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [isNarrowViewport, setIsNarrowViewport] = useState(false);
  const [softWrapOverride, setSoftWrapOverride] = useState<boolean | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const [runLogs, setRunLogs] = useState<SandboxLogEntry[]>([]);
  const [isRunningJs, setIsRunningJs] = useState(false);
  const [runnerBusy, setRunnerBusy] = useState(false);

  const lang = language.toLowerCase().trim() || "text";
  const isRunnableJs = lang === "js" || lang === "javascript";
  const lineCount = useMemo(() => code.split("\n").length, [code]);
  const isCollapsible = lineCount > 80;
  const softWrap = softWrapOverride ?? isNarrowViewport;

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 760px)");
    const updateViewport = () => setIsNarrowViewport(mediaQuery.matches);
    updateViewport();
    mediaQuery.addEventListener("change", updateViewport);
    return () => mediaQuery.removeEventListener("change", updateViewport);
  }, []);

  useEffect(() => {
    if (isStreaming) return;
    let cancelled = false;
    void (async () => {
      try {
        const hljs = await ensureHighlightJs();
        if (cancelled) return;
        const result =
          lang !== "text" && hljs.getLanguage(lang)
            ? hljs.highlight(code, { language: lang, ignoreIllegals: true })
            : hljs.highlightAuto(code);
        setHighlightedHtml(result.value);
      } catch {
        // fallback to plain code text
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, lang, isStreaming]);

  useEffect(() => {
    if (!isRunningJs) return;
    const doneTimer = window.setTimeout(() => setRunnerBusy(false), 750);
    const onMessage = (e: MessageEvent) => {
      const data = e.data as {
        __litertSandbox?: boolean;
        sandboxId?: string;
        level?: SandboxLogEntry["level"];
        text?: string;
      };
      if (!data?.__litertSandbox || data.sandboxId !== runnerId) return;
      setRunnerBusy(false);
      setRunLogs((prev) => [
        ...prev.slice(-39),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          level: data.level ?? "log",
          text: String(data.text ?? ""),
        },
      ]);
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.clearTimeout(doneTimer);
      window.removeEventListener("message", onMessage);
    };
  }, [isRunningJs, runnerId, runKey]);

  const runnerDoc = useMemo(
    () => (isRunningJs ? buildJsRunnerHtmlDoc(code, runnerId) : ""),
    [isRunningJs, code, runnerId],
  );
  const jsErrors = runLogs.filter((l) => l.level === "error");

  return (
    <div className="ws-code-block">
      <div className="ws-code-block__header">
        <span className="ws-code-block__lang">
          <CodeIcon size={13} />
          <span>{lang}</span>
          <span style={{ opacity: 0.6, fontWeight: 450, marginLeft: "4px" }}>
            {lineCount} {translateUi(" baris")}</span>
        </span>
        <div className="ws-code-block__actions">
          {isRunnableJs && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              style={{ color: "var(--ok)" }}
              onClick={() => {
                setRunLogs([]);
                setRunnerBusy(true);
                setIsRunningJs(true);
                setRunKey((k) => k + 1);
              }}
            >
              <PlayIcon size={11} />
              <span>{translateUi("Jalankan")}</span>
            </button>
          )}
          <button
            type="button"
            className={`ws-btn-ghost-xs ${softWrap ? "ws-btn-outline--active" : ""}`}
            aria-pressed={softWrap}
            onClick={() => setSoftWrapOverride((current) => !(current ?? isNarrowViewport))}
          >
            {translateUi("Wrap")}</button>
          {onOpenArtifact && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() =>
                onOpenArtifact({
                  id: artifactId,
                  messageId,
                  title: `Kode ${lang.toUpperCase()}`,
                  kind: lang === "md" || lang === "markdown" ? "markdown" : "code",
                  language: lang,
                  content: code,
                })
              }
            >
              <LayersIcon size={13} />
              <span>{translateUi("Canvas")}</span>
            </button>
          )}
          <button
            type="button"
            className="ws-btn-ghost-xs"
            onClick={async () => {
              if (await copyTextToClipboard(code)) {
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              }
            }}
          >
            {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
            <span>{copied ? "Tersalin" : "Salin"}</span>
          </button>
        </div>
      </div>

      <pre
        className="ws-code-block__pre"
        style={{
          whiteSpace: softWrap ? "pre-wrap" : "pre",
          wordBreak: softWrap ? "break-word" : "normal",
          maxHeight: isCollapsible && !expanded ? "560px" : "none",
          overflowY: isCollapsible && !expanded ? "auto" : "visible",
        }}
      >
        {highlightedHtml && !isStreaming ? (
          <code className="hljs" dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
        ) : (
          <code>{code}</code>
        )}
      </pre>

      {isCollapsible && (
        <div style={{ padding: "5px 12px", borderTop: "1px solid var(--border-subtle)", display: "flex", justifyContent: "center" }}>
          <button
            type="button"
            className="ws-btn-ghost-xs"
            onClick={() => setExpanded((e) => !e)}
          >
            {expanded ? "Ringkas kode" : `Tampilkan semua ${lineCount} baris`}
          </button>
        </div>
      )}

      {isRunningJs && (
        <div className="ws-console-box">
          <iframe
            key={`${runnerId}-${runKey}`}
            title={translateUi("Sandbox JavaScript")}
            sandbox="allow-scripts"
            srcDoc={runnerDoc}
            style={{ display: "none" }}
          />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", marginBottom: "4px" }}>
            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
              {translateUi("Output Sandbox JS (Terisolasi):")}</span>
            <div style={{ display: "inline-flex", gap: "6px" }}>
              {jsErrors.length > 0 && onFixCode && (
                <button
                  type="button"
                  className="ws-btn-ghost-xs"
                  style={{ color: "var(--danger)" }}
                  onClick={() =>
                    onFixCode(
                      "javascript",
                      jsErrors.map((e) => e.text).join("\n"),
                      code,
                    )
                  }
                >
                  <RefreshIcon size={12} />
                  <span>{translateUi("Perbaiki JS")}</span>
                </button>
              )}
              <button
                type="button"
                className="ws-btn-ghost-xs"
                onClick={() => {
                  setIsRunningJs(false);
                  setRunLogs([]);
                }}
              >
                {translateUi("Tutup")}</button>
            </div>
          </div>
          {runLogs.length === 0 ? (
            <div style={{ color: "var(--text-muted)", fontSize: "12px" }}>
              {runnerBusy
                ? "Menjalankan kode di sandbox..."
                : "Selesai dieksekusi (tidak ada output console.log)."}
            </div>
          ) : (
            runLogs.map((entry) => (
              <div key={entry.id} className={`ws-console-line ws-console-line--${entry.level}`}>
                <span className="ws-console-level">{translateUi("[")}{entry.level.toUpperCase()}{translateUi("]")}</span>{" "}
                <span>{entry.text}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/* ─── 6. Offline KaTeX Math Renderer ────────────────────────────────── */
export function MathFormula({ tex, display = false }: { tex: string; display?: boolean }) {
  const [renderState, setRenderState] = useState<{
    tex: string;
    display: boolean;
    retryCount: number;
    html: string | null;
    error: string | null;
    errorType: "load" | "formula" | null;
  } | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let katex: Awaited<ReturnType<typeof ensureKatex>>;
      try {
        katex = await ensureKatex();
      } catch (error) {
        if (cancelled) return;
        setRenderState({
          tex,
          display,
          retryCount,
          html: null,
          error: error instanceof Error ? error.message : "KaTeX offline tidak tersedia.",
          errorType: "load",
        });
        return;
      }

      if (cancelled) return;
      const normalizeLatexForOnDevice = (rawTex: string): string => {
        let s = rawTex
          .trim()
          .replace(/[“”]/g, '"')
          .replace(/[‘’]/g, "'")
          .replace(/×/g, "\\times ")
          .replace(/÷/g, "\\div ")
          .replace(/≤/g, "\\le ")
          .replace(/≥/g, "\\ge ")
          .replace(/≠/g, "\\ne ")
          .replace(/±/g, "\\pm ")
          .replace(/→/g, "\\to ")
          .replace(/°/g, "^\\circ ")
          .replace(/²/g, "^2")
          .replace(/³/g, "^3");
        let openBraces = 0;
        for (let i = 0; i < s.length; i++) {
          if (s[i] === "{" && s[i - 1] !== "\\") openBraces++;
          else if (s[i] === "}" && s[i - 1] !== "\\") openBraces = Math.max(0, openBraces - 1);
        }
        if (openBraces > 0 && openBraces <= 3) {
          s += "}".repeat(openBraces);
        }
        return s;
      };

      const cleanTex = normalizeLatexForOnDevice(tex);
      try {
        let rendered: string;
        try {
          rendered = katex.renderToString(cleanTex, {
            displayMode: display,
            throwOnError: true,
            strict: false,
            trust: false,
            maxSize: 20,
            maxExpand: 500,
          });
        } catch {
          rendered = katex.renderToString(cleanTex, {
            displayMode: display,
            throwOnError: false,
            strict: false,
            trust: false,
            maxSize: 20,
            maxExpand: 500,
          });
        }
        setRenderState({
          tex,
          display,
          retryCount,
          html: rendered,
          error: null,
          errorType: null,
        });
      } catch (error) {
        if (cancelled) return;
        setRenderState({
          tex,
          display,
          retryCount,
          html: null,
          error: error instanceof Error ? error.message : "KaTeX offline tidak tersedia.",
          errorType: "formula",
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tex, display, retryCount]);

  const currentRender = renderState?.tex === tex
    && renderState.display === display
    && renderState.retryCount === retryCount
    ? renderState
    : null;
  const html = currentRender?.html ?? null;
  const loadError = currentRender?.error ?? null;
  const loadErrorType = currentRender?.errorType ?? null;

  const fallbackMessage = loadError ? (
    <span className="ws-math-fallback__message" role="status">
      {loadErrorType === "formula"
        ? `Rumus tidak valid: ${loadError}`
        : "KaTeX gagal dimuat; rumus ditampilkan sebagai teks."}
      {loadErrorType === "load" && (
        <button type="button" onClick={() => setRetryCount((count) => count + 1)}>
          {translateUi("Coba lagi")}</button>
      )}
    </span>
  ) : null;

  if (display) {
    return html ? (
      <div className="ws-math-block" dangerouslySetInnerHTML={{ __html: html }} />
    ) : (
      <div className={`ws-math-block${loadError ? " ws-math-fallback" : ""}`} title={loadError ?? undefined}>
        <code>{tex}</code>
        {fallbackMessage}
      </div>
    );
  }

  return html ? (
    <span className="ws-math-inline" dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <span className={`ws-math-inline${loadError ? " ws-math-fallback" : ""}`} title={loadError ?? undefined}>
      <code className="ws-inline-code">{tex}</code>
      {fallbackMessage}
    </span>
  );
}

/* ─── 6. Auto-Rendered Markdown Card ─────────────────────────────────── */
export function MarkdownCard({
  code,
  theme = "light",
  artifactId,
  messageId,
  embedded = false,
  onOpenArtifact,
}: {
  code: string;
  theme?: "light" | "dark";
  artifactId?: string;
  messageId?: string;
  embedded?: boolean;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState<"preview" | "code">("preview");
  const isDark = theme === "dark";

  const heading = code.match(/^#\s+(.+)$/m)?.[1]?.trim();

  return (
    <div className={`ws-visual-card ${embedded ? "ws-card--embedded" : ""}`}>
      <div className="ws-visual-card__bar">
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <span className="ws-badge ws-badge--ok">{translateUi("MARKDOWN")}</span>
          {view === "code" && (
            <span
              style={{
                fontSize: "11.5px",
                color: "var(--text-muted)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {code.split("\n").length} {translateUi(" baris")}</span>
          )}
        </div>
        <div className="ws-code-block__actions">
          {!embedded && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() => setView((v) => (v === "preview" ? "code" : "preview"))}
            >
              <FileTextIcon size={13} />
              <span>{view === "preview" ? "Kode" : "Pratinjau"}</span>
            </button>
          )}
          {!embedded && onOpenArtifact && artifactId && messageId && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              onClick={() =>
                onOpenArtifact({
                  id: artifactId,
                  messageId,
                  title: heading ?? "Dokumen Markdown",
                  kind: "markdown",
                  language: "markdown",
                  content: code,
                })
              }
            >
              <LayersIcon size={13} />
              <span>{translateUi("Canvas")}</span>
            </button>
          )}
          {!embedded && (
            <button
              type="button"
              className="ws-btn-ghost-xs"
              aria-label={translateUi("Salin konten Markdown")}
              onClick={async () => {
                if (await copyTextToClipboard(code)) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                }
              }}
            >
              {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
            </button>
          )}
        </div>
      </div>

      {view === "code" ? (
        <pre className="ws-code-block__pre"><code>{code}</code></pre>
      ) : (
        <div className={`ws-markdown-card__body ${isDark ? "ws-markdown-card__body--dark" : ""}`}>
          <RichMarkdownBlocks content={code} />
        </div>
      )}
    </div>
  );
}

/**
 * Render blok markdown mandiri (bukan bagian dari pesan chat utuh)
 * menggunakan pemisahan blok yang sama dengan RichMarkdown, tetapi tanpa
 * deteksi fence kode (karena konten sudah di dalam blok markdown).
 */
function RichMarkdownBlocks({
  content,
}: {
  content: string;
}) {
  const lines = content.split("\n");
  const elements: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      elements.push(<p key={`blk-${i}`} />);
      i++;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      elements.push(<hr key={`hr-${i}`} className="ws-md-hr" />);
      i++;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const inner = headingMatch[2]!;
      if (level === 1) elements.push(<h2 key={`h-${i}`} className="ws-md-h2">{inner}</h2>);
      else if (level === 2) elements.push(<h3 key={`h-${i}`} className="ws-md-h3">{inner}</h3>);
      else elements.push(<h4 key={`h-${i}`} className="ws-md-h4">{inner}</h4>);
      i++;
      continue;
    }

    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]!)
    ) {
      const headers = line.split("|").map((c) => c.trim());
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) {
        bodyRows.push(lines[i]!.split("|").map((c) => c.trim()));
        i++;
      }
      elements.push(
        <div key={`tbl-${i}`} className="ws-md-table-wrap">
          <table className="ws-md-table">
            <thead>
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx} scope="col">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i++;
      }
      elements.push(
        <blockquote key={`bq-${i}`} className="ws-md-quote">
          {quoteLines.map((ql, qIdx) => (
            <p key={qIdx} className="ws-md-p">{ql}</p>
          ))}
        </blockquote>,
      );
      continue;
    }

    if (/^\s*[-*+]\s/.test(trimmed) || /^\s*\d+\.\s/.test(trimmed)) {
      const listItems: string[] = [];
      while (
        i < lines.length &&
        (/^\s*[-*+]\s/.test(lines[i]!.trim()) || /^\s*\d+\.\s/.test(lines[i]!.trim()))
      ) {
        const itemText = lines[i]!.trim().replace(/^([-*+]|\d+\.)\s+/, "");
        listItems.push(itemText);
        i++;
      }
      const ordered = /^\s*\d+\.\s/.test(listItems[0]!);
      elements.push(
        ordered ? (
          <ol key={`ol-${i}`} className="ws-md-list ws-md-list--ordered">
            {listItems.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ol>
        ) : (
          <ul key={`ul-${i}`} className="ws-md-list">
            {listItems.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        ),
      );
      continue;
    }

    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !/^(#{1,6}\s|>|---|\*\*\*)/.test(lines[i]!.trim()) &&
      !/^\s*[-*+]\s/.test(lines[i]!.trim()) &&
      !/^\s*\d+\.\s/.test(lines[i]!.trim())
    ) {
      paraLines.push(lines[i]!.trim());
      i++;
    }
    elements.push(
      <p key={`p-${i}`} className="ws-md-p">{paraLines.join(" ")}</p>,
    );
  }

  if (elements.length === 0) {
    elements.push(<p className="ws-md-p">{content}</p>);
  }

  return <div className="ws-markdown-blocks">{elements}</div>;
}
