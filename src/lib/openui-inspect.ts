import type { ObservabilityEvent } from "@openuidev/observability";

export interface OpenUIInspectRecord {
  id: string;
  timestamp: number;
  level: ObservabilityEvent["level"];
  kind: string;
  message: string;
  phase?: string;
  updateIndex?: number;
  responseLength?: number;
  durationMs?: number;
  errorCount?: number;
  componentCount?: number;
  parser?: {
    incomplete?: boolean;
    unresolved?: number;
    orphaned?: number;
    statementCount?: number;
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function toOpenUIInspectRecord(
  event: ObservabilityEvent,
): OpenUIInspectRecord | null {
  const { detail } = event;
  if (!detail.kind.startsWith("react-lang:")) return null;

  const phase = typeof detail.phase === "string" ? detail.phase : undefined;
  const errorCount =
    finiteNumber(detail.errorCount) ??
    (Array.isArray(detail.errors) ? detail.errors.length : undefined);
  const parserInfo = asRecord(detail.parser);
  const parser = parserInfo
    ? {
        incomplete:
          typeof parserInfo.incomplete === "boolean"
            ? parserInfo.incomplete
            : undefined,
        unresolved: finiteNumber(parserInfo.unresolved),
        orphaned: finiteNumber(parserInfo.orphaned),
        statementCount: finiteNumber(parserInfo.statementCount),
      }
    : undefined;

  let message = "Event OpenUI";
  if (detail.kind === "react-lang:library") {
    message = "Library OpenUI terdaftar";
  } else if (phase === "streaming") {
    message = "GenUI sedang di-stream";
  } else if (phase === "settled") {
    message =
      errorCount && errorCount > 0
        ? `GenUI selesai dengan ${errorCount} error`
        : "GenUI selesai";
  } else if (phase === "unmounted") {
    message = "Renderer ditutup sebelum stream selesai";
  }

  return {
    id:
      typeof detail.id === "string"
        ? detail.id
        : `${detail.kind}:${event.timestamp}`,
    timestamp: event.timestamp,
    level: event.level,
    kind: detail.kind,
    message,
    phase,
    updateIndex: finiteNumber(detail.updateIndex),
    responseLength: finiteNumber(detail.responseLength),
    durationMs:
      finiteNumber(detail.durationMs) ?? finiteNumber(detail.elapsedMs),
    errorCount,
    componentCount: Array.isArray(detail.components)
      ? detail.components.length
      : undefined,
    parser,
  };
}

export function upsertOpenUIInspectRecord(
  records: OpenUIInspectRecord[],
  nextRecord: OpenUIInspectRecord,
): OpenUIInspectRecord[] {
  return [
    nextRecord,
    ...records.filter((record) => record.id !== nextRecord.id),
  ].slice(0, 60);
}
