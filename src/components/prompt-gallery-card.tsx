"use client";
import { translateUi } from "@/lib/localization";
import type { ChatMode } from "@/lib/types";
import type { PromptTemplate } from "@/lib/types";
import { useEffect, useState } from "react";

interface PromptGalleryCardProps {
  onUsePrompt: (prompt: string, mode: ChatMode, personaId?: string) => void;
}

/** Galeri prompt & starter roleplay siap pakai dengan pengisian mode + persona otomatis. */
export function PromptGalleryCard({ onUsePrompt }: PromptGalleryCardProps) {
  const [cat, setCat] = useState<"semua" | "roleplay" | "coding" | "bisnis" | "edukasi">("semua");
  const [items, setItems] = useState<PromptTemplate[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [shortcut, setShortcut] = useState("");
  const [category, setCategory] = useState("Roleplay");
  const [mode, setMode] = useState<ChatMode>("chat");
  const [template, setTemplate] = useState("");

  const loadItems = async () => {
    const res = await fetch("/api/prompts", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { prompts: PromptTemplate[] };
    setItems(data.prompts);
  };

  useEffect(() => {
    void loadItems();
  }, []);

  const resetForm = () => {
    setEditingId(null);
    setTitle("");
    setShortcut("");
    setCategory("Roleplay");
    setMode("chat");
    setTemplate("");
  };

  const startEdit = (item: PromptTemplate) => {
    setEditingId(item.id);
    setTitle(item.title);
    setShortcut(item.shortcut);
    setCategory(item.category);
    setMode(item.mode ?? "chat");
    setTemplate(item.template);
    setShowForm(true);
  };

  const saveItem = async () => {
    if (!title.trim() || !shortcut.trim() || !template.trim()) return;
    const payload = {
      title: title.trim(),
      shortcut: shortcut.trim(),
      category,
      mode,
      personaId: category.toLowerCase() === "roleplay" ? "roleplay" : undefined,
      template: template.trim(),
    };
    const res = await fetch(editingId ? `/api/prompts/${editingId}` : "/api/prompts", {
      method: editingId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      await loadItems();
      resetForm();
      setShowForm(false);
    }
  };

  const deleteItem = async (id: string) => {
    const res = await fetch(`/api/prompts/${id}`, { method: "DELETE" });
    if (res.ok) await loadItems();
  };

  const filteredItems = items.filter((p) => {
    if (cat === "semua") return true;
    return p.category.toLowerCase() === cat;
  });

  return (
    <div className="ws-panel-card">
      <p className="ws-panel-card__title">{translateUi("Galeri Prompt &amp; Starter Roleplay")}</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "5px", marginBottom: "8px" }}>
        {(
          [
            { id: "semua", label: "Semua" },
            { id: "roleplay", label: "Roleplay" },
            { id: "coding", label: "Coding" },
            { id: "bisnis", label: "Bisnis" },
            { id: "edukasi", label: "Edukasi" },
          ] as const
        ).map((c) => (
          <button
            key={c.id}
            type="button"
            className={`ws-btn-ghost-xs ${cat === c.id ? "ws-btn-autoread-on" : ""}`}
            onClick={() => setCat(c.id)}
          >
            {translateUi(c.label)}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "8px" }}>
        <button
          type="button"
          className="ws-btn-ghost-xs"
          onClick={() => {
            if (showForm) {
              resetForm();
              setShowForm(false);
            } else {
              resetForm();
              setShowForm(true);
            }
          }}
        >
          {translateUi(showForm ? "Tutup" : "Tambah Prompt")}
        </button>
      </div>
      {showForm && (
        <div style={{ display: "flex", flexDirection: "column", gap: "7px", padding: "10px", marginBottom: "8px", borderRadius: "var(--radius-sm)", background: "var(--bg-surface-2)", border: "1px solid var(--border-subtle)" }}>
          <input className="ws-input-sm" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={translateUi("Judul prompt")} />
          <input className="ws-input-sm" value={shortcut} onChange={(e) => setShortcut(e.target.value)} placeholder="/shortcut" />
          <div style={{ display: "flex", gap: "6px" }}>
            <select className="ws-select" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="Roleplay">Roleplay</option>
              <option value="Coding">Coding</option>
              <option value="Bisnis">Bisnis</option>
              <option value="Edukasi">Edukasi</option>
            </select>
            <select className="ws-select" value={mode} onChange={(e) => setMode(e.target.value as ChatMode)}>
              <option value="chat">Chat</option>
              <option value="agent">Agent</option>
              <option value="council">Tim Agen</option>
              <option value="genui">GenUI</option>
            </select>
          </div>
          {category.toLowerCase() === "roleplay" && (
            <div style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>
              {translateUi("Persona tetap:")} <code>Roleplay &amp; Simulasi Karakter</code>
            </div>
          )}
          <textarea className="ws-textarea-sm" value={template} onChange={(e) => setTemplate(e.target.value)} placeholder={translateUi("Isi prompt...")} />
          <button type="button" className="ws-btn-primary" disabled={!title.trim() || !shortcut.trim() || !template.trim()} onClick={() => void saveItem()}>
            {translateUi(editingId ? "Simpan Perubahan" : "Simpan Prompt")}
          </button>
        </div>
      )}
      <div className="ws-mcp-list">
        {filteredItems.map((item) => (
          <div key={item.id} className="ws-mcp-item">
            <div className="ws-mcp-item__head">
              <span className="ws-mcp-item__name">{translateUi(item.title)}</span>
              <div style={{ display: "flex", gap: "4px" }}>
                <button
                  type="button"
                  className="ws-btn ws-btn--sm ws-btn--primary"
                  onClick={() => onUsePrompt(
                    translateUi(item.template),
                    item.mode ?? "chat",
                    item.category.toLowerCase() === "roleplay" ? "roleplay" : item.personaId,
                  )}
                >
                  {translateUi("Pakai")}
                </button>
                <button type="button" className="ws-btn-ghost-xs" onClick={() => startEdit(item)}>
                  {translateUi("Edit")}
                </button>
                <button type="button" className="ws-btn-ghost-xs" onClick={() => void deleteItem(item.id)}>
                  {translateUi("Hapus")}
                </button>
              </div>
            </div>
            <div className="ws-mcp-item__url">{translateUi(item.template)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
