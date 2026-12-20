import type { NextRequest } from "next/server";

export const runtime = "nodejs";

const LOCAL_TTS_PORT = Number(
  process.env.LITERT_TTS_PORT || process.env.LITERT_LOCAL_TTS_PORT || process.env.TTS_PORT || 18766,
);
const LOCAL_ASR_BASE = `http://127.0.0.1:${LOCAL_TTS_PORT}`;

/** Memeriksa kesiapan model & runtime ASR offline (`sherpa-onnx-zipformer2-id`) di server lokal. */
export async function GET() {
  try {
    const res = await fetch(`${LOCAL_ASR_BASE}/api/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) {
      return Response.json({ online: false, asrReady: false });
    }
    const data = (await res.json()) as {
      asr_model_ready?: boolean;
      asr_engine_ready?: boolean;
    };
    return Response.json({
      online: true,
      asrReady: Boolean(data.asr_model_ready || data.asr_engine_ready),
      engine: "sherpa-onnx-zipformer2-id",
    });
  } catch {
    return Response.json({ online: false, asrReady: false });
  }
}

/** Meneruskan audio WAV ke endpoint `/api/stt` milik `tts_engine` untuk transkripsi 100% offline. */
export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get("content-type") || "application/octet-stream";
    const bodyBuf = Buffer.from(await req.arrayBuffer());
    if (bodyBuf.length === 0) {
      return Response.json({ error: { message: "Audio kosong." } }, { status: 400 });
    }
    const upstream = await fetch(`${LOCAL_ASR_BASE}/api/stt`, {
      method: "POST",
      headers: { "Content-Type": contentType },
      body: bodyBuf,
      signal: AbortSignal.timeout(45_000),
    });
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  } catch (err) {
    return Response.json(
      {
        error: {
          message:
            err instanceof Error
              ? `Server ASR lokal offline: ${err.message}`
              : "Server ASR lokal offline.",
        },
      },
      { status: 503 },
    );
  }
}
