import type { NextRequest } from "next/server";
import {
  listChromeModels,
  getChromeModel,
  upsertChromeModel,
  deleteChromeModel,
} from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  try {
    const models = listChromeModels();
    return Response.json({ ok: true, models }, { status: 200 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal memuat model Chrome" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Partial<{
      id: string;
      name: string;
      displayName: string;
      version: string;
      sizeBytes: number;
      status: "not-installed" | "downloading" | "ready" | "error" | "updating";
      progress: number;
      capabilities: string[];
      minChromeVersion: number;
      enabledFlags: string[];
      lastCheckedAt: number;
      errorMessage: string;
      autoDownload: boolean;
    }>;

    if (!body.id) {
      return Response.json({ ok: false, error: "Model ID wajib diisi." }, { status: 400 });
    }

    const model = upsertChromeModel({
      id: body.id,
      name: body.name ?? "",
      displayName: body.displayName ?? "",
      version: body.version,
      sizeBytes: body.sizeBytes,
      status: body.status ?? "not-installed",
      progress: body.progress ?? 0,
      capabilities: body.capabilities ?? [],
      minChromeVersion: body.minChromeVersion,
      enabledFlags: body.enabledFlags ?? [],
      lastCheckedAt: body.lastCheckedAt ?? Date.now(),
      errorMessage: body.errorMessage,
      autoDownload: body.autoDownload ?? false,
    });

    return Response.json({ ok: true, model }, { status: 200 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal menyimpan model." },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return Response.json({ ok: false, error: "Model ID wajib disertakan." }, { status: 400 });
    }

    const ok = deleteChromeModel(id);
    if (!ok) {
      return Response.json({ ok: false, error: "Model tidak ditemukan." }, { status: 404 });
    }

    return Response.json({ ok: true }, { status: 200 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal menghapus model." },
      { status: 500 },
    );
  }
}