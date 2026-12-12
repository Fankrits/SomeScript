import {
  type ChangeSpec,
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
  type Text,
  Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorView, keymap } from "@codemirror/view";
import { getCM } from "@replit/codemirror-vim";
import {
  findEnclosingList,
  getDirectListItems,
  getListKindFromNode,
  toggleFormat,
  visualLatexCommandAnnotation,
} from "./commands";

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;

export interface VisualLatexEditingOptions {
  /**
   * When true, skip registering the visual-latex keymap so Vim keybindings keep
   * full control. When omitted/false, the keymap and inputHandler still
   * automatically stand down whenever `@replit/codemirror-vim` is active in a
   * non-insert mode (`getCM(view)?.state.vim?.insertMode === false`).
   */
  vim?: boolean;
}

const ESCAPE_CHARS: Record<string, string> = {
  "%": "\\%",
  "&": "\\&",
  "#": "\\#",
  _: "\\_",
};

const MATH_CONTAINER_NODES = new Set([
  "DollarMath",
  "InlineMath",
  "DisplayMath",
  "ParenMath",
  "BracketMath",
  "EquationEnvironment",
  "EquationArrayEnvironment",
  "Math",
]);

const VERBATIM_NODES = new Set([
  "VerbCommand",
  "VerbContent",
  "LstInlineCommand",
  "LstInlineContent",
  "VerbatimEnvironment",
  "VerbatimContent",
]);

const RAW_KEY_ARG_NODES = new Set([
  "BibKeyArgument",
  "RefArgument",
  "LabelArgument",
  "FilePathArgument",
  "UrlArgument",
  "EnvNameGroup",
]);

const PROTECTED_FORMAT_NODES = new Set([
  "TextBoldCommand",
  "TextItalicCommand",
  "EmphasisCommand",
  "UnderlineCommand",
  "TextTeletypeCommand",
  "TextSmallCapsCommand",
]);

const PROTECTED_HEADING_CTRL_NODES = new Set([
  "ChapterCtrlSeq",
  "SectionCtrlSeq",
  "SubSectionCtrlSeq",
  "SubSubSectionCtrlSeq",
  "ParagraphCtrlSeq",
]);

function getTree(state: EditorState, uptoPos = state.doc.length) {
  return ensureSyntaxTree(state, Math.min(state.doc.length, uptoPos), 50) ?? syntaxTree(state);
}

function isVimNonInsertMode(view: EditorView): boolean {
  const cm = getCM(view);
  if (!cm?.state?.vim) return false;
  return !cm.state.vim.insertMode;
}

function findDirectItemOnLine(
  state: EditorState,
  listNode: SyntaxNode,
  lineFrom: number,
  lineTo: number,
): { item: SyntaxNode; ctrl: SyntaxNode | null } | null {
  for (const item of getDirectListItems(listNode)) {
    if (item.from >= lineFrom && item.from <= lineTo) {
      return { item, ctrl: item.getChild("ItemCtrlSeq") };
    }
  }
  return null;
}

function hasNestedListEnvironment(listNode: SyntaxNode): boolean {
  const text = listNode.getChild("Content")?.getChild("Text");
  if (!text) return false;
  for (let child = text.firstChild; child; child = child.nextSibling) {
    if (child.name === "KnownEnvironment" && child.getChild("ListEnvironment")) {
      return true;
    }
  }
  return false;
}

function findPrecedingSiblingList(
  state: EditorState,
  parentListNode: SyntaxNode,
  prevLineFrom: number,
  prevLineTo: number,
): SyntaxNode | null {
  const text = parentListNode.getChild("Content")?.getChild("Text");
  if (!text) return null;
  for (let child = text.firstChild; child; child = child.nextSibling) {
    if (child.name !== "KnownEnvironment") continue;
    const subList = child.getChild("ListEnvironment");
    if (!subList) continue;
    const endEnv = subList.getChild("EndEnv");
    if (
      endEnv &&
      endEnv.from >= prevLineFrom &&
      endEnv.to <= prevLineTo &&
      state.sliceDoc(prevLineFrom, endEnv.from).trim() === "" &&
      state.sliceDoc(endEnv.to, prevLineTo).trim() === ""
    ) {
      return subList;
    }
  }
  return null;
}

/**
 * Enter inside a `\item` line:
 * - On a non-empty item: insert a new `\item ` line at the same indent.
 * - On an empty item: remove it and place the cursor on a plain line after `\end{..}`;
 *   if removing it empties the list, remove the whole list environment.
 */
export function buildListEnterSpec(state: EditorState): TransactionSpec | null {
  const { doc, selection } = state;
  const range = selection.main;
  const line = doc.lineAt(range.from);
  if (range.to > line.to) return null;

  const listCtx = findEnclosingList(state, range.from);
  if (!listCtx) return null;

  const found = findDirectItemOnLine(state, listCtx.node, line.from, line.to);
  if (!found) return null;
  const { item, ctrl } = found;

  const minSplitPos = ctrl ? ctrl.to : item.from;
  if (range.from < minSplitPos) return null;

  const isEmptyItem = state.sliceDoc(item.to, line.to).trim() === "";
  const indent = line.text.match(/^\s*/)?.[0] ?? "";

  if (isEmptyItem) {
    const directItems = getDirectListItems(listCtx.node);
    const hasNested = hasNestedListEnvironment(listCtx.node);
    const beginLine = doc.lineAt(listCtx.beginEnv.from);
    const baseIndent = beginLine.text.match(/^\s*/)?.[0] ?? "";

    if (directItems.length <= 1 && !hasNested) {
      const endLine = listCtx.endEnv ? doc.lineAt(listCtx.endEnv.to) : doc.lineAt(listCtx.node.to);
      const isWholeLines =
        doc.sliceString(beginLine.from, listCtx.beginEnv.from).trim() === "" &&
        (!listCtx.endEnv || doc.sliceString(listCtx.endEnv.to, endLine.to).trim() === "");
      const delFrom = isWholeLines ? beginLine.from : listCtx.node.from;
      const delTo = isWholeLines ? endLine.to : listCtx.node.to;
      const insert = isWholeLines ? baseIndent : "";
      return {
        changes: { from: delFrom, to: delTo, insert },
        selection: EditorSelection.cursor(delFrom + insert.length),
        userEvent: "delete",
        annotations: visualLatexCommandAnnotation.of(true),
      };
    }

    const deleteItemRange: ChangeSpec =
      line.number > 1 && line.from > 0
        ? { from: line.from - 1, to: line.to, insert: "" }
        : { from: line.from, to: Math.min(doc.length, line.to + 1), insert: "" };

    if (!listCtx.endEnv) {
      const cs = state.changes(deleteItemRange);
      return {
        changes: deleteItemRange,
        selection: EditorSelection.cursor(cs.mapPos(line.from, -1)),
        userEvent: "delete",
        annotations: visualLatexCommandAnnotation.of(true),
      };
    }

    const endLine = doc.lineAt(listCtx.endEnv.to);
    const exitInsert = `\n${baseIndent}`;
    const changes: ChangeSpec[] = [
      deleteItemRange,
      { from: endLine.to, to: endLine.to, insert: exitInsert },
    ];
    const cs = state.changes(changes);
    return {
      changes,
      selection: EditorSelection.cursor(cs.mapPos(endLine.to, 1)),
      userEvent: "delete",
      annotations: visualLatexCommandAnnotation.of(true),
    };
  }

  const splitFrom = Math.max(range.from, item.to);
  const splitTo = Math.max(range.to, item.to);
  const insert = `\n${indent}\\item `;
  return {
    changes: { from: splitFrom, to: splitTo, insert },
    selection: EditorSelection.cursor(splitFrom + insert.length),
    userEvent: "input",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

/**
 * Tab inside a list item: nest the item into a sub-list of the same kind,
 * merging into an immediately preceding sibling sub-list of the same kind when present.
 */
export function buildListIndentSpec(state: EditorState): TransactionSpec | null {
  const { doc, selection } = state;
  const range = selection.main;
  const line = doc.lineAt(range.head);
  if (doc.lineAt(range.from).number !== doc.lineAt(range.to).number) return null;

  const listCtx = findEnclosingList(state, range.head);
  if (!listCtx) return null;

  const found = findDirectItemOnLine(state, listCtx.node, line.from, line.to);
  if (!found) return null;

  const indent = line.text.match(/^\s*/)?.[0] ?? "";
  const unit = "  ";

  if (line.number > 1) {
    const prevLine = doc.line(line.number - 1);
    const prevSubList = findPrecedingSiblingList(state, listCtx.node, prevLine.from, prevLine.to);
    if (prevSubList && getListKindFromNode(state, prevSubList) === listCtx.kind) {
      const replacement = `${unit}${line.text}\n${prevLine.text}`;
      const shift = unit.length - (prevLine.length + 1);
      return {
        changes: { from: prevLine.from, to: line.to, insert: replacement },
        selection: EditorSelection.range(range.anchor + shift, range.head + shift),
        userEvent: "input",
        annotations: visualLatexCommandAnnotation.of(true),
      };
    }
  }

  const prefix = `${indent}\\begin{${listCtx.kind}}\n${unit}`;
  const suffix = `\n${indent}\\end{${listCtx.kind}}`;
  const replacement = `${prefix}${line.text}${suffix}`;
  return {
    changes: { from: line.from, to: line.to, insert: replacement },
    selection: EditorSelection.range(range.anchor + prefix.length, range.head + prefix.length),
    userEvent: "input",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

/**
 * Shift-Tab inside a nested list item: unnest the item out into the parent list
 * (removing or splitting the nested `\begin`/`\end` as needed).
 */
export function buildListOutdentSpec(state: EditorState): TransactionSpec | null {
  const { doc, selection } = state;
  const range = selection.main;
  const line = doc.lineAt(range.head);
  if (doc.lineAt(range.from).number !== doc.lineAt(range.to).number) return null;

  const listCtx = findEnclosingList(state, range.head);
  if (!listCtx?.outerList || !listCtx.endEnv) return null;

  const directItems = getDirectListItems(listCtx.node);
  const itemIndex = directItems.findIndex((it) => it.from >= line.from && it.from <= line.to);
  if (itemIndex === -1) return null;

  const beginLine = doc.lineAt(listCtx.beginEnv.from);
  const endLine = doc.lineAt(listCtx.endEnv.to);
  const subIndent = beginLine.text.match(/^\s*/)?.[0] ?? "";

  let outdentedLine: string;
  if (line.text.startsWith(`${subIndent}  `)) {
    outdentedLine = `${subIndent}${line.text.slice(subIndent.length + 2)}`;
  } else if (line.text.startsWith("  ")) {
    outdentedLine = line.text.slice(2);
  } else if (line.text.startsWith("\t")) {
    outdentedLine = line.text.slice(1);
  } else {
    outdentedLine = `${subIndent}${line.text.trimStart()}`;
  }

  const removedLen = line.text.length - outdentedLine.length;
  const mapOffset = (pos: number) => Math.max(0, pos - line.from - removedLen);
  const anchorOff = mapOffset(range.anchor);
  const headOff = mapOffset(range.head);

  if (directItems.length === 1 && !hasNestedListEnvironment(listCtx.node)) {
    return {
      changes: { from: beginLine.from, to: endLine.to, insert: outdentedLine },
      selection: EditorSelection.range(beginLine.from + anchorOff, beginLine.from + headOff),
      userEvent: "delete",
      annotations: visualLatexCommandAnnotation.of(true),
    };
  }

  if (itemIndex === 0 && line.number > beginLine.number) {
    const changes: ChangeSpec[] = [
      { from: beginLine.from, to: beginLine.from, insert: `${outdentedLine}\n` },
      { from: line.from - 1, to: line.to, insert: "" },
    ];
    return {
      changes,
      selection: EditorSelection.range(beginLine.from + anchorOff, beginLine.from + headOff),
      userEvent: "delete",
      annotations: visualLatexCommandAnnotation.of(true),
    };
  }

  if (itemIndex === directItems.length - 1 && line.number > beginLine.number) {
    const deletedLen = line.to - (line.from - 1);
    const newLineStart = endLine.to - deletedLen + 1;
    const changes: ChangeSpec[] = [
      { from: line.from - 1, to: line.to, insert: "" },
      { from: endLine.to, to: endLine.to, insert: `\n${outdentedLine}` },
    ];
    return {
      changes,
      selection: EditorSelection.range(newLineStart + anchorOff, newLineStart + headOff),
      userEvent: "delete",
      annotations: visualLatexCommandAnnotation.of(true),
    };
  }

  // Middle item: split the sub-list around this item
  const splitPrefix = `${subIndent}\\end{${listCtx.kind}}\n`;
  const splitSuffix = `\n${subIndent}\\begin{${listCtx.kind}}`;
  const replacement = `${splitPrefix}${outdentedLine}${splitSuffix}`;
  const newLineStart = line.from + splitPrefix.length;
  return {
    changes: { from: line.from, to: line.to, insert: replacement },
    selection: EditorSelection.range(newLineStart + anchorOff, newLineStart + headOff),
    userEvent: "delete",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

/**
 * Backspace at the very start of a heading's visible text converts the heading
 * to a normal paragraph instead of deleting hidden `\section{` markup.
 */
export function buildHeadingBackspaceSpec(state: EditorState): TransactionSpec | null {
  const range = state.selection.main;
  if (!range.empty) return null;

  const line = state.doc.lineAt(range.head);
  const tree = getTree(state, line.to);
  let match: { node: SyntaxNode; openBrace: SyntaxNode; closeBrace: SyntaxNode | null } | null =
    null;

  tree.iterate({
    from: line.from,
    to: line.to,
    enter(nodeRef) {
      if (match) return false;
      if (nodeRef.name !== "SectioningCommand") return;
      const node = nodeRef.node;
      const ctrl = node.firstChild;
      if (!ctrl || !PROTECTED_HEADING_CTRL_NODES.has(ctrl.name)) return false;
      const secArg = node.getChild("SectioningArgument");
      const openBrace = secArg?.getChild("OpenBrace");
      if (!openBrace || openBrace.to !== range.head) return false;
      match = { node, openBrace, closeBrace: secArg?.getChild("CloseBrace") ?? null };
      return false;
    },
  });

  if (!match) return null;
  const { node, openBrace, closeBrace } = match as {
    node: SyntaxNode;
    openBrace: SyntaxNode;
    closeBrace: SyntaxNode | null;
  };
  const changes: ChangeSpec[] = [{ from: node.from, to: openBrace.to, insert: "" }];
  if (closeBrace) {
    changes.push({ from: closeBrace.from, to: closeBrace.to, insert: "" });
  }

  return {
    changes,
    selection: EditorSelection.cursor(node.from),
    userEvent: "delete",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

function countBackslashesBefore(doc: Text, pos: number): number {
  let count = 0;
  let cursor = pos;
  while (cursor > 0 && doc.sliceString(cursor - 1, cursor) === "\\") {
    count++;
    cursor--;
  }
  return count;
}

function hasUnclosedInlineVerbOnLine(state: EditorState, lineFrom: number, pos: number): boolean {
  const tree = getTree(state, pos);
  let unclosed = false;
  tree.iterate({
    from: lineFrom,
    to: pos,
    enter(nodeRef) {
      if (unclosed) return false;
      if (nodeRef.name === "VerbCommand") {
        const node = nodeRef.node;
        if (!node.getChild("VerbContent") && node.to <= pos) {
          unclosed = true;
        }
        return false;
      }
      if (nodeRef.name === "LstInlineCommand") {
        const node = nodeRef.node;
        if (!node.getChild("LstInlineContent") && node.to <= pos) {
          unclosed = true;
        }
        return false;
      }
    },
  });
  return unclosed;
}

function isInsideNoEscapeContext(state: EditorState, pos: number, char: string): boolean {
  const { doc } = state;
  if (countBackslashesBefore(doc, pos) % 2 === 1) return true;

  const line = doc.lineAt(pos);
  if (hasUnclosedInlineVerbOnLine(state, line.from, pos)) return true;

  const tree = getTree(state, pos);
  const probes = [tree.resolveInner(pos, -1)];
  if (pos < doc.length) {
    probes.push(tree.resolveInner(pos, 1));
  }

  let inTabularContent = false;

  for (const probe of probes) {
    let cur: SyntaxNode | null = probe;
    while (cur) {
      const { name } = cur;

      if (name === "Comment") {
        // Only treat `pos` as inside this comment if on the same line after `%`.
        if (doc.lineAt(cur.from).number === line.number && pos > cur.from) {
          return true;
        }
      }

      if (VERBATIM_NODES.has(name)) {
        if (name === "VerbatimEnvironment") {
          const beginEnv = cur.getChild("BeginEnv");
          const endEnv = cur.getChild("EndEnv");
          if (beginEnv && pos >= beginEnv.to && (!endEnv || pos <= endEnv.from)) {
            return true;
          }
        } else if (name === "VerbContent" || name === "LstInlineContent") {
          if (pos > cur.from && pos < cur.to) return true;
        } else if (name === "VerbatimContent") {
          return true;
        }
      }

      if (MATH_CONTAINER_NODES.has(name)) {
        if (name === "DollarMath") {
          const display = cur.getChild("DisplayMath");
          const inline = cur.getChild("InlineMath");
          const inner = display ?? inline;
          const dollars = (inner ?? cur).getChildren("Dollar");
          const closed =
            (display && cur.getChildren("Dollar").length >= 2) ||
            (dollars.length >= 2 && (!display || cur.getChildren("Dollar").length >= 2));
          const closeDollar = cur.getChildren("Dollar")[1] ?? dollars[1];
          if (closed && closeDollar && pos >= closeDollar.to) {
            // Caret is right after closing `$` / `$$` -> outside math
          } else if (pos > cur.from) {
            return true;
          }
        } else if (name === "ParenMath") {
          const close = cur.getChild("CloseParenMath");
          if (close && pos >= close.to) {
            // outside
          } else if (pos > cur.from) {
            return true;
          }
        } else if (name === "BracketMath") {
          const close = cur.getChild("CloseBracketMath");
          if (close && pos >= close.to) {
            // outside
          } else if (pos > cur.from) {
            return true;
          }
        } else if (name === "EquationEnvironment" || name === "EquationArrayEnvironment") {
          const beginEnv = cur.getChild("BeginEnv");
          const endEnv = cur.getChild("EndEnv");
          if (beginEnv && pos >= beginEnv.to && (!endEnv || pos <= endEnv.from)) {
            return true;
          }
        } else if (name === "Math") {
          if (pos >= cur.from && pos <= cur.to) return true;
        }
      }

      if (
        name === "CtrlSeq" ||
        (name.endsWith("CtrlSeq") && name !== "LineBreakCtrlSym") ||
        name === "Begin" ||
        name === "End"
      ) {
        if (pos > cur.from && pos <= cur.to) return true;
      }

      if (RAW_KEY_ARG_NODES.has(name)) {
        const openBrace =
          cur.getChild("OpenBrace") ?? cur.getChild("ShortTextArgument")?.getChild("OpenBrace");
        const closeBrace =
          cur.getChild("CloseBrace") ?? cur.getChild("ShortTextArgument")?.getChild("CloseBrace");
        if (openBrace && pos >= openBrace.to && (!closeBrace || pos <= closeBrace.from)) {
          return true;
        }
      }

      if (name === "TabularContent") {
        if (pos >= cur.from && pos <= cur.to) inTabularContent = true;
      } else if (name === "TabularEnvironment") {
        const beginEnv = cur.getChild("BeginEnv");
        const endEnv = cur.getChild("EndEnv");
        if (beginEnv && pos >= beginEnv.to && (!endEnv || pos <= endEnv.from)) {
          inTabularContent = true;
        }
      }

      cur = cur.parent;
    }
  }

  if (char === "&" && inTabularContent) return true;
  return false;
}

/**
 * Pure helper for `EditorView.inputHandler`: escapes single-character `%`, `&`,
 * `#`, `_` into `\%`, `\&`, `\#`, `\_` in prose contexts, leaving math,
 * verbatim, comments, command names, raw-key arguments, and tabular `&` untouched.
 */
export function escapeTypedChar(
  state: EditorState,
  from: number,
  to: number,
  text: string,
): TransactionSpec | null {
  if (text.length !== 1) return null;
  const escaped = ESCAPE_CHARS[text];
  if (!escaped) return null;
  if (isInsideNoEscapeContext(state, from, text)) return null;

  return {
    changes: { from, to, insert: escaped },
    selection: EditorSelection.cursor(from + escaped.length),
    userEvent: "input.type",
  };
}

interface PairedCommandSpan {
  cmdFrom: number;
  argFrom: number;
  argTo: number;
  cmdTo: number;
}

interface ItemCommandSpan {
  synFrom: number;
  synTo: number;
  lineTo: number;
}

interface ProtectedSpans {
  paired: PairedCommandSpan[];
  items: ItemCommandSpan[];
}

function collectProtectedSpans(state: EditorState): ProtectedSpans {
  const paired: PairedCommandSpan[] = [];
  const items: ItemCommandSpan[] = [];
  const tree = getTree(state);
  const listStack: ("itemize" | "enumerate" | "other")[] = [];

  tree.iterate({
    enter(nodeRef) {
      const { name } = nodeRef;

      if (
        VERBATIM_NODES.has(name) ||
        name === "DollarMath" ||
        name === "ParenMath" ||
        name === "BracketMath" ||
        name === "EquationEnvironment" ||
        name === "EquationArrayEnvironment"
      ) {
        return false;
      }

      if (name === "ListEnvironment") {
        const kind = getListKindFromNode(state, nodeRef.node);
        listStack.push(kind ?? "other");
        return;
      }

      if (name === "Item") {
        const top = listStack[listStack.length - 1];
        if (top === "itemize" || top === "enumerate") {
          const node = nodeRef.node;
          if (!node.getChild("OptionalArgument")) {
            items.push({
              synFrom: node.from,
              synTo: node.to,
              lineTo: state.doc.lineAt(node.from).to,
            });
          }
        }
        return false;
      }

      if (name === "SectioningCommand") {
        const node = nodeRef.node;
        const ctrl = node.firstChild;
        if (!ctrl || !PROTECTED_HEADING_CTRL_NODES.has(ctrl.name)) return false;
        const secArg = node.getChild("SectioningArgument");
        const openBrace = secArg?.getChild("OpenBrace");
        const closeBrace = secArg?.getChild("CloseBrace");
        if (openBrace && closeBrace && openBrace.to <= closeBrace.from) {
          paired.push({
            cmdFrom: node.from,
            argFrom: openBrace.to,
            argTo: closeBrace.from,
            cmdTo: closeBrace.to,
          });
        }
        return;
      }

      if (PROTECTED_FORMAT_NODES.has(name)) {
        const node = nodeRef.node;
        const textArg = node.getChild("TextArgument");
        const openBrace = textArg?.getChild("OpenBrace");
        const closeBrace = textArg?.getChild("CloseBrace");
        if (openBrace && closeBrace && openBrace.to <= closeBrace.from) {
          paired.push({
            cmdFrom: node.from,
            argFrom: openBrace.to,
            argTo: closeBrace.from,
            cmdTo: closeBrace.to,
          });
        }
      }
    },
    leave(nodeRef) {
      if (nodeRef.name === "ListEnvironment") {
        listStack.pop();
      }
    },
  });

  return { paired, items };
}

interface RangeInterval {
  from: number;
  to: number;
}

function mergeIntervals(intervals: RangeInterval[]): RangeInterval[] {
  if (intervals.length <= 1) return intervals;
  const sorted = [...intervals].sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: RangeInterval[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = sorted[i];
    if (cur.from <= prev.to) {
      prev.to = Math.max(prev.to, cur.to);
    } else {
      merged.push({ from: cur.from, to: cur.to });
    }
  }
  return merged;
}

function adjustDeletionIntervals(
  state: EditorState,
  fromA: number,
  toA: number,
  spans: ProtectedSpans,
): RangeInterval[] {
  let intervals: RangeInterval[] = [{ from: fromA, to: toA }];

  for (const cmd of spans.paired) {
    const next: RangeInterval[] = [];
    let changed = false;

    for (const r of intervals) {
      if (r.to <= cmd.cmdFrom || r.from >= cmd.cmdTo) {
        next.push(r);
        continue;
      }
      if (r.from <= cmd.cmdFrom && r.to >= cmd.cmdTo) {
        next.push(r);
        continue;
      }
      if (r.from >= cmd.argFrom && r.to <= cmd.argTo) {
        next.push(r);
        continue;
      }

      changed = true;
      if (r.from <= cmd.argFrom && r.to >= cmd.argTo) {
        next.push({
          from: Math.min(r.from, cmd.cmdFrom),
          to: Math.max(r.to, cmd.cmdTo),
        });
      } else {
        if (r.from < cmd.cmdFrom) {
          next.push({ from: r.from, to: cmd.cmdFrom });
        }
        const visFrom = Math.max(r.from, cmd.argFrom);
        const visTo = Math.min(r.to, cmd.argTo);
        if (visFrom < visTo) {
          next.push({ from: visFrom, to: visTo });
        }
        if (r.to > cmd.cmdTo) {
          next.push({ from: cmd.cmdTo, to: r.to });
        }
      }
    }

    intervals = changed ? mergeIntervals(next) : next;
  }

  for (const item of spans.items) {
    const next: RangeInterval[] = [];
    let changed = false;

    for (const r of intervals) {
      if (r.to <= item.synFrom || r.from >= item.synTo) {
        next.push(r);
        continue;
      }
      if (r.from <= item.synFrom && r.to >= item.synTo) {
        next.push(r);
        continue;
      }

      changed = true;
      const tailAfterItem = state.sliceDoc(item.synTo, item.lineTo).trim();
      const tailAfterDelete =
        r.to >= item.synTo
          ? state.sliceDoc(Math.min(r.to, item.lineTo), item.lineTo).trim()
          : tailAfterItem;
      if (tailAfterItem === "" || tailAfterDelete === "") {
        next.push({
          from: Math.min(r.from, item.synFrom),
          to: Math.max(r.to, item.synTo),
        });
      } else {
        if (r.from < item.synFrom) {
          next.push({ from: r.from, to: item.synFrom });
        }
        if (r.to > item.synTo) {
          next.push({ from: item.synTo, to: r.to });
        }
      }
    }

    intervals = changed ? mergeIntervals(next) : next;
  }

  return intervals;
}

/**
 * Protects hidden formatting/heading/item markup from partial user deletions
 * (`delete.backward`, `delete.forward`, `delete.selection`) and typing over a
 * selection (`input.type` with `fromA < toA`). Remote collab changes, undo/redo,
 * paste, math, verbatim, and unknown commands pass through untouched.
 */
export function filterVisualLatexTransaction(
  tr: Transaction,
): TransactionSpec | readonly TransactionSpec[] {
  if (!tr.docChanged) return tr;
  if (tr.annotation(visualLatexCommandAnnotation)) return tr;

  const isDelete =
    tr.isUserEvent("delete.backward") ||
    tr.isUserEvent("delete.forward") ||
    tr.isUserEvent("delete.selection");
  const isType = tr.isUserEvent("input.type");
  if (!isDelete && !isType) return tr;

  let hasDeletion = false;
  tr.changes.iterChanges((fromA, toA) => {
    if (fromA < toA) hasDeletion = true;
  });
  if (!hasDeletion) return tr;

  const { startState } = tr;
  const spans = collectProtectedSpans(startState);
  if (spans.paired.length === 0 && spans.items.length === 0) return tr;

  const rewrittenChanges: ChangeSpec[] = [];
  let modified = false;

  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    const insertText = inserted.toString();
    if (fromA === toA) {
      rewrittenChanges.push({ from: fromA, to: toA, insert: insertText });
      return;
    }

    const adjusted = adjustDeletionIntervals(startState, fromA, toA, spans);
    if (adjusted.length === 1 && adjusted[0].from === fromA && adjusted[0].to === toA) {
      rewrittenChanges.push({ from: fromA, to: toA, insert: insertText });
      return;
    }

    modified = true;
    if (adjusted.length === 0) {
      if (insertText.length > 0) {
        // Place typed character outside the protected syntax rather than dropping input.
        const fallbackPos = toA;
        rewrittenChanges.push({ from: fallbackPos, to: fallbackPos, insert: insertText });
      }
      return;
    }

    for (let i = 0; i < adjusted.length; i++) {
      const r = adjusted[i];
      rewrittenChanges.push({
        from: r.from,
        to: r.to,
        insert: i === 0 ? insertText : "",
      });
    }
  });

  if (!modified) return tr;

  const newChangeSet = startState.changes(rewrittenChanges);
  if (newChangeSet.empty) return [];

  const ranges = startState.selection.ranges.map((r) => {
    const pos = isType ? newChangeSet.mapPos(r.from, 1) : newChangeSet.mapPos(r.from, -1);
    return EditorSelection.cursor(pos);
  });

  return {
    changes: newChangeSet,
    selection: EditorSelection.create(ranges, startState.selection.mainIndex),
    userEvent: tr.annotation(Transaction.userEvent),
    scrollIntoView: tr.scrollIntoView,
  };
}

function runCommand(
  view: EditorView,
  builder: (state: EditorState) => TransactionSpec | null,
): boolean {
  if (isVimNonInsertMode(view)) return false;
  const spec = builder(view.state);
  if (!spec) return false;
  view.dispatch(spec);
  return true;
}

/**
 * Enable Word-like editing behaviour for Visual LaTeX mode:
 * - List Enter / exit / Tab / Shift-Tab
 * - `Mod-b` / `Mod-i` / `Mod-u` toggleFormat at `Prec.high`
 * - Backspace at start of heading visible text converts to normal paragraph
 * - Safe escaping of `%`, `&`, `#`, `_` on single-char user typing
 * - Deletion protection for hidden formatting, heading, and `\item` syntax
 */
export function visualLatexEditing(options?: VisualLatexEditingOptions): Extension {
  const extensions: Extension[] = [];

  if (!options?.vim) {
    extensions.push(
      Prec.high(
        keymap.of([
          {
            key: "Mod-b",
            run: (view) => !isVimNonInsertMode(view) && toggleFormat(view, "bold"),
          },
          {
            key: "Mod-i",
            run: (view) => !isVimNonInsertMode(view) && toggleFormat(view, "italic"),
          },
          {
            key: "Mod-u",
            run: (view) => !isVimNonInsertMode(view) && toggleFormat(view, "underline"),
          },
          {
            key: "Enter",
            run: (view) => runCommand(view, buildListEnterSpec),
          },
          {
            key: "Tab",
            run: (view) => runCommand(view, buildListIndentSpec),
          },
          {
            key: "Shift-Tab",
            run: (view) => runCommand(view, buildListOutdentSpec),
          },
          {
            key: "Backspace",
            run: (view) => runCommand(view, buildHeadingBackspaceSpec),
          },
        ]),
      ),
    );
  }

  extensions.push(
    EditorView.inputHandler.of((view, from, to, text) => {
      if (options?.vim || isVimNonInsertMode(view)) return false;
      const spec = escapeTypedChar(view.state, from, to, text);
      if (!spec) return false;
      view.dispatch(spec);
      return true;
    }),
  );

  extensions.push(EditorState.transactionFilter.of(filterVisualLatexTransaction));

  return extensions;
}
