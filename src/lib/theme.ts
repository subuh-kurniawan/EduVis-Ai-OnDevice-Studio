"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "color-scheme";
const THEME_EVENT = "litert-theme-change";

function applyMetaColorScheme(pref: ThemePreference) {
  if (typeof document === "undefined") return;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "color-scheme";
    document.head.appendChild(meta);
  }
  meta.content = pref === "system" ? "light dark" : pref;
}

function syncNativeWindowTheme(preference: ThemePreference, resolved: ResolvedTheme) {
  if (typeof window === "undefined") return;
  try {
    const bridge = (
      window as unknown as {
        webkit?: {
          messageHandlers?: {
            litertNative?: { postMessage?: (payload: Record<string, unknown>) => void };
          };
        };
      }
    ).webkit?.messageHandlers?.litertNative;
    bridge?.postMessage?.({ action: "themeChanged", preference, resolved });
  } catch {
    // ignore outside native WKWebView
  }
}

function subscribeSystemTheme(callback: () => void) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function getSystemThemeSnapshot(): ResolvedTheme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function getSystemThemeServerSnapshot(): ResolvedTheme {
  return "dark";
}

function subscribePreference(callback: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === STORAGE_KEY) callback();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(THEME_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(THEME_EVENT, callback);
  };
}

function getPreferenceSnapshot(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // ignore
  }
  return "system";
}

function getPreferenceServerSnapshot(): ThemePreference {
  return "system";
}

export function useWorkspaceTheme() {
  const systemTheme = useSyncExternalStore(
    subscribeSystemTheme,
    getSystemThemeSnapshot,
    getSystemThemeServerSnapshot,
  );
  const preference = useSyncExternalStore(
    subscribePreference,
    getPreferenceSnapshot,
    getPreferenceServerSnapshot,
  );

  const resolved: ResolvedTheme = preference === "system" ? systemTheme : preference;

  useEffect(() => {
    applyMetaColorScheme(preference);
    syncNativeWindowTheme(preference, resolved);
  }, [preference, resolved]);

  const setPreference = useCallback((next: ThemePreference) => {
    applyMetaColorScheme(next);
    try {
      if (next === "system") {
        window.localStorage.removeItem(STORAGE_KEY);
      } else {
        window.localStorage.setItem(STORAGE_KEY, next);
      }
    } catch {
      // Theme still applied even if storage is blocked
    }
    window.dispatchEvent(new Event(THEME_EVENT));
  }, []);

  const toggleQuickTheme = useCallback(() => {
    const target: ResolvedTheme = resolved === "dark" ? "light" : "dark";
    if (target === systemTheme) {
      setPreference("system");
    } else {
      setPreference(target);
    }
  }, [resolved, systemTheme, setPreference]);

  return {
    preference,
    resolved,
    systemTheme,
    setPreference,
    toggleQuickTheme,
  };
}
