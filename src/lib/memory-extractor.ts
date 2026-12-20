import { tokenizeText } from "./rag";
import type { MemoryCategory } from "./types";

export interface CandidateMemory {
  content: string;
  category: MemoryCategory;
}

const DURABLE_PATTERNS: Array<{ regex: RegExp; category: MemoryCategory }> = [
  {
    regex: /\b(?:ingat(?:\s+bahwa)?|catat(?:\s+bahwa)?|jangan\s+lupa(?:\s+bahwa)?|remember(?:\s+that)?)\s+([^.!?\n]{8,180})/i,
    category: "fakta",
  },
  {
    regex: /\b(?:nama\s+saya|panggil\s+saya|saya\s+(?:adalah|bekerja\s+sebagai|seorang)|my\s+name\s+is|i\s+work\s+as)\s+([^.!?\n]{3,140})/i,
    category: "profil",
  },
  {
    regex: /\b(?:selalu\s+jawab|preferensi\s+saya|saya\s+lebih\s+suka|tolong\s+selalu|always\s+respond|i\s+prefer)\s+([^.!?\n]{6,160})/i,
    category: "preferensi",
  },
  {
    regex: /\b(?:proyek\s+(?:saya|kami|ini)\s+(?:memakai|menggunakan|berbasis|adalah)|my\s+project\s+uses)\s+([^.!?\n]{6,160})/i,
    category: "proyek",
  },
];

/**
 * Deterministically extracts durable user facts/preferences from user messages
 * with zero extra LLM call latency.
 */
export function extractCandidateMemories(userText: string): CandidateMemory[] {
  const trimmed = userText.trim();
  if (!trimmed || trimmed.length < 10 || trimmed.length > 1500) return [];
  // Skip pure questions so queries aren't mistaken for factual declarations
  if (trimmed.endsWith("?") && !/\b(?:ingat|remember|selalu|prefer)\b/i.test(trimmed)) {
    return [];
  }

  const results: CandidateMemory[] = [];
  const seen = new Set<string>();

  for (const { regex, category } of DURABLE_PATTERNS) {
    const match = trimmed.match(regex);
    if (!match?.[0]) continue;
    const candidate = match[0].replace(/^[,:\s-]+|[,:\s-]+$/g, "").slice(0, 220).trim();
    const key = tokenizeText(candidate).slice(0, 6).join(" ");
    if (candidate.length >= 10 && key && !seen.has(key)) {
      seen.add(key);
      results.push({ content: candidate, category });
    }
  }

  return results.slice(0, 2);
}
