import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { createDocument, getThreadDetail, listDocuments } from "@/lib/db";
import { extractBasicPdfText } from "@/lib/rag";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

const MAX_DOC_BYTES = 5 * 1024 * 1024; // 5 MB

export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const nativeAdmin = isNativeAdmin(req);
  const rawThreadId = req.nextUrl.searchParams.get("threadId");
  const inspectedThread = rawThreadId
    ? getThreadDetail(rawThreadId, nativeAdmin ? undefined : session.id)
    : null;
  const scopedThreadId = inspectedThread ? rawThreadId : null;
  const targetOwnerId = inspectedThread?.ownerId || session.id;
  const documents = listDocuments(scopedThreadId, targetOwnerId);
  return setBrowserSessionCookie(Response.json({ documents }), session.id);
}

export async function POST(req: NextRequest) {
  const session = getBrowserSession(req);
  const nativeAdmin = isNativeAdmin(req);
  const contentType = req.headers.get("content-type") ?? "";

  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return Response.json({ error: { message: "Multipart form-data tidak valid." } }, { status: 400 });
    }
    const file = formData.get("file");
    const threadIdRaw = formData.get("threadId");
    const rawThreadId = typeof threadIdRaw === "string" && threadIdRaw.trim() ? threadIdRaw.trim() : null;
    const targetThread = rawThreadId
      ? getThreadDetail(rawThreadId, nativeAdmin ? undefined : session.id)
      : null;
    if (rawThreadId && !targetThread) {
      return Response.json({ error: { message: "Percakapan tidak ditemukan." } }, { status: 404 });
    }

    if (!(file instanceof File)) {
      return Response.json({ error: { message: "File tidak ditemukan." } }, { status: 400 });
    }
    if (file.size > MAX_DOC_BYTES) {
      return Response.json(
        { error: { message: "Ukuran file melebihi batas lokal 5 MB." } },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const mimeType = file.type || "text/plain";
    let textContent = "";

    if (mimeType === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      textContent = extractBasicPdfText(buffer);
      if (!textContent) {
        return Response.json(
          {
            error: {
              message:
                "PDF ini menggunakan stream terkompresi/gambar yang belum bisa diekstrak langsung. Konversi ke TXT/MD/CSV atau unggah sebagai tangkapan layar gambar.",
            },
          },
          { status: 422 },
        );
      }
    } else {
      textContent = buffer.toString("utf-8").replace(/\u0000/g, "").trim();
    }

    if (!textContent) {
      return Response.json(
        { error: { message: "File tidak berisi teks yang dapat diindeks." } },
        { status: 400 },
      );
    }

    const document = createDocument({
      ownerId: targetThread?.ownerId || session.id,
      threadId: rawThreadId,
      name: file.name,
      mimeType,
      size: file.size,
      content: textContent.slice(0, 400_000),
    });

    return setBrowserSessionCookie(
      Response.json(
        { document, textContent: textContent.slice(0, 12_000) },
        { status: 201 },
      ),
      session.id,
    );
  }

  let body: { name?: string; content?: string; mimeType?: string; threadId?: string | null };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }

  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const content = typeof body?.content === "string" ? body.content.trim() : "";
  if (!name || !content) {
    return Response.json(
      { error: { message: "Nama dan konten dokumen wajib diisi." } },
      { status: 400 },
    );
  }

  const rawThreadId = typeof body.threadId === "string" && body.threadId.trim() ? body.threadId.trim() : null;
  const targetThread = rawThreadId
    ? getThreadDetail(rawThreadId, nativeAdmin ? undefined : session.id)
    : null;
  if (rawThreadId && !targetThread) {
    return Response.json({ error: { message: "Percakapan tidak ditemukan." } }, { status: 404 });
  }

  const document = createDocument({
    ownerId: targetThread?.ownerId || session.id,
    threadId: rawThreadId,
    name,
    mimeType: typeof body.mimeType === "string" && body.mimeType ? body.mimeType : "text/plain",
    size: Buffer.byteLength(content, "utf-8"),
    content: content.slice(0, 400_000),
  });

  return setBrowserSessionCookie(Response.json({ document }, { status: 201 }), session.id);
}
