import { getBrowserSession, isNativeAdmin, setBrowserSessionCookie } from "@/lib/browser-session";
import { createCustomWorkflow, listCustomWorkflows, type CustomWorkflowStepRecord } from "@/lib/db";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

/** Mengambil daftar custom workflow milik sesi aktif. */
export async function GET(req: NextRequest) {
  const session = getBrowserSession(req);
  const ownerId = isNativeAdmin(req) ? undefined : session.id;
  return setBrowserSessionCookie(
    Response.json({ workflows: listCustomWorkflows(ownerId) }),
    session.id,
  );
}

/** Menyimpan custom workflow multi-tahap baru ke SQLite. */
export async function POST(req: NextRequest) {
  const session = getBrowserSession(req);
  let body: {
    title?: string;
    subtitle?: string;
    defaultTopic?: string;
    steps?: CustomWorkflowStepRecord[];
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
  }
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const rawSteps = Array.isArray(body?.steps) ? body.steps : [];
  const steps = rawSteps
    .filter(
      (s): s is CustomWorkflowStepRecord =>
        Boolean(s) && typeof s.promptTemplate === "string" && s.promptTemplate.trim().length > 0,
    )
    .map((s) => ({
      label: typeof s.label === "string" && s.label.trim() ? s.label.trim() : "Tahap",
      mode: s.mode,
      promptTemplate: s.promptTemplate.trim(),
    }));
  if (!title || steps.length === 0) {
    return Response.json(
      { error: { message: "Judul workflow dan minimal 1 tahap wajib diisi." } },
      { status: 400 },
    );
  }
  const workflow = createCustomWorkflow({
    ownerId: session.id,
    title,
    subtitle: body.subtitle,
    defaultTopic: body.defaultTopic,
    steps,
  });
  return setBrowserSessionCookie(Response.json({ workflow }, { status: 201 }), session.id);
}
