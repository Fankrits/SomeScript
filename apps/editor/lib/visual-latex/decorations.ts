import { EditorState, Range, RangeSet, RangeValue } from "@codemirror/state";
import { Decoration, DecorationSet } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import {
  CaptionPrefixWidget,
  ImageWidget,
  ListMarkerWidget,
  MathWidget,
  type PillKind,
  PillWidget,
  PreambleWidget,
  SectionLabelWidget,
  SpaceWidget,
  TitleBlockWidget,
} from "./widgets";

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;

export interface VisualLatexOptions {
  /**
   * Resolve a LaTeX image path (from `\includegraphics{...}`) to a displayable
   * URL (e.g. blob URL, data URL, or `/api/files?...` URL). Returning `null`
   * renders a compact placeholder showing the path.
   */
  resolveImage?: (src: string) => string | null;
  /**
   * Reveal behavior when the cursor or selection moves:
   * - `"token"` (default): formatting/structural markup stays hidden (skipped via
   *   `atomicRanges`); object constructs (math, images, pills, preamble, etc.)
   *   reveal only when a selection is inside or touching them.
   * - `"line"`: any construct on a line touched by a selection reveals raw, with
   *   no `atomicRanges` (used when Vim mode is active).
   */
  revealMode?: "token" | "line";
}

export type DecorationMode = "all" | "inline" | "block";

export interface RevealTarget {
  from: number;
  to: number;
}

export interface VisualDecorationResult {
  decorations: DecorationSet;
  atomicRanges: RangeSet<RangeValue>;
  revealTargets: RevealTarget[];
  preambleEnd: number | null;
}

class AtomRangeValue extends RangeValue {}
const ATOM_VALUE = new AtomRangeValue();

const HEADING_CLASSES: Record<string, string> = {
  ChapterCtrlSeq: "cm-vl-heading cm-vl-heading-chapter",
  SectionCtrlSeq: "cm-vl-heading cm-vl-heading-1",
  SubSectionCtrlSeq: "cm-vl-heading cm-vl-heading-2",
  SubSubSectionCtrlSeq: "cm-vl-heading cm-vl-heading-3",
  ParagraphCtrlSeq: "cm-vl-heading cm-vl-heading-4",
};

const MAJOR_HEADING_CTRLS = new Set(["ChapterCtrlSeq", "SectionCtrlSeq"]);

const FORMAT_CLASSES: Record<string, string> = {
  TextBoldCommand: "cm-vl-bold",
  TextItalicCommand: "cm-vl-italic",
  EmphasisCommand: "cm-vl-emph",
  UnderlineCommand: "cm-vl-underline",
  TextTeletypeCommand: "cm-vl-code",
  TextSmallCapsCommand: "cm-vl-smallcaps",
};

const CITE_CMDS = new Set(["\\cite", "\\citep", "\\citet"]);
const REF_CMDS = new Set(["\\ref", "\\eqref"]);
const LABEL_CMDS = new Set(["\\label"]);

/**
 * Environments whose standalone `\begin`/`\end` lines are hidden and whose
 * body lines get a line class (and optionally a label, like "Abstract").
 * Starred names (`theorem*`) map to their base name.
 */
const BLOCK_ENVS: Record<string, { label?: string; lineClass: string }> = {
  abstract: { label: "Abstract", lineClass: "cm-vl-abstract-line" },
  center: { lineClass: "cm-vl-center-line" },
  flushleft: { lineClass: "cm-vl-left-line" },
  flushright: { lineClass: "cm-vl-right-line" },
  quote: { lineClass: "cm-vl-quote-line" },
  quotation: { lineClass: "cm-vl-quote-line" },
  verse: { lineClass: "cm-vl-quote-line" },
  theorem: { label: "Theorem", lineClass: "cm-vl-theorem-line" },
  lemma: { label: "Lemma", lineClass: "cm-vl-theorem-line" },
  proposition: { label: "Proposition", lineClass: "cm-vl-theorem-line" },
  corollary: { label: "Corollary", lineClass: "cm-vl-theorem-line" },
  definition: { label: "Definition", lineClass: "cm-vl-theorem-line" },
  remark: { label: "Remark", lineClass: "cm-vl-theorem-line" },
  example: { label: "Example", lineClass: "cm-vl-theorem-line" },
  proof: { label: "Proof", lineClass: "cm-vl-theorem-line" },
};

const SUPPORTED_MATH_ENVS = new Set([
  "equation",
  "equation*",
  "align",
  "align*",
  "gather",
  "gather*",
  "multline",
  "multline*",
]);

const SKIP_SUBTREE_NODES = new Set([
  "VerbCommand",
  "LstInlineCommand",
  "VerbatimEnvironment",
  "TikzPictureEnvironment",
  "TabularEnvironment",
  "TableEnvironment",
]);

const BLOCK_SKIP_NODES = new Set([
  "SectioningCommand",
  "TextBoldCommand",
  "TextItalicCommand",
  "EmphasisCommand",
  "UnderlineCommand",
  "TextTeletypeCommand",
  "TextSmallCapsCommand",
  "Cite",
  "Ref",
  "Comment",
  "Tilde",
  "LineBreak",
  "Item",
  "Normal",
  "Whitespace",
  "NewLine",
]);

const ITEMIZE_BULLETS = ["•", "◦", "▪"] as const;

interface ListFrame {
  kind: "itemize" | "enumerate" | "other";
  listNode: SyntaxNode;
  counter: number;
  initialized: boolean;
}

interface DocumentMeta {
  docClass: string | null;
  title: string | null;
  author: string | null;
  date: string | null;
  titleArgPos: number | null;
  preambleEnd: number | null;
  preambleJumpPos: number;
}

/**
 * Collect the 1-based line numbers touched by any selection range of the local
 * user. Used in `"line"` reveal mode.
 */
export function computeRevealLines(state: EditorState): Set<number> {
  const lines = new Set<number>();
  const { doc, selection } = state;
  for (const range of selection.ranges) {
    const startLine = doc.lineAt(range.from).number;
    const endLine = range.empty ? startLine : doc.lineAt(range.to).number;
    for (let line = startLine; line <= endLine; line++) {
      lines.add(line);
    }
  }
  return lines;
}

function isSpanRevealed(
  state: EditorState,
  from: number,
  to: number,
  revealLines: ReadonlySet<number>,
): boolean {
  if (revealLines.size === 0) return false;
  const startLine = state.doc.lineAt(from).number;
  const endLine = to > from ? state.doc.lineAt(to).number : startLine;
  for (let line = startLine; line <= endLine; line++) {
    if (revealLines.has(line)) return true;
  }
  return false;
}

export function isSelectionTouching(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) return true;
  }
  return false;
}

export function isPreambleRevealedInTokenMode(
  state: EditorState,
  preambleEnd: number,
  preambleOpened: boolean,
): boolean {
  if (preambleOpened) {
    return isSelectionTouching(state, 0, preambleEnd);
  }
  for (const range of state.selection.ranges) {
    if (range.from > 0 && range.from <= preambleEnd) return true;
    if (!range.empty && range.from <= preambleEnd && range.to >= 0) return true;
  }
  return false;
}

function isSingleLine(state: EditorState, from: number, to: number): boolean {
  return to <= state.doc.lineAt(from).to;
}

function isStandaloneOnLine(state: EditorState, from: number, to: number): boolean {
  const line = state.doc.lineAt(from);
  if (to > line.to) return false;
  return state.sliceDoc(line.from, from).trim() === "" && state.sliceDoc(to, line.to).trim() === "";
}

function hiddenLineSpan(state: EditorState, lineFrom: number, lineTo: number) {
  const docLen = state.doc.length;
  if (lineTo < docLen) {
    return { from: lineFrom, to: lineTo + 1 };
  }
  return { from: lineFrom, to: lineTo };
}

function isInsideNode(node: SyntaxNode, ancestorName: string): boolean {
  for (let cur = node.parent; cur; cur = cur.parent) {
    if (cur.name === ancestorName) return true;
  }
  return false;
}

function getEnvName(state: EditorState, beginOrEnd: SyntaxNode | null): string | null {
  const group = beginOrEnd?.getChild("EnvNameGroup");
  if (!group) return null;
  for (let c = group.firstChild; c; c = c.nextSibling) {
    if (c.name !== "OpenBrace" && c.name !== "CloseBrace") {
      return state.sliceDoc(c.from, c.to);
    }
  }
  return null;
}

function extractPlainLatexText(state: EditorState, root: SyntaxNode): string {
  const parts: string[] = [];

  const walk = (node: SyntaxNode) => {
    switch (node.name) {
      case "Normal":
      case "Whitespace":
      case "Number":
      case "MathChar":
        parts.push(state.sliceDoc(node.from, node.to));
        return;
      case "Tilde":
      case "NewLine":
        parts.push(" ");
        return;
      case "LineBreak":
        parts.push(", ");
        return;
      case "OpenBrace":
      case "CloseBrace":
        return;
      case "UnknownCommand": {
        const ctrl = node.getChild("CtrlSeq");
        const cmd = ctrl ? state.sliceDoc(ctrl.from, ctrl.to) : "";
        if (cmd === "\\and") {
          parts.push(" · ");
          return;
        }
        if (cmd === "\\today") {
          parts.push(
            new Date().toLocaleDateString("en-US", {
              year: "numeric",
              month: "long",
              day: "numeric",
            }),
          );
          return;
        }
        if (cmd === "\\thanks") {
          return;
        }
        for (let c: SyntaxNode | null = node.firstChild; c; c = c.nextSibling) {
          if (c.name !== "CtrlSeq") walk(c);
        }
        return;
      }
      case "TextBoldCommand":
      case "TextItalicCommand":
      case "EmphasisCommand":
      case "UnderlineCommand":
      case "TextTeletypeCommand":
      case "TextSmallCapsCommand": {
        const arg = node.getChild("TextArgument")?.getChild("LongArg");
        if (arg) walk(arg);
        return;
      }
      default: {
        if (!node.firstChild) {
          if (node.name.endsWith("CtrlSeq")) return;
          parts.push(state.sliceDoc(node.from, node.to));
          return;
        }
        for (let c: SyntaxNode | null = node.firstChild; c; c = c.nextSibling) {
          walk(c);
        }
      }
    }
  };

  walk(root);
  return parts.join("").replace(/\s+/g, " ").trim();
}

function readCommandTextArg(
  state: EditorState,
  cmdNode: SyntaxNode,
): { text: string; pos: number } | null {
  const textArg = cmdNode.getChild("TextArgument");
  if (textArg) {
    const longArg = textArg.getChild("LongArg");
    if (longArg) {
      return { text: extractPlainLatexText(state, longArg), pos: longArg.from };
    }
    const openBrace = textArg.getChild("OpenBrace");
    if (openBrace) {
      return { text: "", pos: openBrace.to };
    }
  }
  const shortArgWrap = cmdNode.getChild("ShortTextArgument");
  if (shortArgWrap) {
    const shortArg = shortArgWrap.getChild("ShortArg");
    if (shortArg) {
      return { text: extractPlainLatexText(state, shortArg), pos: shortArg.from };
    }
    const openBrace = shortArgWrap.getChild("OpenBrace");
    if (openBrace) {
      return { text: "", pos: openBrace.to };
    }
  }
  return null;
}

function extractDocumentMeta(state: EditorState): DocumentMeta {
  const tree = syntaxTree(state);
  const topText = tree.topNode.getChild("Text");
  const meta: DocumentMeta = {
    docClass: null,
    title: null,
    author: null,
    date: null,
    titleArgPos: null,
    preambleEnd: null,
    preambleJumpPos: 0,
  };
  if (!topText) return meta;

  const inspectCommand = (cmdWrapper: SyntaxNode) => {
    const known = cmdWrapper.getChild("KnownCommand");
    if (!known) return;
    const inner = known.firstChild;
    if (!inner) return;
    if (inner.name === "DocumentClass") {
      const arg = inner
        .getChild("DocumentClassArgument")
        ?.getChild("ShortTextArgument")
        ?.getChild("ShortArg");
      if (arg) {
        meta.docClass = state.sliceDoc(arg.from, arg.to).trim() || null;
      }
    } else if (inner.name === "Title") {
      const parsed = readCommandTextArg(state, inner);
      if (parsed) {
        meta.title = parsed.text || null;
        meta.titleArgPos = parsed.pos;
      }
    } else if (inner.name === "Author") {
      const parsed = readCommandTextArg(state, inner);
      if (parsed) meta.author = parsed.text || null;
    } else if (inner.name === "Date") {
      const parsed = readCommandTextArg(state, inner);
      if (parsed) meta.date = parsed.text || null;
    }
  };

  let docEnv: SyntaxNode | null = null;
  for (let child = topText.firstChild; child; child = child.nextSibling) {
    if (child.name === "Command") {
      inspectCommand(child);
    } else if (child.name === "KnownEnvironment") {
      const candidate = child.getChild("DocumentEnvironment");
      if (candidate) {
        docEnv = candidate;
        break;
      }
    }
  }

  if (docEnv) {
    const beginEnv = docEnv.getChild("BeginEnv");
    if (beginEnv) {
      meta.preambleEnd = beginEnv.to;
      meta.preambleJumpPos = meta.titleArgPos ?? Math.min(state.doc.line(1).to || 1, beginEnv.to);
      if (meta.preambleJumpPos <= 0 && beginEnv.to > 0) {
        meta.preambleJumpPos = 1;
      }
    }

    // Also inspect commands inside DocumentEnvironment before `\maketitle`.
    const bodyText = docEnv.getChild("Content")?.getChild("Text");
    if (bodyText) {
      for (let child = bodyText.firstChild; child; child = child.nextSibling) {
        if (child.name !== "Command") continue;
        const known = child.getChild("KnownCommand");
        if (known?.firstChild?.name === "Maketitle") break;
        inspectCommand(child);
      }
    }
  }

  return meta;
}

/**
 * Count direct `Item` nodes (without `OptionalArgument`) inside `listNode`'s
 * `Content -> Text` strictly before `beforePos`, so scrolled viewports inside
 * an `enumerate` list still display accurate item numbers.
 */
function countPrecedingEnumItems(listNode: SyntaxNode, beforePos: number): number {
  const content = listNode.getChild("Content");
  if (!content) return 0;
  const text = content.getChild("Text");
  if (!text) return 0;
  let count = 0;
  for (let child = text.firstChild; child; child = child.nextSibling) {
    if (child.from >= beforePos) break;
    if (child.name !== "Command") continue;
    const known = child.getChild("KnownCommand");
    const item = known?.getChild("Item");
    if (item && !item.getChild("OptionalArgument")) {
      count++;
    }
  }
  return count;
}

interface MathSpec {
  tex: string;
  displayMode: boolean;
}

function extractMathSpec(state: EditorState, node: SyntaxNode): MathSpec | null {
  switch (node.name) {
    case "DollarMath": {
      const display = node.getChild("DisplayMath");
      if (display) {
        const dollars = display.getChildren("Dollar");
        const mathNode = display.getChild("Math");
        if (dollars.length < 2 || !mathNode) return null;
        return {
          tex: state.sliceDoc(mathNode.from, mathNode.to),
          displayMode: true,
        };
      }
      const inline = node.getChild("InlineMath");
      if (!inline) return null;
      const dollars = node.getChildren("Dollar");
      const mathNode = inline.getChild("Math");
      if (dollars.length < 2 || !mathNode) return null;
      return {
        tex: state.sliceDoc(mathNode.from, mathNode.to),
        displayMode: false,
      };
    }
    case "ParenMath": {
      const open = node.getChild("OpenParenMath");
      const close = node.getChild("CloseParenMath");
      const mathNode = node.getChild("Math");
      if (!open || !close || !mathNode) return null;
      return {
        tex: state.sliceDoc(mathNode.from, mathNode.to),
        displayMode: false,
      };
    }
    case "BracketMath": {
      const open = node.getChild("OpenBracketMath");
      const close = node.getChild("CloseBracketMath");
      const mathNode = node.getChild("Math");
      if (!open || !close || !mathNode) return null;
      return {
        tex: state.sliceDoc(mathNode.from, mathNode.to),
        displayMode: true,
      };
    }
    case "EquationEnvironment":
    case "EquationArrayEnvironment": {
      const begin = node.getChild("BeginEnv");
      const end = node.getChild("EndEnv");
      if (!begin || !end) return null;
      const nameGroup = begin.getChild("EnvNameGroup");
      const envNameNode =
        nameGroup?.getChild("EquationEnvName") ?? nameGroup?.getChild("EquationArrayEnvName");
      if (!envNameNode) return null;
      const envName = state.sliceDoc(envNameNode.from, envNameNode.to);
      if (!SUPPORTED_MATH_ENVS.has(envName)) return null;

      const mathNode = node.getChild("Content")?.getChild("Math");
      if (!mathNode) return null;

      // KaTeX 0.19 does not ship `multline` / `multline*`; map to `gathered`
      // so valid multi-line equations render cleanly while invalid syntax still
      // triggers KaTeX error fallback.
      const tex =
        envName === "multline" || envName === "multline*"
          ? `\\begin{gathered}${state.sliceDoc(mathNode.from, mathNode.to)}\\end{gathered}`
          : state.sliceDoc(node.from, node.to);

      return { tex, displayMode: true };
    }
    default:
      return null;
  }
}

interface PillSpec {
  kind: PillKind;
  pillClass: string;
  label: string;
}

function extractPillSpec(state: EditorState, node: SyntaxNode, name: string): PillSpec | null {
  const ctrl = node.firstChild;
  if (!ctrl) return null;
  const cmd = state.sliceDoc(ctrl.from, ctrl.to);
  let kind: PillKind | null = null;
  let pillClass: string | null = null;
  if (name === "Cite" && CITE_CMDS.has(cmd)) {
    kind = "cite";
    pillClass = "cm-vl-pill cm-vl-cite";
  } else if (name === "Ref" && REF_CMDS.has(cmd)) {
    kind = cmd === "\\eqref" ? "eqref" : "ref";
    pillClass = "cm-vl-pill cm-vl-ref";
  } else if (name === "Label" && LABEL_CMDS.has(cmd)) {
    kind = "label";
    pillClass = "cm-vl-pill cm-vl-label";
  }
  if (!kind || !pillClass) return null;

  const argNode =
    node.getChild("BibKeyArgument") ??
    node.getChild("RefArgument") ??
    node.getChild("LabelArgument");
  const shortArgWrap = argNode?.getChild("ShortTextArgument");
  const closeBrace = shortArgWrap?.getChild("CloseBrace");
  const shortArg = shortArgWrap?.getChild("ShortArg");
  if (!closeBrace) return null;

  let label = shortArg ? state.sliceDoc(shortArg.from, shortArg.to).trim() : "";
  if (kind === "cite") {
    const opt = node.getChild("OptionalArgument")?.getChild("ShortOptionalArg");
    if (opt) {
      const optText = state.sliceDoc(opt.from, opt.to).trim();
      if (optText) label = `${label}, ${optText}`;
    }
  }
  return { kind, pillClass, label };
}

export function collectVisualState(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
  revealLines: ReadonlySet<number>,
  options: VisualLatexOptions | undefined,
  mode: DecorationMode,
  preambleOpened = false,
): VisualDecorationResult {
  const revealMode = options?.revealMode ?? "token";
  const isTokenMode = revealMode === "token";

  const decos: Range<Decoration>[] = [];
  const atoms: Range<RangeValue>[] = [];
  const revealTargets: RevealTarget[] = [];
  const tree = syntaxTree(state);
  const seen = ranges.length > 1 ? new Set<string>() : null;
  const seenAtoms = ranges.length > 1 ? new Set<string>() : null;

  const pushDeco = (from: number, to: number, deco: Decoration, tag: string) => {
    if (seen) {
      const key = `${from}:${to}:${tag}`;
      if (seen.has(key)) return;
      seen.add(key);
    }
    decos.push(deco.range(from, to));
  };

  const pushAtom = (from: number, to: number) => {
    if (!isTokenMode || to <= from) return;
    if (seenAtoms) {
      const key = `${from}:${to}`;
      if (seenAtoms.has(key)) return;
      seenAtoms.add(key);
    }
    atoms.push(ATOM_VALUE.range(from, to));
  };

  const isMarkupRevealed = (from: number, to: number) =>
    isTokenMode ? false : isSpanRevealed(state, from, to, revealLines);

  const isObjectRevealed = (from: number, to: number) => {
    if (isTokenMode) {
      revealTargets.push({ from, to });
      return isSelectionTouching(state, from, to);
    }
    return isSpanRevealed(state, from, to, revealLines);
  };

  const meta = extractDocumentMeta(state);
  const preambleEnd = meta.preambleEnd;
  let preambleCollapsed = false;

  if (preambleEnd !== null) {
    const beginDocLine = state.doc.lineAt(preambleEnd);
    const preambleReplaceTo =
      state.sliceDoc(preambleEnd, beginDocLine.to).trim() === "" &&
      beginDocLine.to < state.doc.length
        ? beginDocLine.to + 1
        : preambleEnd;

    const revealed = isTokenMode
      ? (() => {
          revealTargets.push({ from: 0, to: preambleEnd });
          return isPreambleRevealedInTokenMode(state, preambleEnd, preambleOpened);
        })()
      : isSpanRevealed(state, 0, preambleEnd, revealLines);

    preambleCollapsed = !revealed;

    if (mode !== "inline") {
      if (preambleCollapsed) {
        pushDeco(
          0,
          preambleReplaceTo,
          Decoration.replace({
            widget: new PreambleWidget(meta.docClass, meta.preambleJumpPos),
            block: true,
            inclusiveStart: true,
            inclusiveEnd: false,
          }),
          "preamble",
        );
      } else if (preambleEnd > 0) {
        pushDeco(0, preambleEnd, Decoration.mark({ class: "cm-vl-mono" }), "preamble-mono");
      }
    } else if (!preambleCollapsed && preambleEnd > 0) {
      pushDeco(0, preambleEnd, Decoration.mark({ class: "cm-vl-mono" }), "preamble-mono");
    }
  }

  const hiddenLines = new Set<number>();
  const listLineDepth = new Map<number, number>();
  const headingLineClass = new Map<number, string>();
  const blockEnvLines = new Map<number, string>();
  const captionLines = new Set<number>();

  const hideLineOrInline = (
    nodeFrom: number,
    nodeTo: number,
    inlineTo: number,
    tag: string,
    revealForLine = isMarkupRevealed,
  ) => {
    if (isStandaloneOnLine(state, nodeFrom, nodeTo)) {
      if (mode === "inline") return;
      const line = state.doc.lineAt(nodeFrom);
      if (revealForLine(line.from, line.to)) return;
      hiddenLines.add(line.number);
      const span = hiddenLineSpan(state, line.from, line.to);
      pushDeco(
        span.from,
        span.to,
        Decoration.replace({ block: true, inclusiveStart: true, inclusiveEnd: false }),
        tag,
      );
      pushAtom(Math.max(0, line.from - 1), span.to);
    } else {
      if (mode === "block") return;
      if (revealForLine(nodeFrom, inlineTo)) return;
      pushDeco(nodeFrom, inlineTo, Decoration.replace({}), tag);
      pushAtom(nodeFrom, inlineTo);
    }
  };

  for (const { from, to } of ranges) {
    if (from >= to) continue;

    const listStack: ListFrame[] = [];
    let figureCounter = 0;
    let figureDepth = 0;

    tree.iterate({
      from,
      to,
      enter(nodeRef) {
        const { name } = nodeRef;

        if (preambleEnd !== null && nodeRef.to <= preambleEnd) {
          // Do not decorate inside the preamble; collapsed preamble renders a
          // chip and revealed preamble renders raw monospace for editing.
          if (nodeRef.from < preambleEnd && name !== "LaTeX" && name !== "Text") {
            return false;
          }
        }

        if (SKIP_SUBTREE_NODES.has(name)) {
          if (mode !== "block") {
            pushDeco(
              nodeRef.from,
              nodeRef.to,
              Decoration.mark({ class: "cm-vl-mono" }),
              `mono:${name}`,
            );
          }
          return false;
        }

        if (mode === "block" && BLOCK_SKIP_NODES.has(name)) {
          return false;
        }

        if (name === "DocumentEnvironment") {
          const node = nodeRef.node;
          const endEnv = node.getChild("EndEnv");
          if (endEnv && mode !== "inline") {
            const endLine = state.doc.lineAt(endEnv.from);
            const docLen = state.doc.length;
            const standalone = isStandaloneOnLine(state, endEnv.from, endEnv.to);
            const hideFrom = standalone ? endLine.from : endEnv.from;
            const revealed = isObjectRevealed(hideFrom, docLen);
            if (!revealed) {
              if (standalone) hiddenLines.add(endLine.number);
              pushDeco(
                hideFrom,
                docLen,
                Decoration.replace({
                  block: standalone,
                  inclusiveStart: standalone,
                  inclusiveEnd: false,
                }),
                "end-document",
              );
            }
          }
          return;
        }

        if (name === "TrailingContent") {
          return false;
        }

        if (name === "Maketitle") {
          if (mode === "inline") return false;
          const line = state.doc.lineAt(nodeRef.from);
          const standalone = isStandaloneOnLine(state, nodeRef.from, nodeRef.to);
          const replaceSpan = standalone
            ? hiddenLineSpan(state, line.from, line.to)
            : { from: nodeRef.from, to: nodeRef.to };
          const revealCheck = isObjectRevealed(nodeRef.from, nodeRef.to);
          if (!revealCheck) {
            const jumpPos = meta.titleArgPos ?? nodeRef.from;
            pushDeco(
              replaceSpan.from,
              replaceSpan.to,
              Decoration.replace({
                widget: new TitleBlockWidget(meta.title, meta.author, meta.date, jumpPos),
                block: standalone,
                inclusiveStart: standalone,
                inclusiveEnd: false,
              }),
              "maketitle",
            );
          }
          return false;
        }

        if (name === "Environment") {
          const node = nodeRef.node;
          const beginEnv = node.getChild("BeginEnv");
          const endEnv = node.getChild("EndEnv");
          const envName = getEnvName(state, beginEnv);

          const blockEnv = envName ? BLOCK_ENVS[envName.replace(/\*$/, "")] : undefined;
          if (blockEnv && beginEnv && endEnv) {
            if (mode !== "inline") {
              const beginLine = state.doc.lineAt(beginEnv.from);
              const endLine = state.doc.lineAt(endEnv.from);
              const beginStandalone = isStandaloneOnLine(state, beginEnv.from, beginEnv.to);
              const endStandalone = isStandaloneOnLine(state, endEnv.from, endEnv.to);

              if (beginStandalone && !isMarkupRevealed(beginLine.from, beginLine.to)) {
                hiddenLines.add(beginLine.number);
                const span = hiddenLineSpan(state, beginLine.from, beginLine.to);
                const contentStartPos =
                  beginLine.to < endLine.from ? beginLine.to + 1 : beginEnv.from;
                pushDeco(
                  span.from,
                  span.to,
                  Decoration.replace({
                    widget: blockEnv.label
                      ? new SectionLabelWidget(blockEnv.label, contentStartPos)
                      : undefined,
                    block: true,
                    inclusiveStart: true,
                    inclusiveEnd: false,
                  }),
                  "env-begin",
                );
                pushAtom(Math.max(0, beginLine.from - 1), span.to);
              }

              if (endStandalone && !isMarkupRevealed(endLine.from, endLine.to)) {
                hiddenLines.add(endLine.number);
                const span = hiddenLineSpan(state, endLine.from, endLine.to);
                pushDeco(
                  span.from,
                  span.to,
                  Decoration.replace({ block: true, inclusiveStart: true, inclusiveEnd: false }),
                  "env-end",
                );
                pushAtom(Math.max(0, endLine.from - 1), span.to);
              }

              const firstBody = beginLine.number + 1;
              const lastBody = endLine.number - 1;
              for (let ln = firstBody; ln <= lastBody; ln++) {
                blockEnvLines.set(ln, blockEnv.lineClass);
              }
            }
            return;
          }

          // Unknown environments (theorem, proof, algorithm, etc.): keep body
          // editable/normal, keep `\begin{...}` and `\end{...}` monospace.
          if (mode !== "block") {
            if (beginEnv) {
              pushDeco(
                beginEnv.from,
                beginEnv.to,
                Decoration.mark({ class: "cm-vl-mono" }),
                "env-begin-mono",
              );
            }
            if (endEnv) {
              pushDeco(
                endEnv.from,
                endEnv.to,
                Decoration.mark({ class: "cm-vl-mono" }),
                "env-end-mono",
              );
            }
          }
          return;
        }

        if (name === "FigureEnvironment") {
          figureCounter++;
          figureDepth++;
          const node = nodeRef.node;
          if (mode !== "inline") {
            const beginEnv = node.getChild("BeginEnv");
            const endEnv = node.getChild("EndEnv");
            if (beginEnv) {
              hideLineOrInline(beginEnv.from, beginEnv.to, beginEnv.to, "fig-begin");
            }
            if (endEnv) {
              hideLineOrInline(endEnv.from, endEnv.to, endEnv.to, "fig-end");
            }
          }
          return;
        }

        if (
          name === "Caption" &&
          (figureDepth > 0 || isInsideNode(nodeRef.node, "FigureEnvironment"))
        ) {
          if (mode === "inline") return;
          const node = nodeRef.node;
          const textArg = node.getChild("TextArgument");
          const openBrace = textArg?.getChild("OpenBrace");
          const closeBrace = textArg?.getChild("CloseBrace");
          const longArg = textArg?.getChild("LongArg");
          if (!textArg || !openBrace || !closeBrace) return false;

          const startLn = state.doc.lineAt(node.from).number;
          const endLn = state.doc.lineAt(node.to).number;
          for (let ln = startLn; ln <= endLn; ln++) {
            captionLines.add(ln);
          }

          if (longArg && longArg.to > longArg.from) {
            pushDeco(longArg.from, longArg.to, Decoration.mark({ class: "cm-vl-caption" }), "cap");
          }

          if (!isMarkupRevealed(node.from, node.to)) {
            if (isSingleLine(state, node.from, openBrace.to)) {
              pushDeco(
                node.from,
                openBrace.to,
                Decoration.replace({ widget: new CaptionPrefixWidget(figureCounter) }),
                "cap-open",
              );
              pushAtom(node.from, openBrace.to);
            }
            if (isSingleLine(state, closeBrace.from, closeBrace.to)) {
              pushDeco(closeBrace.from, closeBrace.to, Decoration.replace({}), "cap-close");
              pushAtom(closeBrace.from, closeBrace.to);
            }
          }
          return;
        }

        if (name === "ListEnvironment") {
          const node = nodeRef.node;
          const beginEnv = node.getChild("BeginEnv");
          const endEnv = node.getChild("EndEnv");
          const envName = getEnvName(state, beginEnv) ?? "";
          const kind: ListFrame["kind"] =
            envName === "itemize" ? "itemize" : envName === "enumerate" ? "enumerate" : "other";
          listStack.push({
            kind,
            listNode: node,
            counter: 0,
            initialized: false,
          });

          if (kind !== "other" && mode !== "inline") {
            const depth = listStack.length;
            if (beginEnv) {
              hideLineOrInline(beginEnv.from, beginEnv.to, beginEnv.to, "list-begin");
            }
            if (endEnv) {
              hideLineOrInline(endEnv.from, endEnv.to, endEnv.to, "list-end");
            }
            if (beginEnv && endEnv) {
              const firstBody = state.doc.lineAt(beginEnv.from).number + 1;
              const lastBody = state.doc.lineAt(endEnv.from).number - 1;
              for (let ln = firstBody; ln <= lastBody; ln++) {
                listLineDepth.set(ln, depth);
              }
            }
          }
          return;
        }

        if (name === "Item") {
          if (mode === "block") return false;
          const frame = listStack[listStack.length - 1];
          if (!frame || frame.kind === "other") return false;
          const node = nodeRef.node;
          if (node.getChild("OptionalArgument")) return false;
          const ctrl = node.getChild("ItemCtrlSeq");
          if (!ctrl || ctrl.to <= ctrl.from) return false;

          let marker: string;
          if (frame.kind === "enumerate") {
            if (!frame.initialized) {
              frame.counter = countPrecedingEnumItems(frame.listNode, node.from);
              frame.initialized = true;
            }
            frame.counter += 1;
            marker = `${frame.counter}.`;
          } else {
            let itemizeDepth = 0;
            for (const f of listStack) {
              if (f.kind === "itemize") itemizeDepth++;
            }
            marker = ITEMIZE_BULLETS[Math.max(0, itemizeDepth - 1) % ITEMIZE_BULLETS.length];
          }

          if (!isMarkupRevealed(ctrl.from, ctrl.to)) {
            pushDeco(
              ctrl.from,
              ctrl.to,
              Decoration.replace({
                widget: new ListMarkerWidget(marker, frame.kind),
              }),
              "item",
            );
            pushAtom(ctrl.from, ctrl.to);
          }
          return false;
        }

        if (name === "Centering") {
          const line = state.doc.lineAt(nodeRef.from);
          const after = state.sliceDoc(nodeRef.to, nodeRef.to + 1);
          const inlineTo = after === " " ? nodeRef.to + 1 : nodeRef.to;
          hideLineOrInline(nodeRef.from, nodeRef.to, inlineTo, "centering");
          void line;
          return false;
        }

        if (name === "UnknownCommand") {
          const node = nodeRef.node;
          if (node.to - node.from <= 12) {
            const ctrl = node.getChild("CtrlSeq");
            if (ctrl && state.sliceDoc(ctrl.from, ctrl.to) === "\\noindent") {
              hideLineOrInline(node.from, node.to, node.to, "noindent");
              return false;
            }
          }
          if (mode !== "block") {
            pushDeco(node.from, node.to, Decoration.mark({ class: "cm-vl-mono" }), "unknown-cmd");
          }
          return false;
        }

        if (name === "Tilde") {
          if (mode === "block") return false;
          if (!isMarkupRevealed(nodeRef.from, nodeRef.to)) {
            pushDeco(
              nodeRef.from,
              nodeRef.to,
              Decoration.replace({ widget: new SpaceWidget() }),
              "tilde",
            );
          }
          return false;
        }

        if (name === "LineBreak") {
          if (mode === "block") return false;
          const line = state.doc.lineAt(nodeRef.from);
          if (state.sliceDoc(nodeRef.to, line.to).trim() === "") {
            if (!isMarkupRevealed(nodeRef.from, line.to)) {
              pushDeco(nodeRef.from, line.to, Decoration.replace({}), "linebreak");
              pushAtom(nodeRef.from, line.to);
            }
          }
          return false;
        }

        if (name === "SectioningCommand") {
          if (mode === "block") return false;
          const node = nodeRef.node;
          const ctrl = node.firstChild;
          const headingClass = ctrl ? HEADING_CLASSES[ctrl.name] : undefined;
          if (!headingClass) return false;

          const secArg = node.getChild("SectioningArgument");
          const openBrace = secArg?.getChild("OpenBrace");
          const closeBrace = secArg?.getChild("CloseBrace");
          const longArg = secArg?.getChild("LongArg");
          if (!secArg || !openBrace || !closeBrace || !longArg || longArg.to <= longArg.from) {
            return false;
          }

          const lineNum = state.doc.lineAt(node.from).number;
          headingLineClass.set(
            lineNum,
            ctrl && MAJOR_HEADING_CTRLS.has(ctrl.name)
              ? "cm-vl-heading-line cm-vl-heading-line-major"
              : "cm-vl-heading-line",
          );

          pushDeco(longArg.from, longArg.to, Decoration.mark({ class: headingClass }), "heading");

          if (!isMarkupRevealed(node.from, node.to)) {
            if (isSingleLine(state, node.from, openBrace.to)) {
              pushDeco(node.from, openBrace.to, Decoration.replace({}), "h-open");
              pushAtom(node.from, openBrace.to);
            }
            if (isSingleLine(state, closeBrace.from, closeBrace.to)) {
              pushDeco(closeBrace.from, closeBrace.to, Decoration.replace({}), "h-close");
              pushAtom(closeBrace.from, closeBrace.to);
            }
          }
          return;
        }

        if (name === "OptionalArgument") {
          const parent = nodeRef.node.parent;
          if (parent?.name === "SectioningCommand" && !isMarkupRevealed(parent.from, parent.to)) {
            return false;
          }
          if (parent?.name === "Caption" && !isMarkupRevealed(parent.from, parent.to)) {
            return false;
          }
          return;
        }

        const fmtClass = FORMAT_CLASSES[name];
        if (fmtClass) {
          if (mode === "block") return false;
          const node = nodeRef.node;
          const textArg = node.getChild("TextArgument");
          const openBrace = textArg?.getChild("OpenBrace");
          const closeBrace = textArg?.getChild("CloseBrace");
          const longArg = textArg?.getChild("LongArg");
          if (!textArg || !openBrace || !closeBrace || !longArg || longArg.to <= longArg.from) {
            return false;
          }

          pushDeco(
            longArg.from,
            longArg.to,
            Decoration.mark({ class: fmtClass }),
            `fmt:${fmtClass}`,
          );

          if (!isMarkupRevealed(node.from, node.to)) {
            if (isSingleLine(state, node.from, openBrace.to)) {
              pushDeco(node.from, openBrace.to, Decoration.replace({}), `f-open:${fmtClass}`);
              pushAtom(node.from, openBrace.to);
            }
            if (isSingleLine(state, closeBrace.from, closeBrace.to)) {
              pushDeco(
                closeBrace.from,
                closeBrace.to,
                Decoration.replace({}),
                `f-close:${fmtClass}`,
              );
              pushAtom(closeBrace.from, closeBrace.to);
            }
          }
          return;
        }

        if (name === "Cite" || name === "Ref" || name === "Label") {
          const node = nodeRef.node;
          const inFigure =
            name === "Label" && (figureDepth > 0 || isInsideNode(node, "FigureEnvironment"));

          if (inFigure) {
            hideLineOrInline(node.from, node.to, node.to, "fig-label");
            return false;
          }

          if (mode === "block") return false;

          const pill = extractPillSpec(state, node, name);
          if (!pill) return false;

          if (!isTokenMode) {
            pushDeco(
              node.from,
              node.to,
              Decoration.mark({ class: pill.pillClass }),
              `pill:${pill.pillClass}`,
            );
            return false;
          }

          if (!isObjectRevealed(node.from, node.to)) {
            pushDeco(
              node.from,
              node.to,
              Decoration.replace({
                widget: new PillWidget(pill.kind, pill.label, state.sliceDoc(node.from, node.to)),
              }),
              `pill:${pill.kind}`,
            );
          } else {
            pushDeco(
              node.from,
              node.to,
              Decoration.mark({ class: `${pill.pillClass} cm-vl-mono` }),
              `pill-raw:${pill.kind}`,
            );
          }
          return false;
        }

        if (name === "Comment") {
          if (mode === "block") return false;
          const line = state.doc.lineAt(nodeRef.from);
          const end = Math.min(nodeRef.to, line.to);
          if (end > nodeRef.from) {
            pushDeco(nodeRef.from, end, Decoration.mark({ class: "cm-vl-comment" }), "comment");
          }
          return false;
        }

        if (
          name === "DollarMath" ||
          name === "ParenMath" ||
          name === "BracketMath" ||
          name === "EquationEnvironment" ||
          name === "EquationArrayEnvironment"
        ) {
          // Fast skip in full-doc block pass for single-line inline math.
          if (mode === "block") {
            if (name === "ParenMath" && isSingleLine(state, nodeRef.from, nodeRef.to)) {
              return false;
            }
            if (
              name === "DollarMath" &&
              isSingleLine(state, nodeRef.from, nodeRef.to) &&
              state.sliceDoc(nodeRef.from, nodeRef.from + 2) !== "$$"
            ) {
              return false;
            }
          }

          const node = nodeRef.node;
          const spec = extractMathSpec(state, node);
          if (!spec || spec.tex.trim().length === 0) return false;

          const startLine = state.doc.lineAt(node.from);
          const endLine = state.doc.lineAt(node.to);
          const spansMultipleLines = endLine.number > startLine.number;
          const isStandalone =
            spec.displayMode &&
            state.sliceDoc(startLine.from, node.from).trim() === "" &&
            state.sliceDoc(node.to, endLine.to).trim() === "";

          const replaceFrom = isStandalone ? startLine.from : node.from;
          const replaceTo = isStandalone ? endLine.to : node.to;
          const isBlock = isStandalone;
          const needsStateField = isBlock || spansMultipleLines;

          if ((mode === "inline" && needsStateField) || (mode === "block" && !needsStateField)) {
            return false;
          }

          if (!isObjectRevealed(replaceFrom, replaceTo)) {
            const rawSource = state.sliceDoc(node.from, node.to);
            pushDeco(
              replaceFrom,
              replaceTo,
              Decoration.replace({
                widget: new MathWidget(spec.tex, rawSource, spec.displayMode, isBlock),
                block: isBlock,
              }),
              "math",
            );
          }
          return false;
        }

        if (name === "IncludeGraphics") {
          const node = nodeRef.node;
          const fileArg = node.getChild("IncludeGraphicsArgument")?.getChild("FilePathArgument");
          const openBrace = fileArg?.getChild("OpenBrace");
          const closeBrace = fileArg?.getChild("CloseBrace");
          const lit = fileArg?.getChild("LiteralArgContent");
          if (!openBrace || !closeBrace || !lit) return false;

          const startLine = state.doc.lineAt(node.from);
          const endLine = state.doc.lineAt(node.to);
          const isStandalone =
            state.sliceDoc(startLine.from, node.from).trim() === "" &&
            state.sliceDoc(node.to, endLine.to).trim() === "";

          const replaceFrom = isStandalone ? startLine.from : node.from;
          const replaceTo = isStandalone ? endLine.to : node.to;
          const isBlock = isStandalone;

          // All image replace decorations live in the StateField (never ViewPlugin).
          if (mode === "inline") return false;

          if (!isObjectRevealed(replaceFrom, replaceTo)) {
            const src = state.sliceDoc(lit.from, lit.to).trim();
            const resolved = options?.resolveImage ? options.resolveImage(src) : null;
            pushDeco(
              replaceFrom,
              replaceTo,
              Decoration.replace({
                widget: new ImageWidget(src, resolved, isBlock),
                block: isBlock,
              }),
              "image",
            );
          }
          return false;
        }
      },
      leave(nodeRef) {
        if (nodeRef.name === "ListEnvironment") {
          listStack.pop();
        } else if (nodeRef.name === "FigureEnvironment") {
          figureDepth = Math.max(0, figureDepth - 1);
        }
      },
    });
  }

  for (const [ln, depth] of listLineDepth) {
    if (hiddenLines.has(ln)) continue;
    const line = state.doc.line(ln);
    const clamped = Math.min(depth, 4);
    pushDeco(
      line.from,
      line.from,
      Decoration.line({ class: `cm-vl-list-depth-${clamped}` }),
      "list-line",
    );
  }

  for (const [ln, cls] of blockEnvLines) {
    if (hiddenLines.has(ln)) continue;
    const line = state.doc.line(ln);
    pushDeco(line.from, line.from, Decoration.line({ class: cls }), "env-line");
  }

  for (const ln of captionLines) {
    if (hiddenLines.has(ln)) continue;
    const line = state.doc.line(ln);
    pushDeco(line.from, line.from, Decoration.line({ class: "cm-vl-caption-line" }), "cap-line");
  }

  for (const [ln, cls] of headingLineClass) {
    if (hiddenLines.has(ln)) continue;
    const line = state.doc.line(ln);
    pushDeco(line.from, line.from, Decoration.line({ class: cls }), "heading-line");
  }

  return {
    decorations: Decoration.set(decos, true),
    atomicRanges: RangeSet.of(atoms, true),
    revealTargets,
    preambleEnd,
  };
}

export function collectVisualDecorations(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
  revealLines: ReadonlySet<number>,
  options: VisualLatexOptions | undefined,
  mode: DecorationMode,
): DecorationSet {
  return collectVisualState(state, ranges, revealLines, options, mode).decorations;
}

/**
 * Pure decoration builder over the given document ranges. Builds all visual
 * decorations (both inline and block/multi-line) without requiring a DOM.
 */
export function buildVisualDecorations(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
  revealLines: ReadonlySet<number>,
  options?: VisualLatexOptions,
): DecorationSet {
  return collectVisualState(state, ranges, revealLines, options, "all").decorations;
}
