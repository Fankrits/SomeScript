/**
 * Lightweight client-side BibTeX (`.bib`) key and title extractor.
 *
 * No BibTeX parser library exists in `apps/editor`'s dependency tree, and this
 * runs directly in the browser / Tauri webview against `/api/files` text
 * responses without modifying `package.json`. Follows the standard BibTeX
 * `@type{key, ...}` / `@type(key, ...)` record grammar with brace/quote
 * balancing and skips `@comment`, `@preamble`, and `@string` entries.
 */

export interface BibtexEntry {
  key: string;
  entryType: string;
  title?: string;
  sourceFile?: string;
}

const SKIP_ENTRY_TYPES = new Set(["comment", "preamble", "string"]);

/** Return sorted project-relative `.bib` paths. */
export function collectBibFiles(paths: readonly string[]): string[] {
  return paths.filter((p) => p.toLowerCase().endsWith(".bib")).toSorted();
}

function skipWhitespace(src: string, idx: number): number {
  let i = idx;
  while (i < src.length && /\s/.test(src[i])) i++;
  return i;
}

/**
 * Find the matching `}` or `)` for an entry opened at `openIdx`, respecting
 * nested `{...}` groups and `"..."` strings (with `\"` escapes).
 */
function findEntryEnd(src: string, openIdx: number, closeDelim: string): number {
  let braceDepth = closeDelim === "}" ? 1 : 0;
  let parenDepth = closeDelim === ")" ? 1 : 0;
  let inQuotes = false;

  for (let i = openIdx + 1; i < src.length; i++) {
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length) {
      i++;
      continue;
    }
    if (inQuotes) {
      if (ch === '"') inQuotes = false;
      continue;
    }
    if (ch === '"' && braceDepth === (closeDelim === "}" ? 1 : 0)) {
      inQuotes = true;
      continue;
    }
    if (ch === "{") {
      braceDepth++;
    } else if (ch === "}") {
      braceDepth--;
      if (closeDelim === "}" && braceDepth === 0) return i;
    } else if (ch === "(") {
      parenDepth++;
    } else if (ch === ")") {
      parenDepth--;
      if (closeDelim === ")" && parenDepth === 0) return i;
    }
  }
  return -1;
}

function cleanBibtexTitle(raw: string): string | undefined {
  let out = "";
  let inQuotes = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1];
      // Preserve escaped braces / quotes; keep other commands readable.
      if (next === "{" || next === "}" || next === '"') {
        out += next;
        i++;
        continue;
      }
      out += ch;
      continue;
    }
    if (ch === '"' && !inQuotes) {
      inQuotes = true;
      continue;
    }
    if (ch === '"' && inQuotes) {
      inQuotes = false;
      continue;
    }
    if (ch === "{" || ch === "}") continue;
    out += ch;
  }
  const normalized = out.replace(/\s+/g, " ").trim();
  return normalized.length > 0 ? normalized : undefined;
}

/**
 * Extract the `title` field from the body of a BibTeX entry (everything after
 * the opening delimiter and citation key comma).
 */
function extractTitleField(fieldsBody: string): string | undefined {
  let i = 0;
  const len = fieldsBody.length;

  while (i < len) {
    i = skipWhitespace(fieldsBody, i);
    if (i >= len) break;
    if (fieldsBody[i] === ",") {
      i++;
      continue;
    }

    const nameStart = i;
    while (i < len && /[a-zA-Z0-9_:-]/.test(fieldsBody[i])) i++;
    const fieldName = fieldsBody.slice(nameStart, i).toLowerCase();

    i = skipWhitespace(fieldsBody, i);
    if (fieldsBody[i] !== "=") {
      // Malformed fragment — advance past next comma at top level.
      while (i < len && fieldsBody[i] !== ",") i++;
      continue;
    }
    i = skipWhitespace(fieldsBody, i + 1);

    // Read field value (supports braced, quoted, bare, and `#`-concatenated parts)
    const parts: string[] = [];
    while (i < len) {
      i = skipWhitespace(fieldsBody, i);
      if (i >= len || fieldsBody[i] === ",") break;

      const ch = fieldsBody[i];
      if (ch === "{") {
        let depth = 1;
        const start = i + 1;
        i++;
        while (i < len && depth > 0) {
          if (fieldsBody[i] === "\\" && i + 1 < len) {
            i += 2;
            continue;
          }
          if (fieldsBody[i] === "{") depth++;
          else if (fieldsBody[i] === "}") depth--;
          i++;
        }
        const end = depth === 0 ? i - 1 : i;
        parts.push(fieldsBody.slice(start, end));
      } else if (ch === '"') {
        const start = i + 1;
        i++;
        let braceDepth = 0;
        while (i < len) {
          if (fieldsBody[i] === "\\" && i + 1 < len) {
            i += 2;
            continue;
          }
          if (fieldsBody[i] === "{") braceDepth++;
          else if (fieldsBody[i] === "}" && braceDepth > 0) braceDepth--;
          else if (fieldsBody[i] === '"' && braceDepth === 0) break;
          i++;
        }
        parts.push(fieldsBody.slice(start, i));
        if (i < len && fieldsBody[i] === '"') i++;
      } else {
        const start = i;
        while (i < len && fieldsBody[i] !== "," && fieldsBody[i] !== "#") i++;
        const bare = fieldsBody.slice(start, i).trim();
        if (bare) parts.push(bare);
      }

      i = skipWhitespace(fieldsBody, i);
      if (fieldsBody[i] === "#") {
        i++;
        continue;
      }
      break;
    }

    if (fieldName === "title") {
      return cleanBibtexTitle(parts.join(" "));
    }

    while (i < len && fieldsBody[i] !== ",") i++;
  }

  return undefined;
}

/** Parse BibTeX entries (citation key, entry type, and optional cleaned title). */
export function parseBibtexEntries(content: string, sourceFile?: string): BibtexEntry[] {
  const entries: BibtexEntry[] = [];
  let i = 0;

  while (i < content.length) {
    const ch = content[i];
    if (ch === "%") {
      const nl = content.indexOf("\n", i);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }
    if (ch !== "@") {
      i++;
      continue;
    }

    const typeStart = i + 1;
    let j = typeStart;
    while (j < content.length && /[a-zA-Z0-9_-]/.test(content[j])) j++;
    const entryType = content.slice(typeStart, j).toLowerCase();
    j = skipWhitespace(content, j);

    const openChar = content[j];
    if (!entryType || (openChar !== "{" && openChar !== "(")) {
      i = j > i ? j : i + 1;
      continue;
    }

    const closeDelim = openChar === "{" ? "}" : ")";
    const endIdx = findEntryEnd(content, j, closeDelim);
    if (endIdx === -1) {
      i = j + 1;
      continue;
    }

    if (!SKIP_ENTRY_TYPES.has(entryType)) {
      const body = content.slice(j + 1, endIdx);
      const commaIdx = body.indexOf(",");
      if (commaIdx > 0) {
        const key = body.slice(0, commaIdx).trim();
        if (key && !/\s/.test(key)) {
          const title = extractTitleField(body.slice(commaIdx + 1));
          entries.push({
            key,
            entryType,
            ...(title ? { title } : {}),
            ...(sourceFile ? { sourceFile } : {}),
          });
        }
      }
    }

    i = endIdx + 1;
  }

  return entries;
}

/**
 * Fetch and parse BibTeX entries from all `.bib` files in a project using the
 * existing `/api/files` text endpoint.
 */
export async function fetchProjectBibEntries(
  projectId: string,
  bibPaths: readonly string[],
): Promise<BibtexEntry[]> {
  if (bibPaths.length === 0) return [];

  const results = await Promise.allSettled(
    bibPaths.map(async (path) => {
      const res = await fetch(
        `/api/files?path=${encodeURIComponent(path)}&projectId=${encodeURIComponent(projectId)}`,
      );
      if (!res.ok) return [] as BibtexEntry[];
      const data = (await res.json()) as { content?: unknown };
      if (typeof data.content !== "string") return [] as BibtexEntry[];
      return parseBibtexEntries(data.content, path);
    }),
  );

  const seen = new Set<string>();
  const entries: BibtexEntry[] = [];
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const entry of r.value) {
      if (seen.has(entry.key)) continue;
      seen.add(entry.key);
      entries.push(entry);
    }
  }
  return entries;
}
