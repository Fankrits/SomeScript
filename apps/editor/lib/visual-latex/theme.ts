import { EditorView } from "@codemirror/view";

const PROSE_FONT = '"Charter", "Georgia", "Cambria", "Times New Roman", serif';
const UI_FONT = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const MONO_FONT =
  "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)";

/**
 * Base theme for Visual LaTeX mode (`cm-vl-*` classes).
 *
 * Document layout rules are scoped under `&.cm-vl-doc` so source mode is never
 * affected. Uses `EditorView.baseTheme` and CSS variables falling back to
 * `inherit` / `currentColor` so it adapts cleanly to both `oneDark` and light
 * backgrounds.
 */
export const visualLatexThemeSpec: Parameters<typeof EditorView.baseTheme>[0] = {
  "&.cm-vl-doc .cm-scroller": {
    fontFamily: PROSE_FONT,
  },
  "&.cm-vl-doc .cm-content": {
    fontFamily: PROSE_FONT,
    fontSize: "1.0625em",
    lineHeight: "1.65",
    maxWidth: "46rem",
    width: "100%",
    margin: "0 auto",
    padding: "2.25rem 2.5rem 5rem",
    boxSizing: "border-box",
  },
  "&.cm-vl-doc .cm-line": {
    padding: "0 4px",
  },
  "&.cm-vl-doc .cm-gutters": {
    display: "none !important",
  },
  "&.cm-vl-doc .cm-activeLine": {
    backgroundColor: "var(--vl-active-line, color-mix(in srgb, currentColor 3.5%, transparent))",
    borderRadius: "4px",
  },

  ".cm-vl-mono": {
    fontFamily: MONO_FONT,
    fontSize: "0.88em",
  },

  "&.cm-vl-doc .cm-line.cm-vl-heading-line": {
    paddingTop: "0.65em",
    paddingBottom: "0.2em",
  },
  "&.cm-vl-doc .cm-line.cm-vl-heading-line-major": {
    paddingTop: "1.1em",
    paddingBottom: "0.28em",
  },
  ".cm-vl-heading": {
    fontWeight: "600",
    lineHeight: "1.3",
    color: "var(--vl-heading-color, inherit)",
  },
  ".cm-vl-heading-chapter": {
    fontSize: "1.7em",
    fontWeight: "700",
    letterSpacing: "-0.02em",
  },
  ".cm-vl-heading-1": {
    fontSize: "1.45em",
    fontWeight: "700",
    letterSpacing: "-0.015em",
  },
  ".cm-vl-heading-2": {
    fontSize: "1.22em",
    fontWeight: "600",
    letterSpacing: "-0.01em",
  },
  ".cm-vl-heading-3": {
    fontSize: "1.08em",
    fontWeight: "600",
  },
  ".cm-vl-heading-4": {
    fontSize: "1em",
    fontWeight: "600",
    fontStyle: "italic",
  },

  ".cm-vl-bold": {
    fontWeight: "700",
  },
  ".cm-vl-italic": {
    fontStyle: "italic",
  },
  ".cm-vl-emph": {
    fontStyle: "italic",
  },
  ".cm-vl-underline": {
    textDecoration: "underline",
    textUnderlineOffset: "3px",
  },
  ".cm-vl-code": {
    fontFamily: MONO_FONT,
    fontSize: "0.88em",
    padding: "1px 4px",
    borderRadius: "3px",
    backgroundColor: "var(--vl-code-bg, color-mix(in srgb, currentColor 10%, transparent))",
  },
  ".cm-vl-smallcaps": {
    fontVariantCaps: "small-caps",
    letterSpacing: "0.03em",
  },

  ".cm-vl-preamble-wrap": {
    display: "flex",
    justifyContent: "flex-start",
    paddingBottom: "0.9rem",
  },
  ".cm-vl-preamble-chip": {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    padding: "3px 11px",
    borderRadius: "999px",
    fontSize: "0.78em",
    lineHeight: "1.5",
    fontFamily: UI_FONT,
    color: "color-mix(in srgb, currentColor 65%, transparent)",
    backgroundColor: "color-mix(in srgb, currentColor 5%, transparent)",
    border: "1px solid color-mix(in srgb, currentColor 13%, transparent)",
    cursor: "pointer",
    userSelect: "none",
    transition: "background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease",
  },
  ".cm-vl-preamble-chip:hover": {
    backgroundColor: "color-mix(in srgb, currentColor 10%, transparent)",
    borderColor: "color-mix(in srgb, currentColor 24%, transparent)",
    color: "color-mix(in srgb, currentColor 88%, transparent)",
  },
  ".cm-vl-preamble-icon": {
    width: "13px",
    height: "13px",
    opacity: "0.75",
    flexShrink: "0",
  },

  ".cm-vl-title-block": {
    textAlign: "center",
    padding: "1rem 1rem 1.3rem",
    // No vertical margin on block widget roots: CodeMirror can't measure it.
    borderBottom: "1px solid color-mix(in srgb, currentColor 12%, transparent)",
    cursor: "pointer",
  },
  ".cm-vl-title-block:hover .cm-vl-title-heading": {
    opacity: "0.86",
  },
  ".cm-vl-title-heading": {
    fontSize: "1.85em",
    fontWeight: "700",
    lineHeight: "1.22",
    letterSpacing: "-0.02em",
    marginBottom: "0.35rem",
    color: "var(--vl-heading-color, inherit)",
  },
  ".cm-vl-title-untitled": {
    opacity: "0.45",
    fontStyle: "italic",
  },
  ".cm-vl-title-author": {
    fontSize: "1.02em",
    opacity: "0.82",
    lineHeight: "1.45",
  },
  ".cm-vl-title-date": {
    fontSize: "0.88em",
    opacity: "0.62",
    marginTop: "0.2rem",
  },

  ".cm-vl-section-label": {
    paddingLeft: "1.75rem",
    paddingTop: "0.65rem",
    paddingBottom: "0.15rem",
    fontSize: "0.76em",
    fontWeight: "700",
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    fontFamily: UI_FONT,
    color: "color-mix(in srgb, currentColor 60%, transparent)",
    cursor: "pointer",
  },
  "&.cm-vl-doc .cm-line.cm-vl-abstract-line": {
    paddingLeft: "1.75rem",
    paddingRight: "1.75rem",
    fontSize: "0.95em",
    color: "color-mix(in srgb, currentColor 90%, transparent)",
  },

  "&.cm-vl-doc .cm-line.cm-vl-center-line": { textAlign: "center" },
  "&.cm-vl-doc .cm-line.cm-vl-right-line": { textAlign: "right" },
  "&.cm-vl-doc .cm-line.cm-vl-quote-line": {
    paddingLeft: "2rem",
    paddingRight: "2rem",
    fontStyle: "italic",
  },
  "&.cm-vl-doc .cm-line.cm-vl-theorem-line": {
    paddingLeft: "1.75rem",
    borderLeft: "2px solid color-mix(in srgb, currentColor 18%, transparent)",
  },

  "&.cm-vl-doc .cm-line.cm-vl-list-depth-1": {
    paddingLeft: "1.5em",
  },
  "&.cm-vl-doc .cm-line.cm-vl-list-depth-2": {
    paddingLeft: "3em",
  },
  "&.cm-vl-doc .cm-line.cm-vl-list-depth-3": {
    paddingLeft: "4.5em",
  },
  "&.cm-vl-doc .cm-line.cm-vl-list-depth-4": {
    paddingLeft: "6em",
  },
  ".cm-vl-list-bullet, .cm-vl-list-number": {
    display: "inline-block",
    minWidth: "1.15em",
    marginRight: "0.2em",
    fontWeight: "600",
    fontFamily: UI_FONT,
    color: "var(--vl-list-marker, color-mix(in srgb, currentColor 72%, transparent))",
    userSelect: "none",
    cursor: "pointer",
  },

  ".cm-vl-pill": {
    borderRadius: "4px",
    padding: "0 5px",
    fontSize: "0.86em",
    fontFamily: UI_FONT,
    backgroundColor: "var(--vl-pill-bg, color-mix(in srgb, currentColor 10%, transparent))",
    border: "1px solid var(--vl-pill-border, color-mix(in srgb, currentColor 18%, transparent))",
  },
  ".cm-vl-pill-widget": {
    cursor: "pointer",
    display: "inline-block",
    lineHeight: "1.35",
  },
  ".cm-vl-cite": {
    backgroundColor: "var(--vl-cite-bg, color-mix(in srgb, #61afef 14%, transparent))",
    borderColor: "var(--vl-cite-border, color-mix(in srgb, #61afef 32%, transparent))",
  },
  ".cm-vl-ref": {
    backgroundColor: "var(--vl-ref-bg, color-mix(in srgb, #98c379 14%, transparent))",
    borderColor: "var(--vl-ref-border, color-mix(in srgb, #98c379 32%, transparent))",
  },
  ".cm-vl-label": {
    backgroundColor: "var(--vl-label-bg, color-mix(in srgb, #e5c07b 14%, transparent))",
    borderColor: "var(--vl-label-border, color-mix(in srgb, #e5c07b 32%, transparent))",
  },
  ".cm-vl-label.cm-vl-pill-widget": {
    marginLeft: "0.35em",
    verticalAlign: "middle",
  },

  ".cm-vl-comment": {
    opacity: "0.58",
    fontStyle: "italic",
    fontFamily: MONO_FONT,
    fontSize: "0.86em",
  },

  ".cm-vl-math-inline": {
    display: "inline-block",
    verticalAlign: "middle",
    padding: "0 2px",
    borderRadius: "3px",
    cursor: "pointer",
  },
  ".cm-vl-math-inline:hover, .cm-vl-math-block:hover": {
    backgroundColor: "var(--vl-math-hover, color-mix(in srgb, currentColor 7%, transparent))",
  },
  ".cm-vl-math-block": {
    display: "block",
    textAlign: "center",
    padding: "0.9em 0.5em",
    borderRadius: "6px",
    overflowX: "auto",
    cursor: "pointer",
  },
  ".cm-vl-math-pending": {
    opacity: "0.75",
    fontFamily: MONO_FONT,
  },
  ".cm-vl-math-error": {
    color: "var(--destructive, #e06c75)",
    backgroundColor: "color-mix(in srgb, var(--destructive, #e06c75) 12%, transparent)",
    border: "1px dashed color-mix(in srgb, var(--destructive, #e06c75) 45%, transparent)",
    borderRadius: "4px",
    padding: "1px 5px",
    fontFamily: MONO_FONT,
    whiteSpace: "pre-wrap",
  },

  ".cm-vl-image-wrap": {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "6px",
    margin: "0 auto",
    padding: "10px",
    width: "fit-content",
    maxWidth: "100%",
    borderRadius: "8px",
    backgroundColor: "var(--vl-image-bg, color-mix(in srgb, currentColor 4%, transparent))",
    border: "1px solid var(--vl-image-border, color-mix(in srgb, currentColor 12%, transparent))",
    cursor: "pointer",
  },
  ".cm-vl-image-inline": {
    display: "inline-flex",
    verticalAlign: "middle",
    margin: "0 4px",
    padding: "4px",
  },
  ".cm-vl-image": {
    maxWidth: "min(100%, 520px)",
    maxHeight: "340px",
    objectFit: "contain",
    borderRadius: "4px",
  },
  ".cm-vl-image-caption": {
    fontSize: "0.78em",
    opacity: "0.68",
    fontFamily: MONO_FONT,
  },
  ".cm-vl-image-placeholder": {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    padding: "8px 14px",
    margin: "4px 0",
    borderRadius: "8px",
    border: "1px dashed var(--vl-image-border, color-mix(in srgb, currentColor 22%, transparent))",
    backgroundColor: "var(--vl-image-bg, color-mix(in srgb, currentColor 4%, transparent))",
    fontSize: "0.84em",
    fontFamily: UI_FONT,
    cursor: "pointer",
  },
  ".cm-vl-image-placeholder-block": {
    display: "flex",
    width: "fit-content",
    margin: "0 auto",
  },
  ".cm-vl-image-placeholder-badge": {
    fontWeight: "600",
    opacity: "0.72",
  },
  ".cm-vl-image-placeholder-path": {
    fontFamily: MONO_FONT,
    opacity: "0.88",
  },

  "&.cm-vl-doc .cm-line.cm-vl-caption-line": {
    textAlign: "center",
    fontSize: "0.9em",
    paddingTop: "0.15rem",
    paddingBottom: "0.75rem",
    color: "color-mix(in srgb, currentColor 82%, transparent)",
  },
  ".cm-vl-caption-prefix": {
    fontWeight: "700",
  },
  ".cm-vl-caption": {
    fontStyle: "normal",
  },
};

export const visualLatexTheme = EditorView.baseTheme(visualLatexThemeSpec);
