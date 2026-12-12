import {
  Annotation,
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type TransactionSpec,
} from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import { buildInsertion } from "@/lib/latex-insert";

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;

export type InlineFormat = "bold" | "italic" | "underline";
export type ParagraphStyle = "normal" | "section" | "subsection" | "subsubsection";
export type ListKind = "itemize" | "enumerate";

/**
 * Internal marker attached to transactions dispatched by visual-latex commands
 * and keybindings so `transactionFilter` does not rewrite our own structural edits.
 */
export const visualLatexCommandAnnotation = Annotation.define<boolean>();

const FORMAT_SPEC: Record<InlineFormat, { cmd: string; nodeName: string }> = {
  bold: { cmd: "\\textbf", nodeName: "TextBoldCommand" },
  italic: { cmd: "\\textit", nodeName: "TextItalicCommand" },
  underline: { cmd: "\\underline", nodeName: "UnderlineCommand" },
};

const SECTION_STYLE_BY_CTRL: Record<string, ParagraphStyle> = {
  SectionCtrlSeq: "section",
  SubSectionCtrlSeq: "subsection",
  SubSubSectionCtrlSeq: "subsubsection",
};

const CTRL_BY_SECTION_STYLE: Record<Exclude<ParagraphStyle, "normal">, string> = {
  section: "\\section",
  subsection: "\\subsection",
  subsubsection: "\\subsubsection",
};

function getTree(state: EditorState, uptoPos = state.doc.length) {
  return ensureSyntaxTree(state, Math.min(state.doc.length, uptoPos), 50) ?? syntaxTree(state);
}

function dispatchSpec(view: EditorView, spec: TransactionSpec | null): boolean {
  if (!spec) return false;
  view.dispatch(spec);
  view.focus();
  return true;
}

function findEnclosingFormatNode(
  state: EditorState,
  nodeName: string,
  from: number,
  to: number,
): { node: SyntaxNode; openBrace: SyntaxNode; closeBrace: SyntaxNode } | null {
  const tree = getTree(state, to);
  const candidates = [tree.resolveInner(from, 1), tree.resolveInner(from, -1)];
  if (to !== from) {
    candidates.push(tree.resolveInner(to, -1), tree.resolveInner(to, 1));
  }

  for (const start of candidates) {
    let cur: SyntaxNode | null = start;
    while (cur) {
      if (cur.name === nodeName) {
        const textArg = cur.getChild("TextArgument");
        const openBrace = textArg?.getChild("OpenBrace");
        const closeBrace = textArg?.getChild("CloseBrace");
        if (openBrace && closeBrace) {
          const insideBraces = from >= openBrace.to && to <= closeBrace.from;
          const wholeCommand = from === cur.from && to === cur.to;
          if (insideBraces || wholeCommand) {
            return { node: cur, openBrace, closeBrace };
          }
        }
      }
      cur = cur.parent;
    }
  }
  return null;
}

export function buildToggleFormatSpec(
  state: EditorState,
  format: InlineFormat,
): TransactionSpec | null {
  const { cmd, nodeName } = FORMAT_SPEC[format];
  const range = state.selection.main;
  const enclosing = findEnclosingFormatNode(state, nodeName, range.from, range.to);

  if (enclosing) {
    const { node, openBrace, closeBrace } = enclosing;
    const changes: ChangeSpec[] = [
      { from: node.from, to: openBrace.to, insert: "" },
      { from: closeBrace.from, to: closeBrace.to, insert: "" },
    ];
    const changeSet = state.changes(changes);
    const innerStart = node.from;
    const innerEnd = node.from + (closeBrace.from - openBrace.to);
    const clamp = (pos: number) => Math.max(innerStart, Math.min(innerEnd, pos));

    const anchor =
      range.from === node.from && range.to === node.to
        ? range.anchor <= range.head
          ? innerStart
          : innerEnd
        : clamp(changeSet.mapPos(range.anchor, range.empty ? -1 : 1));
    const head =
      range.from === node.from && range.to === node.to
        ? range.anchor <= range.head
          ? innerEnd
          : innerStart
        : clamp(changeSet.mapPos(range.head, -1));

    return {
      changes,
      selection: EditorSelection.range(anchor, head),
      userEvent: "delete",
      annotations: visualLatexCommandAnnotation.of(true),
    };
  }

  const selected = state.sliceDoc(range.from, range.to);
  const { text, anchor, head } = buildInsertion(`${cmd}{}`, selected, -1);
  return {
    changes: { from: range.from, to: range.to, insert: text },
    selection: EditorSelection.range(range.from + anchor, range.from + head),
    userEvent: "input",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

export function toggleFormat(view: EditorView, format: InlineFormat): boolean {
  return dispatchSpec(view, buildToggleFormatSpec(view.state, format));
}

export interface LineHeadingInfo {
  node: SyntaxNode;
  ctrl: SyntaxNode;
  style: ParagraphStyle;
  openBrace: SyntaxNode | null;
  closeBrace: SyntaxNode | null;
}

export function findLineHeading(state: EditorState, pos: number): LineHeadingInfo | null {
  const line = state.doc.lineAt(pos);
  const tree = getTree(state, line.to);
  let found: LineHeadingInfo | null = null;

  tree.iterate({
    from: line.from,
    to: line.to,
    enter(nodeRef) {
      if (found) return false;
      if (nodeRef.name !== "SectioningCommand") return;
      const node = nodeRef.node;
      // Only treat the line as a heading if the sectioning command starts after
      // optional leading whitespace on this line.
      if (state.sliceDoc(line.from, node.from).trim() !== "") return false;
      const ctrl = node.firstChild;
      if (!ctrl) return false;
      const style = SECTION_STYLE_BY_CTRL[ctrl.name];
      if (!style) return false;
      const secArg = node.getChild("SectioningArgument");
      const openBrace = secArg?.getChild("OpenBrace") ?? null;
      const closeBrace = secArg?.getChild("CloseBrace") ?? null;
      found = { node, ctrl, style, openBrace, closeBrace };
      return false;
    },
  });

  return found;
}

export function getParagraphStyle(state: EditorState): ParagraphStyle {
  const info = findLineHeading(state, state.selection.main.head);
  return info ? info.style : "normal";
}

export function buildSetParagraphStyleSpec(
  state: EditorState,
  style: ParagraphStyle,
): TransactionSpec | null {
  const range = state.selection.main;
  const line = state.doc.lineAt(range.head);
  const heading = findLineHeading(state, range.head);
  const currentStyle: ParagraphStyle = heading ? heading.style : "normal";

  if (currentStyle === style) return null;

  if (style === "normal") {
    if (!heading) return null;
    const { node, ctrl, openBrace, closeBrace } = heading;
    const changes: ChangeSpec[] = [];
    if (openBrace) {
      changes.push({ from: node.from, to: openBrace.to, insert: "" });
    } else {
      changes.push({ from: node.from, to: ctrl.to, insert: "" });
    }
    if (closeBrace) {
      changes.push({ from: closeBrace.from, to: closeBrace.to, insert: "" });
    }
    const changeSet = state.changes(changes);
    return {
      changes,
      selection: EditorSelection.range(
        changeSet.mapPos(range.anchor, -1),
        changeSet.mapPos(range.head, -1),
      ),
      userEvent: "delete",
      annotations: visualLatexCommandAnnotation.of(true),
    };
  }

  const targetCtrl = CTRL_BY_SECTION_STYLE[style];

  if (heading) {
    const change: ChangeSpec = { from: heading.ctrl.from, to: heading.ctrl.to, insert: targetCtrl };
    const changeSet = state.changes(change);
    return {
      changes: change,
      selection: EditorSelection.range(
        changeSet.mapPos(range.anchor, 1),
        changeSet.mapPos(range.head, 1),
      ),
      userEvent: "input",
      annotations: visualLatexCommandAnnotation.of(true),
    };
  }

  // Plain line -> heading
  if (line.text.trim() === "") {
    const insert = `${targetCtrl}{}`;
    const caret = line.from + targetCtrl.length + 1;
    return {
      changes: { from: line.from, to: line.to, insert },
      selection: EditorSelection.cursor(caret),
      userEvent: "input",
      annotations: visualLatexCommandAnnotation.of(true),
    };
  }

  const indentMatch = line.text.match(/^(\s*)/);
  const indent = indentMatch ? indentMatch[1] : "";
  const contentFrom = line.from + indent.length;
  const prefix = `${targetCtrl}{`;
  const changes: ChangeSpec[] = [
    { from: contentFrom, to: contentFrom, insert: prefix },
    { from: line.to, to: line.to, insert: "}" },
  ];

  const mapPlainPos = (pos: number) => {
    if (pos < contentFrom) return contentFrom + prefix.length;
    if (pos > line.to) return line.to + prefix.length;
    return pos + prefix.length;
  };

  const anchor =
    range.anchor >= line.from && range.anchor <= line.to
      ? mapPlainPos(range.anchor)
      : mapPlainPos(range.head);
  const head = mapPlainPos(range.head);

  return {
    changes,
    selection: EditorSelection.range(anchor, head),
    userEvent: "input",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

export function setParagraphStyle(view: EditorView, style: ParagraphStyle): boolean {
  return dispatchSpec(view, buildSetParagraphStyleSpec(view.state, style));
}

export interface ListContext {
  node: SyntaxNode;
  kind: ListKind;
  beginEnv: SyntaxNode;
  endEnv: SyntaxNode | null;
  beginName: SyntaxNode;
  endName: SyntaxNode | null;
  outerList: ListContext | null;
}

export function getListKindFromNode(state: EditorState, listNode: SyntaxNode): ListKind | null {
  const beginName = listNode
    .getChild("BeginEnv")
    ?.getChild("EnvNameGroup")
    ?.getChild("ListEnvName");
  if (!beginName) return null;
  const name = state.sliceDoc(beginName.from, beginName.to);
  if (name === "itemize" || name === "enumerate") return name;
  return null;
}

export function findEnclosingList(state: EditorState, pos: number): ListContext | null {
  const tree = getTree(state, pos);
  const listNodes: SyntaxNode[] = [];
  let cur: SyntaxNode | null = tree.resolveInner(pos, -1);
  if (cur.name === "LaTeX" || cur.name === "Text") {
    const right = tree.resolveInner(pos, 1);
    if (right.from <= pos && pos <= right.to) {
      cur = right;
    }
  }
  while (cur) {
    if (cur.name === "ListEnvironment") {
      listNodes.push(cur);
    }
    cur = cur.parent;
  }

  let outer: ListContext | null = null;
  for (let i = listNodes.length - 1; i >= 0; i--) {
    const node = listNodes[i];
    const beginEnv = node.getChild("BeginEnv");
    const beginName = beginEnv?.getChild("EnvNameGroup")?.getChild("ListEnvName");
    if (!beginEnv || !beginName) continue;
    const rawKind = state.sliceDoc(beginName.from, beginName.to);
    if (rawKind !== "itemize" && rawKind !== "enumerate") continue;
    const endEnv = node.getChild("EndEnv");
    const endName = endEnv?.getChild("EnvNameGroup")?.getChild("ListEnvName") ?? null;
    outer = {
      node,
      kind: rawKind,
      beginEnv,
      endEnv,
      beginName,
      endName,
      outerList: outer,
    };
  }

  return outer;
}

export function getDirectListItems(listNode: SyntaxNode): SyntaxNode[] {
  const content = listNode.getChild("Content");
  const text = content?.getChild("Text");
  if (!text) return [];
  const items: SyntaxNode[] = [];
  for (let child = text.firstChild; child; child = child.nextSibling) {
    if (child.name !== "Command") continue;
    const item = child.getChild("KnownCommand")?.getChild("Item");
    if (item) items.push(item);
  }
  return items;
}

export function getListKind(state: EditorState): ListKind | null {
  return findEnclosingList(state, state.selection.main.head)?.kind ?? null;
}

export function buildToggleListSpec(state: EditorState, kind: ListKind): TransactionSpec | null {
  const range = state.selection.main;
  const listCtx = findEnclosingList(state, range.head);

  if (listCtx) {
    if (listCtx.kind !== kind) {
      const changes: ChangeSpec[] = [
        { from: listCtx.beginName.from, to: listCtx.beginName.to, insert: kind },
      ];
      if (listCtx.endName) {
        changes.push({ from: listCtx.endName.from, to: listCtx.endName.to, insert: kind });
      }
      const changeSet = state.changes(changes);
      return {
        changes,
        selection: EditorSelection.range(
          changeSet.mapPos(range.anchor, 1),
          changeSet.mapPos(range.head, 1),
        ),
        userEvent: "input",
        annotations: visualLatexCommandAnnotation.of(true),
      };
    }

    // Unwrap listCtx to plain paragraphs
    const { doc } = state;
    const changes: ChangeSpec[] = [];
    const beginLine = doc.lineAt(listCtx.beginEnv.from);
    const baseIndent = beginLine.text.match(/^\s*/)?.[0] ?? "";

    if (
      doc.sliceString(beginLine.from, listCtx.beginEnv.from).trim() === "" &&
      doc.sliceString(listCtx.beginEnv.to, beginLine.to).trim() === ""
    ) {
      const deleteTo = beginLine.to < doc.length ? beginLine.to + 1 : beginLine.to;
      changes.push({ from: beginLine.from, to: deleteTo, insert: "" });
    } else {
      changes.push({ from: listCtx.beginEnv.from, to: listCtx.beginEnv.to, insert: "" });
    }

    for (const item of getDirectListItems(listCtx.node)) {
      const itemLine = doc.lineAt(item.from);
      if (doc.sliceString(itemLine.from, item.from).trim() === "") {
        changes.push({ from: itemLine.from, to: item.to, insert: baseIndent });
      } else {
        changes.push({ from: item.from, to: item.to, insert: "" });
      }
    }

    if (listCtx.endEnv) {
      const endLine = doc.lineAt(listCtx.endEnv.from);
      if (
        doc.sliceString(endLine.from, listCtx.endEnv.from).trim() === "" &&
        doc.sliceString(listCtx.endEnv.to, endLine.to).trim() === ""
      ) {
        const deleteFrom = endLine.from > 0 ? endLine.from - 1 : endLine.from;
        changes.push({ from: deleteFrom, to: endLine.to, insert: "" });
      } else {
        changes.push({ from: listCtx.endEnv.from, to: listCtx.endEnv.to, insert: "" });
      }
    }

    changes.sort((a, b) => {
      const ca = a as { from: number };
      const cb = b as { from: number };
      return ca.from - cb.from;
    });

    const changeSet = state.changes(changes);
    return {
      changes,
      selection: EditorSelection.range(
        changeSet.mapPos(range.anchor, -1),
        changeSet.mapPos(range.head, -1),
      ),
      userEvent: "delete",
      annotations: visualLatexCommandAnnotation.of(true),
    };
  }

  // Plain lines -> wrap in \begin{kind} ... \end{kind}
  const { doc } = state;
  const startLine = doc.lineAt(range.from);
  let endLine = range.empty ? startLine : doc.lineAt(range.to);
  if (!range.empty && range.to > range.from && range.to === endLine.from) {
    endLine = doc.lineAt(range.to - 1);
  }

  const baseIndent = startLine.text.match(/^\s*/)?.[0] ?? "";
  const lines: string[] = [];
  const lineStartOffsets: number[] = [];
  const rawLines: { from: number; to: number; text: string }[] = [];

  for (let n = startLine.number; n <= endLine.number; n++) {
    const ln = doc.line(n);
    rawLines.push({ from: ln.from, to: ln.to, text: ln.text });
  }

  const hasNonEmpty = rawLines.some((l) => l.text.trim().length > 0);
  const keptLines = hasNonEmpty ? rawLines.filter((l) => l.text.trim().length > 0) : [rawLines[0]];

  const itemPrefix = `${baseIndent}  \\item `;
  const header = `${baseIndent}\\begin{${kind}}\n`;
  let offset = header.length;

  for (let i = 0; i < keptLines.length; i++) {
    const ln = keptLines[i];
    const body = ln.text.startsWith(baseIndent)
      ? ln.text.slice(baseIndent.length)
      : ln.text.trimStart();
    lineStartOffsets.push(startLine.from + offset + itemPrefix.length);
    lines.push(`${itemPrefix}${body}`);
    offset += itemPrefix.length + body.length + 1;
  }

  const replacement = `${header}${lines.join("\n")}\n${baseIndent}\\end{${kind}}`;

  let newAnchor = lineStartOffsets[0];
  let newHead = lineStartOffsets[0];

  if (range.empty) {
    const bodyStart =
      startLine.from +
      (startLine.text.startsWith(baseIndent)
        ? baseIndent.length
        : startLine.text.length - startLine.text.trimStart().length);
    const delta = Math.max(0, range.head - bodyStart);
    newAnchor = newHead = lineStartOffsets[0] + delta;
  } else {
    const firstKept = keptLines[0];
    const lastKept = keptLines[keptLines.length - 1];
    const firstBodyStart =
      firstKept.from +
      (firstKept.text.startsWith(baseIndent)
        ? baseIndent.length
        : firstKept.text.length - firstKept.text.trimStart().length);
    const lastBodyStart =
      lastKept.from +
      (lastKept.text.startsWith(baseIndent)
        ? baseIndent.length
        : lastKept.text.length - lastKept.text.trimStart().length);
    const startPos = lineStartOffsets[0] + Math.max(0, range.from - firstBodyStart);
    const endPos = lineStartOffsets[keptLines.length - 1] + Math.max(0, range.to - lastBodyStart);
    newAnchor = range.anchor <= range.head ? startPos : endPos;
    newHead = range.anchor <= range.head ? endPos : startPos;
  }

  return {
    changes: { from: startLine.from, to: endLine.to, insert: replacement },
    selection: EditorSelection.range(newAnchor, newHead),
    userEvent: "input",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

export function toggleList(view: EditorView, kind: ListKind): boolean {
  return dispatchSpec(view, buildToggleListSpec(view.state, kind));
}

export function buildInsertTableSpec(
  state: EditorState,
  rows: number,
  cols: number,
): TransactionSpec {
  const safeRows = Math.max(1, Math.floor(rows));
  const safeCols = Math.max(1, Math.floor(cols));
  const colSpec = `|${Array.from({ length: safeCols }, () => "c").join("|")}|`;
  const emptyRow = `    ${Array.from({ length: safeCols }, () => "").join(" & ")} \\\\`;
  const header = [
    "\\begin{table}[htbp]",
    "  \\centering",
    `  \\begin{tabular}{${colSpec}}`,
    "    \\hline",
  ].join("\n");

  const bodyLines: string[] = [];
  for (let r = 0; r < safeRows; r++) {
    bodyLines.push(emptyRow);
    bodyLines.push("    \\hline");
  }
  const footer = ["  \\end{tabular}", "  \\caption{}", "\\end{table}"].join("\n");

  const snippet = `${header}\n${bodyLines.join("\n")}\n${footer}`;
  // Caret in first cell: right after "    " on the first emptyRow
  const firstCellOffset = header.length + 1 + 4;
  const range = state.selection.main;

  return {
    changes: { from: range.from, to: range.to, insert: snippet },
    selection: EditorSelection.cursor(range.from + firstCellOffset),
    userEvent: "input",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

export function insertTable(view: EditorView, rows: number, cols: number): boolean {
  return dispatchSpec(view, buildInsertTableSpec(view.state, rows, cols));
}

export function buildInsertFigureSpec(state: EditorState, imagePath: string): TransactionSpec {
  const range = state.selection.main;
  const selected = state.sliceDoc(range.from, range.to);
  const snippet = [
    "\\begin{figure}[htbp]",
    "  \\centering",
    `  \\includegraphics[width=0.8\\textwidth]{${imagePath}}`,
    "  \\caption{}",
    "\\end{figure}",
  ].join("\n");
  // Place caret inside \caption{} (right before "}\n\\end{figure}")
  const cursorOffset = -"}\n\\end{figure}".length;
  const { text, anchor, head } = buildInsertion(snippet, selected, cursorOffset);

  return {
    changes: { from: range.from, to: range.to, insert: text },
    selection: EditorSelection.range(range.from + anchor, range.from + head),
    userEvent: "input",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

export function insertFigure(view: EditorView, imagePath: string): boolean {
  return dispatchSpec(view, buildInsertFigureSpec(view.state, imagePath));
}

function findAdjacentOrEnclosingCite(
  state: EditorState,
  pos: number,
): { openBrace: SyntaxNode; closeBrace: SyntaxNode; citeNode: SyntaxNode } | null {
  const tree = getTree(state, pos);
  const probes = [tree.resolveInner(pos, -1), tree.resolveInner(pos, 1)];
  for (const probe of probes) {
    let cur: SyntaxNode | null = probe;
    while (cur) {
      if (cur.name === "Cite") {
        const shortArg = cur.getChild("BibKeyArgument")?.getChild("ShortTextArgument");
        const openBrace = shortArg?.getChild("OpenBrace");
        const closeBrace = shortArg?.getChild("CloseBrace");
        if (openBrace && closeBrace && pos >= openBrace.to && pos <= cur.to) {
          return { openBrace, closeBrace, citeNode: cur };
        }
      }
      cur = cur.parent;
    }
  }
  return null;
}

export function buildInsertCitationSpec(state: EditorState, key: string): TransactionSpec {
  const range = state.selection.main;
  if (range.empty) {
    const existing = findAdjacentOrEnclosingCite(state, range.head);
    if (existing) {
      const { openBrace, closeBrace } = existing;
      const current = state.sliceDoc(openBrace.to, closeBrace.from);
      const trimmed = current.trim();
      const insertText = trimmed === "" || trimmed.endsWith(",") ? key : `,${key}`;
      const caretAfter = key === "" ? closeBrace.from : closeBrace.from + insertText.length + 1;
      return {
        changes: { from: closeBrace.from, to: closeBrace.from, insert: insertText },
        selection: EditorSelection.cursor(caretAfter),
        userEvent: "input",
        annotations: visualLatexCommandAnnotation.of(true),
      };
    }
  }

  const text = `\\cite{${key}}`;
  const caretOffset = key === "" ? "\\cite{".length : text.length;
  return {
    changes: { from: range.from, to: range.to, insert: text },
    selection: EditorSelection.cursor(range.from + caretOffset),
    userEvent: "input",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

export function insertCitation(view: EditorView, key: string): boolean {
  return dispatchSpec(view, buildInsertCitationSpec(view.state, key));
}

export function buildInsertReferenceSpec(state: EditorState, label: string): TransactionSpec {
  const range = state.selection.main;
  const text = `\\ref{${label}}`;
  const caretOffset = label === "" ? "\\ref{".length : text.length;
  return {
    changes: { from: range.from, to: range.to, insert: text },
    selection: EditorSelection.cursor(range.from + caretOffset),
    userEvent: "input",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

export function insertReference(view: EditorView, label: string): boolean {
  return dispatchSpec(view, buildInsertReferenceSpec(view.state, label));
}

export function buildInsertEquationSpec(state: EditorState, display: boolean): TransactionSpec {
  const range = state.selection.main;
  const selected = state.sliceDoc(range.from, range.to);
  const snippet = display ? "\\begin{equation}\n  \n\\end{equation}" : "$ $";
  const cursorOffset = display ? -"\n\\end{equation}".length : -1;
  const { text, anchor, head } = buildInsertion(snippet, selected, cursorOffset);

  return {
    changes: { from: range.from, to: range.to, insert: text },
    selection: EditorSelection.range(range.from + anchor, range.from + head),
    userEvent: "input",
    annotations: visualLatexCommandAnnotation.of(true),
  };
}

export function insertEquation(view: EditorView, display: boolean): boolean {
  return dispatchSpec(view, buildInsertEquationSpec(view.state, display));
}
