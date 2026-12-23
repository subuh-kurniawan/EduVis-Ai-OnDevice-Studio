const TOOL_NAME_ALIASES: Record<string, string> = {
  calc: "calculate",
  math: "calculate",
  convert: "convert_units",
  convert_unit: "convert_units",
  unit_converter: "convert_units",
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
