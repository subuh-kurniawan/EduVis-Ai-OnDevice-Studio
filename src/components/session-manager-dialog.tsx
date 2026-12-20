"use client";
import { translateUi } from "@/lib/localization";

import { useDialogBackdropDismiss } from "@/lib/dialog-dismiss";
import type { ThreadSessionSummary, ThreadSummary } from "@/lib/types";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CloseIcon, EditIcon, RefreshIcon, TrashIcon } from "./icons";

export interface SelectedSessionThreadMeta {
  sessionId: string;
  sessionLabel: string;
  isCurrent: boolean;
}

interface SessionManagerDialogProps {
  open: boolean;
  onClose: () => void;
  onDeleted: (sessionId: string) => void;
  onSelectThread: (threadId: string, meta: SelectedSessionThreadMeta) => void;
  onThreadDeleted?: (threadId: string, sessionId: string) => void;
}

function formatSessionDate(timestamp: number | null): string {
  if (timestamp === null) return "Belum pernah";
  return new Date(timestamp).toLocaleString();
}

export function SessionManagerDialog({
  open,
  onClose,
  onDeleted,
  onSelectThread,
  onThreadDeleted,
}: SessionManagerDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdropDismiss = useDialogBackdropDismiss(ref, onClose);
  const [sessions, setSessions] = useState<ThreadSessionSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [confirmingThreadId, setConfirmingThreadId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deletingThreadId, setDeletingThreadId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [isRenamingSaving, setIsRenamingSaving] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [sessionThreads, setSessionThreads] = useState<ThreadSummary[]>([]);
  const [loadingThreadsId, setLoadingThreadsId] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/threads/sessions", { cache: "no-store" });
      const payload = (await response.json()) as {
        sessions?: ThreadSessionSummary[];
        error?: { message?: string };
      };
      if (!response.ok || !payload.sessions) {
        throw new Error(payload.error?.message || "Gagal memuat sesi pengguna.");
      }
      setSessions(payload.sessions);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Gagal memuat sesi pengguna.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      const timer = window.setTimeout(() => void loadSessions(), 0);
      return () => window.clearTimeout(timer);
    } else if (dialog.open) {
      dialog.close();
      setConfirmingId(null);
      setConfirmingThreadId(null);
      setRenamingId(null);
      setExpandedSessionId(null);
    }
  }, [loadSessions, open]);

  const toggleSessionThreads = async (sessionId: string) => {
    if (expandedSessionId === sessionId) {
      setExpandedSessionId(null);
      return;
    }
    setLoadingThreadsId(sessionId);
    setError(null);
    try {
      const response = await fetch(`/api/threads/sessions/${encodeURIComponent(sessionId)}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as {
        threads?: ThreadSummary[];
        error?: { message?: string };
      };
      if (!response.ok || !payload.threads) {
        throw new Error(payload.error?.message || "Gagal memuat percakapan sesi.");
      }
      setSessionThreads(payload.threads);
      setExpandedSessionId(sessionId);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Gagal memuat percakapan sesi.");
    } finally {
      setLoadingThreadsId(null);
    }
  };

  const commitRenameSession = async (sessionId: string) => {
    setError(null);
    setIsRenamingSaving(true);
    try {
      const response = await fetch(`/api/threads/sessions/${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customLabel: renameValue }),
      });
      const payload = (await response.json()) as {
        customLabel?: string;
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(payload.error?.message || "Gagal mengubah nama sesi.");
      }
      setSessions((current) =>
        current.map((s) =>
          s.id === sessionId ? { ...s, customLabel: payload.customLabel || undefined } : s,
        ),
      );
      setRenamingId(null);
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : "Gagal mengubah nama sesi.");
    } finally {
      setIsRenamingSaving(false);
    }
  };

  const deleteSingleThread = async (thread: ThreadSummary, sessionId: string) => {
    setDeletingThreadId(thread.id);
    setError(null);
    try {
      const response = await fetch(`/api/threads/${encodeURIComponent(thread.id)}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(payload?.error?.message || "Gagal menghapus percakapan.");
      }
      setSessionThreads((current) => current.filter((t) => t.id !== thread.id));
      setConfirmingThreadId((cur) => (cur === thread.id ? null : cur));
      setSessions((current) =>
        current.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                threadCount: Math.max(0, s.threadCount - 1),
                messageCount: Math.max(0, s.messageCount - thread.messageCount),
              }
            : s,
        ),
      );
      onThreadDeleted?.(thread.id, sessionId);
    } catch (delError) {
      setError(delError instanceof Error ? delError.message : "Gagal menghapus percakapan.");
    } finally {
      setDeletingThreadId(null);
    }
  };

  const deleteSession = async (sessionId: string) => {
    setDeletingId(sessionId);
    setError(null);
    try {
      const response = await fetch(`/api/threads/sessions/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
      });
      const payload = (await response.json()) as {
        removed?: number;
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(payload.error?.message || "Gagal menghapus sesi.");
      }
      setSessions((current) => current.filter((session) => session.id !== sessionId));
      if (expandedSessionId === sessionId) {
        setExpandedSessionId(null);
        setSessionThreads([]);
      }
      setConfirmingId(null);
      onDeleted(sessionId);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Gagal menghapus sesi.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <dialog
      ref={ref}
      className="ws-dialog ws-dialog--md"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={backdropDismiss.onPointerDown}
      onPointerUp={backdropDismiss.onPointerUp}
    >
      <header className="ws-dialog__head">
        <div>
          <h2 id={titleId} style={{ margin: 0, fontSize: 15, fontWeight: 680 }}>
            {translateUi("Manajemen Sesi &amp; Perangkat")}</h2>
          <p style={{ margin: "3px 0 0", color: "var(--text-secondary)", fontSize: 12 }}>
            {translateUi("Kelola percakapan, dokumen RAG, dan memori yang terisolasi per browser atau perangkat LAN.")}</p>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="ws-icon-btn"
            disabled={isLoading}
            onClick={() => void loadSessions()}
            aria-label={translateUi("Muat ulang sesi")}
          >
            <RefreshIcon size={14} />
          </button>
          <button type="button" className="ws-icon-btn" onClick={onClose} aria-label={translateUi("Tutup manajemen sesi")}>
            <CloseIcon size={16} />
          </button>
        </div>
      </header>

      <div style={{ overflowY: "auto", padding: 16 }}>
        {error && (
          <div className="ws-alert" role="alert" style={{ marginBottom: 12 }}>
            <span>{error}</span>
          </div>
        )}
        {isLoading ? (
          <p role="status" style={{ color: "var(--text-secondary)", fontSize: 13 }}>
            {translateUi("Memuat sesi...")}</p>
        ) : sessions.length === 0 ? (
          <p className="ws-empty-note">{translateUi("Belum ada sesi pengguna terdaftar.")}</p>
        ) : (
          <ul style={{ display: "grid", gap: 10, listStyle: "none", margin: 0, padding: 0 }}>
            {sessions.map((session) => {
              const displayName = session.customLabel || session.label;
              const threadsListId = `session-threads-${session.id}`;
              return (
                <li
                  key={session.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 12,
                    padding: 12,
                    border: "1px solid var(--border-subtle)",
                    borderRadius: 14,
                    background: "var(--bg-elevated)",
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    {renamingId === session.id ? (
                      <form
                        style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 4 }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          void commitRenameSession(session.id);
                        }}
                      >
                        <input
                          type="text"
                          className="ws-input-sm"
                          style={{ flex: 1, minHeight: 28, fontSize: 12 }}
                          aria-label={`Ubah nama sesi ${displayName}`}
                          value={renameValue}
                          placeholder={session.label}
                          disabled={isRenamingSaving}
                          autoFocus
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.preventDefault();
                              e.stopPropagation();
                              setRenamingId(null);
                            }
                          }}
                        />
                        <button type="submit" className="ws-btn-ghost-xs" disabled={isRenamingSaving}>
                          {isRenamingSaving ? "Menyimpan..." : "Simpan"}
                        </button>
                        <button
                          type="button"
                          className="ws-btn-ghost-xs"
                          disabled={isRenamingSaving}
                          onClick={() => setRenamingId(null)}
                        >
                          {translateUi("Batal")}</button>
                      </form>
                    ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <strong style={{ fontSize: 13 }}>{displayName}</strong>
                          {session.isCurrent && (
                            <span className="ws-badge ws-badge--accent" style={{ fontSize: 10 }}>
                              {translateUi("Sesi Ini")}</span>
                          )}
                          {session.clientIp && (
                            <span className="ws-badge" style={{ fontSize: 10, fontFamily: "var(--font-mono)" }}>
                              {session.clientIp}
                            </span>
                          )}
                          <button
                            type="button"
                            className="ws-icon-btn"
                            style={{ width: 22, height: 22 }}
                            aria-label={`Ubah nama sesi ${displayName}`}
                            title={translateUi("Beri nama perangkat")}
                            onClick={() => {
                              setRenamingId(session.id);
                              setRenameValue(session.customLabel ?? "");
                            }}
                          >
                            <EditIcon size={12} />
                          </button>
                        </div>
                      )}
                      {session.customLabel && (
                        <span style={{ display: "block", marginTop: 2, color: "var(--text-muted)", fontSize: 11 }}>
                          {session.label}
                        </span>
                      )}
                      <code
                        title={session.id}
                        style={{
                          display: "block",
                          marginTop: 3,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          color: "var(--text-muted)",
                          fontSize: 10,
                        }}
                      >
                        {session.id}
                      </code>
                      <span style={{ display: "block", marginTop: 5, color: "var(--text-secondary)", fontSize: 11 }}>
                        {session.threadCount} {translateUi(" percakapan · ")}{session.messageCount} {translateUi(" pesan · ")}{session.documentCount} {translateUi(" dokumen · ")}{session.memoryCount} {translateUi(" memori")}</span>
                      <span style={{ display: "block", marginTop: 3, color: "var(--text-secondary)", fontSize: 11 }}>
                        {translateUi("Terakhir aktif ")}{formatSessionDate(session.lastSeenAt)} {translateUi(" · chat terakhir")}{" "}
                        {formatSessionDate(session.lastActivityAt)}
                      </span>
                      {expandedSessionId === session.id && (
                        <ul id={threadsListId} style={{ display: "grid", gap: 5, margin: "9px 0 0", padding: 0, listStyle: "none" }}>
                          {sessionThreads.length === 0 ? (
                            <li style={{ color: "var(--text-secondary)", fontSize: 11 }}>
                              {translateUi("Sesi ini belum memiliki percakapan.")}</li>
                          ) : (
                            sessionThreads.map((thread) => (
                              <li
                                key={thread.id}
                                style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}
                              >
                                <button
                                  type="button"
                                  className="ws-btn-ghost-xs"
                                  style={{ flex: 1, minWidth: 0, justifyContent: "flex-start", overflow: "hidden", textOverflow: "ellipsis" }}
                                  onClick={() =>
                                    onSelectThread(thread.id, {
                                      sessionId: session.id,
                                      sessionLabel: displayName,
                                      isCurrent: Boolean(session.isCurrent),
                                    })
                                  }
                                  title={thread.title}
                                >
                                  {thread.title} {translateUi(" · ")}{thread.messageCount} {translateUi(" pesan")}</button>
                                {confirmingThreadId === thread.id ? (
                                  <div style={{ display: "inline-flex", gap: 4, flexShrink: 0 }}>
                                    <button
                                      type="button"
                                      className="ws-btn-ghost-xs"
                                      disabled={deletingThreadId === thread.id}
                                      onClick={() => setConfirmingThreadId(null)}
                                    >
                                      {translateUi("Batal")}</button>
                                    <button
                                      type="button"
                                      className="ws-btn-ghost-xs"
                                      style={{ color: "var(--danger)" }}
                                      disabled={deletingThreadId === thread.id}
                                      onClick={() => void deleteSingleThread(thread, session.id)}
                                    >
                                      {deletingThreadId === thread.id ? "..." : "Hapus"}
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    className="ws-icon-btn ws-icon-btn--danger"
                                    style={{ width: 24, height: 24, flexShrink: 0 }}
                                    disabled={deletingThreadId === thread.id}
                                    aria-label={`Hapus percakapan ${thread.title}`}
                                    title={translateUi("Hapus percakapan ini")}
                                    onClick={() => setConfirmingThreadId(thread.id)}
                                  >
                                    <TrashIcon size={12} />
                                  </button>
                                )}
                              </li>
                            ))
                          )}
                        </ul>
                      )}
                      {confirmingId === session.id && (
                        <div role="alert" style={{ marginTop: 8, color: "var(--danger)", fontSize: 12 }}>
                          {translateUi("Hapus semua percakapan, bookmark, dokumen RAG, dan memori sesi ini?")}</div>
                      )}
                    </div>
                    {confirmingId === session.id ? (
                      <div style={{ display: "flex", flexShrink: 0, gap: 6 }}>
                        <button
                          type="button"
                          className="ws-btn-ghost-xs"
                          onClick={() => setConfirmingId(null)}
                          disabled={deletingId === session.id}
                        >
                          {translateUi("Batal")}</button>
                        <button
                          type="button"
                          className="ws-btn-ghost-xs"
                          style={{ color: "var(--danger)" }}
                          onClick={() => void deleteSession(session.id)}
                          disabled={deletingId === session.id}
                          autoFocus
                        >
                          {deletingId === session.id ? "Menghapus..." : "Ya, hapus"}
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: "grid", flexShrink: 0, gap: 6 }}>
                        <button
                          type="button"
                          className="ws-btn-ghost-xs"
                          onClick={() => void toggleSessionThreads(session.id)}
                          disabled={loadingThreadsId !== null}
                          aria-expanded={expandedSessionId === session.id}
                          aria-controls={expandedSessionId === session.id ? threadsListId : undefined}
                        >
                          {loadingThreadsId === session.id
                            ? "Memuat..."
                            : expandedSessionId === session.id
                              ? "Tutup percakapan"
                              : "Lihat percakapan"}
                        </button>
                        {session.isCurrent ? (
                          <span style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", padding: "3px 6px" }}>
                            {translateUi("Sesi aktif")}</span>
                        ) : (
                          <button
                            type="button"
                            className="ws-btn-ghost-xs"
                            style={{ color: "var(--danger)" }}
                            onClick={() => setConfirmingId(session.id)}
                            aria-label={`Hapus semua percakapan sesi ${displayName}`}
                          >
                            <TrashIcon size={13} />
                            {translateUi("Hapus sesi")}</button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
      </div>
    </dialog>
  );
}
