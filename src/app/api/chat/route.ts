import type { LiteRTStatus } from "@/lib/types";

export const runtime = "nodejs";

export async function GET() {
  const status: LiteRTStatus = {
    online: true,
    baseURL: "chrome://on-device-internals",
    latencyMs: 0,
    models: ["chrome-gemini-nano"],
    defaultModel: "chrome-gemini-nano",
    busy: false,
    queueLength: 0,
    checkedAt: Date.now(),
  };
  return Response.json(status);
}

export async function POST() {
  return Response.json(
    {
      error: {
        message: "OpenUi-Ondevice menggunakan Chrome On-Device AI di sisi browser (window.LanguageModel).",
      },
    },
    { status: 400 },
  );
}
