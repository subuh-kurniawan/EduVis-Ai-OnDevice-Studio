import crypto from "node:crypto";
import type { NextRequest } from "next/server";

export const BROWSER_SESSION_COOKIE = "eduvis_browser_session";
export const NATIVE_ADMIN_COOKIE = "eduvis_native_admin";
export const ACTIVE_SESSION_RESPONSE_HEADER = "x-eduvis-active-session";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "::ffff:127.0.0.1"]);
const UUID_RE = /^[a-f0-9-]{36}$/i;

function extractHostname(rawHost: string): string {
  const trimmed = rawHost.trim().toLowerCase();
  if (!trimmed) return "";
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    return end > 1 ? trimmed.slice(1, end) : "";
  }
  const colonIdx = trimmed.indexOf(":");
  return colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx);
}

export function isLoopbackRequest(req: NextRequest | Request): boolean {
  if (req.headers.get("x-eduvis-lan-proxy") || req.headers.get("x-litert-lan-proxy")) {
    return false;
  }

  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const firstIp = forwardedFor.split(",")[0]?.trim().toLowerCase() ?? "";
    if (!LOOPBACK_HOSTS.has(firstIp)) {
      return false;
    }
  }

  const rawHost = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
  const hostname = extractHostname(rawHost);
  if (!LOOPBACK_HOSTS.has(hostname)) {
    return false;
  }

  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).hostname.toLowerCase();
      if (!LOOPBACK_HOSTS.has(originHost)) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

export function isNativeAdmin(req: NextRequest): boolean {
  return (
    isLoopbackRequest(req) &&
    (req.cookies.get(NATIVE_ADMIN_COOKIE)?.value === "1" ||
      req.cookies.get("litert_native_admin")?.value === "1")
  );
}

export function getClientIp(req: NextRequest | Request): string {
  const forwardedFor = req.headers.get("x-forwarded-for");
  const firstForwarded = forwardedFor?.split(",")[0]?.trim() ?? "";
  const rawIp = firstForwarded || req.headers.get("x-real-ip")?.trim() || "";
  if (rawIp) {
    return rawIp.replace(/^::ffff:/i, "");
  }
  return isLoopbackRequest(req) ? "127.0.0.1" : "";
}

export function detectSessionLabel(req: NextRequest, nativeAdmin: boolean): string {
  if (nativeAdmin) return "Aplikasi Natif";
  const userAgent = req.headers.get("user-agent") ?? "";
  const browser = /(Edg|EdgA|EdgiOS)\//i.test(userAgent)
    ? "Microsoft Edge"
    : /(Firefox|FxiOS)\//i.test(userAgent)
      ? "Firefox"
      : /(Chrome|CriOS)\//i.test(userAgent)
        ? "Google Chrome"
        : /Safari\//i.test(userAgent)
          ? "Safari"
          : "Browser";
  const platform = /iPhone|iPad|iPod/i.test(userAgent)
    ? "iOS"
    : /Android/i.test(userAgent)
      ? "Android"
      : /Mac OS|Macintosh/i.test(userAgent)
        ? "macOS"
        : /Windows/i.test(userAgent)
          ? "Windows"
          : /Linux/i.test(userAgent)
            ? "Linux"
            : "";
  return platform ? `${browser} · ${platform}` : browser;
}

export function getBrowserSession(req: NextRequest): { id: string; isNew: boolean } {
  const existingCookie =
    req.cookies.get(BROWSER_SESSION_COOKIE)?.value ??
    req.cookies.get("litert_browser_session")?.value;
  if (existingCookie && UUID_RE.test(existingCookie)) {
    return { id: existingCookie.toLowerCase(), isNew: false };
  }
  const headerSession =
    req.headers.get("x-eduvis-browser-session") ??
    req.headers.get("x-litert-browser-session");
  if (headerSession && UUID_RE.test(headerSession)) {
    return { id: headerSession.toLowerCase(), isNew: false };
  }
  return { id: crypto.randomUUID(), isNew: true };
}

export function setBrowserSessionCookie(response: Response, id: string): Response {
  response.headers.append(
    "Set-Cookie",
    `${BROWSER_SESSION_COOKIE}=${encodeURIComponent(id)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`,
  );
  response.headers.set(ACTIVE_SESSION_RESPONSE_HEADER, id);
  return response;
}
