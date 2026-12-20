export interface DiffLine {
  type: "same" | "add" | "del";
  text: string;
}

/**
 * Compact LCS-based line diff helper for Canvas code/artifact revision comparison.
 */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.replace(/\r\n/g, "\n").split("\n");
  const b = after.replace(/\r\n/g, "\n").split("\n");
  const m = a.length;
  const n = b.length;

  // Guard huge artifacts with simple fallback
  if (m * n > 90_000) {
    return [
      ...a.slice(0, 60).map((text) => ({ type: "del" as const, text })),
      ...b.slice(0, 60).map((text) => ({ type: "add" as const, text })),
    ];
  }

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        row[j] = 1 + nextRow[j + 1]!;
      } else {
        row[j] = Math.max(nextRow[j]!, row[j + 1]!);
      }
    }
  }

  const diff: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      diff.push({ type: "same", text: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      diff.push({ type: "del", text: a[i]! });
      i++;
    } else {
      diff.push({ type: "add", text: b[j]! });
      j++;
    }
  }
  while (i < m) {
    diff.push({ type: "del", text: a[i++]! });
  }
  while (j < n) {
    diff.push({ type: "add", text: b[j++]! });
  }

  return diff;
}
