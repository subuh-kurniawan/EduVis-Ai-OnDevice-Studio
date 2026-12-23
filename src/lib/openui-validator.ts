import generatedSpec from "@/generated/spec.json";
import { createParser, mergeStatements } from "@openuidev/lang-core";

const rawSchema = generatedSpec.schema;
const jsonSchema = rawSchema as {
  $defs?: Record<
    string,
    {
      properties?: Record<string, Record<string, unknown>>;
      required?: string[];
    }
  >;
  definitions?: Record<
    string,
    {
      properties?: Record<string, Record<string, unknown>>;
      required?: string[];
    }
  >;
};
const parser = createParser(rawSchema as Parameters<typeof createParser>[0]);

interface ComponentParamMeta {
  name: string;
  required: boolean;
  type?: string;
  itemType?: string;
  enumValues?: unknown[];
  isArray?: boolean;
}

const COMPONENT_META: Record<string, ComponentParamMeta[]> = (() => {
  const defs = jsonSchema.$defs ?? jsonSchema.definitions ?? {};
  const map: Record<string, ComponentParamMeta[]> = {};
  for (const [name, schema] of Object.entries(defs)) {
    if (!schema || typeof schema !== "object" || !schema.properties) continue;
    const reqSet = new Set(Array.isArray(schema.required) ? schema.required : []);
    map[name] = Object.entries(schema.properties).map(([propName, propSchema]) => {
      const p = propSchema && typeof propSchema === "object" ? propSchema : {};
      const enumValues = Array.isArray(p.enum)
        ? p.enum
        : "const" in p
          ? [p.const]
          : undefined;
      const type = typeof p.type === "string" ? p.type : undefined;
      const items = p.items && typeof p.items === "object"
        ? (p.items as Record<string, unknown>)
        : undefined;
      return {
        name: propName,
        required: reqSet.has(propName),
        type,
        itemType: typeof items?.type === "string" ? items.type : undefined,
        enumValues,
        isArray: type === "array",
      };
    });
  }
  return map;
})();

const COMPONENT_PROP_ORDER: Record<string, string[]> = Object.fromEntries(
  Object.entries(COMPONENT_META).map(([name, params]) => [name, params.map((p) => p.name)]),
);

const COMPONENT_ALIASES: Record<string, string> = {
  Stack: "Col",
  VStack: "Col",
  Column: "Col",
  HStack: "Row",
  Heading: "Title",
  Paragraph: "Text",
  MetricCard: "StatCard",
  KpiCard: "StatCard",
};

export interface OpenUIValidationResult {
  valid: boolean;
  source: string;
  errors: string[];
  repaired: boolean;
}

function findMatchingParen(source: string, openParen: number): number {
  let depth = 0;
  let inStr: string | null = null;
  let escaped = false;

  for (let i = openParen; i < source.length; i++) {
    const ch = source[i]!;
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") inStr = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      depth--;
      if (depth === 0 && ch === ")") return i;
    }
  }

  return -1;
}

function splitTopLevelArgs(inner: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inStr: string | null = null;
  let escaped = false;
  let start = 0;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") inStr = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = inner.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function normalizeSmartQuotes(source: string): string {
  return source.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
}

/**
 * Strips `// ...` and `# ...` comments outside string literals, and removes
 * stray trailing quotes mistakenly appended after number literals (e.g. `padding=15"`).
 */
function preprocessOpenUISource(source: string): string {
  const normalized = normalizeSmartQuotes(source);
  let out = "";
  let inStr: string | null = null;
  let escaped = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (inStr) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }

    if (ch === "/" && normalized[i + 1] === "/") {
      while (i < normalized.length && normalized[i] !== "\n") i++;
      if (i < normalized.length) out += "\n";
      continue;
    }

    if (ch === "#") {
      while (i < normalized.length && normalized[i] !== "\n") i++;
      if (i < normalized.length) out += "\n";
      continue;
    }

    if (ch === '"') {
      const lookbehind = out.slice(-32);
      const lookahead = normalized.slice(i + 1);
      if (/(?:[:=,(\s]|^)-?\d+(?:\.\d+)?$/.test(lookbehind) && /^\s*[,)\]]/.test(lookahead)) {
        continue;
      }
      inStr = ch;
      out += ch;
      continue;
    }

    if (ch === "'") {
      inStr = ch;
      out += ch;
      continue;
    }

    out += ch;
  }

  return out;
}

function repairComponentAliases(source: string): string {
  let out = source;
  for (const [alias, canonical] of Object.entries(COMPONENT_ALIASES)) {
    const regex = new RegExp(`(?<![A-Za-z0-9_])${alias}\\(`, "g");
    out = out.replace(regex, `${canonical}(`);
  }
  return out;
}

function repairMissingRoot(source: string): string {
  const trimmed = source.trim();
  if (/^\s*root\s*=/m.test(trimmed)) return trimmed;
  if (/^(Col|Row|Grid|Card|Carousel|Form|Table|Chart|List)\(/.test(trimmed)) {
    return `root = ${trimmed}`;
  }
  return trimmed;
}

/**
 * When a small on-device model writes `root = Col(gap="12", ...)` with no children array
 * and defines `kpi_section = Card(...)` below it without wiring them into `root`,
 * wire the orphaned top-level component symbols into `root`'s children automatically.
 */
function repairOrphanedRootChildren(source: string): string {
  const rootMatch = source.match(/^([ \t]*root\s*=\s*(Col|Row|Grid|Card)\s*\()/m);
  if (!rootMatch || rootMatch.index === undefined) return source;

  const openParen = rootMatch.index + rootMatch[0].length - 1;
  const closeParen = findMatchingParen(source, openParen);
  if (closeParen === -1) return source;

  const rootInner = source.slice(openParen + 1, closeParen).trim();
  if (rootInner.includes("[") || /children\s*=/.test(rootInner)) {
    return source;
  }

  const assignments = [...source.matchAll(/^[ \t]*([a-z_][a-zA-Z0-9_]*)\s*=\s*[A-Z][A-Za-z0-9_]*\s*\(/gm)];
  const definedVars = assignments
    .map((m) => m[1]!)
    .filter((name) => name !== "root");
  if (definedVars.length === 0) return source;

  // Exclude variables that are already referenced as arguments inside another variable's call
  const orphaned = definedVars.filter((name) => {
    const refRegex = new RegExp(`(?<![A-Za-z0-9_.])${name}(?![A-Za-z0-9_])`, "g");
    const matches = source.match(refRegex);
    return (matches?.length ?? 0) <= 1;
  });
  if (orphaned.length === 0) return source;

  const childrenExpr = `[${orphaned.join(", ")}]`;
  const newInner = rootInner ? `${childrenExpr}, ${rootInner}` : childrenExpr;
  return `${source.slice(0, openParen + 1)}${newInner}${source.slice(closeParen)}`;
}

function transformComponentCalls(
  source: string,
  transformCall: (compName: string, args: string[]) => string[],
): string {
  let out = "";
  let copiedThrough = 0;
  let inStr: string | null = null;
  let escaped = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      continue;
    }

    const before = i > 0 ? source[i - 1]! : "";
    if (before !== "@" && !/[A-Za-z0-9_]/.test(before) && /[A-Z]/.test(ch)) {
      const idMatch = /^[A-Z][A-Za-z0-9_]*\(/.exec(source.slice(i));
      if (idMatch) {
        const compName = idMatch[0].slice(0, -1);
        const openParen = i + compName.length;
        const closeParen = findMatchingParen(source, openParen);
        if (closeParen !== -1) {
          const inner = source.slice(openParen + 1, closeParen);
          const rawArgs = splitTopLevelArgs(inner);
          const recursedArgs = rawArgs.map((arg) => transformComponentCalls(arg, transformCall));
          const finalArgs = transformCall(compName, recursedArgs);

          out += `${source.slice(copiedThrough, i)}${compName}(${finalArgs.join(", ")})`;
          copiedThrough = closeParen + 1;
          i = closeParen;
        }
      }
    }
  }

  return out + source.slice(copiedThrough);
}

/**
 * Schema-driven repair converting Python/Swift-style named arguments
 * (e.g. `StatCard(label: "A", value: "B")`, `Col(children: [...], gap: 12)`)
 * into valid positional arguments using `library.toJSONSchema()` prop order.
 */
function repairNamedArgs(source: string): string {
  return transformComponentCalls(source, (compName, repairedArgs) => {
    const namedPattern = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*(?::|=(?!=))\s*([\s\S]+)$/;
    const hasNamed = repairedArgs.some((a) => namedPattern.test(a));
    const propOrder = COMPONENT_PROP_ORDER[compName];
    if (!hasNamed || !propOrder || propOrder.length === 0) return repairedArgs;

    const mapped: string[] = [];
    let nextPosIdx = 0;
    let validNamedMapping = true;

    for (const arg of repairedArgs) {
      const kv = namedPattern.exec(arg);
      if (kv) {
        const key = kv[1]!;
        const val = kv[2]!.trim();
        const schemaIdx = propOrder.indexOf(key);
        if (schemaIdx !== -1) {
          mapped[schemaIdx] = val;
          nextPosIdx = Math.max(nextPosIdx, schemaIdx + 1);
        } else {
          validNamedMapping = false;
          break;
        }
      } else {
        while (mapped[nextPosIdx] !== undefined) nextPosIdx++;
        mapped[nextPosIdx] = arg;
        nextPosIdx++;
      }
    }

    if (!validNamedMapping) return repairedArgs;

    const paramsMeta = COMPONENT_META[compName] ?? [];
    let lastDefined = -1;
    for (let k = mapped.length - 1; k >= 0; k--) {
      if (mapped[k] !== undefined) {
        lastDefined = k;
        break;
      }
    }
    const compact: string[] = [];
    let hasRequiredHole = false;
    for (let k = 0; k <= lastDefined; k++) {
      if (mapped[k] !== undefined) {
        compact.push(mapped[k]!);
      } else if (!paramsMeta[k]?.required) {
        compact.push("null");
      } else {
        hasRequiredHole = true;
        break;
      }
    }
    if (!hasRequiredHole && compact.length > 0) {
      return compact;
    }
    return repairedArgs.map((a) => a.replace(/^[a-zA-Z_][a-zA-Z0-9_]*\s*(?::|=(?!=))\s*/, ""));
  });
}

/**
 * Repairs `Table([[headers], [row1], ...])` into `Table([headers], [[row1], ...])`
 * using expression-aware bracket splitting (works even with variables/$bindings).
 */
function repairSingleArgTable(source: string): string {
  let cursor = 0;
  let out = "";

  while (cursor < source.length) {
    const idx = source.indexOf("Table(", cursor);
    if (idx === -1) {
      out += source.slice(cursor);
      break;
    }

    const prev = idx > 0 ? source[idx - 1]! : "";
    if (/[A-Za-z0-9_]/.test(prev)) {
      out += source.slice(cursor, idx + 6);
      cursor = idx + 6;
      continue;
    }

    out += source.slice(cursor, idx);
    const openParen = idx + 5;
    const closeParen = findMatchingParen(source, openParen);
    if (closeParen === -1) {
      out += source.slice(idx);
      break;
    }

    const inner = source.slice(openParen + 1, closeParen).trim();
    const topArgs = splitTopLevelArgs(inner);
    if (topArgs.length === 1 && inner.startsWith("[") && inner.endsWith("]")) {
      const innerElements = splitTopLevelArgs(inner.slice(1, -1).trim());
      if (
        innerElements.length >= 2 &&
        innerElements.every((el) => el.startsWith("[") && el.endsWith("]"))
      ) {
        const headersExpr = innerElements[0]!;
        const rowsExpr = `[${innerElements.slice(1).join(", ")}]`;
        out += `Table(${headersExpr}, ${rowsExpr})`;
        cursor = closeParen + 1;
        continue;
      }
    }

    out += source.slice(idx, closeParen + 1);
    cursor = closeParen + 1;
  }

  return out;
}

const ENUM_VALUE_ALIASES: Record<string, string[]> = {
  small: ["sm"],
  medium: ["md"],
  large: ["lg"],
  xlarge: ["xl"],
  "x-large": ["xl"],
  "2x-large": ["2xl"],
  "3x-large": ["3xl"],
  "space-between": ["between"],
  space_between: ["between"],
  spacebetween: ["between"],
  "flex-start": ["start"],
  flex_start: ["start"],
  left: ["start"],
  top: ["start"],
  "flex-end": ["end"],
  flex_end: ["end"],
  right: ["end"],
  bottom: ["end"],
  middle: ["center"],
  destructive: ["danger", "negative"],
  error: ["danger", "negative"],
  ok: ["success", "positive"],
  primary: ["accent", "primary"],
  brand: ["accent", "primary"],
  filled: ["solid", "soft"],
  default: ["neutral", "soft", "solid"],
  outlined: ["outline"],
  ordered: ["number"],
  numbered: ["number"],
  unordered: ["bullet"],
  disc: ["bullet"],
};

function parseLiteralArg(arg: string):
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  | { kind: "null" }
  | null {
  const t = arg.trim();
  if (t === "null") return { kind: "null" };
  if (t === "true") return { kind: "boolean", value: true };
  if (t === "false") return { kind: "boolean", value: false };
  if (/^-?\d+(?:\.\d+)?$/.test(t)) return { kind: "number", value: Number(t) };
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    const quote = t[0]!;
    let escaped = false;
    for (let i = 1; i < t.length - 1; i++) {
      const ch = t[i]!;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        return null;
      }
    }
    if (escaped) return null;
    const inner = t.slice(1, -1).replace(/\\(["'])/g, "$1");
    return { kind: "string", value: inner };
  }
  return null;
}

function sanitizeArgForParam(arg: string, meta: ComponentParamMeta): string {
  const trimmed = arg.trim();
  if (!trimmed || trimmed === "null") return trimmed;

  // Leave dynamic expressions ($var, @Action, Query(...), a + b) untouched
  const lit = parseLiteralArg(trimmed);
  const isComponentCall = /^[A-Z][A-Za-z0-9_]*\s*\(/.test(trimmed);
  if (!lit && !isComponentCall) return arg;

  if (meta.enumValues && meta.enumValues.length > 0) {
    if (!lit) {
      return !meta.required ? "null" : arg;
    }
    if (lit.kind === "null") return "null";

    const rawVal = lit.kind === "string" ? lit.value : String(lit.value);
    if (meta.enumValues.includes(lit.value)) return arg;

    const lower = rawVal.trim().toLowerCase();
    const ciMatch = meta.enumValues.find(
      (v) => typeof v === "string" && v.toLowerCase() === lower,
    );
    if (typeof ciMatch === "string") return JSON.stringify(ciMatch);

    const aliasTargets = ENUM_VALUE_ALIASES[lower];
    if (aliasTargets) {
      for (const target of aliasTargets) {
        if (meta.enumValues.includes(target)) return JSON.stringify(target);
      }
    }

    return !meta.required ? "null" : arg;
  }

  if (meta.type === "number") {
    if (lit?.kind === "number") return arg;
    if (lit?.kind === "string") {
      const m = lit.value.trim().match(/^(-?\d+(?:\.\d+)?)\s*(?:px|rem|em|%)?$/i);
      if (m) return m[1]!;
    }
    return !meta.required ? "null" : arg;
  }

  if (meta.type === "boolean") {
    if (lit?.kind === "boolean") return arg;
    if (lit?.kind === "string") {
      const lower = lit.value.trim().toLowerCase();
      if (lower === "true") return "true";
      if (lower === "false") return "false";
    }
    return !meta.required ? "null" : arg;
  }

  if (meta.type === "string" && lit && lit.kind !== "string" && lit.kind !== "null") {
    return JSON.stringify(String(lit.value));
  }

  return arg;
}

const LAYOUT_DIRECTION_WORDS = new Set([
  "vertical",
  "horizontal",
  "column",
  "col",
  "row",
  "stack",
  "vstack",
  "hstack",
]);

function isChildIdentifier(arg: string): boolean {
  const t = arg.trim();
  if (!/^[a-z_][A-Za-z0-9_]*$/.test(t)) return false;
  return t !== "null" && t !== "true" && t !== "false";
}

function wrapNodeArrayElements(arrayExpr: string): string {
  const t = arrayExpr.trim();
  if (!t.startsWith("[") || !t.endsWith("]")) return arrayExpr;
  const inner = t.slice(1, -1).trim();
  if (!inner) return "[]";
  const items = splitTopLevelArgs(inner);
  let changed = false;
  const fixed = items.map((item) => {
    const lit = parseLiteralArg(item);
    if (lit?.kind === "string") {
      changed = true;
      return `Text(${item.trim()})`;
    }
    return item;
  });
  return changed ? `[${fixed.join(", ")}]` : arrayExpr;
}

function isObjectLiteralArg(arg: string): boolean {
  const trimmed = arg.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return false;

  let depth = 0;
  let inStr: string | null = null;
  let escaped = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") inStr = ch;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth < 0 || (depth === 0 && i !== trimmed.length - 1)) return false;
    }
  }
  return depth === 0 && inStr === null;
}

/**
 * Schema-driven repair for positional OpenUI calls:
 * 1. Fixes swapped `(string, [children])` calls (e.g. `Col("vertical", [...])`, `Card("Title", [...])`)
 * 2. Wraps unwrapped leading children args (components, variable refs, or strings) in `[...]`
 * 3. Ensures any `children` array prop at any index (e.g. `ListItem(..., children)`) is an array of Nodes
 * 4. Drops excess args beyond component schema arity
 * 5. Coerces/normalizes literal types & enum aliases, nulling invalid optional props
 */
function repairSchemaArgs(source: string): string {
  return transformComponentCalls(source, (compName, initialArgs) => {
    const paramsMeta = COMPONENT_META[compName];
    if (!paramsMeta || paramsMeta.length === 0) return initialArgs;

    let args = initialArgs;

    // Card positional/named arguments from smaller models are sometimes swapped:
    // Card([children], "Uji Pemahaman Deskripsi Visual") -> Card([children], "soft")
    // Card("Judul", "Uji Pemahaman Deskripsi Visual") -> Card([Text("Judul")], "soft")
    if (compName === "Card" && args.length >= 2) {
      const first = args[0]!.trim();
      const second = args[1]!.trim();
      const secondLit = parseLiteralArg(second);
      if (
        secondLit?.kind === "string" &&
        !["outline", "soft"].includes(secondLit.value.trim().toLowerCase())
      ) {
        if (
          first.startsWith("[") ||
          /^[A-Z][A-Za-z0-9_]*\s*\(/.test(first) ||
          isChildIdentifier(first)
        ) {
          args = [first, '"soft"', ...args.slice(2)];
        } else {
          const firstLit = parseLiteralArg(first);
          if (firstLit?.kind === "string") {
            args = [`[Title(${first})]`, '"soft"', ...args.slice(2)];
          }
        }
      }
    }

    if (paramsMeta[0]?.name === "children" && paramsMeta[0]?.isArray && args.length >= 1) {
      const first = args[0]!.trim();
      if (!first.startsWith("[")) {
        const firstLit = parseLiteralArg(first);
        const second = args[1]?.trim() ?? "";

        // Case 1: Swapped string + [children], e.g. Col("vertical", [a, b]) or Card("Judul", [a, b])
        if (firstLit?.kind === "string" && second.startsWith("[") && second.endsWith("]")) {
          const lowerVal = firstLit.value.trim().toLowerCase();
          const secondInner = second.slice(1, -1).trim();
          const matchesProp1Enum = Boolean(
            paramsMeta[1]?.enumValues?.some(
              (v) =>
                typeof v === "string" &&
                (v.toLowerCase() === lowerVal ||
                  Boolean(ENUM_VALUE_ALIASES[lowerVal]?.includes(v))),
            ),
          );
          if (LAYOUT_DIRECTION_WORDS.has(lowerVal)) {
            args = [second, ...args.slice(2)];
          } else if (matchesProp1Enum) {
            args = [second, first, ...args.slice(2)];
          } else {
            const combined = secondInner ? `[Title(${first}), ${secondInner}]` : `[Title(${first})]`;
            args = [combined, ...args.slice(2)];
          }
        } else if (
          /^[A-Z][A-Za-z0-9_]*\s*\(/.test(first) ||
          isChildIdentifier(first) ||
          firstLit?.kind === "string"
        ) {
          // Case 2: Unwrapped leading children (components, variable identifiers, or bare strings)
          let childEnd = 0;
          const wrappedChildren: string[] = [];
          while (childEnd < args.length) {
            const cur = args[childEnd]!.trim();
            if (/^[A-Z][A-Za-z0-9_]*\s*\(/.test(cur) || isChildIdentifier(cur)) {
              wrappedChildren.push(cur);
              childEnd++;
              continue;
            }
            const curLit = parseLiteralArg(cur);
            if (curLit?.kind === "string") {
              // Stop before trailing optional enum/prop strings once we already have at least one child
              const nextMeta = paramsMeta[1];
              const curLower = curLit.value.trim().toLowerCase();
              const looksLikeEnumProp =
                childEnd > 0 &&
                Boolean(
                  nextMeta?.enumValues?.some(
                    (v) =>
                      typeof v === "string" &&
                      (v.toLowerCase() === curLower ||
                        Boolean(ENUM_VALUE_ALIASES[curLower]?.includes(v))),
                  ),
                );
              if (looksLikeEnumProp) break;
              wrappedChildren.push(`Text(${cur})`);
              childEnd++;
              continue;
            }
            break;
          }
          if (wrappedChildren.length > 0) {
            args = [`[${wrappedChildren.join(", ")}]`, ...args.slice(childEnd)];
          }
        }
      }
    }

    // Ensure every `children` array param at any index is a valid Node[] array
    args = args.map((arg, idx) => {
      const meta = paramsMeta[idx];
      if (!meta) return arg;
      const t = arg.trim();
      if (meta.isArray && meta.itemType === "object" && isObjectLiteralArg(t)) {
        return `[${t}]`;
      }
      if (meta.name !== "children" || !meta.isArray) return arg;
      if (!t || t === "null") return arg;
      if (t.startsWith("[") && t.endsWith("]")) {
        return wrapNodeArrayElements(t);
      }
      const lit = parseLiteralArg(t);
      if (lit?.kind === "string") return `[Text(${t})]`;
      if (/^[A-Z][A-Za-z0-9_]*\s*\(/.test(t) || isChildIdentifier(t)) return `[${t}]`;
      return arg;
    });

    if (compName === "List" && args.length >= 1) {
      const first = args[0]!.trim();
      if (first.startsWith("[") && first.endsWith("]")) {
        const items = splitTopLevelArgs(first.slice(1, -1));
        let changed = false;
        const fixedItems = items.map((item) => {
          const t = item.trim();
          if (t.startsWith("[") && t.endsWith("]")) {
            const innerParts = splitTopLevelArgs(t.slice(1, -1));
            if (innerParts.length === 1) {
              changed = true;
              return innerParts[0]!;
            }
            if (innerParts.length >= 2) {
              changed = true;
              return `ListItem(${innerParts[0]!}, ${innerParts[1]!})`;
            }
          }
          return item;
        });
        if (changed) {
          args = [`[${fixedItems.join(", ")}]`, ...args.slice(1)];
        }
      }
    }

    if (args.length > paramsMeta.length) {
      args = args.slice(0, paramsMeta.length);
    }

    args = args.map((arg, idx) => sanitizeArgForParam(arg, paramsMeta[idx]!));

    while (args.length > 0 && args[args.length - 1] === "null") {
      const lastIdx = args.length - 1;
      if (paramsMeta[lastIdx]?.required) break;
      args.pop();
    }

    return args;
  });
}

function isCleanParse(candidate: string): boolean {
  const reparsed = parser.parse(candidate);
  return (
    reparsed.root !== null &&
    !reparsed.meta.incomplete &&
    reparsed.meta.errors.length === 0
  );
}

export function validateOpenUISource(
  source: string,
  options?: { streaming?: boolean },
): OpenUIValidationResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return { valid: false, source: trimmed, errors: ["Konten OpenUI kosong."], repaired: false };
  }

  const initial = parser.parse(trimmed);
  const initialErrors = initial.meta.errors.map((e) => e.message);

  // During progressive streaming, allow rendering as soon as root is parseable and error-free
  if (options?.streaming) {
    if (initial.root !== null && initialErrors.length === 0) {
      return { valid: true, source: trimmed, errors: [], repaired: false };
    }
    const streamedCandidate = repairSchemaArgs(
      repairSingleArgTable(
        repairNamedArgs(
          repairOrphanedRootChildren(repairMissingRoot(repairComponentAliases(preprocessOpenUISource(trimmed)))),
        ),
      ),
    );
    if (streamedCandidate !== trimmed) {
      const reparsed = parser.parse(streamedCandidate);
      if (reparsed.root !== null && reparsed.meta.errors.length === 0) {
        return { valid: true, source: streamedCandidate, errors: [], repaired: true };
      }
    }
    return { valid: false, source: trimmed, errors: initialErrors, repaired: false };
  }

  if (initial.root !== null && !initial.meta.incomplete && initialErrors.length === 0) {
    return { valid: true, source: trimmed, errors: [], repaired: false };
  }

  // Composable repair pipeline
  const s1 = preprocessOpenUISource(trimmed);
  const s2 = repairComponentAliases(s1);
  const s3 = repairOrphanedRootChildren(repairMissingRoot(s2));
  const s4 = repairNamedArgs(s3);
  const s5 = repairSingleArgTable(s4);
  const s6 = repairSchemaArgs(s5);

  for (const candidate of [repairSingleArgTable(s1), s4, s5, s6]) {
    if (candidate !== trimmed && isCleanParse(candidate)) {
      return { valid: true, source: candidate, errors: [], repaired: true };
    }
  }

  const errors =
    initialErrors.length > 0
      ? initialErrors
      : initial.meta.incomplete
        ? ["Sintaks OpenUI belum lengkap."]
        : ["Root komponen OpenUI tidak ditemukan."];

  return { valid: false, source: trimmed, errors, repaired: false };
}

export interface OpenUIPatchMergeResult {
  source: string;
  merged: boolean;
}

/**
 * Merges an incremental OpenUI Lang patch (editMode) into a previous OpenUI program
 * using `@openuidev/lang-core`'s `mergeStatements`.
 * Only applies the merge when the incoming snippet is a partial patch (no `root =`
 * or references statements defined in `existingSource`) and the merged result parses cleanly.
 */
export function mergeOpenUIPatch(
  existingSource: string,
  patchSource: string,
): OpenUIPatchMergeResult {
  const existing = existingSource.trim();
  const patch = patchSource.trim();
  if (!existing || !patch) {
    return { source: patchSource, merged: false };
  }

  const hasExplicitRoot = /^\s*root\s*=/m.test(patch);
  const standaloneValid = hasExplicitRoot && isCleanParse(patch);
  if (standaloneValid) {
    return { source: patchSource, merged: false };
  }

  // Must look like at least one OpenUI Lang statement assignment (e.g. `header = ...` or `$x = ...`)
  const hasAssignment = /^\s*(?:\$[A-Za-z_]\w*|[A-Za-z_]\w*)\s*=/m.test(patch);
  if (!hasAssignment) {
    return { source: patchSource, merged: false };
  }

  try {
    const merged = mergeStatements(existing, patch, "root");
    if (merged && merged.trim() !== existing && merged.trim() !== patch) {
      const check = validateOpenUISource(merged);
      if (check.valid) {
        return { source: check.source, merged: true };
      }
    }
  } catch {
    // Fallback to raw patch source if mergeStatements cannot combine them
  }

  return { source: patchSource, merged: false };
}
