import type { NextRequest } from "next/server";
import { searchVectorDocuments } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Partial<{
      queryEmbedding: number[];
      ownerId: string;
      threadId: string | null;
      topK: number;
      minScore: number;
      embeddingModel: string;
    }>;

    if (!body.queryEmbedding || !Array.isArray(body.queryEmbedding)) {
      return Response.json(
        { ok: false, error: "queryEmbedding (array angka) wajib disertakan." },
        { status: 400 },
      );
    }

    const results = searchVectorDocuments(body.queryEmbedding, {
      ownerId: body.ownerId,
      threadId: body.threadId ?? null,
      topK: body.topK,
      minScore: body.minScore,
      embeddingModel: body.embeddingModel,
    });

    return Response.json({ ok: true, results }, { status: 200 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal mencari vektor." },
      { status: 500 },
    );
  }
}