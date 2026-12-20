import { isLoopbackRequest } from "@/lib/browser-session";
import { deleteMcpServer, updateMcpServer } from "@/lib/db";
import { isAllowedLocalMcpUrl } from "@/lib/mcp-hub";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (!isLoopbackRequest(req)) {
    return Response.json(
      { error: { message: "Pengelolaan server MCP lokal hanya tersedia dari komputer host (localhost)." } },
      { status: 403 },
    );
  }
  const { id } = await context.params;
  let body: { enabled?: boolean; name?: string; url?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }
  if (typeof body?.url === "string" && !isAllowedLocalMcpUrl(body.url.trim())) {
    return Response.json(
      { error: { message: "Demi privasi 100% lokal, URL MCP harus localhost atau IP LAN." } },
      { status: 400 },
    );
  }
  const updated = updateMcpServer(id, body);
  if (!updated) {
    return Response.json({ error: { message: "Server MCP tidak ditemukan." } }, { status: 404 });
  }
  return Response.json({ server: updated });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (!isLoopbackRequest(req)) {
    return Response.json(
      { error: { message: "Pengelolaan server MCP lokal hanya tersedia dari komputer host (localhost)." } },
      { status: 403 },
    );
  }
  const { id } = await context.params;
  const ok = deleteMcpServer(id);
  if (!ok) {
    return Response.json({ error: { message: "Server MCP tidak ditemukan." } }, { status: 404 });
  }
  return Response.json({ ok: true });
}
