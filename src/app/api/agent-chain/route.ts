import type { NextRequest } from "next/server";
import type { AgentChainStep, AgentChainIteration } from "@/lib/types";
import {
  createAgentChainExecution,
  getAgentChainExecution,
  updateAgentChainExecution,
  listAgentChainExecutions,
} from "@/lib/db";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const ownerId = searchParams.get("ownerId") || undefined;

    if (id) {
      const execution = getAgentChainExecution(id);
      if (!execution) {
        return Response.json({ ok: false, error: "Execution tidak ditemukan." }, { status: 404 });
      }
      return Response.json({ ok: true, execution }, { status: 200 });
    }

    const executions = listAgentChainExecutions(ownerId);
    return Response.json({ ok: true, executions }, { status: 200 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal memuat agent chain." },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Partial<{
      ownerId: string;
      threadId: string | null;
      topic: string;
      inputPrompt: string;
      maxIterations: number;
    }>;

    if (!body.topic || !body.inputPrompt) {
      return Response.json(
        { ok: false, error: "Topic dan inputPrompt wajib diisi." },
        { status: 400 },
      );
    }

    const execution = createAgentChainExecution({
      ownerId: body.ownerId,
      threadId: body.threadId,
      topic: body.topic,
      inputPrompt: body.inputPrompt,
      maxIterations: body.maxIterations,
    });

    return Response.json({ ok: true, execution }, { status: 201 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal membuat agent chain." },
      { status: 500 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return Response.json({ ok: false, error: "Execution ID wajib disertakan." }, { status: 400 });
    }

    const body = (await req.json()) as Partial<{
      status: "pending" | "running" | "completed" | "failed" | "cancelled";
      currentStep: AgentChainStep;
      stepsCompleted: AgentChainStep[];
      currentIteration: number;
      planOutput: string;
      draftOutput: string;
      reviewOutput: string;
      finalOutput: string;
      errors: string[];
      completedAt: number;
      iterations: AgentChainIteration[];
    }>;

    const execution = updateAgentChainExecution(id, {
      status: body.status,
      currentStep: body.currentStep,
      stepsCompleted: body.stepsCompleted,
      currentIteration: body.currentIteration,
      planOutput: body.planOutput,
      draftOutput: body.draftOutput,
      reviewOutput: body.reviewOutput,
      finalOutput: body.finalOutput,
      errors: body.errors,
      completedAt: body.completedAt,
      iterations: body.iterations,
    });

    if (!execution) {
      return Response.json({ ok: false, error: "Execution tidak ditemukan." }, { status: 404 });
    }

    return Response.json({ ok: true, execution }, { status: 200 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal memperbarui agent chain." },
      { status: 500 },
    );
  }
}