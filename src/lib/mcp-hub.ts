/**
 * 100% Local MCP (Model Context Protocol) JSON-RPC 2.0 HTTP Client.
 * Restricts connections strictly to localhost / private LAN hosts.
 */

export interface McpToolSummary {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpServerRecord {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  tools: McpToolSummary[];
  createdAt: number;
  updatedAt: number;
}

/**
 * Memvalidasi bahwa URL server MCP hanya mengarah ke host lokal atau LAN privat
 * untuk mencegah SSRF serta menjaga arsitektur tetap 100% offline.
 */
export function isAllowedLocalMcpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || host.endsWith(".local")) {
      return true;
    }
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Mengirim permintaan JSON-RPC 2.0 ke server MCP lokal dengan proteksi redirect
 * agar tidak bisa dibelokkan ke domain eksternal.
 */
async function rpcRequest<T>(url: string, method: string, params: Record<string, unknown> = {}): Promise<T> {
  if (!isAllowedLocalMcpUrl(url)) {
    throw new Error("URL MCP harus berada di localhost atau jaringan LAN lokal (100% offline).");
  }
  const res = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params,
    }),
    signal: AbortSignal.timeout(12_000),
  });

  if (!res.ok) {
    throw new Error(`MCP server mengembalikan HTTP ${res.status}.`);
  }

  const data = (await res.json()) as {
    result?: T;
    error?: { message?: string; code?: number };
  };
  if (data.error) {
    throw new Error(data.error.message || `MCP error (${data.error.code ?? -1})`);
  }
  if (data.result === undefined) {
    throw new Error("Respons JSON-RPC MCP tidak memiliki field result.");
  }
  return data.result;
}

/** Memindai daftar tool yang tersedia dari server MCP lokal (`tools/list`). */
export async function discoverMcpTools(url: string): Promise<McpToolSummary[]> {
  const result = await rpcRequest<{ tools?: McpToolSummary[] }>(url, "tools/list", {});
  const list = Array.isArray(result?.tools) ? result.tools : [];
  return list
    .filter((t): t is McpToolSummary => Boolean(t && typeof t.name === "string"))
    .slice(0, 60)
    .map((t) => ({
      name: t.name,
      description: typeof t.description === "string" ? t.description : undefined,
      inputSchema: t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : undefined,
    }));
}

/** Mengeksekusi satu tool pada server MCP lokal (`tools/call`). */
export async function callMcpTool(
  url: string,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  return rpcRequest<unknown>(url, "tools/call", { name, arguments: args });
}
