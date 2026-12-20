"use client";
import { translateUi } from "@/lib/localization";

import { cleanTextForSpeech, speakWithBrowserSpeech, stopBrowserSpeech } from "@/lib/local-audio";
import { useWorkspaceTheme } from "@/lib/theme";
import { buildTtsRequestPayload, loadTtsPreferences } from "@/lib/tts-preferences";
import { defineComponent } from "@openuidev/react-lang";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { VolumeIcon, VolumeOffIcon } from "./icons";
import { MermaidCard } from "./smart-renderers";

/**
 * Custom Apple Liquid Glass KPI Metric Card for OpenUI Lang
 */
export const StatCardComponent = defineComponent({
  name: "StatCard",
  description:
    "Kartu metrik KPI bergaya Apple Liquid Glass untuk menampilkan angka penting, tren/delta, dan label singkat.",
  props: z.object({
    label: z.string().describe("Nama metrik singkat, mis. 'Total Pendapatan'"),
    value: z.union([z.string(), z.number()]).describe("Nilai utama metrik, mis. 'Rp 142 Jt' atau '98.4%'"),
    delta: z.union([z.string(), z.number()]).optional().describe("Perubahan/tren opsional, mis. '+14.2% MoM'"),
    tone: z
      .enum(["neutral", "positive", "negative", "accent"])
      .optional()
      .describe("Warna aksen tren: positive (hijau), negative (merah), accent (biru), atau neutral."),
  }),
  component: ({ props }) => {
    const tone = props.tone ?? "neutral";
    const valueText = String(props.value ?? "");
    const deltaText =
      props.delta !== undefined && props.delta !== null ? String(props.delta) : "";
    return (
      <div className={`ws-oui-stat ws-oui-stat--${tone}`}>
        <span className="ws-oui-stat__label">{props.label}</span>
        <strong className="ws-oui-stat__value">{valueText}</strong>
        {deltaText && <span className="ws-oui-stat__delta">{deltaText}</span>}
      </div>
    );
  },
});

function OpenUIMermaidDiagramView({ code, title }: { code: string; title?: string }) {
  const { resolved } = useWorkspaceTheme();
  const normalizedCode =
    !code.includes("\n") && code.includes("\\n") ? code.replace(/\\n/g, "\n") : code;
  return (
    <div className="ws-oui-mermaid">
      {title && <div className="ws-oui-mermaid__title">{title}</div>}
      <MermaidCard code={normalizedCode} theme={resolved} compact />
    </div>
  );
}

/**
 * Custom Interactive Pan/Zoom Mermaid Diagram embedded inside OpenUI layouts
 */
export const MermaidDiagramComponent = defineComponent({
  name: "MermaidDiagram",
  description:
    "Diagram Mermaid interaktif (flowchart, sequenceDiagram, mindmap, erDiagram) dengan pan/zoom & ekspor PNG/SVG. Gunakan ([\"Mulai\"]) untuk kapsul, (\"Langkah\") untuk kartu membulat, {\"Keputusan?\"} khusus cabang, serta subgraph/classDef untuk pengelompokan visual, dan selalu kutip label yang berisi spasi atau tanda kurung.",
  props: z.object({
    code: z
      .string()
      .describe("Kode Mermaid valid, mis. 'flowchart TD\\n  A[\"Mulai\"] --> B[\"Proses\"]'"),
    title: z.string().optional().describe("Judul singkat diagram opsional."),
  }),
  component: ({ props }) => (
    <OpenUIMermaidDiagramView code={props.code || ""} title={props.title} />
  ),
});

function AudioSpeakCardView({ title, text }: { title: string; text: string }) {
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stopPlayback = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    stopBrowserSpeech();
    setPlaying(false);
    setLoading(false);
  }, []);

  useEffect(() => {
    return () => {
      stopPlayback();
    };
  }, [stopPlayback]);

  const toggleSpeak = async () => {
    if (audioRef.current || playing || loading) {
      stopPlayback();
      return;
    }
    const clean = cleanTextForSpeech(text || "").slice(0, 1200);
    if (!clean) return;
    const prefs = loadTtsPreferences();
    if (prefs.voiceId.startsWith("browser:")) {
      setPlaying(true);
      try {
        await speakWithBrowserSpeech(clean, prefs.speed);
      } finally {
        setPlaying(false);
      }
      return;
    }

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    try {
      const payload = buildTtsRequestPayload({
        text: clean,
        voiceId: prefs.voiceId,
        speed: prefs.speed,
        style: prefs.style,
      });
      const res = await fetch("/api/voice?action=tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      if (!res.ok) throw new Error("TTS failed");
      const blob = await res.blob();
      if (ctrl.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audio.setAttribute("playsinline", "");
      audioRef.current = audio;
      audio.onended = () => {
        if (audioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          audioUrlRef.current = null;
        }
        audioRef.current = null;
        setPlaying(false);
      };
      audio.onerror = () => {
        if (audioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          audioUrlRef.current = null;
        }
        audioRef.current = null;
        setPlaying(false);
      };
      setLoading(false);
      setPlaying(true);
      await audio.play();
    } catch {
      if (ctrl.signal.aborted) return;
      setLoading(false);
      setPlaying(true);
      try {
        await speakWithBrowserSpeech(clean, prefs.speed);
      } finally {
        setPlaying(false);
      }
    } finally {
      if (abortRef.current === ctrl) {
        abortRef.current = null;
      }
    }
  };

  return (
    <div className="ws-oui-audio">
      <div className="ws-oui-audio__info">
        <strong>{title}</strong>
        <p>{text}</p>
      </div>
      <button
        type="button"
        className={`ws-btn-outline ${playing ? "ws-btn-outline--active" : ""}`}
        onClick={() => void toggleSpeak()}
      >
        {playing || loading ? <VolumeOffIcon size={14} /> : <VolumeIcon size={14} />}
        <span>{loading ? "Menyintesis..." : playing ? "Stop" : "Putar Audio"}</span>
      </button>
    </div>
  );
}

/**
 * Custom Local Offline Neural TTS Audio Card inside OpenUI layouts
 */
export const AudioSpeakCardComponent = defineComponent({
  name: "AudioSpeakCard",
  description:
    "Kartu ringkasan audio dengan tombol putar 1-klik yang membacakan teks menggunakan engine TTS Indonesia 100% lokal/offline.",
  props: z.object({
    title: z.string().describe("Judul singkat segmen audio."),
    text: z.string().describe("Teks yang akan dibacakan secara lokal oleh TTS."),
  }),
  component: ({ props }) => <AudioSpeakCardView title={props.title} text={props.text} />,
});

type RawTextOrObject = string | Record<string, unknown>;

function coerceDisplayText(item: RawTextOrObject): string {
  if (typeof item === "string") return item;
  if (item && typeof item === "object") {
    for (const key of ["text", "option", "title", "content", "value", "name", "label"]) {
      const val = item[key];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
    const firstStr = Object.values(item).find((v): v is string => typeof v === "string" && v.trim().length > 0);
    if (firstStr) return firstStr.trim();
  }
  return String(item ?? "");
}

function resolveQuizAnswerIndex(
  rawAnswerIndex: number | string | undefined,
  rawAnswer: number | string | undefined,
  options: string[],
): number {
  const candidate = rawAnswerIndex !== undefined ? rawAnswerIndex : rawAnswer;
  if (typeof candidate === "number" && Number.isFinite(candidate)) {
    return Math.max(0, Math.min(options.length - 1, Math.trunc(candidate)));
  }
  if (typeof candidate === "string") {
    const t = candidate.trim();
    if (/^\d+$/.test(t)) {
      const n = Number.parseInt(t, 10);
      return Math.max(0, Math.min(options.length - 1, n));
    }
    if (/^[A-Za-z]$/.test(t)) {
      const idx = t.toUpperCase().charCodeAt(0) - 65;
      if (idx >= 0 && idx < options.length) return idx;
    }
    const exact = options.findIndex((o) => o.toLowerCase() === t.toLowerCase());
    if (exact >= 0) return exact;
  }
  return 0;
}

interface QuizQuestionItem {
  question: string;
  options: RawTextOrObject[];
  answerIndex?: number | string;
  answer?: number | string;
  explanation?: string;
}

function InteractiveQuizView({
  title,
  questions,
}: {
  title: string;
  questions: QuizQuestionItem[];
}) {
  const safeQuestions = Array.isArray(questions)
    ? questions
        .filter((q) => q && q.question)
        .map((q) => {
          const normalizedOptions = (Array.isArray(q.options) ? q.options : []).map(
            coerceDisplayText,
          );
          return {
            question: String(q.question),
            options: normalizedOptions,
            answerIndex: resolveQuizAnswerIndex(q.answerIndex, q.answer, normalizedOptions),
            explanation: q.explanation ? String(q.explanation) : undefined,
          };
        })
    : [];
  const [selected, setSelected] = useState<Record<number, number>>({});

  const answeredCount = Object.keys(selected).length;
  const correctCount = safeQuestions.reduce((acc, q, idx) => {
    return acc + (selected[idx] === q.answerIndex ? 1 : 0);
  }, 0);

  if (safeQuestions.length === 0) return null;

  return (
    <div className="ws-oui-quiz">
      <div className="ws-oui-quiz__header">
        <div>
          <strong className="ws-oui-quiz__title">{title}</strong>
          <span className="ws-oui-quiz__meta">
            {translateUi("Skor: ")}{correctCount}{translateUi("/")}{safeQuestions.length} {translateUi(" (")}{answeredCount} {translateUi(" terjawab)")}</span>
        </div>
        {answeredCount > 0 && (
          <button
            type="button"
            className="ws-btn-ghost-xs"
            onClick={() => setSelected({})}
          >
            {translateUi("Ulangi Kuis")}</button>
        )}
      </div>
      <div className="ws-oui-quiz__list">
        {safeQuestions.map((q, qIdx) => {
          const picked = selected[qIdx];
          const isAnswered = picked !== undefined;
          return (
            <div key={qIdx} className="ws-oui-quiz__item">
              <div className="ws-oui-quiz__q">
                <span className="ws-oui-quiz__num">{qIdx + 1}{translateUi(".")}</span>
                <span>{q.question}</span>
              </div>
              <div className="ws-oui-quiz__options">
                {(Array.isArray(q.options) ? q.options : []).map((opt, optIdx) => {
                  const isPicked = picked === optIdx;
                  const isCorrect = optIdx === q.answerIndex;
                  let stateClass = "";
                  if (isAnswered) {
                    if (isCorrect) stateClass = " ws-oui-quiz__opt--correct";
                    else if (isPicked) stateClass = " ws-oui-quiz__opt--wrong";
                  }
                  return (
                    <button
                      key={optIdx}
                      type="button"
                      disabled={isAnswered}
                      className={`ws-oui-quiz__opt${stateClass}`}
                      onClick={() => setSelected((prev) => ({ ...prev, [qIdx]: optIdx }))}
                    >
                      <span className="ws-oui-quiz__opt-letter">
                        {String.fromCharCode(65 + optIdx)}
                      </span>
                      <span>{opt}</span>
                    </button>
                  );
                })}
              </div>
              {isAnswered && (
                <div
                  className={`ws-oui-quiz__feedback ${
                    picked === q.answerIndex
                      ? "ws-oui-quiz__feedback--ok"
                      : "ws-oui-quiz__feedback--err"
                  }`}
                >
                  <strong>{picked === q.answerIndex ? "Benar!" : "Kurang tepat."}</strong>{" "}
                  {q.explanation ||
                    `Jawaban benar: ${q.options?.[q.answerIndex] ?? `#${q.answerIndex + 1}`}`}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Custom Interactive Quiz Component for EduVis OpenUI Lang
 */
export const InteractiveQuizComponent = defineComponent({
  name: "InteractiveQuiz",
  description:
    "Kuis pilihan ganda interaktif dengan penilaian skor otomatis dan penjelasan langsung per soal. options berupa array string biasa (mis. [\"Opsi A\", \"Opsi B\", \"Opsi C\"]).",
  props: z.object({
    title: z.string().describe("Judul kuis singkat."),
    questions: z
      .array(
        z.object({
          question: z.string().describe("Teks pertanyaan."),
          options: z
            .array(z.union([z.string(), z.record(z.string(), z.unknown())]))
            .describe("Daftar 3-4 pilihan jawaban berupa array string biasa."),
          answerIndex: z
            .union([z.number(), z.string()])
            .optional()
            .describe("Indeks 0-based jawaban yang benar (mis. 0, 1, 2, atau 3)."),
          answer: z
            .union([z.number(), z.string()])
            .optional()
            .describe("Alternatif jawaban benar jika tidak memakai answerIndex."),
          explanation: z.string().optional().describe("Penjelasan singkat jawaban benar."),
        }),
      )
      .describe("Daftar soal kuis."),
  }),
  component: ({ props }) => (
    <InteractiveQuizView title={props.title} questions={props.questions} />
  ),
});

interface KanbanColumnItem {
  name: string;
  items: RawTextOrObject[];
}

function KanbanBoardView({
  title,
  initialColumns,
}: {
  title: string;
  initialColumns: KanbanColumnItem[];
}) {
  const normalizedInitial = useMemo(
    () =>
      Array.isArray(initialColumns)
        ? initialColumns.map((col) => ({
            name: col?.name || "Kolom",
            items: Array.isArray(col?.items) ? col.items.map(coerceDisplayText) : [],
          }))
        : [],
    [initialColumns],
  );
  const [userColumns, setUserColumns] = useState<Array<{ name: string; items: string[] }> | null>(null);
  const columns = userColumns ?? normalizedInitial;
  const [drafts, setDrafts] = useState<Record<number, string>>({});

  const moveItem = (fromCol: number, itemIdx: number, delta: number) => {
    const toCol = fromCol + delta;
    setUserColumns((prev) => {
      const base = prev ?? normalizedInitial;
      if (toCol < 0 || toCol >= base.length) return base;
      const next = base.map((c) => ({ ...c, items: [...c.items] }));
      const [moved] = next[fromCol]!.items.splice(itemIdx, 1);
      if (moved !== undefined) {
        next[toCol]!.items.push(moved);
      }
      return next;
    });
  };

  const addItem = (colIdx: number) => {
    const text = (drafts[colIdx] ?? "").trim();
    if (!text) return;
    setUserColumns((prev) => {
      const base = prev ?? normalizedInitial;
      return base.map((c, idx) => (idx === colIdx ? { ...c, items: [...c.items, text] } : c));
    });
    setDrafts((prev) => ({ ...prev, [colIdx]: "" }));
  };

  if (columns.length === 0) return null;

  return (
    <div className="ws-oui-kanban">
      <div className="ws-oui-kanban__header">
        <strong>{title}</strong>
        <span className="ws-oui-kanban__hint">{translateUi("Klik panah untuk memindahkan kartu")}</span>
      </div>
      <div className="ws-oui-kanban__grid">
        {columns.map((col, colIdx) => (
          <div key={colIdx} className="ws-oui-kanban__col">
            <div className="ws-oui-kanban__col-head">
              <span>{col.name}</span>
              <span className="ws-badge">{col.items.length}</span>
            </div>
            <div className="ws-oui-kanban__cards">
              {col.items.map((item, itemIdx) => (
                <div key={itemIdx} className="ws-oui-kanban__card">
                  <span>{item}</span>
                  <div className="ws-oui-kanban__card-actions">
                    <button
                      type="button"
                      className="ws-btn-ghost-xs"
                      disabled={colIdx === 0}
                      title={translateUi("Pindah ke kolom kiri")}
                      onClick={() => moveItem(colIdx, itemIdx, -1)}
                    >
                      {translateUi("←")}</button>
                    <button
                      type="button"
                      className="ws-btn-ghost-xs"
                      disabled={colIdx === columns.length - 1}
                      title={translateUi("Pindah ke kolom kanan")}
                      onClick={() => moveItem(colIdx, itemIdx, 1)}
                    >
                      {translateUi("→")}</button>
                  </div>
                </div>
              ))}
            </div>
            <div className="ws-oui-kanban__add">
              <input
                type="text"
                value={drafts[colIdx] ?? ""}
                placeholder={translateUi("+ Tambah item...")}
                onChange={(e) =>
                  setDrafts((prev) => ({ ...prev, [colIdx]: e.target.value }))
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addItem(colIdx);
                  }
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Custom Interactive Kanban Board Component for EduVis OpenUI Lang
 */
export const KanbanBoardComponent = defineComponent({
  name: "KanbanBoard",
  description:
    "Papan Kanban interaktif untuk rencana belajar, roadmap proyek, atau manajemen tugas; pengguna dapat memindahkan kartu antar kolom dan menambah item baru.",
  props: z.object({
    title: z.string().describe("Judul papan Kanban."),
    columns: z
      .array(
        z.object({
          name: z.string().describe("Nama kolom, mis. 'Rencana', 'Berjalan', 'Selesai'."),
          items: z
            .array(z.union([z.string(), z.record(z.string(), z.unknown())]))
            .describe("Daftar kartu/tugas di kolom ini."),
        }),
      )
      .describe("Daftar kolom Kanban."),
  }),
  component: ({ props }) => (
    <KanbanBoardView title={props.title} initialColumns={props.columns} />
  ),
});

export const CUSTOM_OPENUI_COMPONENTS = [
  StatCardComponent,
  MermaidDiagramComponent,
  AudioSpeakCardComponent,
  InteractiveQuizComponent,
  KanbanBoardComponent,
];
