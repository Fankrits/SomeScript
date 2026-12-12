import { describe, expect, test } from "bun:test";
import { EditorSelection, EditorState, type RangeSet, type RangeValue } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorView, type Decoration, type DecorationSet } from "@codemirror/view";
import { latex } from "codemirror-lang-latex";
import { buildVisualDecorations, visualLatex, type VisualLatexOptions } from "./index";
import { collectVisualState, computeRevealLines } from "./decorations";
import { visualLatexThemeSpec } from "./theme";
import {
  CaptionPrefixWidget,
  ImageWidget,
  ListMarkerWidget,
  MathWidget,
  PillWidget,
  PreambleWidget,
  SectionLabelWidget,
  SpaceWidget,
  TitleBlockWidget,
} from "./widgets";

interface CollectedDeco {
  from: number;
  to: number;
  spec: Record<string, unknown>;
}

interface CollectedSpan {
  from: number;
  to: number;
}

function collectDecos(set: DecorationSet): CollectedDeco[] {
  const out: CollectedDeco[] = [];
  const iter = set.iter();
  while (iter.value) {
    const val = iter.value as Decoration & { spec: Record<string, unknown> };
    out.push({ from: iter.from, to: iter.to, spec: val.spec ?? {} });
    iter.next();
  }
  return out;
}

function collectRanges(set: RangeSet<RangeValue>): CollectedSpan[] {
  const out: CollectedSpan[] = [];
  const iter = set.iter();
  while (iter.value) {
    out.push({ from: iter.from, to: iter.to });
    iter.next();
  }
  return out;
}

function makeState(doc: string, selection?: EditorSelection) {
  return EditorState.create({
    doc,
    selection,
    extensions: [latex(), EditorState.allowMultipleSelections.of(true)],
  });
}

function buildAll(
  doc: string,
  revealLines: ReadonlySet<number> = new Set(),
  options?: VisualLatexOptions,
  selection?: EditorSelection,
) {
  const state = makeState(doc, selection);
  ensureSyntaxTree(state, doc.length, 2000);
  const decos = buildVisualDecorations(state, [{ from: 0, to: doc.length }], revealLines, options);
  return { state, decos: collectDecos(decos) };
}

function buildStateResult(
  doc: string,
  options?: VisualLatexOptions,
  selection?: EditorSelection,
  revealLines: ReadonlySet<number> = new Set(),
  preambleOpened = false,
) {
  const state = makeState(doc, selection);
  ensureSyntaxTree(state, doc.length, 2000);
  const res = collectVisualState(
    state,
    [{ from: 0, to: doc.length }],
    revealLines,
    options,
    "all",
    preambleOpened,
  );
  return {
    state,
    decos: collectDecos(res.decorations),
    atoms: collectRanges(res.atomicRanges),
    res,
  };
}

describe("visual-latex buildVisualDecorations", () => {
  test("headings conceal command/options/braces and style by level", () => {
    const doc = [
      "\\chapter{Ch}",
      "\\section[Short]{Sec}",
      "\\subsection*{Sub}",
      "\\subsubsection{SubSub}",
      "\\paragraph{Para}",
    ].join("\n");

    const { decos } = buildAll(doc);

    const marks = decos.filter((d) => typeof d.spec.class === "string" && d.from < d.to);
    expect(marks.map((m) => [doc.slice(m.from, m.to), m.spec.class])).toEqual([
      ["Ch", "cm-vl-heading cm-vl-heading-chapter"],
      ["Sec", "cm-vl-heading cm-vl-heading-1"],
      ["Sub", "cm-vl-heading cm-vl-heading-2"],
      ["SubSub", "cm-vl-heading cm-vl-heading-3"],
      ["Para", "cm-vl-heading cm-vl-heading-4"],
    ]);

    const replaces = decos.filter((d) => d.spec.widget === undefined && !d.spec.class);
    const hiddenSlices = replaces.map((r) => doc.slice(r.from, r.to));
    expect(hiddenSlices).toEqual([
      "\\chapter{",
      "}",
      "\\section[Short]{",
      "}",
      "\\subsection*{",
      "}",
      "\\subsubsection{",
      "}",
      "\\paragraph{",
      "}",
    ]);
  });

  test("inline formatting commands conceal command/braces and apply class", () => {
    const doc =
      "\\textbf{bold} \\textit{ital} \\emph{em} \\underline{un} \\texttt{tt} \\textsc{sc}";
    const { decos } = buildAll(doc);

    const marks = decos.filter((d) => typeof d.spec.class === "string" && d.from < d.to);
    expect(marks.map((m) => [doc.slice(m.from, m.to), m.spec.class])).toEqual([
      ["bold", "cm-vl-bold"],
      ["ital", "cm-vl-italic"],
      ["em", "cm-vl-emph"],
      ["un", "cm-vl-underline"],
      ["tt", "cm-vl-code"],
      ["sc", "cm-vl-smallcaps"],
    ]);

    const hidden = decos.filter((d) => !d.spec.class).map((r) => doc.slice(r.from, r.to));
    expect(hidden).toContain("\\textbf{");
    expect(hidden).toContain("\\textsc{");
    expect(hidden.filter((s) => s === "}").length).toBe(6);
  });

  test("nested inline formatting works without dropping inner decorations", () => {
    const doc = "\\textbf{outer \\textit{inner}}";
    const { decos } = buildAll(doc);
    const marks = decos.filter((d) => typeof d.spec.class === "string" && d.from < d.to);
    expect(marks.map((m) => [doc.slice(m.from, m.to), m.spec.class])).toEqual([
      ["outer \\textit{inner}", "cm-vl-bold"],
      ["inner", "cm-vl-italic"],
    ]);
  });

  test("token mode keeps \\textbf markup hidden with cursor on the line, reveals math only when cursor touches it", () => {
    const doc = "Text with \\textbf{bold} and $x^2$.";
    const boldStart = doc.indexOf("bold");
    const mathStart = doc.indexOf("$x^2$");

    // Cursor inside bold word on the same line as $x^2$:
    const { decos: onBold } = buildAll(
      doc,
      new Set(),
      { revealMode: "token" },
      EditorSelection.cursor(boldStart + 2),
    );
    const hiddenOnBold = onBold
      .filter((d) => d.spec.widget === undefined && !d.spec.class)
      .map((d) => doc.slice(d.from, d.to));
    expect(hiddenOnBold).toEqual(["\\textbf{", "}"]);
    expect(onBold.some((d) => d.spec.widget instanceof MathWidget)).toBe(true);

    // Cursor inside $x^2$: bold stays hidden, math reveals raw:
    const { decos: onMath } = buildAll(
      doc,
      new Set(),
      { revealMode: "token" },
      EditorSelection.cursor(mathStart + 2),
    );
    const hiddenOnMath = onMath
      .filter((d) => d.spec.widget === undefined && !d.spec.class)
      .map((d) => doc.slice(d.from, d.to));
    expect(hiddenOnMath).toEqual(["\\textbf{", "}"]);
    expect(onMath.some((d) => d.spec.widget instanceof MathWidget)).toBe(false);
  });

  test("line mode still reveals all constructs on touched lines", () => {
    const doc = [
      "\\section{Heading}",
      "Text with \\textbf{bold} and $x^2$.",
      "\\textbf{unrevealed}",
    ].join("\n");

    const { decos } = buildAll(doc, new Set([1, 2]), { revealMode: "line" });

    const replaces = decos.filter(
      (d) => d.spec.widget !== undefined || (!d.spec.class && d.from < d.to),
    );
    expect(replaces.map((r) => doc.slice(r.from, r.to))).toEqual(["\\textbf{", "}"]);
  });

  test("cite, ref, eqref, label pills render as widgets in token mode (reveal on touch) and marks in line mode", () => {
    const doc =
      "See \\cite{k1}, \\citep[p.1]{k2}, \\citet{k3}, \\ref{s:1}, \\eqref{e:1}, \\label{l:1}.";

    // Line mode keeps command name and braces visible with mark pills
    const { decos: lineDecos } = buildAll(doc, new Set(), { revealMode: "line" });
    expect(lineDecos.filter((d) => !d.spec.class)).toEqual([]);
    expect(lineDecos.map((d) => [doc.slice(d.from, d.to), d.spec.class])).toEqual([
      ["\\cite{k1}", "cm-vl-pill cm-vl-cite"],
      ["\\citep[p.1]{k2}", "cm-vl-pill cm-vl-cite"],
      ["\\citet{k3}", "cm-vl-pill cm-vl-cite"],
      ["\\ref{s:1}", "cm-vl-pill cm-vl-ref"],
      ["\\eqref{e:1}", "cm-vl-pill cm-vl-ref"],
      ["\\label{l:1}", "cm-vl-pill cm-vl-label"],
    ]);

    // Token mode replaces untouched pills with PillWidget and reveals touched pill
    const citeIdx = doc.indexOf("\\cite{k1}") + 3;
    const { decos: tokenDecos } = buildAll(
      doc,
      new Set(),
      { revealMode: "token" },
      EditorSelection.cursor(citeIdx),
    );
    const pillWidgets = tokenDecos
      .filter((d) => d.spec.widget instanceof PillWidget)
      .map((d) => {
        const w = d.spec.widget as PillWidget;
        return [w.kind, w.label];
      });
    // \cite{k1} is revealed raw; the remaining 5 render as PillWidgets
    expect(pillWidgets).toEqual([
      ["cite", "k2, p.1"],
      ["cite", "k3"],
      ["ref", "s:1"],
      ["eqref", "e:1"],
      ["label", "l:1"],
    ]);
  });

  test("preamble collapses into a single block chip and reveals when selection enters it", () => {
    const doc = [
      "\\documentclass[12pt]{article}",
      "\\usepackage{amsmath}",
      "\\title{Visual Paper}",
      "\\author{Jane Doe}",
      "\\begin{document}",
      "\\maketitle",
      "Body text.",
      "\\end{document}",
    ].join("\n");

    const bodyPos = doc.indexOf("Body text.");
    const { decos: collapsed } = buildAll(
      doc,
      new Set(),
      { revealMode: "token" },
      EditorSelection.cursor(bodyPos),
    );
    const preambleDeco = collapsed.find((d) => d.spec.widget instanceof PreambleWidget);
    expect(preambleDeco).toBeDefined();
    expect((preambleDeco?.spec.widget as PreambleWidget | undefined)?.docClass).toBe("article");
    expect(preambleDeco?.spec.block).toBe(true);

    // Selection inside preamble reveals raw preamble (no PreambleWidget)
    const pkgPos = doc.indexOf("\\usepackage") + 3;
    const { decos: revealed } = buildAll(
      doc,
      new Set(),
      { revealMode: "token" },
      EditorSelection.cursor(pkgPos),
    );
    expect(revealed.some((d) => d.spec.widget instanceof PreambleWidget)).toBe(false);
    // Title block still renders using preamble metadata
    const titleDeco = revealed.find((d) => d.spec.widget instanceof TitleBlockWidget);
    expect(titleDeco).toBeDefined();
  });

  test("\\maketitle renders TitleBlockWidget using \\title, \\author, \\date and hides \\end{document}", () => {
    const doc = [
      "\\documentclass{article}",
      "\\title{A Study of \\textbf{Visual} Editing}",
      "\\author{Jane Doe \\and John Smith}",
      "\\date{2026}",
      "\\begin{document}",
      "\\maketitle",
      "Hello world.",
      "\\end{document}",
      "% trailing note",
    ].join("\n");

    const bodyPos = doc.indexOf("Hello world.");
    const { decos } = buildAll(
      doc,
      new Set(),
      { revealMode: "token" },
      EditorSelection.cursor(bodyPos),
    );

    const titleDeco = decos.find((d) => d.spec.widget instanceof TitleBlockWidget);
    expect(titleDeco).toBeDefined();
    const tw = titleDeco?.spec.widget as TitleBlockWidget;
    expect(tw.title).toBe("A Study of Visual Editing");
    expect(tw.author).toBe("Jane Doe · John Smith");
    expect(tw.date).toBe("2026");
    expect(doc.slice(tw.jumpPos, tw.jumpPos + 7)).toBe("A Study");

    const endDocStart = doc.indexOf("\\end{document}");
    const endHidden = decos.find((d) => d.from === endDocStart && d.to === doc.length);
    expect(endHidden).toBeDefined();
    expect(endHidden?.spec.block).toBe(true);
  });

  test("abstract environment shows Abstract label, hides begin/end, and indents content lines", () => {
    const doc = [
      "\\begin{abstract}",
      "First abstract line.",
      "Second abstract line.",
      "\\end{abstract}",
    ].join("\n");

    const { decos } = buildAll(doc);
    const labelDeco = decos.find((d) => d.spec.widget instanceof SectionLabelWidget);
    expect(labelDeco).toBeDefined();
    expect((labelDeco?.spec.widget as SectionLabelWidget | undefined)?.label).toBe("Abstract");

    const absLines = decos.filter((d) => d.spec.class === "cm-vl-abstract-line");
    expect(absLines.length).toBe(2);

    const endLineFrom = doc.indexOf("\\end{abstract}");
    const hiddenEnd = decos.find(
      (d) => d.from === endLineFrom && d.to === doc.length && d.spec.block === true,
    );
    expect(hiddenEnd).toBeDefined();
  });

  test("center, quote and theorem-like environments hide begin/end and style their body", () => {
    const doc = [
      "\\begin{center}",
      "made with love",
      "\\end{center}",
      "\\begin{quote}",
      "quoted",
      "\\end{quote}",
      "\\begin{theorem*}",
      "Every x.",
      "\\end{theorem*}",
      "\\begin{tabular}{c}",
      "A",
      "\\end{tabular}",
    ].join("\n");

    const { decos } = buildAll(doc);
    const lineClass = (text: string) =>
      decos.find((d) => d.from === doc.indexOf(text) && d.from === d.to && d.spec.class)?.spec
        .class;
    expect(lineClass("made with love")).toBe("cm-vl-center-line");
    expect(lineClass("quoted")).toBe("cm-vl-quote-line");
    expect(lineClass("Every x.")).toBe("cm-vl-theorem-line");

    const labels = decos
      .filter((d) => d.spec.widget instanceof SectionLabelWidget)
      .map((d) => (d.spec.widget as SectionLabelWidget).label);
    expect(labels).toEqual(["Theorem"]);

    for (const delim of ["\\begin{center}", "\\end{center}", "\\begin{quote}", "\\end{theorem*}"]) {
      const at = doc.indexOf(delim);
      expect(decos.some((d) => d.from === at && d.spec.block === true)).toBe(true);
    }
    // Environments outside the table (tabular) stay raw.
    const tab = doc.indexOf("\\begin{tabular}");
    expect(decos.some((d) => d.from === tab && d.spec.block === true)).toBe(false);
  });

  test("itemize and enumerate hide begin/end lines, render markers, and indent nested lists", () => {
    const doc = [
      "\\begin{itemize}",
      "  \\item Alpha",
      "  \\begin{enumerate}",
      "    \\item One",
      "    \\item Two",
      "  \\end{enumerate}",
      "  \\item[Note] Custom",
      "\\end{itemize}",
    ].join("\n");

    const { decos } = buildAll(doc);
    const items = decos.filter((d) => d.spec.widget instanceof ListMarkerWidget);
    expect(items.length).toBe(3);
    expect(items.map((i) => doc.slice(i.from, i.to))).toEqual(["\\item", "\\item", "\\item"]);
    expect(items.map((i) => (i.spec.widget as ListMarkerWidget).marker)).toEqual(["•", "1.", "2."]);

    const blockHides = decos.filter((d) => d.spec.block === true && d.spec.widget === undefined);
    expect(blockHides.length).toBe(4);

    const depth1Lines = decos.filter((d) => d.spec.class === "cm-vl-list-depth-1");
    const depth2Lines = decos.filter((d) => d.spec.class === "cm-vl-list-depth-2");
    expect(depth1Lines.length).toBe(2);
    expect(depth2Lines.length).toBe(2);
  });

  test("figure environment hides structural lines/labels and numbers captions in document order", () => {
    const doc = [
      "\\begin{figure}[htbp]",
      "  \\centering",
      "  \\includegraphics{a.png}",
      "  \\caption{First fig.}",
      "  \\label{fig:1}",
      "\\end{figure}",
      "\\begin{figure}",
      "  \\includegraphics{b.png}",
      "  \\caption[Short]{Second \\emph{fig}.}",
      "  \\label{fig:2}",
      "\\end{figure}",
    ].join("\n");

    const { decos } = buildAll(doc, new Set(), { resolveImage: () => null });

    const prefixes = decos
      .filter((d) => d.spec.widget instanceof CaptionPrefixWidget)
      .map((d) => (d.spec.widget as CaptionPrefixWidget).figureNumber);
    expect(prefixes).toEqual([1, 2]);

    // No label PillWidget inside figures
    expect(decos.some((d) => d.spec.widget instanceof PillWidget)).toBe(false);
    // Caption text stays mark-styled and editable; \emph inside second caption still applies
    expect(
      decos.some(
        (d) => d.spec.class === "cm-vl-caption" && doc.slice(d.from, d.to) === "First fig.",
      ),
    ).toBe(true);
    expect(
      decos.some((d) => d.spec.class === "cm-vl-emph" && doc.slice(d.from, d.to) === "fig"),
    ).toBe(true);
  });

  test("tilde becomes space, trailing \\\\ and \\noindent/\\centering outside figures are hidden", () => {
    const doc = [
      "Section~1",
      "Line end\\\\",
      "\\noindent Next para.",
      "\\centering Centered.",
    ].join("\n");

    const { decos } = buildAll(doc);
    expect(
      decos.some((d) => d.spec.widget instanceof SpaceWidget && doc.slice(d.from, d.to) === "~"),
    ).toBe(true);
    const hidden = decos
      .filter((d) => d.spec.widget === undefined && !d.spec.class)
      .map((d) => doc.slice(d.from, d.to));
    expect(hidden).toContain("\\\\");
    expect(hidden).toContain("\\noindent ");
    expect(hidden).toContain("\\centering ");
  });

  test("comments stay visible with % kept and are dimmed", () => {
    const doc = "Hello % trailing comment\n% full line comment\nNext";
    const { decos } = buildAll(doc);

    const replaces = decos.filter((d) => !d.spec.class);
    expect(replaces).toEqual([]);

    const comments = decos.map((d) => [doc.slice(d.from, d.to), d.spec.class]);
    expect(comments).toEqual([
      ["% trailing comment", "cm-vl-comment"],
      ["% full line comment", "cm-vl-comment"],
    ]);
  });

  test("verbatim, lstinline, lstlisting, minted contents are never concealed or parsed", () => {
    const doc = [
      "Inline \\verb|\\textbf{no} $x$| and \\lstinline|\\section{no}|.",
      "\\begin{verbatim}",
      "\\textbf{raw} $a+b$ % not comment",
      "\\end{verbatim}",
      "\\begin{lstlisting}",
      "\\textit{raw}",
      "\\end{lstlisting}",
      "\\begin{minted}{python}",
      "\\emph{raw}",
      "\\end{minted}",
    ].join("\n");

    const { decos } = buildAll(doc);
    const nonMono = decos.filter((d) => d.spec.class !== "cm-vl-mono");
    expect(nonMono).toEqual([]);
    expect(decos.length).toBeGreaterThan(0);
  });

  test("unknown commands and environments (tikzpicture, table/tabular, algorithm) stay raw", () => {
    const doc = [
      "\\begin{tikzpicture}",
      "  \\draw (0,0) -- (1,1) node {$x$};",
      "\\end{tikzpicture}",
      "\\begin{table}[htbp]",
      "  \\begin{tabular}{|c|c|}",
      "    A & B \\\\",
      "  \\end{tabular}",
      "\\end{table}",
      "\\begin{algorithm}",
      "  \\State $x \\gets 1$",
      "\\end{algorithm}",
      "\\mycustommacro{arg}",
    ].join("\n");

    const { decos } = buildAll(doc);
    const nonMono = decos.filter((d) => d.spec.class !== "cm-vl-mono");
    // Only the math inside algorithm is rendered; table/tabular \\, tikzpicture
    // and \mycustommacro stay untouched. (theorem/proof are labelled blocks now.)
    expect(nonMono.map((d) => doc.slice(d.from, d.to))).toEqual(["$x \\gets 1$"]);
  });

  test("atomic ranges exist in token mode and not in line mode", () => {
    const doc = "\\section{Title}\n\\begin{itemize}\n  \\item \\textbf{Bold}\n\\end{itemize}";

    const { atoms: tokenAtoms } = buildStateResult(doc, { revealMode: "token" });
    expect(tokenAtoms.length).toBeGreaterThan(0);
    const atomSlices = tokenAtoms.map((a) => doc.slice(a.from, a.to));
    expect(atomSlices).toContain("\\section{");
    expect(atomSlices).toContain("\\item");
    expect(atomSlices).toContain("\\textbf{");

    const { atoms: lineAtoms } = buildStateResult(doc, { revealMode: "line" });
    expect(lineAtoms).toEqual([]);

    const tokenState = EditorState.create({
      doc,
      extensions: [latex(), visualLatex({ revealMode: "token" })],
    });
    const lineState = EditorState.create({
      doc,
      extensions: [latex(), visualLatex({ revealMode: "line" })],
    });
    expect(tokenState.facet(EditorView.atomicRanges).length).toBe(2);
    expect(lineState.facet(EditorView.atomicRanges).length).toBe(0);
  });

  test("computeRevealLines handles multi-cursor and multi-line selections", () => {
    const doc = "line1\nline2\nline3\nline4";
    const sel = EditorSelection.create([
      EditorSelection.range(0, 2), // line 1
      EditorSelection.range(12, 19), // line 3..4
    ]);
    const state = makeState(doc, sel);
    expect([...computeRevealLines(state)]).toEqual([1, 3, 4]);
  });

  test("inline and display math ranges produce replace decorations with MathWidget", () => {
    const doc = [
      "Inline $x^2 + y^2$ and \\(a + b\\).",
      "\\[",
      "  E = mc^2",
      "\\]",
      "\\begin{equation}",
      "  a^2 + b^2 = c^2",
      "\\end{equation}",
      "\\begin{align*}",
      "  x &= 1 \\\\",
      "  y &= 2",
      "\\end{align*}",
      "\\begin{gather}",
      "  f(x) = x",
      "\\end{gather}",
      "\\begin{multline*}",
      "  a + b",
      "\\end{multline*}",
    ].join("\n");

    // Put cursor past all math so none of the objects are touched
    const { decos } = buildAll(doc, new Set(), { revealMode: "token" }, EditorSelection.cursor(0));
    const mathDecos = decos.filter((d) => d.spec.widget instanceof MathWidget);
    expect(mathDecos.length).toBe(7);

    const widgets = mathDecos.map((d) => d.spec.widget as MathWidget);
    expect(widgets.map((w) => [w.displayMode, w.isBlock])).toEqual([
      [false, false],
      [false, false],
      [true, true],
      [true, true],
      [true, true],
      [true, true],
      [true, true],
    ]);
    expect(widgets[0].tex).toBe("x^2 + y^2");
    expect(widgets[1].tex).toBe("a + b");
    expect(widgets[6].tex).toContain("\\begin{gathered}");
  });

  test("includegraphics produces ImageWidget with resolveImage and null placeholder", () => {
    const doc = [
      "\\includegraphics[width=0.5\\textwidth]{figs/a.png}",
      "\\includegraphics{figs/missing.png}",
      "Trailing text.",
    ].join("\n");

    const { decos } = buildAll(
      doc,
      new Set(),
      {
        revealMode: "token",
        resolveImage: (src) => (src === "figs/a.png" ? "/api/files?path=figs/a.png" : null),
      },
      EditorSelection.cursor(doc.length),
    );

    const imgs = decos.filter((d) => d.spec.widget instanceof ImageWidget);
    expect(imgs.length).toBe(2);
    expect((imgs[0].spec.widget as ImageWidget).src).toBe("figs/a.png");
    expect((imgs[0].spec.widget as ImageWidget).resolvedSrc).toBe("/api/files?path=figs/a.png");
    expect((imgs[1].spec.widget as ImageWidget).src).toBe("figs/missing.png");
    expect((imgs[1].spec.widget as ImageWidget).resolvedSrc).toBeNull();
  });

  test("unclosed commands and math are left raw while typing", () => {
    const doc = "\\section{Open\n\\textbf{Open\n$x + y\n\\(a + b\n\\cite{key";
    const { decos } = buildAll(doc);
    expect(decos).toEqual([]);
  });

  test("widgets keep ignoreEvent() === false for SyncTeX/selection compatibility", () => {
    expect(new MathWidget("x", "$x$", false, false).ignoreEvent()).toBe(false);
    expect(new ImageWidget("a.png", null, true).ignoreEvent()).toBe(false);
    expect(new ListMarkerWidget("•", "itemize").ignoreEvent()).toBe(false);
    expect(new PreambleWidget("article", 1).ignoreEvent()).toBe(false);
    expect(new TitleBlockWidget("T", "A", "D", 1).ignoreEvent()).toBe(false);
    expect(new SectionLabelWidget("Abstract", 1).ignoreEvent()).toBe(false);
    expect(new CaptionPrefixWidget(1).ignoreEvent()).toBe(false);
    expect(new PillWidget("cite", "k", "\\cite{k}").ignoreEvent()).toBe(false);
    expect(new SpaceWidget().ignoreEvent()).toBe(false);
  });

  test("visualLatex() extension mounts in EditorState without errors and preserves doc", () => {
    const doc = "\\section{Title}\n\\textbf{Hello} $x^2$\n\\includegraphics{a.png}";
    const state = EditorState.create({
      doc,
      extensions: [latex(), visualLatex({ resolveImage: () => null })],
    });
    expect(state.doc.toString()).toBe(doc);
  });

  test("5,000-line document builds viewport (< 50 ms) and full-doc StateField", () => {
    const lines: string[] = [];
    for (let i = 0; i < 5000; i++) {
      if (i % 50 === 0) {
        lines.push(`\\section{Heading ${i}}`);
      } else if (i % 17 === 0) {
        lines.push(`See \\cite{ref${i}} and \\ref{eq:${i}} % note ${i}`);
      } else {
        lines.push(
          `Paragraph ${i} with \\textbf{bold} and \\textit{italic} plus $x_{${i}}^2 + y^2$.`,
        );
      }
    }
    const doc = lines.join("\n");
    let state = makeState(doc);
    ensureSyntaxTree(state, doc.length, 5000);
    // Commit the parsed context tree into `syntaxTree(state)` (in a browser
    // EditorView, the background parse worker dispatches this automatically).
    state = state.update({}).state;

    const vpFrom = state.doc.line(4900).from;
    const vpTo = state.doc.line(4960).to;
    const revealLines = new Set<number>([4920]);

    const t0 = performance.now();
    const vpRes = collectVisualState(
      state,
      [{ from: vpFrom, to: vpTo }],
      revealLines,
      { revealMode: "token" },
      "inline",
    );
    const vpElapsedMs = performance.now() - t0;

    const t1 = performance.now();
    const blockRes = collectVisualState(
      state,
      [{ from: 0, to: doc.length }],
      revealLines,
      { revealMode: "token" },
      "block",
    );
    const blockElapsedMs = performance.now() - t1;

    console.log(
      `[perf] 5000-line doc, 60-line viewport (lines 4900..4960): ${vpElapsedMs.toFixed(2)} ms`,
    );
    console.log(
      `[perf] 5000-line doc, full-doc StateField ("block"): ${blockElapsedMs.toFixed(2)} ms`,
    );

    const collected = collectDecos(vpRes.decorations);
    expect(collected.length).toBeGreaterThan(60);
    expect(vpElapsedMs).toBeLessThan(50);
    expect(blockRes.decorations).toBeDefined();
  });
});

test("block widget roots have no vertical margin (CodeMirror cannot measure it)", () => {
  // Vertical margins on a block widget's root are outside its border box, so
  // CodeMirror's height map drifts and ArrowUp/ArrowDown skip lines.
  const blockRoots = [
    ".cm-vl-preamble-wrap",
    ".cm-vl-title-block",
    ".cm-vl-section-label",
    ".cm-vl-math-block",
    ".cm-vl-image-wrap",
    ".cm-vl-image-placeholder-block",
  ];
  for (const sel of blockRoots) {
    const rule = (visualLatexThemeSpec as Record<string, Record<string, string>>)[sel] ?? {};
    for (const prop of ["margin", "marginTop", "marginBottom"]) {
      const v = rule[prop];
      if (v === undefined) continue;
      const parts = v.trim().split(/\s+/);
      const vertical = prop === "margin" ? [parts[0], parts[2] ?? parts[0]] : [v];
      expect({ sel, prop, vertical }).toEqual({ sel, prop, vertical: vertical.map(() => "0") });
    }
  }
});
