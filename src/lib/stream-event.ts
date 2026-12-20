import { z } from "zod";
import type { StreamEvent } from "./types";

const ragHitSchema = z.object({
  index: z.number().int().positive().optional(),
  docId: z.string().optional(),
  docName: z.string(),
  section: z.string().optional(),
  chunkIndex: z.number().int().nonnegative().optional(),
  score: z.number(),
  excerpt: z.string().optional(),
});

const streamEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("meta"),
    model: z.string(),
    mode: z.enum(["genui", "chat", "agent", "council"]),
    startedAt: z.number(),
    autoModelReason: z.string().optional(),
    ragHits: z.array(ragHitSchema).optional(),
  }),
  z.object({ type: z.literal("queue"), position: z.number().int().nonnegative() }),
  z.object({ type: z.literal("reasoning"), delta: z.string() }),
  z.object({
    type: z.literal("tool-call"),
    id: z.string(),
    name: z.string(),
    args: z.record(z.string(), z.unknown()),
  }),
  z.object({
    type: z.literal("tool-result"),
    id: z.string(),
    name: z.string(),
    result: z.unknown().optional(),
    error: z.string().optional(),
    durationMs: z.number(),
  }),
  z.object({ type: z.literal("text"), delta: z.string() }),
  z.object({
    type: z.literal("done"),
    metrics: z.object({
      model: z.string(),
      mode: z.enum(["genui", "chat", "agent", "council"]),
      ttftMs: z.number().nullable(),
      totalMs: z.number(),
      outputTokens: z.number(),
      tokensPerSec: z.number(),
      autoModelReason: z.string().optional(),
      ragHits: z.array(ragHitSchema).optional(),
    }),
    content: z.string(),
    reasoning: z.string().optional(),
  }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);

export function parseStreamEventLine(line: string): StreamEvent | null {
  if (!line.trim()) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(line);
  } catch {
    throw new Error("LiteRT mengirim baris JSON streaming yang tidak valid.");
  }

  const parsed = streamEventSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("LiteRT mengirim format event streaming yang tidak dikenal atau tidak lengkap.");
  }

  return parsed.data;
}
