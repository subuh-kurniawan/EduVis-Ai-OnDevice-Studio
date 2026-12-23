import type { NextRequest } from "next/server";
import {
  createVectorDocument,
  listVectorDocuments,
  getVectorDocumentChunks,
  deleteVectorDocument,
  searchVectorDocuments,
} from "@/lib/db";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action") || "list";
    const ownerId = searchParams.get("ownerId") || undefined;
    const threadId = searchParams.get("threadId") || undefined;
    const documentId = searchParams.get("documentId") || undefined;

    if (action === "chunks" && documentId) {
      const chunks = getVectorDocumentChunks(documentId);
      return Response.json({ ok: true, chunks }, { status: 200 });
    }

    const docs = listVectorDocuments(ownerId, threadId ? threadId : null);
    return Response.json({ ok: true, documents: docs }, { status: 200 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal memuat dokumen vektor." },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Partial<{
      ownerId: string;
      threadId: string | null;
      title: string;
      content: string;
      mimeType: string;
      embeddingModel: string;
      chunks: Array<{ chunkIndex: number; text: string; embedding: number[] }>;
    }>;

    if (!body.title || !body.content) {
      return Response.json(
        { ok: false, error: "Judul dan konten wajib diisi." },
        { status: 400 },
      );
    }

    if (!body.chunks || body.chunks.length === 0) {
      return Response.json(
        { ok: false, error: "Minimal satu chunk dengan embedding wajib disertakan." },
        { status: 400 },
      );
    }

    const doc = createVectorDocument({
      ownerId: body.ownerId,
      threadId: body.threadId,
      title: body.title,
      content: body.content,
      mimeType: body.mimeType,
      embeddingModel: body.embeddingModel,
      chunks: body.chunks,
    });

    return Response.json({ ok: true, document: doc }, { status: 201 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal membuat dokumen vektor." },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return Response.json({ ok: false, error: "Document ID wajib disertakan." }, { status: 400 });
    }

    const ok = deleteVectorDocument(id);
    if (!ok) {
      return Response.json({ ok: false, error: "Dokumen tidak ditemukan." }, { status: 404 });
    }

    return Response.json({ ok: true }, { status: 200 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal menghapus dokumen." },
      { status: 500 },
    );
  }
}