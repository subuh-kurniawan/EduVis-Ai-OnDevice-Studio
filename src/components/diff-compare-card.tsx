"use client";
import { translateUi } from "@/lib/localization";

import { useMemo, useState } from "react";

interface DiffCompareCardProps {
  onAskAI?: (prompt: string) => void;
}

interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
}

/**
 * Menghitung diff baris-demi-baris dengan algoritma Longest Common Subsequence (LCS),
 * dibatasi 250 baris per sisi agar kompleksitas O(m*n) tetap responsif di browser.
 */
function computeLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const a = beforeText.replace(/\r\n/g, "\n").split("\n");
  const b = afterText.replace(/\r\n/g, "\n").split("\n");
  const m = Math.min(a.length, 250);
  const n = Math.min(b.length, 250);
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i]![j] = 1 + dp[i + 1]![j + 1]!;
      else dp[i]![j] = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      out.push({ kind: "del", text: a[i]! });
      i++;
    } else {
      out.push({ kind: "add", text: b[j]! });
      j++;
    }
  }
  while (i < m) out.push({ kind: "del", text: a[i++]! });
  while (j < n) out.push({ kind: "add", text: b[j++]! });
  return out;
}

/** Panel pembanding dua versi teks/kode secara lokal dengan sorotan `+` / `-` dan analisis AI 1-klik. */
export function DiffCompareCard({ onAskAI }: DiffCompareCardProps) {
  const [leftText, setLeftText] = useState("");
  const [rightText, setRightText] = useState("");
  const [open, setOpen] = useState(false);

  const diffLines = useMemo(() => {
    if (!leftText.trim() && !rightText.trim()) return [];
    return computeLineDiff(leftText, rightText);
  }, [leftText, rightText]);

  const stats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const d of diffLines) {
      if (d.kind === "add") added++;
      else if (d.kind === "del") removed++;
    }
    return { added, removed };
  }, [diffLines]);

  return (
    <div className="ws-panel-card">
      <div className="ws-field__row" style={{ marginBottom: open ? "8px" : "0" }}>
        <p className="ws-panel-card__title" style={{ margin: 0 }}>
          {translateUi("Text &amp; Code Diff Comparator")}</p>
        <button
          type="button"
          className="ws-btn ws-btn--sm"
          onClick={() => setOpen((v) => !v)}
        >
          {translateUi(open ? "Tutup" : "Bandingkan")}
        </button>
      </div>

      {!open ? (
        <p style={{ margin: "6px 0 0", fontSize: "12px", color: "var(--text-secondary)" }}>
          {translateUi("Tempel 2 versi teks, kode, atau draf dokumen untuk melihat perbedaan baris demi baris &amp; analisis AI 1-klik.")}</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <textarea
            className="ws-textarea-sm"
            placeholder={translateUi("Versi Lama (A)...")}
            value={leftText}
            onChange={(e) => setLeftText(e.target.value)}
          />
          <textarea
            className="ws-textarea-sm"
            placeholder={translateUi("Versi Baru (B)...")}
            value={rightText}
            onChange={(e) => setRightText(e.target.value)}
          />

          {diffLines.length > 0 && (
            <>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                <span className="ws-telemetry-pill" style={{ color: "#16a34a" }}>
                  {translateUi("+")}{stats.added} {translateUi(" ditambah")}</span>
                <span className="ws-telemetry-pill" style={{ color: "#ef4444" }}>
                  {translateUi("-")}{stats.removed} {translateUi(" dihapus")}</span>
                {onAskAI && (
                  <button
                    type="button"
                    className="ws-btn ws-btn--sm ws-btn--primary"
                    onClick={() =>
                      onAskAI(
                        `Bandingkan dua versi teks/kode berikut, jelaskan perubahan paling penting, dampak potensialnya, dan saran perbaikan:\n\n--- VERSI LAMA ---\n${leftText.slice(0, 4000)}\n\n--- VERSI BARU ---\n${rightText.slice(0, 4000)}`,
                      )
                    }
                  >
                    {translateUi("✦ Jelaskan Perbedaan dengan AI")}</button>
                )}
              </div>

              <div
                style={{
                  maxHeight: "200px",
                  overflow: "auto",
                  borderRadius: "10px",
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-surface-2)",
                  fontFamily: "var(--font-mono)",
                  fontSize: "11px",
                  lineHeight: 1.5,
                  padding: "6px 0",
                }}
              >
                {diffLines.map((line, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: "1px 8px",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      background:
                        line.kind === "add"
                          ? "rgba(22, 163, 74, 0.14)"
                          : line.kind === "del"
                            ? "rgba(239, 68, 68, 0.14)"
                            : "transparent",
                      color:
                        line.kind === "add"
                          ? "#15803d"
                          : line.kind === "del"
                            ? "#dc2626"
                            : "var(--text-secondary)",
                    }}
                  >
                    {line.kind === "add" ? "+ " : line.kind === "del" ? "- " : "  "}
                    {line.text}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
