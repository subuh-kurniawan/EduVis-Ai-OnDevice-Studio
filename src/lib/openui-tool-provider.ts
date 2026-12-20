const LOCAL_TOOL_NAMES = [
  "calculate",
  "search_knowledge",
  "list_knowledge_documents",
  "read_document_chunks",
  "analyze_dataset",
  "inspect_workspace",
  "search_workspace",
  "validate_code_block",
  "run_local_js",
  "save_memory",
  "recall_memory",
  "get_local_datetime",
] as const;

export function createOpenUIToolProvider(
  threadId: string | null,
): Record<string, (args: Record<string, unknown>) => Promise<unknown>> {
  const provider: Record<string, (args: Record<string, unknown>) => Promise<unknown>> = {};
  const inflight = new Map<string, AbortController>();
  const debounceTimers = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; reject: (reason?: unknown) => void }
  >();

  for (const name of LOCAL_TOOL_NAMES) {
    provider[name] = async (args: Record<string, unknown>) => {
      // Short-circuit empty live queries so inputs never trigger HTTP 400 error banners
      if (name === "search_knowledge" && !String(args.query ?? "").trim()) {
        return { query: "", totalIndexedDocuments: 0, hits: [], matches: [] };
      }
      if (name === "calculate" && !String(args.expression ?? "").trim()) {
        return { expression: "", value: null, result: null, formatted: "—" };
      }

      const executeFetch = async (): Promise<unknown> => {
        inflight.get(name)?.abort();
        const ctrl = new AbortController();
        inflight.set(name, ctrl);
        const timer = setTimeout(() => ctrl.abort(), 12_000);

        try {
          const response = await fetch("/api/tools", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, args, threadId }),
            signal: ctrl.signal,
          });
          const rawText = await response.text();
          let payload: { result?: unknown; error?: { message?: string } } = {};
          try {
            payload = JSON.parse(rawText) as typeof payload;
          } catch {
            if (!response.ok) {
              throw new Error(`Tool '${name}' gagal (HTTP ${response.status}).`);
            }
          }
          if (!response.ok) {
            throw new Error(
              payload.error?.message || `Tool '${name}' gagal (HTTP ${response.status}).`,
            );
          }
          return payload.result;
        } finally {
          clearTimeout(timer);
          if (inflight.get(name) === ctrl) {
            inflight.delete(name);
          }
        }
      };

      const shouldDebounce =
        name === "search_knowledge" || name === "search_workspace" || name === "calculate";
      if (!shouldDebounce) {
        return executeFetch();
      }

      const prevTimer = debounceTimers.get(name);
      if (prevTimer) {
        clearTimeout(prevTimer.timer);
        prevTimer.reject(new DOMException("Superseded by newer debounced call", "AbortError"));
        debounceTimers.delete(name);
      }

      return new Promise((resolve, reject) => {
        const t = setTimeout(() => {
          debounceTimers.delete(name);
          executeFetch().then(resolve, reject);
        }, 180);
        debounceTimers.set(name, { timer: t, reject });
      });
    };
  }

  return provider;
}
