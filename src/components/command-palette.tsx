"use client";
import { translateUi } from "@/lib/localization";

import { PERSONA_PRESETS } from "@/lib/personas";
import { LOCAL_WORKFLOW_CHAINS } from "@/lib/workflows";
import type { ChatMode, ThreadSummary } from "@/lib/types";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { CloseIcon, SearchIcon } from "./icons";

export interface CommandItem {
  id: string;
  label: string;
  category: string;
  hint?: string;
  run: () => void;
}

function getCommandItemHint(item: CommandItem): string | undefined {
  if (!item.hint) return undefined;
  if (item.id.startsWith("msg-hit-")) return item.hint;
  if (item.id.startsWith("thread-")) {
    const match = item.hint.match(/^(\d+)\s+pesan$/);
    if (match) return `${match[1]} ${Number(match[1]) === 1 ? "message" : "messages"}`;
  }
  return translateUi(item.hint);
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  threads: ThreadSummary[];
  models: string[];
  hasMessages?: boolean;
  onNewThread: () => void;
  onSelectThread: (id: string) => void;
  onSelectMode: (mode: ChatMode) => void;
  onSelectModel: (model: string) => void;
  onSelectPersona: (personaId: string) => void;
  onToggleTheme: () => void;
  onToggleInspector: () => void;
  onExportMarkdown: () => void;
  onExportJson: () => void;
  onUploadDocument: () => void;
  onOpenLiveMode: () => void;
  onOpenPodcast?: () => void;
  onOpenArena?: () => void;
  onOpenShortcuts?: () => void;
  onAskAI?: (prompt: string) => void;
  onSaveMemory?: (content: string) => void;
  onRunWorkflow?: (workflowId: string) => void;
  onOpenFeaturesGuide?: () => void;
}

export function CommandPalette({
  open,
  onClose,
  threads,
  models,
  hasMessages = true,
  onNewThread,
  onSelectThread,
  onSelectMode,
  onSelectModel,
  onSelectPersona,
  onToggleTheme,
  onToggleInspector,
  onExportMarkdown,
  onExportJson,
  onUploadDocument,
  onOpenLiveMode,
  onOpenPodcast,
  onOpenArena,
  onOpenShortcuts,
  onAskAI,
  onSaveMemory,
  onRunWorkflow,
  onOpenFeaturesGuide,
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const titleId = useId();
  const listboxId = useId();
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [globalHits, setGlobalHits] = useState<
    Array<{
      messageId: string;
      threadId: string;
      threadTitle: string;
      role: string;
      snippet: string;
    }>
  >([]);

  // Debounced cross-thread SQLite message search when typing in Command Palette
  useEffect(() => {
    const clean = query.trim();
    if (!open || clean.length < 2) {
      const clearId = window.setTimeout(() => setGlobalHits([]), 0);
      return () => window.clearTimeout(clearId);
    }
    let active = true;
    const timer = setTimeout(() => {
      void fetch(`/api/search?q=${encodeURIComponent(clean)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { hits?: typeof globalHits } | null) => {
          if (active) {
            setGlobalHits(data && Array.isArray(data.hits) ? data.hits : []);
          }
        })
        .catch(() => {
          if (active) setGlobalHits([]);
        });
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, query]);

  // Sync native <dialog> showModal() / close()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Safari fallback for closedby="any" light dismiss (press + release outside dialog bounds)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      setQuery("");
      setActiveIdx(0);
      onClose();
    };
    dialog.addEventListener("close", handleClose);

    if ("closedBy" in HTMLDialogElement.prototype) {
      return () => dialog.removeEventListener("close", handleClose);
    }

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };
    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);

    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, [onClose]);

  const commands = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      { id: "new-chat", label: "Buat percakapan baru", category: "Aksi", hint: "Baru", run: onNewThread },
      { id: "open-live", label: "Buka Mode Percakapan Suara & Vision Live", category: "Live", hint: "Gemini Live", run: onOpenLiveMode },
      ...(onOpenPodcast
        ? [{ id: "open-podcast", label: "Buka Podcast Studio (2 Host Audio)", category: "Audio", hint: "NotebookLM Lokal", run: onOpenPodcast }]
        : []),
      ...(onOpenArena
        ? [{ id: "open-arena", label: "Buka Arena Model Lokal (A/B + AI Judge)", category: "Evaluasi", hint: "Arena", run: onOpenArena }]
        : []),
      ...(onOpenShortcuts
        ? [{ id: "open-shortcuts", label: "Lihat Pintasan Keyboard", category: "Bantuan", hint: "⌘/", run: onOpenShortcuts }]
        : []),
      ...(onOpenFeaturesGuide
        ? [{ id: "open-features", label: "Buka Panduan Fitur, Manfaat & Hints", category: "Bantuan", hint: "Fitur", run: onOpenFeaturesGuide }]
        : []),
      ...(onRunWorkflow
        ? LOCAL_WORKFLOW_CHAINS.map((wf) => ({
            id: `workflow-${wf.id}`,
            label: `Jalankan Workflow: ${wf.title}`,
            category: "Workflow 1-Klik",
            hint: wf.badge,
            run: () => onRunWorkflow(wf.id),
          }))
        : []),
      { id: "upload-doc", label: "Unggah dokumen ke Knowledge Base lokal", category: "Aksi", hint: "RAG", run: onUploadDocument },
      { id: "toggle-inspector", label: "Buka / tutup panel Inspector & Canvas", category: "Tampilan", run: onToggleInspector },
      { id: "toggle-theme", label: "Ganti tema (Terang / Gelap)", category: "Tampilan", run: onToggleTheme },
      ...(hasMessages
        ? [
            { id: "export-md", label: "Ekspor percakapan aktif ke Markdown (.md)", category: "Ekspor", run: onExportMarkdown },
            { id: "export-json", label: "Ekspor percakapan aktif ke JSON (.json)", category: "Ekspor", run: onExportJson },
          ]
        : []),
      { id: "mode-genui", label: "Beralih ke Mode Generative UI", category: "Mode", hint: "GenUI", run: () => onSelectMode("genui") },
      { id: "mode-chat", label: "Beralih ke Mode Chat & Auto-Renderer (Mermaid/HTML/Chart)", category: "Mode", hint: "Chat", run: () => onSelectMode("chat") },
      { id: "mode-agent", label: "Beralih ke Mode Agent & Tools Lokal", category: "Mode", hint: "Agent", run: () => onSelectMode("agent") },
      { id: "mode-council", label: "Beralih ke Mode Tim Multi-Agen (Perencana → Eksekutor → Peninjau)", category: "Mode", hint: "Council", run: () => onSelectMode("council") },
    ];

    for (const p of PERSONA_PRESETS) {
      list.push({
        id: `persona-${p.id}`,
        label: `Persona: ${p.name}`,
        category: "Persona",
        hint: p.recommendedMode,
        run: () => onSelectPersona(p.id),
      });
    }

    for (const m of models) {
      list.push({
        id: `model-${m}`,
        label: `Gunakan model ${m}`,
        category: "Model",
        run: () => onSelectModel(m),
      });
    }

    for (const t of threads.slice(0, 25)) {
      list.push({
        id: `thread-${t.id}`,
        label: t.title,
        category: "Riwayat Chat",
        hint: `${t.messageCount} pesan`,
        run: () => onSelectThread(t.id),
      });
    }

    return list;
  }, [
    threads,
    models,
    hasMessages,
    onNewThread,
    onOpenLiveMode,
    onOpenPodcast,
    onOpenArena,
    onOpenShortcuts,
    onOpenFeaturesGuide,
    onRunWorkflow,
    onUploadDocument,
    onToggleInspector,
    onToggleTheme,
    onExportMarkdown,
    onExportJson,
    onSelectMode,
    onSelectPersona,
    onSelectModel,
    onSelectThread,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands.slice(0, 14);
    const localMatches = commands
      .filter(
        (c) =>
          c.label.toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q) ||
          (c.hint?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, 12);
    const msgMatches: CommandItem[] =
      q.length >= 2
        ? globalHits.slice(0, 6).map((hit) => ({
            id: `msg-hit-${hit.messageId}`,
            label: hit.snippet,
            category: "Pesan Riwayat",
            hint: hit.threadTitle,
            run: () => onSelectThread(hit.threadId),
          }))
        : [];
    return [...localMatches, ...msgMatches].slice(0, 18);
  }, [commands, query, globalHits, onSelectThread]);

  const safeActiveIdx = filtered.length === 0 ? -1 : Math.min(activeIdx, filtered.length - 1);
  const activeOptionId = safeActiveIdx >= 0 ? `${listboxId}-opt-${safeActiveIdx}` : undefined;

  useEffect(() => {
    if (!open || !activeOptionId) return;
    const el = document.getElementById(activeOptionId);
    el?.scrollIntoView({ block: "nearest" });
  }, [open, activeOptionId]);

  const executeItem = useCallback(
    (item: CommandItem | undefined) => {
      if (!item) return;
      onClose();
      item.run();
    },
    [onClose],
  );

  return (
    <dialog
      ref={dialogRef}
      className="ws-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <h2 id={titleId} className="visually-hidden">
        {translateUi("Command Palette EduVis Chrome On-Device AI Studio")}</h2>
      <div className="ws-dialog__search">
        <SearchIcon size={16} />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          className="ws-dialog__input"
          aria-label={translateUi("Cari perintah, model, persona, atau riwayat percakapan")}
          placeholder={translateUi("Ketik perintah, ganti model, atau cari riwayat chat...")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIdx(0);
          }}
          onKeyDown={(e) => {
            if (filtered.length === 0) {
              if (e.key === "Enter" && query.trim() && onAskAI) {
                e.preventDefault();
                const q = query.trim();
                onClose();
                onAskAI(q);
              }
              return;
            }
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIdx((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              executeItem(filtered[safeActiveIdx]);
            }
          }}
        />
        <button
          type="button"
          className="ws-icon-btn"
          aria-label={translateUi("Tutup Command Palette")}
          onClick={() => dialogRef.current?.close()}
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <ul ref={listRef} id={listboxId} role="listbox" className="ws-dialog__list">
        {filtered.length === 0 ? (
          query.trim() && (onAskAI || onSaveMemory) ? (
            <>
              {onAskAI && (
                <li role="presentation">
                  <button
                    type="button"
                    className="ws-dialog__item ws-dialog__item--active"
                    onClick={() => {
                      const q = query.trim();
                      onClose();
                      onAskAI(q);
                    }}
                  >
                    <span>{translateUi("Tanyakan langsung ke AI: &ldquo;")}{query.trim()}{translateUi("&rdquo;")}</span>
                    <span className="ws-dialog__item-sub">{translateUi("Enter")}</span>
                  </button>
                </li>
              )}
              {onSaveMemory && (
                <li role="presentation">
                  <button
                    type="button"
                    className="ws-dialog__item"
                    onClick={() => {
                      const q = query.trim();
                      onClose();
                      onSaveMemory(q);
                    }}
                  >
                    <span>{translateUi("Simpan ke Memori Lokal: &ldquo;")}{query.trim()}{translateUi("&rdquo;")}</span>
                    <span className="ws-dialog__item-sub">{translateUi("Memori")}</span>
                  </button>
                </li>
              )}
            </>
          ) : (
            <li role="status" style={{ padding: "18px 12px", textAlign: "center", color: "var(--text-muted)" }}>
              {translateUi("Tidak ada perintah atau percakapan yang cocok.")}</li>
          )
        ) : (
          filtered.map((item, idx) => (
            <li key={item.id} role="presentation">
              <button
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={idx === safeActiveIdx}
                type="button"
                className={`ws-dialog__item ${idx === safeActiveIdx ? "ws-dialog__item--active" : ""}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => executeItem(item)}
              >
                <span>
                  {item.id.startsWith("thread-") || item.id.startsWith("msg-hit-")
                    ? item.label
                    : item.id.startsWith("workflow-")
                      ? `${translateUi("Jalankan Workflow:")} ${translateUi(item.label.replace(/^Jalankan Workflow:\s*/, ""))}`
                      : item.id.startsWith("persona-")
                        ? `${translateUi("Persona:")} ${translateUi(item.label.replace(/^Persona:\s*/, ""))}`
                        : item.id.startsWith("model-")
                          ? `${translateUi("Gunakan model ")}${item.label.replace(/^Gunakan model\s*/, "")}`
                          : translateUi(item.label)}
                </span>
                <span className="ws-dialog__item-sub">
                  {getCommandItemHint(item)
                    ? `${translateUi(item.category)} · ${getCommandItemHint(item)}`
                    : translateUi(item.category)}
                </span>
              </button>
            </li>
          ))
        )}
      </ul>
    </dialog>
  );
}
