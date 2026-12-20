const STORAGE_PREFIX = "litert_openui_state_v1:";
const INDEX_KEY = "litert_openui_state_index_v1";
const MAX_STORED_MESSAGES = 120;

const pendingWrites = new Map<string, ReturnType<typeof setTimeout>>();

export function loadOpenUIState(messageId: string): Record<string, unknown> | undefined {
  if (typeof window === "undefined" || !messageId) return undefined;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${messageId}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore storage errors
  }
  return undefined;
}

export function clearOpenUIState(messageId: string): void {
  if (typeof window === "undefined" || !messageId) return;
  const timer = pendingWrites.get(messageId);
  if (timer) {
    clearTimeout(timer);
    pendingWrites.delete(messageId);
  }
  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${messageId}`);
    window.dispatchEvent(
      new CustomEvent("litert:openui-state", { detail: { messageId, state: undefined } }),
    );
  } catch {
    // ignore storage errors
  }
}

export function saveOpenUIState(messageId: string, state: Record<string, unknown>): void {
  if (typeof window === "undefined" || !messageId) return;
  const prevTimer = pendingWrites.get(messageId);
  if (prevTimer) clearTimeout(prevTimer);

  const timer = setTimeout(() => {
    pendingWrites.delete(messageId);
    try {
      const serialized = JSON.stringify(state);
      if (serialized.length > 64_000) return;
      window.localStorage.setItem(`${STORAGE_PREFIX}${messageId}`, serialized);

      const rawIndex = window.localStorage.getItem(INDEX_KEY);
      let keys: string[] = [];
      if (rawIndex) {
        try {
          const parsed = JSON.parse(rawIndex);
          if (Array.isArray(parsed)) keys = parsed.filter((k): k is string => typeof k === "string");
        } catch {
          keys = [];
        }
      }
      const nextKeys = [messageId, ...keys.filter((k) => k !== messageId)];
      while (nextKeys.length > MAX_STORED_MESSAGES) {
        const evicted = nextKeys.pop();
        if (evicted) window.localStorage.removeItem(`${STORAGE_PREFIX}${evicted}`);
      }
      window.localStorage.setItem(INDEX_KEY, JSON.stringify(nextKeys));
      window.dispatchEvent(
        new CustomEvent("litert:openui-state", { detail: { messageId, state } }),
      );
    } catch {
      // ignore quota errors
    }
  }, 220);

  pendingWrites.set(messageId, timer);
}
