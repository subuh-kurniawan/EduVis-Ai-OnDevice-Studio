"use client";
import { translateUi } from "@/lib/localization";

import type { MemoryItem } from "@/lib/types";
import { useMemo, useState } from "react";

interface KnowledgeGraphCardProps {
  memories: MemoryItem[];
  documents?: Array<{ id: string; name: string; charCount?: number }>;
  onAskAboutNode?: (prompt: string) => void;
}

interface GraphNode {
  id: string;
  label: string;
  fullText: string;
  kind: "memory" | "document";
  category: string;
  x: number;
  y: number;
  tokens: Set<string>;
}

const STOPWORDS = new Set([
  "yang", "untuk", "dengan", "dari", "pada", "dalam", "atau", "adalah", "saya",
  "anda", "tidak", "akan", "bisa", "juga", "lebih", "tentang", "sebagai",
  "the", "and", "for", "with", "that", "this", "from", "your",
]);

function extractKeywords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
  return new Set(words);
}

/**
 * Peta Knowledge Graph interaktif 100% lokal (SVG) yang menghubungkan node Dokumen RAG
 * dan Memori berdasarkan irisan kata kunci bermakna (mengabaikan stopword umum).
 */
export function KnowledgeGraphCard({
  memories,
  documents = [],
  onAskAboutNode,
}: KnowledgeGraphCardProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { nodes, edges } = useMemo(() => {
    const raw: Array<Omit<GraphNode, "x" | "y">> = [
      ...documents.slice(0, 8).map((d) => ({
        id: `doc-${d.id}`,
        label: d.name.slice(0, 18),
        fullText: d.name,
        kind: "document" as const,
        category: "Dokumen RAG",
        tokens: extractKeywords(d.name),
      })),
      ...memories
        .filter((m) => m.enabled)
        .slice(0, 12)
        .map((m) => ({
          id: `mem-${m.id}`,
          label: m.content.slice(0, 18),
          fullText: m.content,
          kind: "memory" as const,
          category: m.category,
          tokens: extractKeywords(`${m.category} ${m.content}`),
        })),
    ];

    const cx = 160;
    const cy = 110;
    const positioned: GraphNode[] = raw.map((item, idx) => {
      const angle = (idx / Math.max(1, raw.length)) * Math.PI * 2 - Math.PI / 2;
      const radius = item.kind === "document" ? 56 : 86;
      return {
        ...item,
        x: Math.round(cx + Math.cos(angle) * radius),
        y: Math.round(cy + Math.sin(angle) * radius),
      };
    });

    const links: Array<{ from: GraphNode; to: GraphNode; shared: string[] }> = [];
    for (let i = 0; i < positioned.length; i++) {
      for (let j = i + 1; j < positioned.length; j++) {
        const a = positioned[i]!;
        const b = positioned[j]!;
        const shared: string[] = [];
        for (const t of a.tokens) {
          if (b.tokens.has(t)) shared.push(t);
        }
        if (shared.length > 0 || (a.category === b.category && a.kind === b.kind && shared.length === 0 && i + 1 === j)) {
          links.push({ from: a, to: b, shared: shared.slice(0, 3) });
        }
      }
    }

    return { nodes: positioned, edges: links.slice(0, 28) };
  }, [memories, documents]);

  const selectedNode = nodes.find((n) => n.id === selectedId) ?? nodes[0] ?? null;

  return (
    <div className="ws-panel-card">
      <div className="ws-field__row" style={{ marginBottom: "6px" }}>
        <p className="ws-panel-card__title" style={{ margin: 0 }}>
          {translateUi("Knowledge Graph Lokal (")}{nodes.length} {translateUi(" node)")}</p>
        <span className="ws-telemetry-pill">{edges.length} {translateUi(" relasi")}</span>
      </div>

      {nodes.length === 0 ? (
        <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
          {translateUi("Tambahkan memori atau unggah dokumen RAG untuk memetakan hubungan pengetahuan secara visual.")}</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <svg
            viewBox="0 0 320 220"
            role="img"
            aria-label={translateUi("Peta Knowledge Graph Lokal")}
            style={{
              width: "100%",
              height: "200px",
              borderRadius: "12px",
              background: "var(--bg-surface-2)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            {edges.map((e, idx) => (
              <line
                key={idx}
                x1={e.from.x}
                y1={e.from.y}
                x2={e.to.x}
                y2={e.to.y}
                stroke="var(--accent-border)"
                strokeWidth={e.shared.length > 0 ? 1.6 : 0.9}
                strokeOpacity={e.shared.length > 0 ? 0.85 : 0.45}
              />
            ))}
            {nodes.map((n) => {
              const isSelected = selectedNode?.id === n.id;
              const fill = n.kind === "document" ? "#10b981" : "var(--accent, #2563eb)";
              return (
                <g
                  key={n.id}
                  style={{ cursor: "pointer" }}
                  onClick={() => setSelectedId(n.id)}
                >
                  <circle
                    cx={n.x}
                    cy={n.y}
                    r={isSelected ? 10 : 7}
                    fill={fill}
                    stroke="#ffffff"
                    strokeWidth={isSelected ? 2.2 : 1.2}
                  />
                  <text
                    x={n.x}
                    y={n.y + 18}
                    textAnchor="middle"
                    fontSize="8.5"
                    fill="var(--text-secondary)"
                  >
                    {n.label}
                  </text>
                </g>
              );
            })}
          </svg>

          {selectedNode && (
            <div className="ws-mcp-item">
              <div className="ws-mcp-item__head">
                <span className="ws-mcp-item__name">{selectedNode.category}</span>
                <span className="ws-mcp-tool-badge">
                  {selectedNode.kind === "document" ? "RAG" : "Memori"}
                </span>
              </div>
              <div style={{ fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.45 }}>
                {selectedNode.fullText}
              </div>
              {onAskAboutNode && (
                <div>
                  <button
                    type="button"
                    className="ws-btn ws-btn--sm ws-btn--primary"
                    onClick={() =>
                      onAskAboutNode(
                        `Hubungkan dan jelaskan secara mendalam mengenai ${selectedNode.kind === "document" ? "dokumen" : "memori"} berikut dengan konteks proyek/pengetahuan saya: "${selectedNode.fullText}"`,
                      )
                    }
                  >
                    {translateUi("✦ Tanya AI tentang Node Ini")}</button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
