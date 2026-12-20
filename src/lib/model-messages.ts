import { formatTabularProfileSummary, profileTabularText } from "./data-profiler";
import { stripThoughtBlocks } from "./prompt-budget";
import type { AttachmentItem } from "./types";
import type { ModelMessage } from "ai";

export const DEFAULT_HISTORY_CHARS = 8_000;

export interface IncomingMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: AttachmentItem[];
}

export function extractBase64FromDataUrl(
  dataUrl: string,
): { base64: string; mediaType: string } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/i);
  if (!match?.[1] || !match[2]) return null;
  return { mediaType: match[1], base64: match[2] };
}

export function buildModelMessages(
  messages: IncomingMessage[],
  historyCharLimit = DEFAULT_HISTORY_CHARS,
): {
  modelMessages: ModelMessage[];
  hasActiveImages: boolean;
} {
  const trimmed: IncomingMessage[] = [];
  let charBudget = 0;

  for (let i = messages.length - 1; i >= 0; i--) {
    const rawMsg = messages[i]!;
    const isLatest = i === messages.length - 1;
    const isPrevAssistant = i === messages.length - 2 && rawMsg.role === "assistant";
    // Strip <thought> tags from prior assistant turns and softly compact very long older replies
    // so more turn-by-turn history fits intact within the local context budget.
    let normalizedContent = rawMsg.content;
    if (rawMsg.role === "assistant") {
      normalizedContent = stripThoughtBlocks(rawMsg.content);
      const maxOlderAssistantChars = isPrevAssistant ? 2_200 : 1_100;
      if (normalizedContent.length > maxOlderAssistantChars) {
        const head = Math.floor(maxOlderAssistantChars * 0.65);
        const tail = maxOlderAssistantChars - head;
        normalizedContent = `${normalizedContent.slice(0, head)}\n...[ringkas]...\n${normalizedContent.slice(-tail)}`;
      }
    }
    const msg: IncomingMessage =
      normalizedContent === rawMsg.content ? rawMsg : { ...rawMsg, content: normalizedContent };

    const docLimit = isLatest ? 2_200 : 500;
    const attachments = msg.attachments ?? [];
    const docChars = attachments
      .filter((att) => att.kind === "document" && att.textContent)
      .reduce((total, att) => total + Math.min(att.textContent!.length, docLimit), 0);
    const imageChars =
      attachments.filter((att) => att.kind === "image" && att.dataUrl).length * 1_100;
    const attachmentChars = docChars + imageChars;
    const msgChars = msg.content.length + attachmentChars + 50;
    if (trimmed.length > 0 && charBudget + msgChars > historyCharLimit) {
      break;
    }
    if (trimmed.length === 0 && msgChars > historyCharLimit) {
      const guaranteedUserBudget = Math.max(1_200, historyCharLimit - attachmentChars - 50);
      trimmed.unshift({
        ...msg,
        content: msg.content.slice(0, guaranteedUserBudget),
      });
      break;
    }
    trimmed.unshift(msg);
    charBudget += msgChars;
  }

  // Ensure the conversation window sent to the model ALWAYS starts with a user turn
  // so chat templates stay valid and compactionNotes are never dropped on an orphan assistant message.
  while (trimmed.length > 1 && trimmed[0]?.role === "assistant") {
    trimmed.shift();
  }

  const omittedCount = messages.length - trimmed.length;
  const compactionNotes: string[] = [];
  if (omittedCount > 0) {
    const omitted = messages.slice(0, omittedCount);
    for (const old of omitted.slice(-8)) {
      const clean = stripThoughtBlocks(old.content).replace(/\s+/g, " ").trim();
      if (clean) {
        compactionNotes.push(`${old.role === "user" ? "User" : "Asisten"}: ${clean.slice(0, 140)}`);
      }
    }
  }

  const lastIndex = trimmed.length - 1;
  const hasActiveImages = trimmed.some(
    (msg, idx) =>
      idx >= lastIndex - 1 &&
      msg.role === "user" &&
      Boolean(msg.attachments?.some((att) => att.kind === "image" && Boolean(att.dataUrl))),
  );

  const modelMessages = trimmed.map((msg, idx): ModelMessage => {
    if (msg.role === "assistant") {
      return { role: "assistant", content: msg.content };
    }

    const isLatestTurn = idx === lastIndex;
    const keepImages = idx >= lastIndex - 1;
    const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];

    const docLimit = isLatestTurn ? 2_200 : 500;
    const docBlocks = attachments
      .filter((att) => att.kind === "document" && att.textContent)
      .map((att) => {
        const meta = att.metaLabel ? ` (${att.metaLabel})` : "";
        let summaryPrefix = "";
        if (
          isLatestTurn &&
          (/\.(csv|tsv|xlsx|xls)$/i.test(att.name) ||
            att.textContent!.includes("[Sheet:") ||
            (att.textContent!.includes(",") && att.textContent!.includes("\n")))
        ) {
          const profile = profileTabularText(att.name, att.textContent!);
          if (profile) {
            summaryPrefix = `${formatTabularProfileSummary(profile)}\n`;
          }
        }
        return `\n\n[Lampiran Dokumen: ${att.name}${meta}]\n${summaryPrefix}\`\`\`\n${att.textContent!.slice(0, docLimit)}\n\`\`\``;
      })
      .join("");

    const imageAttachments = attachments.filter((att) => att.kind === "image" && att.dataUrl);
    const oldImageNotes =
      !keepImages && imageAttachments.length > 0
        ? `\n\n[Gambar sebelumnya dilampirkan: ${imageAttachments.map((img) => img.name).join(", ")}]`
        : "";

    const historySummaryPrefix =
      idx === 0 && compactionNotes.length > 0
        ? `[Ringkasan giliran sebelumnya: ${compactionNotes.join(" | ")}]\n\n`
        : "";

    const combinedText = `${historySummaryPrefix}${msg.content}${docBlocks}${oldImageNotes}`.trim();

    if (!keepImages || imageAttachments.length === 0) {
      return { role: "user", content: combinedText || "Tolong analisis lampiran ini." };
    }

    const fileParts: Array<{ type: "file"; data: string; mediaType: string }> = [];
    for (const img of imageAttachments) {
      const parsed = extractBase64FromDataUrl(img.dataUrl!);
      if (parsed) {
        fileParts.push({
          type: "file",
          data: parsed.base64,
          mediaType: parsed.mediaType,
        });
      }
    }

    if (fileParts.length === 0) {
      return { role: "user", content: combinedText || "Analisis gambar yang dilampirkan ini." };
    }

    return {
      role: "user",
      content: [
        {
          type: "text",
          text:
            combinedText ||
            "Amati dan analisis gambar yang dilampirkan ini secara detail. Jika terdapat teks, tabel, atau kode di dalam gambar, bacakan dengan akurat.",
        },
        ...fileParts,
      ],
    };
  });

  return { modelMessages, hasActiveImages };
}
