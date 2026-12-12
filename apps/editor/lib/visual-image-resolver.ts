/**
 * Pure project-relative image path resolver for the Visual-mode plugin
 * (`@/lib/visual-latex`, option `resolveImage`).
 *
 * No Node built-ins (`path`), so it bundles in Next.js client code and
 * Tauri's Vite build. Pass the raw `\includegraphics` argument as `relPath`;
 * `..` that would escape the project root returns `null`.
 */

/**
 * Standard LaTeX `graphicx` extension probe order when `\includegraphics`
 * omits the file extension, covering raster/vector formats served by
 * `/api/files` (`apps/editor/app/api/files/route.ts`).
 */
export const GRAPHICX_EXTENSIONS = [".png", ".jpg", ".jpeg", ".pdf", ".svg"] as const;

const KNOWN_IMAGE_EXTENSIONS = new Set<string>([...GRAPHICX_EXTENSIONS, ".gif", ".webp", ".eps"]);

const URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export interface ResolveImageUrlOptions {
  /** Active project ID (defaults to `"default"`). */
  projectId?: string;
  /**
   * Optional main `.tex` file path (project-relative, e.g. `"main.tex"` or
   * `"paper/main.tex"`). When `projectFiles` is supplied and no match is found
   * relative to `currentDocPath`, probing falls back to `mainFilePath`'s
   * directory (or project root `""` when omitted), matching how TeX resolves
   * `\includegraphics` inside `\input`ted files.
   */
  mainFilePath?: string;
}

function buildFilesUrl(projectRelPath: string, projectId: string): string {
  // Matches ImageViewer (apps/editor/components/editor/image-viewer.tsx:19):
  // /api/files sets Cache-Control: no-store on image responses, so no cache-buster is needed.
  return `/api/files?path=${encodeURIComponent(projectRelPath)}&projectId=${encodeURIComponent(projectId)}`;
}

function dirSegments(docPath: string): string[] | null {
  const trimmed = docPath.trim();
  if (!trimmed) return [];
  if (trimmed.includes("\0") || trimmed.includes("\\") || URI_SCHEME_RE.test(trimmed)) {
    return null;
  }

  const normalized = trimmed.replace(/^\/+/, "");
  if (!normalized) return [];

  const isDir = normalized.endsWith("/");
  const rawSegments = normalized.split("/");
  const dirRaw = isDir ? rawSegments : rawSegments.slice(0, -1);

  const stack: string[] = [];
  for (const segment of dirRaw) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(segment);
    }
  }
  return stack;
}

function normalizeRelativePath(baseSegments: readonly string[], relPath: string): string | null {
  const stack = [...baseSegments];
  const segments = relPath.split("/");
  const last = segments[segments.length - 1];
  if (!last || last === "." || last === "..") return null;

  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(segment);
    }
  }

  return stack.length > 0 ? stack.join("/") : null;
}

function hasKnownImageExtension(filePath: string): boolean {
  const slashIdx = filePath.lastIndexOf("/");
  const basename = slashIdx >= 0 ? filePath.slice(slashIdx + 1) : filePath;
  const dotIdx = basename.lastIndexOf(".");
  if (dotIdx <= 0) return false;
  return KNOWN_IMAGE_EXTENSIONS.has(basename.slice(dotIdx).toLowerCase());
}

function probeCandidate(candidate: string, fileSet: ReadonlySet<string>): string | null {
  if (fileSet.has(candidate)) return candidate;
  if (hasKnownImageExtension(candidate)) return null;

  for (const ext of GRAPHICX_EXTENSIONS) {
    const withExt = `${candidate}${ext}`;
    if (fileSet.has(withExt)) return withExt;
  }
  return null;
}

/**
 * Resolves a LaTeX `\includegraphics` path into a browser-readable `/api/files`
 * URL, or returns `null` when the path is invalid, external, escapes the
 * project root, or cannot be matched against `projectFiles`.
 */
export function resolveImageUrl(
  relPath: string,
  currentDocPath: string,
  projectFiles?: readonly string[] | ReadonlySet<string>,
  options: ResolveImageUrlOptions = {},
): string | null {
  const trimmed = relPath.trim();
  if (!trimmed) return null;

  // Reject NUL bytes, Windows separators, absolute paths, and URI/drive schemes.
  // External URLs (https:, data:, blob:) are handled upstream by codemirror-visual-markup.
  if (
    trimmed.includes("\0") ||
    trimmed.includes("\\") ||
    trimmed.startsWith("/") ||
    trimmed.endsWith("/") ||
    URI_SCHEME_RE.test(trimmed)
  ) {
    return null;
  }

  const docBase = dirSegments(currentDocPath);
  if (docBase === null) return null;

  const docCandidate = normalizeRelativePath(docBase, trimmed);
  if (docCandidate === null) return null;

  const projectId = options.projectId || "default";

  if (projectFiles === undefined) {
    return buildFilesUrl(docCandidate, projectId);
  }

  const fileSet = projectFiles instanceof Set ? projectFiles : new Set(projectFiles);
  const docMatch = probeCandidate(docCandidate, fileSet);
  if (docMatch !== null) {
    return buildFilesUrl(docMatch, projectId);
  }

  const mainBase = dirSegments(options.mainFilePath ?? "");
  if (mainBase !== null && mainBase.join("/") !== docBase.join("/")) {
    const mainCandidate = normalizeRelativePath(mainBase, trimmed);
    if (mainCandidate !== null) {
      const mainMatch = probeCandidate(mainCandidate, fileSet);
      if (mainMatch !== null) {
        return buildFilesUrl(mainMatch, projectId);
      }
    }
  }

  return null;
}
