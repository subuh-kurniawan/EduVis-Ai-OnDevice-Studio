import { isLoopbackRequest } from "@/lib/browser-session";
import { createMcpServer, listMcpServers, updateMcpServer } from "@/lib/db";
import { callMcpTool, discoverMcpTools, isAllowedLocalMcpUrl } from "@/lib/mcp-hub";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

/** Mengembalikan daftar server MCP lokal yang terdaftar (dibatasi khusus host localhost). */
export async function GET(req: NextRequest) {
  if (!isLoopbackRequest(req)) {
    return Response.json({ servers: [] });
  }
  const servers = listMcpServers();
  return Response.json({ servers });
}

/**
 * Mengelola pendaftaran, pemindaian tool (`discover`), dan eksekusi (`call`) server MCP lokal.
 * Dibatasi hanya dari loopback host agar klien LAN tidak dapat mendaftarkan endpoint arbitrer.
 */
export async function POST(req: NextRequest) {
  if (!isLoopbackRequest(req)) {
    return Response.json(
      { error: { message: "Pengelolaan server MCP lokal hanya tersedia dari komputer host (localhost)." } },
      { status: 403 },
    );
  }
  let body: {
    action?: "register" | "discover" | "call";
    id?: string;
    name?: string;
    url?: string;
    toolName?: string;
    args?: Record<string, unknown>;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  const action = body.action ?? "register";

  if (action === "discover") {
    const server = body.id ? listMcpServers().find((s) => s.id === body.id) : null;
    const targetUrl = server?.url ?? body.url?.trim() ?? "";
    if (!targetUrl || !isAllowedLocalMcpUrl(targetUrl)) {
      return Response.json(
        { error: { message: "URL server MCP lokal tidak valid (hanya localhost / LAN)." } },
        { status: 400 },
      );
    }
    try {
      const tools = await discoverMcpTools(targetUrl);
      if (server) {
        updateMcpServer(server.id, { tools });
      }
      return Response.json({ ok: true, tools });
    } catch (err) {
      return Response.json(
        { error: { message: err instanceof Error ? err.message : "Gagal menghubungi server MCP lokal." } },
        { status: 502 },
      );
    }
  }

  if (action === "call") {
    const servers = listMcpServers().filter((s) => s.enabled);
    const server = body.id
      ? servers.find((s) => s.id === body.id)
      : servers.find((s) => s.tools.some((t) => t.name === body.toolName));
    if (!server || !body.toolName) {
      return Response.json(
        { error: { message: "Server MCP atau nama tool tidak ditemukan." } },
        { status: 404 },
      );
    }
    try {
      const result = await callMcpTool(server.url, body.toolName, body.args ?? {});
      return Response.json({ ok: true, serverName: server.name, result });
    } catch (err) {
      return Response.json(
        { error: { message: err instanceof Error ? err.message : "Gagal memanggil tool MCP." } },
        { status: 502 },
      );
    }
  }

  const name = (body.name ?? "").trim();
  const url = (body.url ?? "").trim();
  if (!name || !url) {
    return Response.json({ error: { message: "Nama dan URL server MCP lokal wajib diisi." } }, { status: 400 });
  }
  if (!isAllowedLocalMcpUrl(url)) {
    return Response.json(
      { error: { message: "Demi privasi 100% lokal, URL MCP harus localhost atau IP LAN." } },
      { status: 400 },
    );
  }

  let tools = [] as Awaited<ReturnType<typeof discoverMcpTools>>;
  let probeNote: string | null = null;
  try {
    tools = await discoverMcpTools(url);
  } catch (err) {
    probeNote = err instanceof Error ? err.message : "Server belum aktif saat didaftarkan.";
  }

  const server = createMcpServer({ name: name.slice(0, 64), url, tools });
  return Response.json({ server, probeNote }, { status: 201 });
}
