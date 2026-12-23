"use client";
import { translateUi } from "@/lib/localization";

import type { KnowledgeDocument, OnDeviceAIStatus, ThreadFolder, ThreadSummary } from "@/lib/types";
import { useState } from "react";
import { DeveloperCard } from "./developer-card";
import {
  CloseIcon,
  CommandIcon,
  DatabaseIcon,
  EditIcon,
  FileTextIcon,
  MoonIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  SlidersIcon,
  SunIcon,
  TagIcon,
  TrashIcon,
} from "./icons";

interface WorkspaceSidebarProps {
  open: boolean;
  onClose: () => void;
  threads: ThreadSummary[];
  activeThreadId: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onCreateThread: () => void;
  onSelectThread: (id: string) => void;
  onPinThread: (id: string, pinned: boolean) => void;
  onChangeThreadFolder: (id: string, folder: ThreadFolder) => void;
  onRenameThread: (id: string, title: string) => void;
  onDeleteThread: (id: string) => void;
  documents: KnowledgeDocument[];
  onUploadDocClick: () => void;
  onUploadFolderClick?: () => void;
  onDeleteDocument: (id: string) => void;
  status: OnDeviceAIStatus | null;
  onOpenStatus: () => void;
  onOpenCommandPalette: () => void;
  onOpenSettings: () => void;
  isNativeAdmin: boolean;
  onManageSessions: () => void;
  resolvedTheme: "light" | "dark";
  onToggleTheme: () => void;
}

export function WorkspaceSidebar({
  open,
  onClose,
  threads,
  activeThreadId,
  searchQuery,
  onSearchChange,
  onCreateThread,
  onSelectThread,
  onPinThread,
  onChangeThreadFolder,
  onRenameThread,
  onDeleteThread,
  documents,
  onUploadDocClick,
  onUploadFolderClick,
  onDeleteDocument,
  status,
  onOpenStatus,
  onOpenCommandPalette,
  onOpenSettings,
  isNativeAdmin,
  onManageSessions,
  resolvedTheme,
  onToggleTheme,
}: WorkspaceSidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [activeFolder, setActiveFolder] = useState<"semua" | ThreadFolder>("semua");

  const FOLDER_OPTIONS: Array<{ id: "semua" | ThreadFolder; label: string }> = [
    { id: "semua", label: "Semua" },
    { id: "kerja", label: "Kerja" },
    { id: "riset", label: "Riset" },
    { id: "coding", label: "Coding" },
    { id: "kreatif", label: "Kreatif" },
  ];

  const visibleThreads =
    activeFolder === "semua"
      ? threads
      : threads.filter((t) => (t.folder ?? "umum") === activeFolder);

  const pinnedThreads = visibleThreads.filter((t) => t.pinned);
  const recentThreads = visibleThreads.filter((t) => !t.pinned);

  const startRename = (thread: ThreadSummary) => {
    setEditingId(thread.id);
    setEditValue(thread.title);
  };

  const commitRename = (id: string) => {
    const trimmed = editValue.trim();
    if (trimmed) {
      onRenameThread(id, trimmed);
    }
    setEditingId(null);
  };

  const renderThreadItem = (thread: ThreadSummary) => {
    const isActive = thread.id === activeThreadId;
    const isEditing = editingId === thread.id;

    return (
      <li
        key={thread.id}
        className={`ws-thread-item ${isActive ? "ws-thread-item--active" : ""}`}
      >
        {isEditing ? (
          <form
            style={{ flex: 1, padding: "4px 6px" }}
            onSubmit={(e) => {
              e.preventDefault();
              commitRename(thread.id);
            }}
          >
            <input
              type="text"
              aria-label={translateUi("Ubah judul percakapan")}
              className="ws-search-box__input"
              style={{ paddingLeft: "8px", minHeight: "30px" }}
              value={editValue}
              autoFocus
              onChange={(e) => setEditValue(e.target.value)}
              onBlur={() => commitRename(thread.id)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setEditingId(null);
              }}
            />
          </form>
        ) : (
          <>
            <button
              type="button"
              className="ws-thread-item__btn"
              onClick={() => onSelectThread(thread.id)}
              aria-current={isActive ? "page" : undefined}
            >
              <span className="ws-thread-item__title">{thread.title}</span>
              <span className="ws-thread-item__meta">
                <span>{translateUi(thread.mode === "council" ? "TIM AGEN" : thread.mode.toUpperCase())}</span>
                {thread.folder && thread.folder !== "umum" && (
                  <>
                    <span>{translateUi("·")}</span>
                    <span className="ws-folder-tag">{translateUi(thread.folder)}</span>
                  </>
                )}
                <span>{translateUi("·")}</span>
                <span>{thread.messageCount} {translateUi(" pesan")}</span>
              </span>
            </button>
            <div className="ws-thread-item__actions">
              <button
                type="button"
                className="ws-icon-btn"
                title={`${translateUi("Folder:")} ${translateUi(thread.folder ?? "umum")} · ${translateUi("Klik untuk ganti kategori")}`}
                aria-label={`${translateUi("Ubah folder ")}${thread.title}`}
                onClick={() => {
                  const order: ThreadFolder[] = ["umum", "kerja", "riset", "coding", "kreatif"];
                  const cur = thread.folder ?? "umum";
                  const next = order[(order.indexOf(cur) + 1) % order.length]!;
                  onChangeThreadFolder(thread.id, next);
                }}
              >
                <TagIcon size={12} />
              </button>
              <button
                type="button"
                className={`ws-icon-btn ${thread.pinned ? "ws-icon-btn--active" : ""}`}
                aria-label={`${translateUi(thread.pinned ? "Lepas sematan" : "Sematkan")} ${thread.title}`}
                onClick={() => onPinThread(thread.id, !thread.pinned)}
              >
                <PinIcon size={13} />
              </button>
              <button
                type="button"
                className="ws-icon-btn"
                aria-label={`Ubah nama ${thread.title}`}
                onClick={() => startRename(thread)}
              >
                <EditIcon size={13} />
              </button>
              <button
                type="button"
                className="ws-icon-btn ws-icon-btn--danger"
                aria-label={`Hapus ${thread.title}`}
                onClick={() => onDeleteThread(thread.id)}
              >
                <TrashIcon size={13} />
              </button>
            </div>
          </>
        )}
      </li>
    );
  };

  return (
    <aside
      aria-label={translateUi("Navigasi Percakapan dan Dokumen Lokal")}
      className={`ws-sidebar ${open ? "" : "ws-sidebar--closed"}`}
    >
      <div className="ws-sidebar__top">
        <div className="ws-brand-row">
          <div className="ws-brand">
            <div className="ws-brand__logo" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/eduvis-icon.png"
                alt={translateUi("")}
                width={28}
                height={28}
                style={{ width: 28, height: 28, objectFit: "cover", display: "block" }}
              />
            </div>
            <span className="ws-brand__name">{translateUi("EduVis Chrome On-Device AI Studio")}</span>
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <button
              type="button"
              className="ws-status-chip"
              onClick={onOpenStatus}
              aria-label={translateUi("Lihat status Chrome On-Device AI")}
              title={
                status === null
                  ? "Memeriksa Chrome On-Device AI..."
                  : status.online
                    ? `Chrome On-Device AI aktif (${status.models.length} fitur) · lokal`
                    : "Chrome On-Device AI tidak tersedia"
              }
            >
              <span className={`ws-dot ${status?.online ? "ws-dot--online" : "ws-dot--offline"}`} />
              <span>
                {status === null
                  ? "..."
                  : status.online
                    ? status.latencyMs !== null && status.latencyMs !== undefined
                      ? `${status.latencyMs}ms`
                      : "Aktif"
                    : "Offline"}
              </span>
            </button>
            <button
              type="button"
              className="ws-icon-btn ws-sidebar__close-mobile"
              aria-label={translateUi("Tutup navigasi")}
              onClick={onClose}
            >
              <CloseIcon size={15} />
            </button>
          </div>
        </div>

        <div className="ws-sidebar__actions">
          <button type="button" className="ws-btn-primary" onClick={onCreateThread}>
            <PlusIcon size={15} />
            <span>{translateUi("Chat Baru")}</span>
          </button>
        </div>

        <div className="ws-search-box">
          <span className="ws-search-box__icon">
            <SearchIcon size={14} />
          </span>
          <input
            type="search"
            className="ws-search-box__input"
            aria-label={translateUi("Cari riwayat percakapan")}
            placeholder={translateUi("Cari percakapan...")}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          <button
            type="button"
            className="ws-search-box__kbd"
            onClick={onOpenCommandPalette}
            aria-label={translateUi("Buka Command Palette (Command K)")}
            title={translateUi("Command Palette (⌘K)")}
          >
            <CommandIcon size={11} />
            <span>{translateUi("K")}</span>
          </button>
        </div>

        <div className="ws-folder-chips" role="tablist" aria-label={translateUi("Filter folder percakapan")}>
          {FOLDER_OPTIONS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={activeFolder === f.id}
              className={`ws-folder-chip ${activeFolder === f.id ? "ws-folder-chip--active" : ""}`}
              onClick={() => setActiveFolder(f.id)}
            >
              {translateUi(f.label)}
            </button>
          ))}
        </div>
      </div>

      <nav className="ws-sidebar__scroll" aria-label={translateUi("Riwayat percakapan")}>
        {pinnedThreads.length > 0 && (
          <div>
            <div className="ws-nav-section__label">
              <span>{translateUi("Disematkan")}</span>
              <span>{pinnedThreads.length}</span>
            </div>
            <ul className="ws-thread-list">{pinnedThreads.map(renderThreadItem)}</ul>
          </div>
        )}

        <div>
          <div className="ws-nav-section__label">
            <span>{translateUi("Percakapan")}</span>
            <span>{recentThreads.length}</span>
          </div>
          {recentThreads.length === 0 && pinnedThreads.length === 0 ? (
            <p style={{ padding: "8px", fontSize: "12.5px", color: "var(--text-muted)" }}>
              {translateUi("Belum ada riwayat tersimpan. Mulai chat baru di sebelah kanan.")}</p>
          ) : (
            <ul className="ws-thread-list">{recentThreads.map(renderThreadItem)}</ul>
          )}
        </div>

        <div>
          <div className="ws-nav-section__label">
            <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
              <DatabaseIcon size={12} />
              {translateUi("Dokumen Lokal (RAG)")}</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "2px" }}>
              {onUploadFolderClick && (
                <button
                  type="button"
                  className="ws-btn-ghost-xs"
                  style={{ padding: "0 5px" }}
                  title={translateUi("Unggah 1 folder dokumen sekaligus ke RAG")}
                  onClick={onUploadFolderClick}
                >
                  {translateUi("+ Folder")}</button>
              )}
              <button
                type="button"
                className="ws-btn-ghost-xs"
                style={{ padding: "0 6px" }}
                onClick={onUploadDocClick}
              >
                {translateUi("+ Tambah")}</button>
            </span>
          </div>
          {documents.length === 0 ? (
            <p style={{ padding: "4px 8px", fontSize: "12px", color: "var(--text-muted)" }}>
              {translateUi("Unggah PDF, Word (.docx), Excel (.xlsx), PPTX, CSV, JSON, atau kode untuk RAG lokal 100% offline.")}</p>
          ) : (
            <ul className="ws-doc-list">
              {documents.map((doc) => (
                <li key={doc.id} className="ws-doc-item">
                  <div className="ws-doc-item__info">
                    <FileTextIcon size={14} />
                    <div style={{ minWidth: 0 }}>
                      <div className="ws-doc-item__name" title={doc.name}>
                        {doc.name}
                      </div>
                      <div className="ws-doc-item__sub">{doc.chunkCount} {translateUi(" potongan")}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="ws-icon-btn ws-icon-btn--danger"
                    aria-label={`Hapus dokumen ${doc.name}`}
                    onClick={() => onDeleteDocument(doc.id)}
                  >
                    <TrashIcon size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </nav>

      <div className="ws-sidebar__dev">
        <DeveloperCard compact />
      </div>

      <div className="ws-sidebar__footer">
        <button
          type="button"
          className="ws-footer-btn"
          onClick={onToggleTheme}
          aria-label={
            translateUi(
              resolvedTheme === "dark" ? "Beralih ke tema terang" : "Beralih ke tema gelap",
            )
          }
        >
          {resolvedTheme === "dark" ? <SunIcon size={14} /> : <MoonIcon size={14} />}
          <span>{translateUi(resolvedTheme === "dark" ? "Terang" : "Gelap")}</span>
        </button>
        <button type="button" className="ws-footer-btn" onClick={onOpenSettings}>
          <SlidersIcon size={14} />
          <span>{translateUi("Kontrol")}</span>
        </button>
        {isNativeAdmin && (
          <button
            type="button"
            className="ws-footer-btn"
            onClick={onManageSessions}
            title={translateUi("Kelola sesi percakapan pengguna")}
          >
            <DatabaseIcon size={14} />
            <span>{translateUi("Sesi")}</span>
          </button>
        )}
      </div>
    </aside>
  );
}
