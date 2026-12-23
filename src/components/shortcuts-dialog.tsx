"use client";
import { translateUi } from "@/lib/localization";

import { useDialogBackdropDismiss } from "@/lib/dialog-dismiss";
import { useEffect, useId, useRef } from "react";
import { CloseIcon, SparklesIcon } from "./icons";

interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ keys: string[]; label: string }>;
}> = [
  {
    title: "Navigasi & Workspace",
    items: [
      { keys: ["⌘", "K"], label: "Buka Command Palette (cari chat, persona, mode)" },
      { keys: ["⌘", "B"], label: "Tampilkan / sembunyikan sidebar kiri" },
      { keys: ["⌘", "/"], label: "Tampilkan daftar pintasan keyboard ini" },
      { keys: ["Esc"], label: "Tutup dialog aktif atau batalkan edit" },
    ],
  },
  {
    title: "Composer & Slash Macros",
    items: [
      { keys: ["Enter"], label: "Kirim pesan" },
      { keys: ["⇧", "Enter"], label: "Baris baru di kotak pesan" },
      { keys: ["/"], label: "Buka menu Slash Command & Pustaka Prompt" },
      { keys: ["⌘", "V"], label: "Tempel gambar screenshot langsung ke Vision" },
    ],
  },
  {
    title: "Aplikasi Natif macOS",
    items: [
      { keys: ["⌘", "⇧", "K"], label: "Buka Quick Ask Liquid Glass Floating HUD" },
      { keys: ["⌘", "⇧", "S"], label: "Tangkap area layar natif langsung ke Gemma 4 Vision" },
      { keys: ["⌘", "R"], label: "Muat ulang tampilan aplikasi" },
    ],
  },
];

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdropDismiss = useDialogBackdropDismiss(ref, onClose);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="ws-dialog ws-dialog--sm"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={backdropDismiss.onPointerDown}
      onPointerUp={backdropDismiss.onPointerUp}
    >
      <div className="ws-dialog__head">
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <SparklesIcon size={15} />
          <h2 id={titleId} style={{ fontSize: "14px", fontWeight: 650 }}>
            {translateUi("Pintasan Keyboard EduVis Chrome On-Device AI Studio")}</h2>
        </div>
        <button
          type="button"
          className="ws-icon-btn"
          aria-label={translateUi("Tutup pintasan")}
          onClick={onClose}
        >
          <CloseIcon size={16} />
        </button>
      </div>

      <div style={{ overflowY: "auto", padding: "14px 16px", gap: "16px", display: "flex", flexDirection: "column" }}>
        {SHORTCUT_GROUPS.map((group) => (
          <div key={group.title} style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <span className="ws-section-label">{translateUi(group.title)}</span>
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {group.items.map((item) => (
                <div
                  key={item.label}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "12px",
                    fontSize: "13px",
                  }}
                >
                  <span style={{ color: "var(--text-primary)" }}>{translateUi(item.label)}</span>
                  <span style={{ display: "inline-flex", gap: "4px", flexShrink: 0 }}>
                    {item.keys.map((k) => (
                      <kbd key={k} className="ws-kbd">
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </dialog>
  );
}
