export const BROWSER_SESSION_STORAGE_KEY = "eduvis_browser_session_id";
export const BROWSER_SESSION_HEADER = "x-eduvis-browser-session";
export const ACTIVE_SESSION_RESPONSE_HEADER = "x-eduvis-active-session";
const LEGACY_BROWSER_SESSION_STORAGE_KEY = "litert_browser_session_id";
const LEGACY_ACTIVE_SESSION_RESPONSE_HEADER = "x-litert-active-session";

export function createBrowserUUID(): string {
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getOrCreateBrowserSessionId(): string | null {
  try {
    const existing =
      window.localStorage.getItem(BROWSER_SESSION_STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_BROWSER_SESSION_STORAGE_KEY);
    if (existing && /^[a-f0-9-]{36}$/i.test(existing)) {
      window.localStorage.setItem(BROWSER_SESSION_STORAGE_KEY, existing);
      return existing.toLowerCase();
    }
    const id = createBrowserUUID();
    window.localStorage.setItem(BROWSER_SESSION_STORAGE_KEY, id);
    return id;
  } catch {
    return null;
  }
}

export function installBrowserSessionFetch(): void {
  const globalWindow = window as typeof window & { __eduvisSessionFetchInstalled?: boolean };
  if (globalWindow.__eduvisSessionFetchInstalled) return;
  globalWindow.__eduvisSessionFetchInstalled = true;
  let activeSessionId = getOrCreateBrowserSessionId();
  const nativeFetch = window.fetch.bind(window);

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const inputUrl = input instanceof Request ? input.url : input.toString();
    let url: URL;
    try {
      url = new URL(inputUrl, window.location.href);
    } catch {
      return nativeFetch(input, init);
    }
    if (url.origin !== window.location.origin) {
      return nativeFetch(input, init);
    }

    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    if (activeSessionId && !headers.has(BROWSER_SESSION_HEADER)) {
      headers.set(BROWSER_SESSION_HEADER, activeSessionId);
    }
    return nativeFetch(input, { ...init, headers }).then((response) => {
      const serverSessionId =
        response.headers.get(ACTIVE_SESSION_RESPONSE_HEADER) ??
        response.headers.get(LEGACY_ACTIVE_SESSION_RESPONSE_HEADER);
      if (
        serverSessionId &&
        /^[a-f0-9-]{36}$/i.test(serverSessionId) &&
        serverSessionId.toLowerCase() !== activeSessionId
      ) {
        activeSessionId = serverSessionId.toLowerCase();
        try {
          window.localStorage.setItem(BROWSER_SESSION_STORAGE_KEY, activeSessionId);
        } catch {
          // ignore storage failures
        }
      }
      return response;
    });
  };
}
