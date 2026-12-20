"use client";
import { chromeOnDeviceFetch } from "@/lib/chrome-ondevice-client";
import { translateUi } from "@/lib/localization";

import { useDialogBackdropDismiss } from "@/lib/dialog-dismiss";
import { optimizeImageFile } from "@/lib/document-processor";
import { parseStreamEventLine } from "@/lib/stream-event";
import type { AttachmentItem, MessageMetrics } from "@/lib/types";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CheckIcon, CloseIcon, CpuIcon, ImageIcon, SendIcon, SparklesIcon, StopIcon } from "./icons";
import { MessageRenderer } from "./message-renderer";

interface ArenaSideState {
  model: string;
  content: string;
  reasoning?: string;
  status: "idle" | "queued" | "streaming" | "done" | "stopped" | "error";
  error?: string;
  metrics?: MessageMetrics;
}

const ARENA_STATS_KEY = "litert_arena_stats_v1";

function recordArenaWin(winnerModel: string, loserModel: string, isTie: boolean): void {
  if (typeof window === "undefined" || !winnerModel) return;
  try {
    const raw = window.localStorage.getItem(ARENA_STATS_KEY);
    const stats = (raw ? JSON.parse(raw) : {}) as Record<string, { wins: number; losses: number; ties: number }>;
    const ensure = (m: string) => stats[m] ?? { wins: 0, losses: 0, ties: 0 };
    const w = ensure(winnerModel);
    const l = ensure(loserModel);
    if (isTie) {
      w.ties += 1;
      if (loserModel && loserModel !== winnerModel) l.ties += 1;
    } else {
      w.wins += 1;
      if (loserModel && loserModel !== winnerModel) l.losses += 1;
    }
    stats[winnerModel] = w;
    if (loserModel && loserModel !== winnerModel) stats[loserModel] = l;
    window.localStorage.setItem(ARENA_STATS_KEY, JSON.stringify(stats));
  } catch {
    // ignore storage errors
  }
}

interface ModelArenaModalProps {
  open: boolean;
  onClose: () => void;
  models: string[];
  defaultModel: string;
  initialPrompt?: string;
  theme: "light" | "dark";
  temperature: number;
  maxTokens: number;
  onAdoptWinner: (prompt: string, model: string, answer: string, metrics?: MessageMetrics) => void;
}

export function ModelArenaModal({
  open,
  onClose,
  models,
  defaultModel,
  initialPrompt = "",
  theme,
  temperature,
  maxTokens,
  onAdoptWinner,
}: ModelArenaModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const promptInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const titleId = useId();

  const handleDismiss = useCallback(() => {
    abortRef.current?.abort();
    onClose();
  }, [onClose]);

  const backdropDismiss = useDialogBackdropDismiss(dialogRef, handleDismiss);

  const [prompt, setPrompt] = useState(initialPrompt);
  const [submittedPrompt, setSubmittedPrompt] = useState(initialPrompt);
  const [arenaImage, setArenaImage] = useState<AttachmentItem | null>(null);
  const [blindMode, setBlindMode] = useState(() => models.length >= 2);
  const [revealed, setRevealed] = useState(false);
  const [votedSide, setVotedSide] = useState<"left" | "right" | "tie" | null>(null);
  const [judgeVerdict, setJudgeVerdict] = useState<string | null>(null);
  const [isJudging, setIsJudging] = useState(false);
  const [left, setLeft] = useState<ArenaSideState>(() => ({
    model: "",
    content: "",
    status: "idle",
  }));
  const [right, setRight] = useState<ArenaSideState>(() => ({
    model: "",
    content: "",
    status: "idle",
  }));

  const resolvedLeftModel =
    (left.model && models.includes(left.model) && left.model) ||
    (defaultModel && models.includes(defaultModel) && defaultModel) ||
    models[0] ||
    "";
  const resolvedRightModel =
    (right.model && models.includes(right.model) && right.model) ||
    models.find((m) => m !== resolvedLeftModel) ||
    models[0] ||
    "";

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      const raf = requestAnimationFrame(() => {
        if (initialPrompt.trim()) {
          setPrompt(initialPrompt);
        }
        promptInputRef.current?.focus();
      });
      return () => cancelAnimationFrame(raf);
    } else if (dialog.open) {
      abortRef.current?.abort();
      dialog.close();
    }
  }, [open, initialPrompt]);

  const isRunning =
    left.status === "streaming" || right.status === "streaming" || right.status === "queued";

  const streamOneModel = async (
    model: string,
    userPrompt: string,
    attachments: AttachmentItem[],
    signal: AbortSignal,
    setter: React.Dispatch<React.SetStateAction<ArenaSideState>>,
  ) => {
    setter({ model, content: "", reasoning: "", status: "streaming" });
    try {
      const res = await chromeOnDeviceFetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-litertlm-model": model,
        },
        body: JSON.stringify({
          model,
          mode: "chat",
          temperature,
          maxTokens: Math.min(1600, maxTokens),
          useLocalRag: false,
          useLocalTools: false,
          messages: [{ role: "user", content: userPrompt, attachments }],
        }),
        signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let text = "";
      let reasoning = "";
      let metrics: MessageMetrics | undefined;

      const processLine = (line: string) => {
        const ev = parseStreamEventLine(line);
        if (!ev) return;
        if (ev.type === "text") {
          text += ev.delta;
          setter((prev) => ({ ...prev, content: text }));
        } else if (ev.type === "reasoning") {
          reasoning += ev.delta;
          setter((prev) => ({ ...prev, reasoning }));
        } else if (ev.type === "done") {
          metrics = ev.metrics;
          if (ev.content && !text) text = ev.content;
          if (ev.reasoning && !reasoning) reasoning = ev.reasoning;
        } else if (ev.type === "error") {
          throw new Error(ev.message);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          processLine(line);
        }
      }
      buf += decoder.decode();
      if (buf.trim()) {
        processLine(buf);
      }

      setter({ model, content: text, reasoning: reasoning || undefined, status: "done", metrics });
    } catch (err) {
      if (signal.aborted) {
        setter((prev) => ({ ...prev, status: "stopped" }));
      } else {
        setter((prev) => ({
          ...prev,
          status: "error",
          error: err instanceof Error ? err.message : "Gagal menjalankan model.",
        }));
      }
    }
  };

  const handleRunArena = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || !resolvedLeftModel || !resolvedRightModel || isRunning) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setSubmittedPrompt(cleanPrompt);
    setRevealed(!blindMode);
    setVotedSide(null);
    setJudgeVerdict(null);

    let leftM = resolvedLeftModel;
    let rightM = resolvedRightModel;
    if (blindMode && models.length >= 2 && Math.random() < 0.5) {
      leftM = resolvedRightModel;
      rightM = resolvedLeftModel;
    }
    const atts = arenaImage ? [arenaImage] : [];
    setLeft({ model: leftM, content: "", status: "streaming" });
    setRight({ model: rightM, content: "", status: "queued" });

    await streamOneModel(leftM, cleanPrompt, atts, ctrl.signal, setLeft);
    if (!ctrl.signal.aborted) {
      await streamOneModel(rightM, cleanPrompt, atts, ctrl.signal, setRight);
    } else {
      setRight((prev) => (prev.status === "queued" ? { ...prev, status: "stopped" } : prev));
    }
  };

  const handleVote = (choice: "left" | "right" | "tie") => {
    if (votedSide) return;
    setVotedSide(choice);
    setRevealed(true);
    const lModel = left.model || resolvedLeftModel;
    const rModel = right.model || resolvedRightModel;
    if (choice === "left") recordArenaWin(lModel, rModel, false);
    else if (choice === "right") recordArenaWin(rModel, lModel, false);
    else recordArenaWin(lModel, rModel, true);
  };

  const handleRunAiJudge = async () => {
    if (!left.content.trim() || !right.content.trim() || isJudging) return;
    setIsJudging(true);
    setJudgeVerdict(null);
    const judgeModel = defaultModel || models[0] || resolvedLeftModel;
    try {
      const res = await chromeOnDeviceFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: judgeModel,
          mode: "chat",
          temperature: 0.15,
          maxTokens: 480,
          useLocalRag: false,
          useLocalTools: false,
          useLocalMemory: false,
          messages: [
            {
              role: "user",
              content: `Sebagai AI Judge yang objektif, bandingkan 2 jawaban berikut untuk prompt: "${submittedPrompt}"

[Jawaban A]:
${left.content.slice(0, 2000)}

[Jawaban B]:
${right.content.slice(0, 2000)}

Berikan skor 1-10 untuk masing-masing (Akurasi, Kelengkapan, Kejelasan) dan nyatakan pemenang ("Pemenang: A" / "Pemenang: B" / "Seri") dalam 3-4 kalimat singkat berbahasa Indonesia.`,
            },
          ],
        }),
      });
      if (!res.ok || !res.body) throw new Error("Gagal menjalankan AI Judge.");
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let verdict = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          const ev = parseStreamEventLine(line);
          if (ev?.type === "text") {
            verdict += ev.delta;
            setJudgeVerdict(verdict);
          }
        }
      }
      setRevealed(true);
    } catch (err) {
      setJudgeVerdict(err instanceof Error ? err.message : "AI Judge gagal mengevaluasi.");
    } finally {
      setIsJudging(false);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const fasterSide =
    left.metrics && right.metrics
      ? left.metrics.tokensPerSec > right.metrics.tokensPerSec
        ? "left"
        : right.metrics.tokensPerSec > left.metrics.tokensPerSec
          ? "right"
          : null
      : null;

  return (
    <dialog
      ref={dialogRef}
      className="ws-arena-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        handleDismiss();
      }}
      onPointerDown={backdropDismiss.onPointerDown}
      onPointerUp={backdropDismiss.onPointerUp}
    >
      <div className="ws-arena-shell">
        <header className="ws-arena-header">
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div className="ws-assistant-avatar" aria-hidden="true">
              <CpuIcon size={14} />
            </div>
            <div>
              <h2 id={titleId} style={{ fontSize: "15px", fontWeight: 680, letterSpacing: "-0.015em" }}>
                {translateUi("Arena Model Lokal (A/B Side-by-Side)")}</h2>
              <p style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                {translateUi("Bandingkan 2 model LiteRT-LM berurutan lengkap dengan benchmark TTFT &amp; tok/s.")}</p>
            </div>
          </div>
          <button
            type="button"
            className="ws-icon-btn"
            aria-label={translateUi("Tutup Arena Model")}
            onClick={handleDismiss}
          >
            <CloseIcon size={16} />
          </button>
        </header>

        <div className="ws-arena-prompt-bar" style={{ flexWrap: "wrap", gap: "8px" }}>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              const att = await optimizeImageFile(file, file.name);
              setArenaImage(att);
            }}
          />
          <button
            type="button"
            className="ws-btn-outline"
            disabled={isRunning}
            title={translateUi("Lampirkan gambar untuk uji model Vision")}
            onClick={() => imageInputRef.current?.click()}
          >
            <ImageIcon size={14} />
            <span>{arenaImage ? "Ganti Gambar" : "Gambar"}</span>
          </button>
          {arenaImage && (
            <button
              type="button"
              className="ws-badge ws-badge--accent"
              onClick={() => setArenaImage(null)}
              title={translateUi("Klik untuk menghapus gambar")}
            >
              <span>{arenaImage.name.slice(0, 16)} {translateUi(" ×")}</span>
            </button>
          )}
          <input
            ref={promptInputRef}
            type="text"
            className="ws-input-sm"
            style={{ flex: 1, minWidth: "200px" }}
            aria-label={translateUi("Prompt untuk perbandingan Arena")}
            placeholder={translateUi("Masukkan 1 prompt untuk dibandingkan oleh 2 model lokal...")}
            disabled={isRunning}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isRunning) {
                e.preventDefault();
                void handleRunArena();
              }
            }}
          />
          <label className="ws-btn-outline" style={{ fontSize: "12px", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={blindMode}
              disabled={isRunning}
              onChange={(e) => {
                setBlindMode(e.target.checked);
                if (!e.target.checked) setRevealed(true);
              }}
            />
            <span>{translateUi("Mode Blind")}</span>
          </label>
          {isRunning ? (
            <button type="button" className="ws-send-btn ws-send-btn--stop" onClick={handleStop}>
              <StopIcon size={13} />
              <span>{translateUi("Hentikan")}</span>
            </button>
          ) : (
            <button
              type="button"
              className="ws-send-btn"
              disabled={!prompt.trim() || models.length === 0}
              onClick={() => void handleRunArena()}
            >
              <SendIcon size={13} />
              <span>{translateUi("Adu 2 Model")}</span>
            </button>
          )}
        </div>

        {models.length === 0 ? (
          <div className="ws-arena-col__body" style={{ display: "grid", placeItems: "center" }}>
            <div className="ws-alert" role="alert">
              <span>{translateUi("Server LiteRT-LM belum aktif atau belum memiliki model yang dimuat.")}</span>
            </div>
          </div>
        ) : (
          <>
            {models.length === 1 && (
              <div
                className="ws-alert ws-alert--info"
                role="status"
                style={{ borderRadius: 0, borderLeft: 0, borderRight: 0, padding: "8px 18px", fontSize: "12px" }}
              >
                <span>{translateUi("Hanya 1 model aktif (")}{models[0]}{translateUi("). Model A dan Model B akan menjalankan model yang sama.")}</span>
              </div>
            )}

            <div className="ws-arena-grid">
              {(
                [
                  { key: "left" as const, label: "Model A", state: left, resolvedModel: resolvedLeftModel, setter: setLeft },
                  { key: "right" as const, label: "Model B", state: right, resolvedModel: resolvedRightModel, setter: setRight },
                ]
              ).map(({ key, label, state, resolvedModel, setter }) => (
                <section key={key} className="ws-arena-col">
                  <div className="ws-arena-col__head">
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                      <span className="ws-badge ws-badge--accent">{label}</span>
                      {blindMode && !revealed && (state.status !== "idle") ? (
                        <span className="ws-badge" style={{ fontSize: "12px" }}>
                          {label} {translateUi(" (Anonim — pilih pemenang untuk buka)")}</span>
                      ) : (
                        <select
                          aria-label={`Pilih ${label}`}
                          className="ws-select"
                          style={{ maxWidth: "230px" }}
                          value={state.model || resolvedModel}
                          disabled={isRunning}
                          onChange={(e) => setter((prev) => ({ ...prev, model: e.target.value }))}
                        >
                          {models.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    {fasterSide === key && (
                      <span className="ws-badge ws-badge--ok">
                        <SparklesIcon size={11} />
                        <span>{translateUi("Lebih Cepat")}</span>
                      </span>
                    )}
                    {state.status === "stopped" && (
                      <span className="ws-badge">{translateUi("Dihentikan")}</span>
                    )}
                  </div>

                  <div className="ws-arena-col__body">
                    {state.reasoning && (
                      <details className="ws-reasoning-box" style={{ marginBottom: "8px" }}>
                        <summary>
                          <SparklesIcon size={12} />
                          <span>{translateUi("Penalaran Model")}</span>
                        </summary>
                        <div className="ws-reasoning-box__content">{state.reasoning}</div>
                      </details>
                    )}
                    {state.error ? (
                      <div className="ws-alert" role="alert">{state.error}</div>
                    ) : state.content ? (
                      <MessageRenderer
                        messageId={`arena-${key}`}
                        threadId={null}
                        content={state.content}
                        theme={theme}
                        isStreaming={state.status === "streaming"}
                      />
                    ) : state.status === "streaming" ? (
                      <div className="ws-genui-loading" role="status">
                        <span className="ws-pulse-dot" />
                        <span>
                          {translateUi("Menghasilkan respons dari")}{" "}
                          {blindMode && !revealed ? `Model ${key === "left" ? "A" : "B"}` : resolvedModel}{translateUi("...")}</span>
                      </div>
                    ) : state.status === "queued" ? (
                      <div className="ws-genui-loading" role="status">
                        <span className="ws-pulse-dot" />
                        <span>{translateUi("Menunggu giliran setelah Model A selesai...")}</span>
                      </div>
                    ) : state.status === "stopped" ? (
                      <p className="ws-empty-note">{translateUi("Eksekusi dihentikan sebelum model menghasilkan jawaban.")}</p>
                    ) : (
                      <p className="ws-empty-note">
                        {translateUi("Pilih model lalu klik ")}<strong>{translateUi("Adu 2 Model")}</strong> {translateUi(" untuk melihat perbandingan live di sini.")}</p>
                    )}
                  </div>

                  <div className="ws-arena-col__foot">
                    <div className="ws-telemetry-pills">
                      {state.metrics ? (
                        <>
                          <span className="ws-telemetry-pill">{state.metrics.tokensPerSec} {translateUi(" tok/s")}</span>
                          {state.metrics.ttftMs !== null && (
                            <span className="ws-telemetry-pill">{translateUi("TTFT ")}{state.metrics.ttftMs}{translateUi("ms")}</span>
                          )}
                          <span className="ws-telemetry-pill">
                            {(state.metrics.totalMs / 1000).toFixed(1)} {translateUi(" dtk")}</span>
                        </>
                      ) : (
                        <span className="ws-telemetry-pill">
                          {state.status === "streaming"
                            ? "Streaming..."
                            : state.status === "queued"
                              ? "Menunggu..."
                              : state.status === "stopped"
                                ? "Dihentikan"
                                : "Siap"}
                        </span>
                      )}
                    </div>

                    {(state.status === "done" || state.status === "stopped") && state.content.trim() && (
                      <button
                        type="button"
                        className="ws-btn-primary"
                        onClick={() => {
                          onAdoptWinner(submittedPrompt || prompt.trim(), resolvedModel, state.content, state.metrics);
                          onClose();
                        }}
                      >
                        <CheckIcon size={13} />
                        <span>{translateUi("Pilih Jawaban Ini")}</span>
                      </button>
                    )}
                  </div>
                </section>
              ))}
            </div>
            {left.status === "done" && right.status === "done" && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                  padding: "10px 18px",
                  borderTop: "1px solid var(--border-subtle)",
                  background: "var(--bg-surface-2)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "12px", color: "var(--text-secondary)", fontWeight: 600 }}>
                      {translateUi("Evaluasi A/B:")}</span>
                    <button
                      type="button"
                      className={`ws-btn-outline ${votedSide === "left" ? "ws-btn-outline--active" : ""}`}
                      onClick={() => handleVote("left")}
                    >
                      {translateUi("A Lebih Baik")}</button>
                    <button
                      type="button"
                      className={`ws-btn-outline ${votedSide === "right" ? "ws-btn-outline--active" : ""}`}
                      onClick={() => handleVote("right")}
                    >
                      {translateUi("B Lebih Baik")}</button>
                    <button
                      type="button"
                      className={`ws-btn-outline ${votedSide === "tie" ? "ws-btn-outline--active" : ""}`}
                      onClick={() => handleVote("tie")}
                    >
                      {translateUi("Seri")}</button>
                  </div>
                  <button
                    type="button"
                    className="ws-btn-ghost-xs"
                    disabled={isJudging}
                    onClick={() => void handleRunAiJudge()}
                  >
                    <SparklesIcon size={12} />
                    <span>{isJudging ? "AI Judge menilai..." : "Nilai dengan AI Judge"}</span>
                  </button>
                </div>
                {judgeVerdict && (
                  <div className="ws-alert ws-alert--info" style={{ fontSize: "12.5px", lineHeight: 1.5 }}>
                    <MessageRenderer
                      messageId="arena-judge"
                      threadId={null}
                      content={judgeVerdict}
                      theme={theme}
                      isStreaming={isJudging}
                    />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
