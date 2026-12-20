"use client";
import { translateUi } from "@/lib/localization";

import { useMemo, useRef, useState } from "react";

interface DataStudioCardProps {
  onAnalyzeWithAI?: (prompt: string) => void;
}

function parseSimpleCsv(raw: string): { headers: string[]; rows: string[][] } {
  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return { headers: [], rows: [] };
  const sep = lines[0]!.includes("\t") ? "\t" : lines[0]!.includes(";") && !lines[0]!.includes(",") ? ";" : ",";
  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === sep && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitLine(lines[0]!);
  const rows = lines.slice(1, 501).map(splitLine);
  return { headers, rows };
}

/**
 * Kartu Data Studio (CSV/TSV Explorer) pada tab Canvas: mem-parsing dataset lokal,
 * menghitung statistik kolom numerik, dan menyiapkan cuplikan terstruktur untuk analisis GenUI.
 */
export function DataStudioCard({ onAnalyzeWithAI }: DataStudioCardProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string>("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [filter, setFilter] = useState("");
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortAsc, setSortAsc] = useState(true);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const parsed = parseSimpleCsv(text);
    setFileName(file.name);
    setHeaders(parsed.headers);
    setRows(parsed.rows);
    setFilter("");
    setSortCol(null);
  };

  const parseCellNumber = (raw: string): number | null => {
    const cleaned = raw.replace(/[^0-9.-]/g, "");
    if (!cleaned || !/\d/.test(cleaned)) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  };

  const numericStats = useMemo(() => {
    return headers
      .map((col, idx) => {
        const vals = rows
          .map((r) => parseCellNumber(r[idx] ?? ""))
          .filter((n): n is number => n !== null);
        if (vals.length < Math.max(2, Math.floor(rows.length * 0.5))) return null;
        const sum = vals.reduce((a, b) => a + b, 0);
        return {
          col,
          min: Math.min(...vals),
          max: Math.max(...vals),
          avg: Number((sum / vals.length).toFixed(2)),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .slice(0, 4);
  }, [headers, rows]);

  /** Mengurutkan atau menyaring maksimal 40 baris pratinjau agar tabel tetap ringan di DOM. */
  const displayedRows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let list = q
      ? rows.filter((r) => r.some((cell) => cell.toLowerCase().includes(q)))
      : [...rows];
    if (sortCol !== null) {
      list = [...list].sort((a, b) => {
        const av = a[sortCol] ?? "";
        const bv = b[sortCol] ?? "";
        const an = parseCellNumber(av);
        const bn = parseCellNumber(bv);
        if (an !== null && bn !== null) {
          return sortAsc ? an - bn : bn - an;
        }
        return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    return list.slice(0, 40);
  }, [rows, filter, sortCol, sortAsc]);

  const handleAskAI = () => {
    if (!onAnalyzeWithAI || headers.length === 0) return;
    const statsText = numericStats
      .map((s) => `${s.col}: min=${s.min}, max=${s.max}, rata-rata=${s.avg}`)
      .join("; ");
    const sampleCsv = [headers.join(", "), ...rows.slice(0, 12).map((r) => r.join(", "))].join("\n");
    onAnalyzeWithAI(
      `Analisis dataset "${fileName}" (${rows.length} baris, ${headers.length} kolom).\nStatistik numerik: ${statsText || "teks/kategorikal"}.\n\nCuplikan data:\n\`\`\`csv\n${sampleCsv}\n\`\`\`\n\nBuat dashboard OpenUI (GenUI) lengkap dengan KPI utama, grafik perbandingan, dan 3 insight terpenting.`,
    );
  };

  return (
    <div className="ws-panel-card">
      <div className="ws-field__row" style={{ marginBottom: "6px" }}>
        <p className="ws-panel-card__title" style={{ margin: 0 }}>
          {translateUi("Data Studio (CSV / TSV Explorer)")}</p>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.tsv,.txt"
          style={{ display: "none" }}
          onChange={(e) => {
            void handleFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          className="ws-btn ws-btn--sm"
          onClick={() => fileRef.current?.click()}
        >
          {translateUi(headers.length > 0 ? "Ganti CSV" : "Buka CSV")}
        </button>
      </div>

      {headers.length === 0 ? (
        <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
          {translateUi("Muat file CSV/TSV lokal untuk eksplorasi tabel, statistik kolom otomatis, dan 1-klik grafik GenUI.")}</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" }}>
            <span className="ws-telemetry-pill">{fileName}</span>
            <span className="ws-telemetry-pill">{rows.length} {translateUi(" baris")}</span>
            <span className="ws-telemetry-pill">{headers.length} {translateUi(" kolom")}</span>
            {onAnalyzeWithAI && (
              <button
                type="button"
                className="ws-btn ws-btn--sm ws-btn--primary"
                onClick={handleAskAI}
              >
                {translateUi("✦ Analisis &amp; Grafik AI")}</button>
            )}
          </div>

          {numericStats.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {numericStats.map((s) => (
                <span key={s.col} className="ws-telemetry-pill" title={`Min ${s.min} · Max ${s.max}`}>
                  {s.col}{translateUi(": avg ")}{s.avg}
                </span>
              ))}
            </div>
          )}

          <input
            type="search"
            className="ws-input"
            placeholder={translateUi("Filter baris dataset...")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />

          <div style={{ maxHeight: "220px", overflow: "auto", borderRadius: "10px", border: "1px solid var(--border-subtle)" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "11.5px" }}>
              <thead>
                <tr>
                  {headers.map((h, idx) => (
                    <th
                      key={`${h}-${idx}`}
                      onClick={() => {
                        if (sortCol === idx) setSortAsc((v) => !v);
                        else {
                          setSortCol(idx);
                          setSortAsc(true);
                        }
                      }}
                      style={{
                        position: "sticky",
                        top: 0,
                        background: "var(--bg-surface-2)",
                        padding: "6px 8px",
                        textAlign: "left",
                        cursor: "pointer",
                        borderBottom: "1px solid var(--border-subtle)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {h} {sortCol === idx ? (sortAsc ? "↑" : "↓") : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {displayedRows.map((r, rIdx) => (
                  <tr key={rIdx}>
                    {headers.map((_, cIdx) => (
                      <td
                        key={cIdx}
                        style={{
                          padding: "5px 8px",
                          borderBottom: "1px solid var(--border-subtle)",
                          whiteSpace: "nowrap",
                          maxWidth: "160px",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {r[cIdx] ?? ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
