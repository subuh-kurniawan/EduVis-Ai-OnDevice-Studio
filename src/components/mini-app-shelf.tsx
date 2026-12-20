"use client";
import { translateUi } from "@/lib/localization";

import { isSafeHttpUrl } from "@/lib/artifacts";
import { copyTextToClipboard } from "@/lib/clipboard";
import { library } from "@/lib/library";
import { createOpenUIToolProvider } from "@/lib/openui-tool-provider";
import type { MemoryCategory, MiniAppItem } from "@/lib/types";
import {
  BuiltinActionType,
  Renderer,
  type LibraryActionEvent,
} from "@openuidev/react-lang";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshIcon, SparklesIcon, TrashIcon } from "./icons";

export const MINI_APPS_UPDATED_EVENT = "litert:mini-apps-updated";

interface MiniAppShelfProps {
  threadId: string | null;
  onFollowUpAction?: (prompt: string) => void;
  onSpeakText?: (text: string) => void;
  onSaveMemory?: (content: string, category: MemoryCategory) => void;
  onOpenPodcast?: () => void;
}

export function MiniAppShelf({
  threadId,
  onFollowUpAction,
  onSpeakText,
  onSaveMemory,
  onOpenPodcast,
}: MiniAppShelfProps) {
  const [apps, setApps] = useState<MiniAppItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [saveBadge, setSaveBadge] = useState<string>("");
  const [runnerError, setRunnerError] = useState<string>("");
  const [resetTick, setResetTick] = useState(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{ appId: string; state: Record<string, unknown> } | null>(null);
  const toolProvider = useMemo(() => createOpenUIToolProvider(threadId), [threadId]);

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;
    void fetch(`/api/mini-apps/${encodeURIComponent(pending.appId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: pending.state }),
    });
  }, []);

  const fetchApps = useCallback(async () => {
    try {
      const res = await fetch("/api/mini-apps");
      if (!res.ok) return;
      const data = (await res.json()) as { apps?: MiniAppItem[] };
      const list = Array.isArray(data.apps) ? data.apps : [];
      setApps(list);
      setActiveId((prev) =>
        prev && list.some((a) => a.id === prev) ? prev : (list[0]?.id ?? null),
      );
    } catch {
      // ignore network error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadInitial = async () => {
      try {
        const res = await fetch("/api/mini-apps");
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { apps?: MiniAppItem[] };
        if (cancelled) return;
        const list = Array.isArray(data.apps) ? data.apps : [];
        setApps(list);
        setActiveId((prev) =>
          prev && list.some((a) => a.id === prev) ? prev : (list[0]?.id ?? null),
        );
      } catch {
        // ignore network error
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadInitial();

    const onUpdated = (ev: Event) => {
      const custom = ev as CustomEvent<{ selectId?: string }>;
      void fetchApps().then(() => {
        if (custom.detail?.selectId) {
          setActiveId(custom.detail.selectId);
        }
      });
    };
    window.addEventListener(MINI_APPS_UPDATED_EVENT, onUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener(MINI_APPS_UPDATED_EVENT, onUpdated);
      flushPendingSave();
    };
  }, [fetchApps, flushPendingSave]);

  const activeApp = useMemo(
    () => apps.find((a) => a.id === activeId) ?? null,
    [apps, activeId],
  );

  const persistState = useCallback((appId: string, nextState: Record<string, unknown>) => {
    pendingSaveRef.current = { appId, state: nextState };
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      saveTimerRef.current = null;
      const pending = pendingSaveRef.current;
      if (!pending || pending.appId !== appId) return;
      pendingSaveRef.current = null;
      try {
        const res = await fetch(`/api/mini-apps/${encodeURIComponent(appId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state: nextState }),
        });
        if (res.ok) {
          setApps((prev) =>
            prev.map((a) =>
              a.id === appId ? { ...a, state: nextState, updatedAt: Date.now() } : a,
            ),
          );
          setSaveBadge("State tersimpan");
          setTimeout(() => setSaveBadge(""), 1500);
        }
      } catch {
        // ignore save error
      }
    }, 350);
  }, []);

  const handleResetState = useCallback(async () => {
    if (!activeApp) return;
    if (pendingSaveRef.current?.appId === activeApp.id) {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      pendingSaveRef.current = null;
    }
    try {
      const res = await fetch(`/api/mini-apps/${encodeURIComponent(activeApp.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state: {} }),
      });
      if (res.ok) {
        setApps((prev) =>
          prev.map((a) => (a.id === activeApp.id ? { ...a, state: {} } : a)),
        );
        setResetTick((n) => n + 1);
        setSaveBadge("State direset");
        setTimeout(() => setSaveBadge(""), 1500);
      }
    } catch {
      // ignore
    }
  }, [activeApp]);

  const handleDelete = useCallback(async (id: string) => {
    if (pendingSaveRef.current?.appId === id) {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      pendingSaveRef.current = null;
    }
    try {
      const res = await fetch(`/api/mini-apps/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setApps((prev) => {
          const next = prev.filter((a) => a.id !== id);
          setActiveId((curr) => (curr === id ? (next[0]?.id ?? null) : curr));
          return next;
        });
      }
    } catch {
      // ignore
    }
  }, []);

  const handleAction = useCallback(
    (event: LibraryActionEvent<typeof library>) => {
      if (event.type === BuiltinActionType.ContinueConversation && onFollowUpAction) {
        const parts: string[] = [];
        if (event.humanFriendlyMessage) parts.push(event.humanFriendlyMessage);
        if (event.formState && Object.keys(event.formState).length > 0) {
          parts.push(`Data pilihan: ${JSON.stringify(event.formState)}`);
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
        if (typeof text === "string") void copyTextToClipboard(text);
      } else if (event.type === "ExportReport") {
        const title = (event.params.title || activeApp?.title || "laporan-mini-app").trim();
        const markdown = event.params.markdown || "";
        if (markdown.trim()) {
          const safeName =
            title
              .toLowerCase()
              .replace(/[^a-z0-9-_]+/g, "-")
              .replace(/^-+|-+$/g, "") || "laporan-mini-app";
          const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${safeName}.md`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      }
    },
    [onFollowUpAction, onSpeakText, onSaveMemory, onOpenPodcast, activeApp?.title],
  );

  return (
    <div className="ws-miniapp-shelf">
      <div className="ws-miniapp-shelf__head">
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <SparklesIcon size={14} />
          <strong>{translateUi("Rak Mini-App Lokal (SQLite)")}</strong>
          <span className="ws-badge">{apps.length}</span>
        </div>
        {saveBadge && <span className="ws-badge ws-badge--ok">{saveBadge}</span>}
      </div>

      {loading ? (
        <p className="ws-muted-note">{translateUi("Memuat Mini-App tersimpan...")}</p>
      ) : apps.length === 0 ? (
        <p className="ws-muted-note">
          {translateUi("Belum ada Mini-App yang dipin. Klik tombol ")}<strong>{translateUi("Pin Mini-App")}</strong> {translateUi(" pada kartu Generative UI mana pun di chat untuk menyimpannya di sini beserta state")}{" "}
          <code>{translateUi("$variabel")}</code>.</p>
      ) : (
        <>
          <div className="ws-miniapp-shelf__pills">
            {apps.map((app) => (
              <div
                key={app.id}
                className={`ws-miniapp-pill ${
                  app.id === activeApp?.id ? "ws-miniapp-pill--active" : ""
                }`}
              >
                <button
                  type="button"
                  className="ws-miniapp-pill__btn"
                  onClick={() => {
                    flushPendingSave();
                    setRunnerError("");
                    setActiveId(app.id);
                  }}
                >
                  {app.title}
                </button>
                <button
                  type="button"
                  className="ws-miniapp-pill__del"
                  title={translateUi("Hapus Mini-App")}
                  onClick={() => void handleDelete(app.id)}
                >
                  <TrashIcon size={12} />
                </button>
              </div>
            ))}
          </div>

          {activeApp && (
            <div className="ws-miniapp-runner">
              <div className="ws-miniapp-runner__bar">
                <strong>{activeApp.title}</strong>
                <button
                  type="button"
                  className="ws-btn-ghost-xs"
                  title={translateUi("Reset state $variabel ke default")}
                  onClick={() => void handleResetState()}
                >
                  <RefreshIcon size={12} />
                  <span>{translateUi("Reset State")}</span>
                </button>
              </div>
              <div className="ws-miniapp-runner__body">
                <Renderer
                  key={`${activeApp.id}:${resetTick}`}
                  response={activeApp.source}
                  library={library}
                  toolProvider={toolProvider}
                  initialState={activeApp.state}
                  onStateUpdate={(nextState) => persistState(activeApp.id, nextState)}
                  onAction={handleAction}
                  onError={(errs) => {
                    const firstErr = errs.find((e) => e.severity !== "warning");
                    setRunnerError(firstErr?.message ?? "");
                  }}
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
                {runnerError && (
                  <p style={{ marginTop: "8px", fontSize: "11.5px", color: "var(--warn)" }}>
                    {translateUi("Catatan Mini-App: ")}{runnerError}
                  </p>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
