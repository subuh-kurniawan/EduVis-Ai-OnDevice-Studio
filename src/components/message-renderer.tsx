"use client";
import { translateUi } from "@/lib/localization";

import {
  classifyVisualCodeBlock,
  extractOpenUISource,
  isSafeHttpUrl,
} from "@/lib/artifacts";
import { copyTextToClipboard } from "@/lib/clipboard";
import { downloadText } from "@/lib/download";
import { useLocale } from "@/lib/localization";
import { library } from "@/lib/library";
import { parseMarkdownBlocks } from "@/lib/markdown-block-parser";
import { loadOpenUIState, saveOpenUIState } from "@/lib/openui-state-store";
import { createOpenUIToolProvider } from "@/lib/openui-tool-provider";
import { mergeOpenUIPatch, validateOpenUISource } from "@/lib/openui-validator";
import type { ArtifactItem, MemoryCategory } from "@/lib/types";
import {
  BuiltinActionType,
  Renderer,
  type LibraryActionEvent,
  type OpenUIError,
} from "@openuidev/react-lang";
import {
  Component,
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { LayersIcon, RefreshIcon } from "./icons";
import {
  ChartLiveCard,
  HighlightedCodeCard,
  HtmlLiveCard,
  MarkdownCard,
  MathFormula,
  MermaidCard,
  SvgLiveCard,
} from "./smart-renderers";

export interface RagCitationHit {
  index?: number;
  docName: string;
  section?: string;
  excerpt?: string;
}

interface MessageRendererProps {
  messageId: string;
  threadId: string | null;
  content: string;
  theme: "light" | "dark";
  isStreaming: boolean;
  ragHits?: RagCitationHit[];
  onFollowUpAction?: (prompt: string) => void;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
  onRepairUI?: (errors: string[], brokenSource: string) => void;
  onFixCode?: (kind: string, error: string, brokenCode: string) => void;
  onSpeakText?: (text: string) => void;
  onSaveMemory?: (content: string, category: MemoryCategory) => void;
  onOpenPodcast?: () => void;
  onCopyText?: (text: string) => void;
  onPinMiniApp?: (input: {
    title: string;
    source: string;
    state?: Record<string, unknown>;
    messageId: string;
  }) => void;
  previousOpenUISource?: string;
}

class OpenUIErrorBoundary extends Component<
  {
    resetKey: string;
    onRepair?: (errorMessage: string) => void;
    children: ReactNode;
  },
  { hasError: boolean; errorMessage: string }
> {
  constructor(props: {
    resetKey: string;
    onRepair?: (errorMessage: string) => void;
    children: ReactNode;
  }) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      errorMessage: error?.message || "Terjadi kesalahan saat merender komponen OpenUI.",
    };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: "" });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="ws-genui-fallback" role="alert">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              flexWrap: "wrap",
            }}
          >
            <p className="ws-genui-fallback__note">
              {translateUi("Komponen mengalami error runtime: ")}<strong>{this.state.errorMessage}</strong>
            </p>
            <div style={{ display: "inline-flex", gap: "6px" }}>
              <button
                type="button"
                className="ws-btn-ghost-xs"
                onClick={() => this.setState({ hasError: false, errorMessage: "" })}
              >
                {translateUi("Muat Ulang")}</button>
              {this.props.onRepair && (
                <button
                  type="button"
                  className="ws-btn-outline"
                  onClick={() => this.props.onRepair?.(this.state.errorMessage)}
                >
                  <RefreshIcon size={13} />
                  <span>{translateUi("Perbaiki UI otomatis")}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const STREAM_MIN_FRAME_MS = 16;
const STREAM_MAX_CHARS_PER_FRAME = 12;
const STREAM_MIN_CHARS_PER_FRAME = 2;

function useSmoothStreamingContent(content: string, isStreaming: boolean): string {
  const [visibleContent, setVisibleContent] = useState(content);
  const visibleContentRef = useRef(content);
  const targetContentRef = useRef(content);

  useLayoutEffect(() => {
    targetContentRef.current = content;

    if (
      !isStreaming ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      visibleContentRef.current = content;
      const frameId = window.requestAnimationFrame(() => setVisibleContent(content));
      return () => window.cancelAnimationFrame(frameId);
    }

    if (
      visibleContentRef.current.length > content.length ||
      !content.startsWith(visibleContentRef.current)
    ) {
      visibleContentRef.current = content;
      const frameId = window.requestAnimationFrame(() => setVisibleContent(content));
      return () => window.cancelAnimationFrame(frameId);
    }

    let frameId = 0;
    let lastTick = 0;

    const tick = (timestamp: number) => {
      const elapsed = timestamp - lastTick;
      if (elapsed >= STREAM_MIN_FRAME_MS) {
        const target = targetContentRef.current;
        const current = visibleContentRef.current;

        if (target.startsWith(current) && current.length < target.length) {
          const backlog = target.length - current.length;
          const frameScale = Math.min(
            2,
            Math.max(1, elapsed / STREAM_MIN_FRAME_MS),
          );
          const charsPerFrame = Math.min(
            STREAM_MAX_CHARS_PER_FRAME,
            Math.max(
              STREAM_MIN_CHARS_PER_FRAME,
              Math.ceil(backlog / 12) * frameScale,
            ),
          );
          const nextLength = Math.min(
            target.length,
            current.length + Math.ceil(charsPerFrame),
          );
          visibleContentRef.current = target.slice(0, nextLength);
          setVisibleContent(visibleContentRef.current);
          lastTick = timestamp;
        }
      }

      if (visibleContentRef.current.length < targetContentRef.current.length) {
        frameId = window.requestAnimationFrame(tick);
      }
    };

    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [content, isStreaming]);

  return visibleContent;
}

function isLikelyCurrencySpan(tex: string): boolean {
  const t = tex.trim();
  if (!t) return true;
  // Reject "10 to " from "$10 to $20", or bare numbers like "10" / "10.50"
  if (/^\d[\d.,]*(?:\s+(?:to|and|or|atau|sampai|hingga|dan|per|vs))?$/i.test(t)) return true;
  if (/^\d[\d.,]*\s+(?:to|and|or|atau|sampai|hingga|dan)\s*$/i.test(t)) return true;
  return false;
}

function renderInlineMarkdown(
  text: string,
  ragHits?: RagCitationHit[],
  onSelectCitation?: (hit: RagCitationHit) => void,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Matches inline code, inline math $...$ or \(...\), bold, italic, strikethrough, markdown links, or RAG citations [1]
  const tokenRegex =
    /(`[^`]+`|\$(?!\s)([^$\n]+?)(?<!\s)\$|\\\(([^)\n]+?)\\\)|\*\*[^*]+\*\*|\*[^*]+\*|~~[^~]+~~|\[([^\]]+)\]\(([^)]+)\)|\[(\d{1,2})\])/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0]!;
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code key={keyIdx++} className="ws-inline-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (match[2] !== undefined) {
      if (isLikelyCurrencySpan(match[2])) {
        nodes.push(token);
      } else {
        nodes.push(<MathFormula key={keyIdx++} tex={match[2]} display={false} />);
      }
    } else if (match[3] !== undefined) {
      nodes.push(<MathFormula key={keyIdx++} tex={match[3]} display={false} />);
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(<strong key={keyIdx++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(<em key={keyIdx++}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(<del key={keyIdx++}>{token.slice(2, -2)}</del>);
    } else if (match[4] && match[5]) {
      const label = match[4];
      const href = match[5];
      if (isSafeHttpUrl(href)) {
        nodes.push(
          <a key={keyIdx++} href={href} target="_blank" rel="noopener noreferrer" className="ws-link">
            {label}
          </a>,
        );
      } else {
        nodes.push(label);
      }
    } else if (match[6]) {
      const citeIdx = Number(match[6]);
      const hit = ragHits?.find((h, idx) => (h.index ?? idx + 1) === citeIdx);
      if (hit && onSelectCitation) {
        nodes.push(
          <button
            key={keyIdx++}
            type="button"
            className="ws-cite-pill"
            title={`${hit.docName}${hit.section ? ` · ${hit.section}` : ""}`}
            onClick={() => onSelectCitation({ ...hit, index: hit.index ?? citeIdx })}
          >
            {citeIdx}
          </button>,
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function splitTableRow(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cur = "";
  let inCode = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableAlignments(separatorRow: string): Array<"left" | "center" | "right" | undefined> {
  return splitTableRow(separatorRow).map((cell) => {
    const c = cell.replace(/\s+/g, "");
    const left = c.startsWith(":");
    const right = c.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    if (left) return "left";
    return undefined;
  });
}

interface ParsedListItem {
  indent: number;
  ordered: boolean;
  start?: number;
  checked?: boolean;
  text: string;
  children: ParsedListNode[];
}

interface ParsedListNode {
  ordered: boolean;
  start: number;
  items: ParsedListItem[];
}

const LIST_LINE_RE = /^(\s*)(?:([-*+])|(\d+)\.)\s+(.*)$/;

function parseListBlock(lines: string[], startIndex: number): { node: ParsedListNode; nextIndex: number } {
  const firstMatch = lines[startIndex]!.match(LIST_LINE_RE)!;
  const baseIndent = firstMatch[1]!.length;
  const baseOrdered = Boolean(firstMatch[3]);
  const baseStart = firstMatch[3] ? Number(firstMatch[3]) : 1;
  const items: ParsedListItem[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) break;
    const m = line.match(LIST_LINE_RE);
    if (!m) break;
    const indent = m[1]!.length;
    const ordered = Boolean(m[3]);
    if (indent < baseIndent) break;
    if (indent > baseIndent) {
      if (items.length > 0) {
        const sub = parseListBlock(lines, i);
        items[items.length - 1]!.children.push(sub.node);
        i = sub.nextIndex;
        continue;
      }
      break;
    }
    if (ordered !== baseOrdered) break;

    let itemText = m[4]!;
    let checked: boolean | undefined;
    const taskMatch = itemText.match(/^\[([ xX])\]\s+(.*)$/);
    if (!ordered && taskMatch) {
      checked = taskMatch[1]!.toLowerCase() === "x";
      itemText = taskMatch[2]!;
    }
    items.push({
      indent,
      ordered,
      start: m[3] ? Number(m[3]) : undefined,
      checked,
      text: itemText,
      children: [],
    });
    i++;
  }

  return {
    node: { ordered: baseOrdered, start: baseStart, items },
    nextIndex: i,
  };
}

function renderListTree(list: ParsedListNode, keyPrefix: string): ReactNode {
  const childrenEls = list.items.map((item, idx) => (
    <li key={`${keyPrefix}-li-${idx}`}>
      {item.checked !== undefined ? (
        <span style={{ display: "inline-flex", alignItems: "baseline", gap: "7px" }}>
          <input
            type="checkbox"
            checked={item.checked}
            readOnly
            aria-label={item.checked ? "Selesai" : "Belum selesai"}
            style={{ accentColor: "var(--accent)", transform: "translateY(1px)" }}
          />
          <span>{renderInlineMarkdown(item.text)}</span>
        </span>
      ) : (
        renderInlineMarkdown(item.text)
      )}
      {item.children.map((child, cIdx) => renderListTree(child, `${keyPrefix}-li-${idx}-sub-${cIdx}`))}
    </li>
  ));

  if (list.ordered) {
    return (
      <ol
        key={keyPrefix}
        start={list.start !== 1 ? list.start : undefined}
        className="ws-md-list ws-md-list--ordered"
      >
        {childrenEls}
      </ol>
    );
  }
  return (
    <ul key={keyPrefix} className="ws-md-list">
      {childrenEls}
    </ul>
  );
}

function classifyCodeBlock(
  langRaw: string,
  code: string,
): "mermaid" | "html" | "svg" | "chart" | "markdown" | "math" | "code" {
  const lang = langRaw.toLowerCase().trim();
  if (lang === "math" || lang === "latex" || lang === "tex" || lang === "katex") {
    return "math";
  }
  return classifyVisualCodeBlock(langRaw, code) ?? "code";
}

const RichMarkdown = memo(function RichMarkdown({
  content,
  messageId,
  blockIdPrefix,
  theme,
  isStreaming,
  ragHits,
  onFollowUpAction,
  onOpenArtifact,
  onFixCode,
}: {
  content: string;
  messageId: string;
  blockIdPrefix?: string;
  theme: "light" | "dark";
  isStreaming: boolean;
  ragHits?: RagCitationHit[];
  onFollowUpAction?: (prompt: string) => void;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
  onFixCode?: (kind: string, error: string, brokenCode: string) => void;
}) {
  const [selectedCitation, setSelectedCitation] = useState<RagCitationHit | null>(null);
  const renderInline = (t: string) =>
    renderInlineMarkdown(t, ragHits, (hit) =>
      setSelectedCitation((cur) => (cur?.index === hit.index ? null : hit)),
    );
  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);

  const renderTextSection = (text: string, sectionKey: number) => {
    const lines = text.split("\n");
    const elements: ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i]!;
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        elements.push(<hr key={`${sectionKey}-hr-${i}`} className="ws-md-hr" />);
        i++;
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1]!.length;
        const inner = renderInlineMarkdown(headingMatch[2]!);
        if (level === 1) elements.push(<h2 key={`${sectionKey}-h-${i}`} className="ws-md-h2">{inner}</h2>);
        else if (level === 2) elements.push(<h3 key={`${sectionKey}-h-${i}`} className="ws-md-h3">{inner}</h3>);
        else elements.push(<h4 key={`${sectionKey}-h-${i}`} className="ws-md-h4">{inner}</h4>);
        i++;
        continue;
      }

      if (
        trimmed.includes("|") &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]!)
      ) {
        const headers = splitTableRow(line);
        const alignments = parseTableAlignments(lines[i + 1]!);
        i += 2;
        const bodyRows: string[][] = [];
        while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) {
          bodyRows.push(splitTableRow(lines[i]!));
          i++;
        }
        elements.push(
          <div key={`${sectionKey}-tbl-${i}`} className="ws-md-table-wrap">
            <table className="ws-md-table">
              <thead>
                <tr>
                  {headers.map((h, idx) => (
                    <th key={idx} scope="col" style={alignments[idx] ? { textAlign: alignments[idx] } : undefined}>
                      {renderInlineMarkdown(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.length > 0 ? (
                  bodyRows.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {headers.map((_, cIdx) => (
                        <td
                          key={cIdx}
                          style={alignments[cIdx] ? { textAlign: alignments[cIdx] } : undefined}
                        >
                          {renderInlineMarkdown(row[cIdx] ?? "")}
                        </td>
                      ))}
                    </tr>
                  ))
                ) : !isStreaming ? (
                  <tr className="ws-md-table__empty">
                    <td colSpan={headers.length}>
                      <span>{translateUi("AI belum menyertakan baris data untuk tabel ini.")}</span>
                      {onFollowUpAction && (
                        <button
                          type="button"
                          className="ws-btn-ghost-xs"
                          onClick={() =>
                            onFollowUpAction(
                              "Lengkapi tabel Markdown pada jawaban terakhir dengan baris data dan perhitungan aktual. Pertahankan kolom serta konteks yang sudah ada. Jika informasi belum cukup, nyatakan asumsi dengan jelas atau ajukan pertanyaan yang diperlukan.",
                            )
                          }
                        >
                          {translateUi("Minta AI melengkapi tabel")}</button>
                      )}
                    </td>
                  </tr>
                ) : null}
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
          <blockquote key={`${sectionKey}-bq-${i}`} className="ws-md-quote">
            {quoteLines.map((ql, qIdx) => (
              <p key={qIdx} className="ws-md-p">
                {renderInline(ql)}
              </p>
            ))}
          </blockquote>,
        );
        continue;
      }

      if (LIST_LINE_RE.test(line)) {
        const { node, nextIndex } = parseListBlock(lines, i);
        elements.push(renderListTree(node, `${sectionKey}-list-${i}`));
        i = nextIndex;
        continue;
      }

      const paraLines: string[] = [trimmed];
      i++;
      while (
        i < lines.length &&
        lines[i]!.trim() &&
        !/^(#{1,6}\s|>|---|\*\*\*)/.test(lines[i]!.trim()) &&
        !LIST_LINE_RE.test(lines[i]!) &&
        !(
          lines[i]!.includes("|") &&
          i + 1 < lines.length &&
          /^\s*\|?[\s:-]+\|/.test(lines[i + 1]!)
        )
      ) {
        paraLines.push(lines[i]!.trim());
        i++;
      }
      elements.push(
        <p key={`${sectionKey}-p-${i}`} className="ws-md-p">
          {renderInline(paraLines.join(" "))}
        </p>,
      );
    }

    return elements;
  };

  const blockIdPrefixStr = blockIdPrefix ?? "";

  return (
    <div className="ws-markdown">
      {blocks.map((block, idx) => {
        if (block.type === "math") {
          return <MathFormula key={`math-${idx}`} tex={block.tex} display />;
        }

        if (block.type === "code") {
          const artId = `${messageId}-${blockIdPrefixStr ? blockIdPrefixStr + "-" : ""}block-${idx}`;
          const kind = classifyCodeBlock(block.lang, block.code);

          // Auto-render visual blocks once their fence is closed (or after streaming ends)
          if (block.closed || !isStreaming) {
            if (kind === "math") {
              return <MathFormula key={`math-code-${idx}`} tex={block.code} display />;
            }
            if (kind === "mermaid") {
              return (
                <MermaidCard
                  key={`mmd-${idx}`}
                  code={block.code}
                  theme={theme}
                  artifactId={artId}
                  messageId={messageId}
                  onOpenArtifact={onOpenArtifact}
                  onFixCode={onFixCode}
                />
              );
            }
            if (kind === "html") {
              return (
                <HtmlLiveCard
                  key={`html-${idx}`}
                  code={block.code}
                  theme={theme}
                  artifactId={artId}
                  messageId={messageId}
                  onOpenArtifact={onOpenArtifact}
                  onFixCode={onFixCode}
                />
              );
            }
            if (kind === "svg") {
              return (
                <SvgLiveCard
                  key={`svg-${idx}`}
                  code={block.code}
                  theme={theme}
                  artifactId={artId}
                  messageId={messageId}
                  onOpenArtifact={onOpenArtifact}
                />
              );
            }
            if (kind === "chart") {
              return (
                <ChartLiveCard
                  key={`chart-${idx}`}
                  code={block.code}
                  theme={theme}
                  artifactId={artId}
                  messageId={messageId}
                  onOpenArtifact={onOpenArtifact}
                  onFixCode={onFixCode}
                />
              );
            }
            if (kind === "markdown") {
              return (
                <MarkdownCard
                  key={`md-${idx}`}
                  code={block.code}
                  theme={theme}
                  artifactId={artId}
                  messageId={messageId}
                  onOpenArtifact={onOpenArtifact}
                />
              );
            }
          }

          return (
            <HighlightedCodeCard
              key={`code-${idx}`}
              code={block.code}
              language={block.lang}
              artifactId={artId}
              messageId={messageId}
              isStreaming={isStreaming && !block.closed}
              onOpenArtifact={onOpenArtifact}
              onFixCode={onFixCode}
            />
          );
        }

        return <div key={`txt-${idx}`}>{renderTextSection(block.text, idx)}</div>;
      })}
      {isStreaming && blocks.length > 0 && blocks.at(-1)?.type !== "code" && (
        <span className="ws-stream-caret" aria-hidden="true" />
      )}
      {selectedCitation && (
        <div className="ws-cite-popover" role="region" aria-label={translateUi("Sumber sitasi dokumen")}>
          <div className="ws-cite-popover__head">
            <span className="ws-badge ws-badge--accent">{translateUi("Sitasi [")}{selectedCitation.index}{translateUi("]")}</span>
            <strong>{selectedCitation.docName}</strong>
            {selectedCitation.section && (
              <span style={{ color: "var(--text-muted)", fontSize: "11.5px" }}>
                {translateUi("· ")}{selectedCitation.section}
              </span>
            )}
            <button
              type="button"
              className="ws-btn-ghost-xs"
              style={{ marginLeft: "auto" }}
              onClick={() => setSelectedCitation(null)}
            >
              {translateUi("Tutup")}</button>
          </div>
          <p className="ws-cite-popover__excerpt">{selectedCitation.excerpt}</p>
        </div>
      )}
    </div>
  );
});

function MessageRendererInner({
  messageId,
  threadId,
  content,
  theme,
  isStreaming,
  ragHits,
  onFollowUpAction,
  onOpenArtifact,
  onRepairUI,
  onFixCode,
  onSpeakText,
  onSaveMemory,
  onOpenPodcast,
  onCopyText,
  onPinMiniApp,
  previousOpenUISource,
}: MessageRendererProps) {
  useLocale();
  const [runtimeErrors, setRuntimeErrors] = useState<string[]>([]);
  const [runtimeWarnings, setRuntimeWarnings] = useState<string[]>([]);
  const [localOpenUIRepair, setLocalOpenUIRepair] = useState<{
    messageId: string;
    originalSource: string;
    draft: string;
    errors: string[];
    appliedSource?: string;
  } | null>(null);
  const latestStateRef = useRef<Record<string, unknown> | undefined>(undefined);
  const smoothContent = useSmoothStreamingContent(content, isStreaming);
  const openuiInfo = useMemo(() => extractOpenUISource(content), [content]);
  const activeLocalOpenUIRepair =
    localOpenUIRepair?.messageId === messageId &&
    localOpenUIRepair.originalSource === openuiInfo.source
      ? localOpenUIRepair
      : null;
  const patchResult = useMemo(() => {
    if (activeLocalOpenUIRepair?.appliedSource) {
      return { source: activeLocalOpenUIRepair.appliedSource, merged: false };
    }
    if (!openuiInfo.isOpenUI || !previousOpenUISource) {
      return { source: openuiInfo.source, merged: false };
    }
    return mergeOpenUIPatch(previousOpenUISource, openuiInfo.source);
  }, [activeLocalOpenUIRepair, openuiInfo, previousOpenUISource]);
  const validation = useMemo(
    () =>
      openuiInfo.isOpenUI
        ? validateOpenUISource(patchResult.source, { streaming: isStreaming })
        : null,
    [openuiInfo.isOpenUI, patchResult.source, isStreaming],
  );
  const toolProvider = useMemo(() => createOpenUIToolProvider(threadId), [threadId]);
  const initialState = useMemo(() => loadOpenUIState(messageId), [messageId]);

  const isValidOpenUI = Boolean(openuiInfo.isOpenUI && validation?.valid);
  const validSource = validation?.source ?? patchResult.source;

  const handleStateUpdate = useCallback(
    (nextState: Record<string, unknown>) => {
      latestStateRef.current = nextState;
      saveOpenUIState(messageId, nextState);
    },
    [messageId],
  );

  const handleRenderError = useCallback((errors: OpenUIError[]) => {
    const errs: string[] = [];
    const warns: string[] = [];
    for (const err of errors) {
      const msg = err.statementId ? `[${err.statementId}] ${err.message}` : err.message;
      if (!msg) continue;
      if (err.severity === "warning") warns.push(msg);
      else errs.push(msg);
    }
    setRuntimeErrors(errs);
    setRuntimeWarnings(warns);
  }, []);

  const handleAction = useCallback(
    (event: LibraryActionEvent<typeof library>) => {
      if (event.type === BuiltinActionType.ContinueConversation && onFollowUpAction) {
        const parts: string[] = [];
        if (event.humanFriendlyMessage) parts.push(event.humanFriendlyMessage);
        if (event.formState && Object.keys(event.formState).length > 0) {
          parts.push(`Data pilihan: ${JSON.stringify(event.formState)}`);
        }
        const ctx = event.params["context"];
        if (ctx !== undefined) {
          parts.push(typeof ctx === "string" ? ctx : JSON.stringify(ctx));
        }
        const prompt = parts.join("\n").trim();
        if (prompt) onFollowUpAction(prompt);
        return;
      }

      if (event.type === BuiltinActionType.OpenUrl) {
        const url = event.params["url"];
        if (typeof url === "string" && isSafeHttpUrl(url)) {
          window.open(url, "_blank", "noopener,noreferrer");
        }
        return;
      }

      // Custom OpenUI Host Actions (@Speak, @SaveMemory, @OpenPodcast, @CopyText)
      if (event.type === "Speak" && onSpeakText) {
        const text = event.params.text;
        if (typeof text === "string" && text.trim()) onSpeakText(text.trim());
      } else if (event.type === "SaveMemory" && onSaveMemory) {
        const memContent = event.params.content;
        const category: MemoryCategory = event.params.category ?? "fakta";
        if (typeof memContent === "string" && memContent.trim()) {
          onSaveMemory(memContent.trim(), category);
        }
      } else if (event.type === "OpenPodcast" && onOpenPodcast) {
        onOpenPodcast();
      } else if (event.type === "CopyText") {
        const text = event.params.text;
        if (typeof text === "string") {
          if (onCopyText) onCopyText(text);
          else void copyTextToClipboard(text);
        }
      } else if (event.type === "PinMiniApp" && onPinMiniApp) {
        const customTitle = event.params.title;
        const titleMatch = validSource.match(/Title\(\s*"([^"]+)"/);
        onPinMiniApp({
          title:
            (typeof customTitle === "string" && customTitle.trim()) ||
            titleMatch?.[1] ||
            "Mini-App OpenUI",
          source: validSource,
          state: latestStateRef.current ?? initialState,
          messageId,
        });
      } else if (event.type === "ExportReport") {
        const title = (event.params.title || "laporan-eduvis").trim();
        const markdown = event.params.markdown || "";
        if (markdown.trim()) {
          const safeName =
            title
              .toLowerCase()
              .replace(/[^a-z0-9-_]+/g, "-")
              .replace(/^-+|-+$/g, "") || "laporan-eduvis";
          downloadText(markdown, `${safeName}.md`, "text/markdown;charset=utf-8");
        }
      }
    },
    [
      onFollowUpAction,
      onSpeakText,
      onSaveMemory,
      onOpenPodcast,
      onCopyText,
      onPinMiniApp,
      validSource,
      initialState,
      messageId,
    ],
  );

  if (isStreaming && openuiInfo.isOpenUI) {
    return (
      <div className="ws-genui-loading" role="status">
        <span className="ws-pulse-dot" />
        <span>{translateUi("Menyusun komponen Generative UI...")}</span>
      </div>
    );
  }

  if (isValidOpenUI) {
    const titleMatch = validSource.match(/Title\(\s*"([^"]+)"/);
    const hasReactiveQuery = /\b(?:Query|Mutation)\s*\(/.test(validSource);

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        {openuiInfo.beforeText && (
          <RichMarkdown
            content={openuiInfo.beforeText}
            messageId={messageId}
            blockIdPrefix="before"
            theme={theme}
            isStreaming={isStreaming}
            onFollowUpAction={onFollowUpAction}
            onOpenArtifact={onOpenArtifact}
            onFixCode={onFixCode}
          />
        )}

        <div className="ws-genui-card">
          <div className="ws-genui-card__bar">
            <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
              <span className="ws-badge ws-badge--accent">
                {isStreaming ? "Streaming UI..." : hasReactiveQuery ? "Live App · OpenUI" : "Generative UI"}
              </span>
              {patchResult.merged && (
                <span className="ws-badge ws-badge--ok">{translateUi("Edit Patch")}</span>
              )}
              {validation?.repaired && (
                <span className="ws-badge ws-badge--ok">{translateUi("Auto-repaired")}</span>
              )}
            </div>
            {!isStreaming && (
              <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                {onPinMiniApp && (
                  <button
                    type="button"
                    className="ws-btn-ghost-xs"
                    title={translateUi("Simpan sebagai Mini-App Lokal di SQLite")}
                    onClick={() =>
                      onPinMiniApp({
                        title: titleMatch?.[1] ?? "Mini-App OpenUI",
                        source: validSource,
                        state: latestStateRef.current ?? initialState,
                        messageId,
                      })
                    }
                  >
                    <span>{translateUi("Pin Mini-App")}</span>
                  </button>
                )}
                {onOpenArtifact && (
                  <button
                    type="button"
                    className="ws-btn-ghost-xs"
                    onClick={() =>
                      onOpenArtifact({
                        id: `${messageId}-openui`,
                        messageId,
                        title: titleMatch?.[1] ?? "Komponen Generative UI",
                        kind: "openui",
                        language: "openui-lang",
                        content: validSource,
                      })
                    }
                  >
                    <LayersIcon size={13} />
                    <span>{translateUi("Buka di Canvas")}</span>
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="ws-genui-card__body">
            <OpenUIErrorBoundary
              resetKey={`${messageId}:${validSource.length}`}
              onRepair={
                onRepairUI
                  ? (errMsg) => onRepairUI([errMsg], validSource)
                  : undefined
              }
            >
              <Renderer
                response={validSource}
                library={library}
                isStreaming={isStreaming}
                toolProvider={toolProvider}
                initialState={initialState}
                onStateUpdate={handleStateUpdate}
                onAction={handleAction}
                onError={handleRenderError}
                publishObservability
              >
                <Renderer.QueryLoading>
                  <div className="ws-oui-query-bar" role="status">
                    <span className="ws-pulse-dot ws-pulse-dot--xs" />
                    <span>{translateUi("Menjalankan query lokal...")}</span>
                  </div>
                </Renderer.QueryLoading>
                <Renderer.QueryError>
                  <div className="ws-oui-query-bar ws-oui-query-bar--error" role="alert">
                    <span>{translateUi("Gagal memuat data tool lokal.")}</span>
                    <Renderer.Retry className="ws-btn-ghost-xs">{translateUi("Coba Lagi")}</Renderer.Retry>
                  </div>
                </Renderer.QueryError>
                <Renderer.Content />
              </Renderer>
            </OpenUIErrorBoundary>
            {!isStreaming && runtimeErrors.length > 0 && (
              <div
                style={{
                  marginTop: "10px",
                  fontSize: "12px",
                  color: "var(--warn)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                  flexWrap: "wrap",
                }}
              >
                <span>{translateUi("Catatan render: ")}{runtimeErrors[0]}</span>
                {onRepairUI && (
                  <button
                    type="button"
                    className="ws-btn-ghost-xs"
                    onClick={() => onRepairUI(runtimeErrors, validSource)}
                  >
                    <RefreshIcon size={12} />
                    <span>{translateUi("Perbaiki Otomatis")}</span>
                  </button>
                )}
              </div>
            )}
            {!isStreaming && runtimeErrors.length === 0 && runtimeWarnings.length > 0 && (
              <div style={{ marginTop: "8px", fontSize: "11px", color: "var(--muted)" }}>
                {translateUi("Info OpenUI: ")}{runtimeWarnings[0]}
              </div>
            )}
          </div>
        </div>

        {openuiInfo.afterText && (
          <RichMarkdown
            content={openuiInfo.afterText}
            messageId={messageId}
            blockIdPrefix="after"
            theme={theme}
            isStreaming={isStreaming}
            onFollowUpAction={onFollowUpAction}
            onOpenArtifact={onOpenArtifact}
            onFixCode={onFixCode}
          />
        )}
      </div>
    );
  }

  if (openuiInfo.isOpenUI && !isStreaming) {
    const errs = validation?.errors ?? ["Sintaks OpenUI belum lengkap."];
    const repairDraft = activeLocalOpenUIRepair?.draft ?? openuiInfo.source;
    const handleApplyLocalRepair = () => {
      const result = validateOpenUISource(repairDraft);
      setLocalOpenUIRepair({
        messageId,
        originalSource: openuiInfo.source,
        draft: repairDraft,
        errors: result.valid ? [] : result.errors,
        ...(result.valid ? { appliedSource: result.source } : {}),
      });
    };
    return (
      <div className="ws-genui-fallback">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
          <p className="ws-genui-fallback__note">
            {translateUi("Output Generative UI belum memenuhi skema: ")}<strong>{errs[0]}</strong>
          </p>
          <div style={{ display: "inline-flex", gap: "6px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="ws-btn-outline"
              onClick={() => {
                const repaired = validateOpenUISource(repairDraft);
                if (repaired.valid) {
                  setLocalOpenUIRepair({
                    messageId,
                    originalSource: openuiInfo.source,
                    draft: repaired.source,
                    errors: [],
                    appliedSource: repaired.source,
                  });
                  return;
                }
                setLocalOpenUIRepair({
                  messageId,
                  originalSource: openuiInfo.source,
                  draft: repairDraft,
                  errors: repaired.errors,
                })
              }}
            >
              <RefreshIcon size={13} />
              <span>{translateUi("Perbaiki lokal")}</span>
            </button>
            {onRepairUI && (
              <button
                type="button"
                className="ws-btn-ghost-xs"
                onClick={() =>
                  onRepairUI(
                    activeLocalOpenUIRepair?.errors.length
                      ? activeLocalOpenUIRepair.errors
                      : errs,
                    repairDraft,
                  )
                }
              >
                <RefreshIcon size={13} />
                <span>{translateUi("Minta AI (opsional)")}</span>
              </button>
            )}
          </div>
        </div>
        {activeLocalOpenUIRepair && !activeLocalOpenUIRepair.appliedSource && (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <textarea
              className="ws-textarea-sm"
              aria-label={translateUi("Editor perbaikan lokal OpenUI")}
              spellCheck={false}
              value={repairDraft}
              onChange={(event) =>
                setLocalOpenUIRepair({
                  messageId,
                  originalSource: openuiInfo.source,
                  draft: event.target.value,
                  errors: [],
                })
              }
              style={{ minHeight: "220px", fontFamily: "var(--font-mono)" }}
            />
            {activeLocalOpenUIRepair.errors.length > 0 && (
              <p className="ws-genui-fallback__note" role="alert">
                {translateUi("Perbaikan lokal belum valid: ")}{activeLocalOpenUIRepair.errors[0]}
              </p>
            )}
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="ws-btn-outline"
                onClick={handleApplyLocalRepair}
              >
                {translateUi("Validasi &amp; terapkan")}</button>
              <button
                type="button"
                className="ws-btn-ghost-xs"
                onClick={() => setLocalOpenUIRepair(null)}
              >
                {translateUi("Batal")}</button>
            </div>
          </div>
        )}
        <details className="ws-details">
          <summary>{translateUi("Lihat output mentah model")}</summary>
          <pre className="ws-code-block__pre">
            <code>{content}</code>
          </pre>
        </details>
      </div>
    );
  }

  return (
    <div className="ws-stream-fade">
      <RichMarkdown
        content={smoothContent}
        messageId={messageId}
        theme={theme}
        isStreaming={isStreaming}
        ragHits={ragHits}
        onFollowUpAction={onFollowUpAction}
        onOpenArtifact={onOpenArtifact}
        onFixCode={onFixCode}
      />
    </div>
  );
}

export const MessageRenderer = memo(
  MessageRendererInner,
  (prev, next) =>
    prev.messageId === next.messageId &&
    prev.threadId === next.threadId &&
    prev.content === next.content &&
    prev.theme === next.theme &&
    prev.isStreaming === next.isStreaming &&
    prev.ragHits === next.ragHits &&
    prev.previousOpenUISource === next.previousOpenUISource,
);
