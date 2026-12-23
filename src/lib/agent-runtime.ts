import {
  stepCountIs,
  type ModelMessage,
  type PrepareStepFunction,
  type StopCondition,
  type ToolCallRepairFunction,
  type ToolSet,
} from "ai";

const TOOL_NAME_ALIASES: Record<string, string> = {
  calc: "calculate",
  math: "calculate",
  convert: "convert_units",
  convert_unit: "convert_units",
  unit_converter: "convert_units",
  model_status: "inspect_litert_runtime",
  check_litert: "inspect_litert_runtime",
  litert_status: "inspect_litert_runtime",
  rag: "search_knowledge",
  search_rag: "search_knowledge",
  search_docs: "search_knowledge",
  list_docs: "list_knowledge_documents",
  list_documents: "list_knowledge_documents",
  read_doc: "read_document_chunks",
  read_file: "inspect_workspace",
  list_files: "inspect_workspace",
  grep: "search_workspace",
  find_code: "search_workspace",
  run_js: "run_local_js",
  eval_js: "run_local_js",
  datetime: "get_local_datetime",
  time: "get_local_datetime",
  remember: "save_memory",
  recall: "recall_memory",
};

/**
 * Selects a compact, intent-scoped tool subset so small local models (2B–4B)
 * waste fewer schema tokens and choose tools with higher accuracy.
 */
export function selectActiveToolNames<T extends ToolSet>(
  query: string,
  allTools: T,
  preferredTools?: string[],
): Array<Extract<keyof T, string>> {
  const available = Object.keys(allTools) as Array<Extract<keyof T, string>>;
  const q = query.toLowerCase();
  const chosen = new Set<string>(preferredTools?.filter((t) => available.includes(t as Extract<keyof T, string>)) ?? []);

  // Core universal tools always included when available
  for (const core of ["calculate", "search_knowledge", "get_local_datetime", "save_memory"]) {
    if (available.includes(core as Extract<keyof T, string>)) chosen.add(core);
  }

  if (/(konversi|konversikan|satuan|convert(?:er)?|\b(?:mm|cm|km|kg|lb|mph|°c|°f)\b)/i.test(q)) {
    if (available.includes("convert_units" as Extract<keyof T, string>)) chosen.add("convert_units");
  }

  if (/(litert|runtime|backend lokal|server lokal|status model|model.{0,20}(aktif|tersedia|terpasang|berjalan)|antrean inferensi|antrian inferensi)/i.test(q)) {
    if (available.includes("inspect_litert_runtime" as Extract<keyof T, string>)) chosen.add("inspect_litert_runtime");
  }

  if (/(csv|xlsx|xls|excel|json|dataset|data|tabel|stat|rata|median|sum|grafik|chart|penjualan)/i.test(q)) {
    for (const dt of ["analyze_dataset", "run_local_js"]) {
      if (available.includes(dt as Extract<keyof T, string>)) chosen.add(dt);
    }
  }

  if (/(dokumen|pdf|word|docx|pptx|file|lampiran|unggah|halaman|pasal|kebijakan|kb|knowledge)/i.test(q)) {
    for (const rt of ["list_knowledge_documents", "read_document_chunks"]) {
      if (available.includes(rt as Extract<keyof T, string>)) chosen.add(rt);
    }
  }

  if (/(kode|code|bug|error|fungsi|src|workspace|macos|swift|ts|tsx|css|simulasi|algoritma|script)/i.test(q)) {
    for (const wt of ["inspect_workspace", "search_workspace", "run_local_js", "validate_code_block"]) {
      if (available.includes(wt as Extract<keyof T, string>)) chosen.add(wt);
    }
  }

  if (/(ingat|memori|preferensi|profil|sebelumnya|dulu)/i.test(q)) {
    if (available.includes("recall_memory" as Extract<keyof T, string>)) chosen.add("recall_memory");
  }

  if (/(mermaid|diagram|openui|chartjs|validasi|cek sintaks)/i.test(q)) {
    if (available.includes("validate_code_block" as Extract<keyof T, string>)) chosen.add("validate_code_block");
  }

  // Always include dynamically bridged local MCP server tools when available
  for (const toolName of available) {
    if (toolName.startsWith("mcp__")) {
      chosen.add(toolName);
    }
  }

  return Array.from(chosen) as Array<Extract<keyof T, string>>;
}

/**
 * Deterministically repairs common local-model tool-call glitches:
 * misspelled names, markdown-wrapped JSON inputs, `{ arguments: ... }` wrappers,
 * and stringified numbers/booleans.
 */
export function createToolCallRepairer<T extends ToolSet>(
  _tools?: T,
): ToolCallRepairFunction<T> {
  void _tools;
  return async ({ toolCall, tools, inputSchema, error }) => {
    void error;
    const rawName = toolCall.toolName.trim().toLowerCase();
    const resolvedName = Object.hasOwn(tools, toolCall.toolName)
      ? toolCall.toolName
      : TOOL_NAME_ALIASES[rawName] && Object.hasOwn(tools, TOOL_NAME_ALIASES[rawName]!)
        ? TOOL_NAME_ALIASES[rawName]!
        : null;

    if (!resolvedName) return null;

    let rawInputText = toolCall.input.trim();
    if (rawInputText.startsWith("```")) {
      rawInputText = rawInputText
        .replace(/^```(?:json)?\s*\n?/i, "")
        .replace(/\n?```$/, "")
        .trim();
    }

    let parsedObj: Record<string, unknown> = {};
    try {
      const parsed = rawInputText ? (JSON.parse(rawInputText) as unknown) : {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        parsedObj =
          record.arguments && typeof record.arguments === "object" && !Array.isArray(record.arguments)
            ? (record.arguments as Record<string, unknown>)
            : record;
      }
    } catch {
      // Fallback: if single required string param, wrap raw string directly
      if (resolvedName === "calculate") parsedObj = { expression: rawInputText };
      else if (resolvedName === "search_knowledge" || resolvedName === "search_workspace") {
        parsedObj = { query: rawInputText };
      } else {
        return null;
      }
    }

    try {
      const schema = await inputSchema({ toolName: resolvedName });
      const props = schema.properties ?? {};
      for (const [key, propSchema] of Object.entries(props)) {
        if (typeof propSchema !== "object" || propSchema === null || !Object.hasOwn(parsedObj, key)) {
          continue;
        }
        const val = parsedObj[key];
        const expectedType = propSchema.type;
        if ((expectedType === "number" || expectedType === "integer") && typeof val === "string") {
          const n = Number(val.trim());
          if (Number.isFinite(n)) {
            parsedObj[key] = expectedType === "integer" ? Math.round(n) : n;
          }
        } else if (expectedType === "boolean" && typeof val === "string") {
          if (val.toLowerCase() === "true") parsedObj[key] = true;
          else if (val.toLowerCase() === "false") parsedObj[key] = false;
        }
      }
    } catch {
      // Ignore schema introspection failure and return best-effort JSON
    }

    return {
      ...toolCall,
      toolName: resolvedName,
      input: JSON.stringify(parsedObj),
    };
  };
}

/**
 * Compacts oversized intermediate tool-result payloads between ReAct steps
 * and guarantees a synthesis-only final turn when maxSteps is reached.
 */
export function createAgentPrepareStep<T extends ToolSet>(
  _tools: T,
  maxSteps: number,
  activeToolNames: Array<Extract<keyof T, string>>,
): PrepareStepFunction<T> {
  void _tools;
  return ({ stepNumber, messages }) => {
    const compactedMessages: ModelMessage[] = messages.map((msg, idx) => {
      if (msg.role !== "tool" || idx >= messages.length - 2) return msg;
      const serialized = JSON.stringify(msg.content);
      if (serialized.length <= 1200) return msg;
      return {
        ...msg,
        content: msg.content.map((part) => {
          if (part.type !== "tool-result") return part;
          const outStr = JSON.stringify(part.output);
          if (outStr.length <= 900) return part;
          return {
            ...part,
            output: {
              type: "text" as const,
              value: `${outStr.slice(0, 820)}... [hasil diringkas]`,
            },
          };
        }),
      };
    });

    if (stepNumber >= maxSteps - 1) {
      return {
        toolChoice: "none",
        activeTools: [],
        messages: compactedMessages,
      };
    }

  return {
    activeTools: activeToolNames,
    messages: compactedMessages,
  };
  };
}

/**
 * Smart multi-condition stop predicate for small local models (LiteRT-LM 2B–4B):
 * stops at `maxSteps` OR immediately when the model repeats the exact same
 * tool call signature 2 steps in a row (preventing infinite tool-call loops).
 */
export function createAgentStopConditions<T extends ToolSet>(
  maxSteps: number,
): Array<StopCondition<T>> {
  const stopOnRepeatedToolLoop: StopCondition<T> = ({ steps }) => {
    if (steps.length < 2) return false;
    const prev = steps[steps.length - 2];
    const curr = steps[steps.length - 1];
    if (!prev || !curr) return false;

    const prevCalls = prev.toolCalls ?? [];
    const currCalls = curr.toolCalls ?? [];
    if (prevCalls.length === 0 || currCalls.length === 0) return false;

    const sig = (calls: typeof currCalls) =>
      calls
        .map((c) => `${c.toolName}:${JSON.stringify(c.input ?? {})}`)
        .sort()
        .join("|");

    return sig(prevCalls) === sig(currCalls);
  };

  return [stepCountIs(maxSteps), stopOnRepeatedToolLoop];
}

/**
 * Fallback parser for local models that emit `<tool_call>{...}</tool_call>`
 * inline inside plain text when OpenAI function calling is unsupported.
 */
export function parseTextualToolCall(
  text: string,
  allowedToolNames: string[],
): { name: string; args: Record<string, unknown> } | null {
  const match =
    text.match(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/i) ??
    text.match(/\[TOOL_CALL\]\s*([\s\S]*?)\s*\[\/TOOL_CALL\]/i);
  if (!match?.[1]) return null;
  try {
    const rawJson = match[1]
      .trim()
      .replace(/^```(?:json)?\s*\n?/i, "")
      .replace(/\n?```\s*$/i, "")
      .trim();
    const parsed = JSON.parse(rawJson) as {
      name?: unknown;
      arguments?: unknown;
      args?: unknown;
    };
    if (typeof parsed.name !== "string") return null;
    const rawName = parsed.name.trim();
    const resolved = allowedToolNames.includes(rawName)
      ? rawName
      : TOOL_NAME_ALIASES[rawName.toLowerCase()];
    if (!resolved || !allowedToolNames.includes(resolved)) return null;
    const candidateArgs =
      (parsed.arguments && typeof parsed.arguments === "object" ? parsed.arguments : parsed.args) ?? {};
    return {
      name: resolved,
      args: Array.isArray(candidateArgs) ? {} : (candidateArgs as Record<string, unknown>),
    };
  } catch {
    return null;
  }
}
