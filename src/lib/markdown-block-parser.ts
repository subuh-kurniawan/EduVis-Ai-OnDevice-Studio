export type MarkdownBlock =
  | { type: "code"; lang: string; code: string; closed: boolean }
  | { type: "math"; tex: string }
  | { type: "text"; text: string };

function isEscaped(source: string, index: number): boolean {
  let backslashes = 0;
  for (let cursor = index - 1; cursor >= 0 && source[cursor] === "\\"; cursor--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

function findMathClose(source: string, start: number, close: "$$" | "\\]"): number {
  let inlineCodeTicks = 0;
  let index = start;

  while (index < source.length) {
    if (source[index] === "`") {
      let end = index + 1;
      while (source[end] === "`") end++;
      const length = end - index;
      if (inlineCodeTicks === 0) inlineCodeTicks = length;
      else if (inlineCodeTicks === length) inlineCodeTicks = 0;
      index = end;
      continue;
    }

    if (
      inlineCodeTicks === 0 &&
      source.startsWith(close, index) &&
      !isEscaped(source, index)
    ) {
      return index;
    }
    index++;
  }

  return -1;
}

function appendTextAndMath(blocks: MarkdownBlock[], source: string): void {
  let textStart = 0;
  let index = 0;
  let inlineCodeTicks = 0;

  while (index < source.length) {
    if (source[index] === "`") {
      let end = index + 1;
      while (source[end] === "`") end++;
      const length = end - index;
      if (inlineCodeTicks === 0) inlineCodeTicks = length;
      else if (inlineCodeTicks === length) inlineCodeTicks = 0;
      index = end;
      continue;
    }

    if (inlineCodeTicks === 0 && !isEscaped(source, index)) {
      const delimiter: { close: "$$" | "\\]"; length: 2 } | null =
        source.startsWith("$$", index)
          ? { close: "$$", length: 2 }
          : source.startsWith("\\[", index)
            ? { close: "\\]", length: 2 }
            : null;

      if (delimiter) {
        const closeIndex = findMathClose(source, index + delimiter.length, delimiter.close);
        if (closeIndex !== -1) {
          if (index > textStart) {
            blocks.push({ type: "text", text: source.slice(textStart, index) });
          }
          blocks.push({
            type: "math",
            tex: source.slice(index + delimiter.length, closeIndex).trim(),
          });
          index = closeIndex + delimiter.close.length;
          textStart = index;
          inlineCodeTicks = 0;
          continue;
        }
      }
    }

    index++;
  }

  if (textStart < source.length) {
    blocks.push({ type: "text", text: source.slice(textStart) });
  }
}

function readLine(source: string, start: number): { text: string; end: number; next: number } {
  const newline = source.indexOf("\n", start);
  const end = newline === -1 ? source.length : newline;
  const raw = source.slice(start, end);
  return {
    text: raw.endsWith("\r") ? raw.slice(0, -1) : raw,
    end,
    next: newline === -1 ? source.length : newline + 1,
  };
}

function normalizeCode(source: string): string {
  return source.replace(/\r?\n$/, "");
}

export function parseMarkdownBlocks(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let cursor = 0;
  let textStart = 0;

  while (cursor < source.length) {
    const openingLine = readLine(source, cursor);
    const opening = openingLine.text.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!opening || (opening[1]!.startsWith("`") && opening[2]!.includes("`"))) {
      cursor = openingLine.next;
      continue;
    }

    appendTextAndMath(blocks, source.slice(textStart, cursor));

    const marker = opening[1]!;
    const markerChar = marker[0]!;
    const language = opening[2]!.trim().split(/\s+/, 1)[0] ?? "";
    const codeStart = openingLine.next;
    let closingStart = source.length;
    let afterFence = source.length;
    let closed = false;
    let lineStart = codeStart;

    while (lineStart < source.length) {
      const line = readLine(source, lineStart);
      const closing = line.text.match(/^ {0,3}(`+|~+)[\t ]*$/);
      if (
        closing &&
        closing[1]![0] === markerChar &&
        closing[1]!.length >= marker.length
      ) {
        closingStart = lineStart;
        afterFence = line.end;
        closed = true;
        break;
      }
      lineStart = line.next;
    }

    blocks.push({
      type: "code",
      lang: language,
      code: normalizeCode(source.slice(codeStart, closingStart)),
      closed,
    });

    if (!closed) return blocks;
    cursor = afterFence;
    textStart = afterFence;
  }

  appendTextAndMath(blocks, source.slice(textStart));
  return blocks;
}
