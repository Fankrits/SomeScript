/**
 * Visual (WYSIWYM, word-processor style) mode engine for CodeMirror 6 LaTeX.
 *
 * WHY CUSTOM (and not `codemirror-visual-markup`):
 * We evaluated https://github.com/TeXlyre/codemirror-visual-markup (MIT, commit 8a9f37a)
 * and rejected it for this editor because:
 *   1. It rebuilds decorations for the entire document on every keystroke and cursor
 *      move via `state.doc.toString()` and a custom scanner doing `source.slice(pos)`
 *      per backslash (O(N^2) on large documents).
 *   2. It conceals `\cite`, `\ref`, `\label`, `%` comments, and unknown `\begin{..}`
 *      environment names, and fails to treat `\verb` as verbatim.
 *   3. It hard-imports `mathlive` and `tex2typst`.
 *   4. Its concealment/atomic ranges conflict with `@replit/codemirror-vim` motions
 *      and `y-codemirror.next` collaborative editing.
 * Credit: inspired by `codemirror-visual-markup`'s live-preview concealment ideas
 * (MIT License, TeXlyre). No code was copied from it.
 *
 * HOST CSS REQUIREMENT FOR KATEX:
 * Grepping `apps/editor` and `apps/tauri` showed neither currently imports
 * `katex/dist/katex.min.css`. To render KaTeX glyphs/layout cleanly in Visual mode,
 * the host should import `katex/dist/katex.min.css` once at the app/shell level
 * (e.g., in `apps/editor/app/globals.css` and `apps/tauri/src/styles.css`, or in
 * `apps/editor/app/layout.tsx`) rather than inside this extension module.
 */

import {
  EditorSelection,
  type EditorState,
  type Extension,
  RangeSet,
  type RangeValue,
  StateField,
} from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import {
  buildVisualDecorations,
  collectVisualState,
  computeRevealLines,
  isPreambleRevealedInTokenMode,
  isSelectionTouching,
  type RevealTarget,
  type VisualLatexOptions,
} from "./decorations";
import { visualLatexTheme } from "./theme";
import { visualLatexEditing } from "./keymap";

export type { VisualLatexOptions };
export { buildVisualDecorations };

function setsEqual(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function computeRevealMask(state: EditorState, targets: readonly RevealTarget[]): string {
  if (targets.length === 0) return "";
  let mask = "";
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    if (isSelectionTouching(state, t.from, t.to)) {
      mask += `${i},`;
    }
  }
  return mask;
}

function createBlockStateField(
  options: VisualLatexOptions | undefined,
  revealMode: "token" | "line",
) {
  interface BlockFieldState {
    revealLines: Set<number>;
    revealMask: string;
    revealTargets: RevealTarget[];
    preambleOpened: boolean;
    preambleEnd: number | null;
    decorations: DecorationSet;
    atomicRanges: RangeSet<RangeValue>;
  }

  const buildForState = (
    state: EditorState,
    revealLines: Set<number>,
    preambleOpened: boolean,
  ): BlockFieldState => {
    const treeLen = syntaxTree(state).length;
    if (treeLen === 0) {
      return {
        revealLines,
        revealMask: "",
        revealTargets: [],
        preambleOpened,
        preambleEnd: null,
        decorations: Decoration.none,
        atomicRanges: RangeSet.empty,
      };
    }
    const res = collectVisualState(
      state,
      [{ from: 0, to: treeLen }],
      revealLines,
      options,
      "block",
      preambleOpened,
    );
    return {
      revealLines,
      revealMask: revealMode === "token" ? computeRevealMask(state, res.revealTargets) : "",
      revealTargets: res.revealTargets,
      preambleOpened,
      preambleEnd: res.preambleEnd,
      decorations: res.decorations,
      atomicRanges: res.atomicRanges,
    };
  };

  return StateField.define<BlockFieldState>({
    create(state) {
      const revealLines = revealMode === "line" ? computeRevealLines(state) : new Set<number>();
      const sel = state.selection;
      const initialOpened = sel.ranges.length > 1 || sel.main.from > 0 || !sel.main.empty;
      return buildForState(state, revealLines, initialOpened);
    },
    update(value, tr) {
      const treeChanged = syntaxTree(tr.state) !== syntaxTree(tr.startState);
      if (!tr.docChanged && !tr.selection && !treeChanged) {
        return value;
      }

      if (revealMode === "line") {
        const nextRevealLines = computeRevealLines(tr.state);
        if (!tr.docChanged && !treeChanged && setsEqual(value.revealLines, nextRevealLines)) {
          return value;
        }
        return buildForState(tr.state, nextRevealLines, false);
      }

      const nextPreambleOpened =
        value.preambleEnd === null
          ? false
          : value.preambleOpened
            ? isSelectionTouching(tr.state, 0, value.preambleEnd)
            : isPreambleRevealedInTokenMode(tr.state, value.preambleEnd, false);

      if (
        !tr.docChanged &&
        !treeChanged &&
        nextPreambleOpened === value.preambleOpened &&
        computeRevealMask(tr.state, value.revealTargets) === value.revealMask
      ) {
        return value;
      }

      return buildForState(tr.state, value.revealLines, nextPreambleOpened);
    },
    provide(field) {
      const decoFacet = EditorView.decorations.from(field, (value) => value.decorations);
      if (revealMode === "token") {
        return [
          decoFacet,
          EditorView.atomicRanges.of((view) => view.state.field(field).atomicRanges),
        ];
      }
      return decoFacet;
    },
  });
}

function createInlineViewPlugin(
  options: VisualLatexOptions | undefined,
  revealMode: "token" | "line",
) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      atomicRanges: RangeSet<RangeValue>;
      private revealLines: Set<number>;
      private revealTargets: RevealTarget[];
      private revealMask: string;

      constructor(view: EditorView) {
        this.revealLines = revealMode === "line" ? computeRevealLines(view.state) : new Set();
        const res = collectVisualState(
          view.state,
          view.visibleRanges,
          this.revealLines,
          options,
          "inline",
        );
        this.decorations = res.decorations;
        this.atomicRanges = res.atomicRanges;
        this.revealTargets = res.revealTargets;
        this.revealMask =
          revealMode === "token" ? computeRevealMask(view.state, this.revealTargets) : "";
      }

      update(update: ViewUpdate) {
        const treeChanged = syntaxTree(update.state) !== syntaxTree(update.startState);
        if (!update.docChanged && !update.viewportChanged && !update.selectionSet && !treeChanged) {
          return;
        }

        if (revealMode === "line") {
          const nextRevealLines = computeRevealLines(update.state);
          if (
            !update.docChanged &&
            !update.viewportChanged &&
            !treeChanged &&
            setsEqual(this.revealLines, nextRevealLines)
          ) {
            return;
          }
          this.revealLines = nextRevealLines;
          const res = collectVisualState(
            update.state,
            update.view.visibleRanges,
            this.revealLines,
            options,
            "inline",
          );
          this.decorations = res.decorations;
          this.atomicRanges = res.atomicRanges;
          return;
        }

        const nextMask = computeRevealMask(update.state, this.revealTargets);
        if (
          !update.docChanged &&
          !update.viewportChanged &&
          !treeChanged &&
          nextMask === this.revealMask
        ) {
          return;
        }

        const res = collectVisualState(
          update.state,
          update.view.visibleRanges,
          this.revealLines,
          options,
          "inline",
        );
        this.decorations = res.decorations;
        this.atomicRanges = res.atomicRanges;
        this.revealTargets = res.revealTargets;
        this.revealMask = computeRevealMask(update.state, this.revealTargets);
      }
    },
    {
      decorations: (plugin) => plugin.decorations,
      provide:
        revealMode === "token"
          ? (plugin) =>
              EditorView.atomicRanges.of(
                (view) => view.plugin(plugin)?.atomicRanges ?? RangeSet.empty,
              )
          : undefined,
    },
  );
}

/**
 * Widgets change height after CodeMirror measured them (KaTeX renders and its
 * web fonts load late, images load). CodeMirror only re-measures on its own
 * updates, so its height map drifts and ArrowUp/Down skip lines. Re-measure
 * whenever the content's height actually changes.
 */
const remeasureOnResize = ViewPlugin.fromClass(
  class {
    private observer: ResizeObserver | null = null;
    private lastHeight = -1;

    constructor(view: EditorView) {
      if (typeof ResizeObserver !== "function") return;
      this.observer = new ResizeObserver((entries) => {
        const height = entries[entries.length - 1]?.contentRect.height ?? -1;
        if (height === this.lastHeight) return;
        this.lastHeight = height;
        view.requestMeasure();
      });
      this.observer.observe(view.contentDOM);
    }

    destroy() {
      this.observer?.disconnect();
    }
  },
);

const widgetClickJumpHandler = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
      return false;
    }
    const target = event.target;
    if (!(target instanceof Element)) return false;
    const jumpEl = target.closest("[data-vl-jump]");
    if (!jumpEl) return false;
    const raw = jumpEl.getAttribute("data-vl-jump");
    if (raw === null) return false;
    const pos = Number(raw);
    if (!Number.isFinite(pos) || pos < 0 || pos > view.state.doc.length) return false;

    view.focus();
    view.dispatch({
      selection: EditorSelection.cursor(pos),
      scrollIntoView: true,
    });
    return true;
  },
});

/**
 * Enable Visual (WYSIWYM, word-processor style) LaTeX decorations.
 * The host toggles Visual mode by adding/removing this extension.
 */
export function visualLatex(options?: VisualLatexOptions): Extension {
  const revealMode = options?.revealMode ?? "token";
  return [
    EditorView.editorAttributes.of({ class: "cm-vl-doc" }),
    visualLatexTheme,
    createBlockStateField(options, revealMode),
    createInlineViewPlugin(options, revealMode),
    widgetClickJumpHandler,
    remeasureOnResize,
    // "line" reveal is what the host picks for Vim users; Word-style keys stand down there.
    visualLatexEditing({ vim: revealMode === "line" }),
  ];
}
