"use client";

import { useCallback, useEffect, useState } from "react";
import type { ChromeModelStatus, ChromeOnDeviceModel } from "@/lib/types";

interface ChromeModelPreset {
  id: string;
  name: string;
  displayName: string;
  capabilities: string[];
  minChromeVersion: number;
  enabledFlags: string[];
  apiKey: "LanguageModel" | "Summarizer" | "Writer" | "Rewriter" | "Proofreader" | "LanguageDetector";
}

const CHROME_MODEL_PRESETS: ChromeModelPreset[] = [
  {
    id: "chrome-gemini-nano-prompt",
    name: "gemini-nano",
    displayName: "Gemini Nano (Prompt API)",
    capabilities: ["text", "multimodal", "streaming"],
    minChromeVersion: 138,
    enabledFlags: [
      "chrome://flags/#optimization-guide-on-device-model",
      "chrome://flags/#prompt-api-for-gemini-nano",
    ],
    apiKey: "LanguageModel",
  },
  {
    id: "chrome-gemini-nano-summarizer",
    name: "gemini-nano-summarizer",
    displayName: "Gemini Nano (Summarizer API)",
    capabilities: ["summarize", "text"],
    minChromeVersion: 138,
    enabledFlags: ["chrome://flags/#summarization-api-for-gemini-nano"],
    apiKey: "Summarizer",
  },
  {
    id: "chrome-gemini-nano-writer",
    name: "gemini-nano-writer",
    displayName: "Gemini Nano (Writer API)",
    capabilities: ["write", "text"],
    minChromeVersion: 138,
    enabledFlags: ["chrome://flags/#writer-api-for-gemini-nano"],
    apiKey: "Writer",
  },
  {
    id: "chrome-gemini-nano-rewriter",
    name: "gemini-nano-rewriter",
    displayName: "Gemini Nano (Rewriter API)",
    capabilities: ["rewrite", "text"],
    minChromeVersion: 138,
    enabledFlags: ["chrome://flags/#rewriter-api-for-gemini-nano"],
    apiKey: "Rewriter",
  },
  {
    id: "chrome-gemini-nano-proofreader",
    name: "gemini-nano-proofreader",
    displayName: "Gemini Nano (Proofreader API)",
    capabilities: ["proofread", "text"],
    minChromeVersion: 138,
    enabledFlags: ["chrome://flags/#proofreader-api-for-gemini-nano"],
    apiKey: "Proofreader",
  },
  {
    id: "chrome-language-detector",
    name: "language-detector",
    displayName: "Chrome Language Detector",
    capabilities: ["language-detection"],
    minChromeVersion: 138,
    enabledFlags: ["chrome://flags/#language-detection-api"],
    apiKey: "LanguageDetector",
  },
];

interface ChromeAPIHandle {
  availability?: (opts?: Record<string, unknown>) => Promise<string>;
  capabilities?: () => Promise<{ available?: string }>;
  create?: (opts?: Record<string, unknown>) => Promise<{ destroy?: () => void }>;
}

function resolveBrowserAPI(apiKey: ChromeModelPreset["apiKey"]): ChromeAPIHandle | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown> & {
    ai?: Record<string, ChromeAPIHandle | undefined>;
  };
  const direct = w[apiKey] as ChromeAPIHandle | undefined;
  if (direct) return direct;
  const legacyKey = apiKey === "LanguageModel" ? "languageModel" : apiKey.charAt(0).toLowerCase() + apiKey.slice(1);
  return w.ai?.[legacyKey] ?? null;
}

function mapAvailabilityToStatus(availability: string): ChromeModelStatus {
  const norm = availability.toLowerCase();
  if (norm === "available" || norm === "readily" || norm === "ready") return "ready";
  if (norm === "downloading" || norm === "after-download") return "downloading";
  if (norm === "downloadable") return "not-installed";
  return "error";
}

function statusBadgeClass(status: ChromeModelStatus): string {
  switch (status) {
    case "ready":
      return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
    case "downloading":
    case "updating":
      return "bg-sky-500/15 text-sky-400 border-sky-500/30";
    case "error":
      return "bg-rose-500/15 text-rose-400 border-rose-500/30";
    default:
      return "bg-zinc-500/15 text-zinc-400 border-zinc-500/30";
  }
}

/**
 * Chrome Built-in AI Model Manager UI for probing, downloading, and managing
 * on-device Gemini Nano & task models via Chrome's Built-in AI APIs and `/api/chrome-models`.
 */
export function ChromeModelManager() {
  const [models, setModels] = useState<ChromeOnDeviceModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const syncWithBrowserAndServer = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/chrome-models");
      const data = (await res.json()) as { ok: boolean; models?: ChromeOnDeviceModel[]; error?: string };
      const storedMap = new Map<string, ChromeOnDeviceModel>();
      for (const m of data.models ?? []) {
        storedMap.set(m.id, m);
      }

      const merged: ChromeOnDeviceModel[] = [];
      for (const preset of CHROME_MODEL_PRESETS) {
        const api = resolveBrowserAPI(preset.apiKey);
        let status: ChromeModelStatus = storedMap.get(preset.id)?.status ?? "not-installed";
        let errorMessage: string | undefined;

        if (api) {
          try {
            const avail =
              typeof api.availability === "function"
                ? await api.availability()
                : typeof api.capabilities === "function"
                  ? String((await api.capabilities())?.available ?? "unavailable")
                  : "unavailable";
            status = mapAvailabilityToStatus(avail);
            if (status === "error") {
              errorMessage = `API status: ${avail}`;
            }
          } catch (err) {
            status = "error";
            errorMessage = err instanceof Error ? err.message : "Gagal memeriksa ketersediaan API.";
          }
        } else {
          status = "error";
          errorMessage = "API Chrome Built-in AI belum aktif di browser ini.";
        }

        const existing = storedMap.get(preset.id);
        merged.push({
          id: preset.id,
          name: preset.name,
          displayName: preset.displayName,
          version: existing?.version,
          sizeBytes: existing?.sizeBytes,
          status,
          progress: status === "ready" ? 100 : (existing?.progress ?? 0),
          capabilities: preset.capabilities,
          minChromeVersion: preset.minChromeVersion,
          enabledFlags: preset.enabledFlags,
          lastCheckedAt: Date.now(),
          errorMessage,
          autoDownload: existing?.autoDownload ?? false,
        });
      }

      setModels(merged);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat daftar model Chrome.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void syncWithBrowserAndServer();
  }, [syncWithBrowserAndServer]);

  const persistModel = async (model: ChromeOnDeviceModel) => {
    await fetch("/api/chrome-models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(model),
    });
  };

  const handleDownloadOrInit = async (model: ChromeOnDeviceModel) => {
    const preset = CHROME_MODEL_PRESETS.find((p) => p.id === model.id);
    if (!preset) return;
    const api = resolveBrowserAPI(preset.apiKey);
    if (!api || typeof api.create !== "function") {
      setError(`API ${preset.apiKey} tidak tersedia. Aktifkan flag Chrome terlebih dahulu.`);
      return;
    }

    setBusyId(model.id);
    setError(null);

    try {
      const downloadingState: ChromeOnDeviceModel = {
        ...model,
        status: "downloading",
        progress: 0,
        lastCheckedAt: Date.now(),
        errorMessage: undefined,
      };
      setModels((prev) => prev.map((m) => (m.id === model.id ? downloadingState : m)));
      await persistModel(downloadingState);

      const session = await api.create({
        monitor(m: { addEventListener?: (ev: string, cb: (e: { loaded?: number; total?: number }) => void) => void }) {
          m?.addEventListener?.("downloadprogress", (e) => {
            const pct = e.total && e.total > 0 ? Math.round(((e.loaded ?? 0) / e.total) * 100) : Math.round((e.loaded ?? 0) * 100);
            setModels((prev) =>
              prev.map((item) =>
                item.id === model.id ? { ...item, status: "downloading", progress: Math.min(100, Math.max(0, pct)) } : item,
              ),
            );
          });
        },
      });
      session?.destroy?.();

      const readyState: ChromeOnDeviceModel = {
        ...model,
        status: "ready",
        progress: 100,
        lastCheckedAt: Date.now(),
        errorMessage: undefined,
      };
      setModels((prev) => prev.map((m) => (m.id === model.id ? readyState : m)));
      await persistModel(readyState);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Gagal mengunduh/menginisialisasi model.";
      const failedState: ChromeOnDeviceModel = {
        ...model,
        status: "error",
        lastCheckedAt: Date.now(),
        errorMessage: errMsg,
      };
      setModels((prev) => prev.map((m) => (m.id === model.id ? failedState : m)));
      await persistModel(failedState);
      setError(errMsg);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleAutoDownload = async (model: ChromeOnDeviceModel) => {
    const updated: ChromeOnDeviceModel = {
      ...model,
      autoDownload: !model.autoDownload,
      lastCheckedAt: Date.now(),
    };
    setModels((prev) => prev.map((m) => (m.id === model.id ? updated : m)));
    await persistModel(updated);
  };

  const handleDeleteRecord = async (id: string) => {
    setBusyId(id);
    try {
      await fetch(`/api/chrome-models?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      await syncWithBrowserAndServer();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4 rounded-2xl border border-white/10 bg-zinc-950/60 p-4 text-sm text-zinc-200">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-white">Chrome Built-in AI Model Manager</h3>
          <p className="text-xs text-zinc-400">
            Kelola model on-device Gemini Nano &amp; Task APIs langsung di browser Chrome.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void syncWithBrowserAndServer()}
          disabled={loading}
          className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-white/10 disabled:opacity-50"
        >
          {loading ? "Memeriksa..." : "Refresh Status"}
        </button>
      </div>

      {error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      ) : null}

      <div className="grid gap-3">
        {models.map((model) => (
          <div
            key={model.id}
            className="flex flex-col gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-medium text-white">{model.displayName}</span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusBadgeClass(model.status)}`}
                >
                  {model.status}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-zinc-400">
                  <input
                    type="checkbox"
                    checked={Boolean(model.autoDownload)}
                    onChange={() => void handleToggleAutoDownload(model)}
                    className="rounded border-white/20 bg-zinc-900"
                  />
                  Auto
                </label>

                <button
                  type="button"
                  disabled={busyId === model.id}
                  onClick={() => void handleDownloadOrInit(model)}
                  className="rounded-lg bg-sky-500/20 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/30 disabled:opacity-50"
                >
                  {busyId === model.id
                    ? "Memproses..."
                    : model.status === "ready"
                      ? "Verifikasi"
                      : "Unduh / Aktifkan"}
                </button>

                <button
                  type="button"
                  disabled={busyId === model.id}
                  onClick={() => void handleDeleteRecord(model.id)}
                  className="rounded-lg bg-white/5 px-2 py-1 text-xs text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300 disabled:opacity-50"
                >
                  Reset
                </button>
              </div>
            </div>

            {model.status === "downloading" ? (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-sky-400 transition-all"
                  style={{ width: `${model.progress ?? 0}%` }}
                />
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
              {model.capabilities.map((cap) => (
                <span key={cap} className="rounded bg-white/5 px-1.5 py-0.5 text-zinc-300">
                  {cap}
                </span>
              ))}
              {model.minChromeVersion ? <span>• Min Chrome {model.minChromeVersion}</span> : null}
            </div>

            {model.errorMessage ? (
              <div className="text-[11px] text-amber-300/90">
                {model.errorMessage}
                {model.enabledFlags && model.enabledFlags.length > 0 ? (
                  <span className="ml-1 text-zinc-400">
                    (Flags: {model.enabledFlags.join(", ")})
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
