import type {
  AgentChainExecution,
  AgentChainIteration,
  AgentChainStep,
} from "./types";

export interface AgentChainStepInput {
  step: AgentChainStep;
  iteration: number;
  topic: string;
  inputPrompt: string;
  planOutput?: string;
  draftOutput?: string;
  reviewOutput?: string;
  previousFeedback?: string;
}

export interface AgentChainStepResult {
  output: string;
  tokenUsage?: number;
  approved?: boolean;
}

export type AgentChainGenerator = (
  prompt: string,
  context: AgentChainStepInput,
  signal?: AbortSignal,
) => Promise<AgentChainStepResult>;

export interface RunAgentChainOptions {
  ownerId?: string;
  threadId?: string | null;
  topic: string;
  inputPrompt: string;
  maxIterations?: number;
  generate: AgentChainGenerator;
  signal?: AbortSignal;
  onProgress?: (execution: AgentChainExecution) => void;
}

const STEP_ORDER: AgentChainStep[] = [
  "planner",
  "builder",
  "reviewer",
  "executor",
  "finalizer",
];

function buildStepPrompt(ctx: AgentChainStepInput): string {
  switch (ctx.step) {
    case "planner":
      return [
        `[PLANNER] Topik: ${ctx.topic}`,
        `Permintaan pengguna:\n${ctx.inputPrompt}`,
        "Buat rencana langkah demi langkah yang ringkas, terstruktur, dan dapat diverifikasi.",
      ].join("\n\n");
    case "builder":
      return [
        `[BUILDER] Topik: ${ctx.topic}`,
        `Permintaan:\n${ctx.inputPrompt}`,
        ctx.planOutput ? `Rencana:\n${ctx.planOutput}` : "",
        ctx.previousFeedback ? `Catatan Reviewer sebelumnya:\n${ctx.previousFeedback}` : "",
        "Implementasikan solusi lengkap berdasarkan rencana di atas.",
      ]
        .filter(Boolean)
        .join("\n\n");
    case "reviewer":
      return [
        `[REVIEWER] Topik: ${ctx.topic}`,
        `Rencana:\n${ctx.planOutput ?? "-"}`,
        `Hasil Builder:\n${ctx.draftOutput ?? "-"}`,
        "Periksa kebenaran, kelengkapan, dan potensi bug. Awali dengan 'APPROVED:' jika siap dieksekusi, atau 'REVISE:' beserta poin perbaikan.",
      ].join("\n\n");
    case "executor":
      return [
        `[EXECUTOR] Topik: ${ctx.topic}`,
        `Solusi Terverifikasi:\n${ctx.draftOutput ?? ""}`,
        `Hasil Review:\n${ctx.reviewOutput ?? ""}`,
        "Siapkan output eksekusi final dan verifikasi bahwa seluruh syarat permintaan terpenuhi.",
      ].join("\n\n");
    case "finalizer":
      return [
        `[FINALIZER] Topik: ${ctx.topic}`,
        `Output Eksekusi:\n${ctx.draftOutput ?? ""}`,
        "Rangkum hasil akhir yang bersih dan siap disajikan ke pengguna.",
      ].join("\n\n");
  }
}

async function createRemoteExecution(options: {
  ownerId?: string;
  threadId?: string | null;
  topic: string;
  inputPrompt: string;
  maxIterations: number;
}): Promise<AgentChainExecution> {
  const res = await fetch("/api/agent-chain", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  });
  const data = (await res.json()) as {
    ok: boolean;
    execution?: AgentChainExecution;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.execution) {
    throw new Error(data.error ?? "Gagal memulai Agent Chain.");
  }
  return data.execution;
}

async function patchRemoteExecution(
  id: string,
  updates: Partial<AgentChainExecution>,
): Promise<AgentChainExecution> {
  const res = await fetch(`/api/agent-chain?id=${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  const data = (await res.json()) as {
    ok: boolean;
    execution?: AgentChainExecution;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.execution) {
    throw new Error(data.error ?? "Gagal memperbarui Agent Chain.");
  }
  return data.execution;
}

/**
 * Runs the autonomous Planner -> Builder -> Reviewer -> Executor -> Finalizer loop,
 * persisting each iteration to `/api/agent-chain`.
 */
export async function runAgentChain(
  options: RunAgentChainOptions,
): Promise<AgentChainExecution> {
  const maxIterations = Math.max(1, options.maxIterations ?? 2);
  let execution = await createRemoteExecution({
    ownerId: options.ownerId,
    threadId: options.threadId ?? null,
    topic: options.topic,
    inputPrompt: options.inputPrompt,
    maxIterations,
  });

  const stepsCompleted: AgentChainStep[] = [];
  const iterations: AgentChainIteration[] = [];
  const errors: string[] = [];

  let planOutput = "";
  let draftOutput = "";
  let reviewOutput = "";
  let finalOutput = "";

  const emitProgress = async (
    patch: Partial<AgentChainExecution>,
  ): Promise<AgentChainExecution> => {
    execution = await patchRemoteExecution(execution.id, patch);
    options.onProgress?.(execution);
    return execution;
  };

  try {
    await emitProgress({ status: "running", currentStep: "planner" });

    for (let iter = 1; iter <= maxIterations; iter++) {
      if (options.signal?.aborted) {
        return await emitProgress({
          status: "cancelled",
          completedAt: Date.now(),
        });
      }

      const stepsToRun: AgentChainStep[] =
        iter === 1 ? STEP_ORDER : ["builder", "reviewer", "executor", "finalizer"];

      let needsRevision = false;

      for (const step of stepsToRun) {
        if (options.signal?.aborted) {
          return await emitProgress({
            status: "cancelled",
            completedAt: Date.now(),
          });
        }

        await emitProgress({
          currentStep: step,
          currentIteration: iter,
        });

        const ctx: AgentChainStepInput = {
          step,
          iteration: iter,
          topic: options.topic,
          inputPrompt: options.inputPrompt,
          planOutput,
          draftOutput,
          reviewOutput,
          previousFeedback: iter > 1 ? reviewOutput : undefined,
        };
        const prompt = buildStepPrompt(ctx);
        const startedAt = Date.now();

        try {
          const result = await options.generate(prompt, ctx, options.signal);
          const durationMs = Date.now() - startedAt;

          iterations.push({
            iteration: iter,
            step,
            prompt,
            output: result.output,
            tokenUsage: result.tokenUsage ?? 0,
            durationMs,
            success: true,
          });

          if (!stepsCompleted.includes(step)) {
            stepsCompleted.push(step);
          }

          if (step === "planner") planOutput = result.output;
          if (step === "builder") draftOutput = result.output;
          if (step === "reviewer") {
            reviewOutput = result.output;
            const upper = result.output.trim().toUpperCase();
            const isApproved =
              result.approved ?? (upper.startsWith("APPROVED") || !upper.startsWith("REVISE"));
            if (!isApproved && iter < maxIterations) {
              needsRevision = true;
            }
          }
          if (step === "executor" || step === "finalizer") {
            finalOutput = result.output;
          }

          await emitProgress({
            stepsCompleted,
            planOutput,
            draftOutput,
            reviewOutput,
            finalOutput,
            iterations,
          });

          if (needsRevision && step === "reviewer") {
            break;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : `Step ${step} gagal.`;
          errors.push(msg);
          iterations.push({
            iteration: iter,
            step,
            prompt,
            output: "",
            tokenUsage: 0,
            durationMs: Date.now() - startedAt,
            success: false,
            error: msg,
          });
          await emitProgress({ errors, iterations });
          throw err;
        }
      }

      if (!needsRevision) {
        break;
      }
    }

    return await emitProgress({
      status: "completed",
      completedAt: Date.now(),
      finalOutput: finalOutput || draftOutput || planOutput,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Agent Chain gagal dijalankan.";
    if (!errors.includes(msg)) errors.push(msg);
    return await emitProgress({
      status: "failed",
      errors,
      completedAt: Date.now(),
    });
  }
}
