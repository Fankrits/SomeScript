import { describe, expect, test } from "bun:test";
import { EditorSelection, EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { latex } from "codemirror-lang-latex";
import {
  buildInsertCitationSpec,
  buildInsertEquationSpec,
  buildInsertFigureSpec,
  buildInsertReferenceSpec,
  buildInsertTableSpec,
  buildSetParagraphStyleSpec,
  buildToggleFormatSpec,
  buildToggleListSpec,
  getListKind,
  getParagraphStyle,
} from "./commands";

function makeState(doc: string, anchor: number, head = anchor) {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.range(anchor, head),
    extensions: [latex()],
  });
  ensureSyntaxTree(state, doc.length, 2000);
  return state;
}

function applySpec(state: EditorState, spec: ReturnType<typeof buildToggleFormatSpec>) {
  expect(spec).not.toBeNull();
  const tr = state.update(spec!);
  return tr.state;
}

describe("visual-latex commands", () => {
  describe("toggleFormat", () => {
    test("wraps non-empty selection in \\textbf, \\textit, \\underline", () => {
      const s1 = makeState("hello world", 0, 5);
      const bold = applySpec(s1, buildToggleFormatSpec(s1, "bold"));
      expect(bold.doc.toString()).toBe("\\textbf{hello} world");
      expect(bold.sliceDoc(bold.selection.main.from, bold.selection.main.to)).toBe("hello");

      const s2 = makeState("hello world", 6, 11);
      const italic = applySpec(s2, buildToggleFormatSpec(s2, "italic"));
      expect(italic.doc.toString()).toBe("hello \\textit{world}");
      expect(italic.sliceDoc(italic.selection.main.from, italic.selection.main.to)).toBe("world");

      const s3 = makeState("hello", 0, 5);
      const underline = applySpec(s3, buildToggleFormatSpec(s3, "underline"));
      expect(underline.doc.toString()).toBe("\\underline{hello}");
    });

    test("empty selection outside inserts empty command with caret inside", () => {
      const s = makeState("hello ", 6);
      const next = applySpec(s, buildToggleFormatSpec(s, "bold"));
      expect(next.doc.toString()).toBe("hello \\textbf{}");
      expect(next.selection.main.empty).toBe(true);
      expect(next.selection.main.head).toBe("hello \\textbf{".length);
    });

    test("unwraps when caret is inside command (start, middle, end, or empty)", () => {
      const doc = "a \\textbf{hello} b";
      for (const pos of [10, 12, 15]) {
        const s = makeState(doc, pos);
        const next = applySpec(s, buildToggleFormatSpec(s, "bold"));
        expect(next.doc.toString()).toBe("a hello b");
        expect(next.selection.main.head).toBe(pos - "\\textbf{".length);
      }

      const emptyCmd = makeState("\\textit{}", 8);
      const unwrappedEmpty = applySpec(emptyCmd, buildToggleFormatSpec(emptyCmd, "italic"));
      expect(unwrappedEmpty.doc.toString()).toBe("");
      expect(unwrappedEmpty.selection.main.head).toBe(0);
    });

    test("unwraps when selection is inside or spans whole command", () => {
      const sInner = makeState("\\underline{hello}", 11, 16);
      const nextInner = applySpec(sInner, buildToggleFormatSpec(sInner, "underline"));
      expect(nextInner.doc.toString()).toBe("hello");
      expect(nextInner.selection.main.from).toBe(0);
      expect(nextInner.selection.main.to).toBe(5);

      const sWhole = makeState("\\textbf{hello}", 0, 14);
      const nextWhole = applySpec(sWhole, buildToggleFormatSpec(sWhole, "bold"));
      expect(nextWhole.doc.toString()).toBe("hello");
      expect(nextWhole.selection.main.from).toBe(0);
      expect(nextWhole.selection.main.to).toBe(5);
    });

    test("caret right after closing brace is outside and inserts a new command", () => {
      const doc = "\\textbf{hello}";
      const s = makeState(doc, doc.length);
      const next = applySpec(s, buildToggleFormatSpec(s, "bold"));
      expect(next.doc.toString()).toBe("\\textbf{hello}\\textbf{}");
    });

    test("nested formatting unwraps only the requested format", () => {
      const doc = "\\textbf{a \\textit{b} c}";
      const posOnB = doc.indexOf("{b}") + 1;
      const s = makeState(doc, posOnB);

      const noItalic = applySpec(s, buildToggleFormatSpec(s, "italic"));
      expect(noItalic.doc.toString()).toBe("\\textbf{a b c}");

      const noBold = applySpec(s, buildToggleFormatSpec(s, "bold"));
      expect(noBold.doc.toString()).toBe("a \\textit{b} c");
    });
  });

  describe("getParagraphStyle and setParagraphStyle", () => {
    test("reads paragraph style on the cursor line", () => {
      const doc = [
        "Plain text",
        "\\section{One}",
        "\\subsection[S]{Two}",
        "\\subsubsection*{Three}",
      ].join("\n");
      const lines = doc.split("\n");
      const lineStart = (idx: number) => doc.indexOf(lines[idx]);

      expect(getParagraphStyle(makeState(doc, lineStart(0) + 2))).toBe("normal");
      expect(getParagraphStyle(makeState(doc, lineStart(1) + 10))).toBe("section");
      expect(getParagraphStyle(makeState(doc, lineStart(2) + 16))).toBe("subsection");
      expect(getParagraphStyle(makeState(doc, lineStart(3) + 18))).toBe("subsubsection");
    });

    test("converts plain line to heading and back, preserving caret", () => {
      const s = makeState("Intro|".replace("|", ""), 3);
      const sec = applySpec(s, buildSetParagraphStyleSpec(s, "section"));
      expect(sec.doc.toString()).toBe("\\section{Intro}");
      expect(sec.selection.main.head).toBe("\\section{Int".length);

      const sub = applySpec(sec, buildSetParagraphStyleSpec(sec, "subsection"));
      expect(sub.doc.toString()).toBe("\\subsection{Intro}");
      expect(sub.selection.main.head).toBe("\\subsection{Int".length);

      const subsub = applySpec(sub, buildSetParagraphStyleSpec(sub, "subsubsection"));
      expect(subsub.doc.toString()).toBe("\\subsubsection{Intro}");

      const normal = applySpec(subsub, buildSetParagraphStyleSpec(subsub, "normal"));
      expect(normal.doc.toString()).toBe("Intro");
      expect(normal.selection.main.head).toBe(3);
    });

    test("handles empty line and optional heading arguments", () => {
      const empty = makeState("", 0);
      const sec = applySpec(empty, buildSetParagraphStyleSpec(empty, "section"));
      expect(sec.doc.toString()).toBe("\\section{}");
      expect(sec.selection.main.head).toBe("\\section{".length);

      const opt = makeState("\\section[Short]{Long Title}", 18);
      const normal = applySpec(opt, buildSetParagraphStyleSpec(opt, "normal"));
      expect(normal.doc.toString()).toBe("Long Title");
      expect(normal.selection.main.head).toBe(2);
    });

    test("returns null when already at requested style", () => {
      const s = makeState("\\section{Title}", 10);
      expect(buildSetParagraphStyleSpec(s, "section")).toBeNull();
      const plain = makeState("Plain", 2);
      expect(buildSetParagraphStyleSpec(plain, "normal")).toBeNull();
    });
  });

  describe("getListKind and toggleList", () => {
    test("detects list kind or null", () => {
      expect(getListKind(makeState("plain", 2))).toBeNull();
      const doc =
        "\\begin{itemize}\n  \\item A\n  \\begin{enumerate}\n    \\item B\n  \\end{enumerate}\n\\end{itemize}";
      expect(getListKind(makeState(doc, doc.indexOf("A")))).toBe("itemize");
      expect(getListKind(makeState(doc, doc.indexOf("B")))).toBe("enumerate");
    });

    test("wraps plain lines into itemize/enumerate", () => {
      const single = makeState("First item", 5);
      const itemized = applySpec(single, buildToggleListSpec(single, "itemize"));
      expect(itemized.doc.toString()).toBe("\\begin{itemize}\n  \\item First item\n\\end{itemize}");
      expect(itemized.selection.main.head).toBe("\\begin{itemize}\n  \\item First".length);

      const multi = makeState("Alpha\nBeta", 0, 10);
      const enumerated = applySpec(multi, buildToggleListSpec(multi, "enumerate"));
      expect(enumerated.doc.toString()).toBe(
        "\\begin{enumerate}\n  \\item Alpha\n  \\item Beta\n\\end{enumerate}",
      );

      const empty = makeState("", 0);
      const emptyList = applySpec(empty, buildToggleListSpec(empty, "itemize"));
      expect(emptyList.doc.toString()).toBe("\\begin{itemize}\n  \\item \n\\end{itemize}");
      expect(emptyList.selection.main.head).toBe("\\begin{itemize}\n  \\item ".length);
    });

    test("unwraps same list kind and switches other list kind", () => {
      const doc = "\\begin{itemize}\n  \\item One\n  \\item Two\n\\end{itemize}";
      const s = makeState(doc, doc.indexOf("Two") + 1);

      const switched = applySpec(s, buildToggleListSpec(s, "enumerate"));
      expect(switched.doc.toString()).toBe(
        "\\begin{enumerate}\n  \\item One\n  \\item Two\n\\end{enumerate}",
      );
      expect(
        switched.sliceDoc(switched.selection.main.head - 1, switched.selection.main.head + 2),
      ).toBe("Two");

      const unwrapped = applySpec(s, buildToggleListSpec(s, "itemize"));
      expect(unwrapped.doc.toString()).toBe("One\nTwo");
      expect(
        unwrapped.sliceDoc(unwrapped.selection.main.head - 1, unwrapped.selection.main.head + 2),
      ).toBe("Two");
    });
  });

  describe("insert helpers", () => {
    test("insertTable creates table+tabular with empty cells and places caret in first cell", () => {
      const s = makeState("", 0);
      const next = applySpec(s, buildInsertTableSpec(s, 2, 3));
      const doc = next.doc.toString();
      expect(doc).toContain("\\begin{table}[htbp]");
      expect(doc).toContain("\\begin{tabular}{|c|c|c|}");
      expect(doc).toContain("     &  &  \\\\");
      expect(doc).toContain("\\end{table}");
      const pos = next.selection.main.head;
      expect(doc.slice(pos, pos + 7)).toBe(" &  &  ");
    });

    test("insertFigure inserts figure env with 0.8\\textwidth and caret in caption", () => {
      const s = makeState("", 0);
      const next = applySpec(s, buildInsertFigureSpec(s, "figs/plot.png"));
      const doc = next.doc.toString();
      expect(doc).toBe(
        [
          "\\begin{figure}[htbp]",
          "  \\centering",
          "  \\includegraphics[width=0.8\\textwidth]{figs/plot.png}",
          "  \\caption{}",
          "\\end{figure}",
        ].join("\n"),
      );
      const pos = next.selection.main.head;
      expect(doc.slice(pos - 9, pos + 1)).toBe("\\caption{}");
    });

    test("insertCitation inserts new \\cite or appends ,key inside/after existing \\cite", () => {
      const s1 = makeState("See ", 4);
      const c1 = applySpec(s1, buildInsertCitationSpec(s1, "knuth84"));
      expect(c1.doc.toString()).toBe("See \\cite{knuth84}");
      expect(c1.selection.main.head).toBe(c1.doc.length);

      // Right after existing \cite{knuth84}
      const c2 = applySpec(c1, buildInsertCitationSpec(c1, "lamport94"));
      expect(c2.doc.toString()).toBe("See \\cite{knuth84,lamport94}");
      expect(c2.selection.main.head).toBe(c2.doc.length);

      // Inside existing \cite{...}
      const inside = makeState("\\cite{a}", "\\cite{a".length);
      const c3 = applySpec(inside, buildInsertCitationSpec(inside, "b"));
      expect(c3.doc.toString()).toBe("\\cite{a,b}");

      // Empty \cite{}
      const emptyCite = makeState("\\cite{}", "\\cite{".length);
      const c4 = applySpec(emptyCite, buildInsertCitationSpec(emptyCite, "first"));
      expect(c4.doc.toString()).toBe("\\cite{first}");
    });

    test("insertReference inserts \\ref{label}", () => {
      const s = makeState("Figure ", 7);
      const next = applySpec(s, buildInsertReferenceSpec(s, "fig:1"));
      expect(next.doc.toString()).toBe("Figure \\ref{fig:1}");
      expect(next.selection.main.head).toBe(next.doc.length);

      const emptyRef = applySpec(s, buildInsertReferenceSpec(s, ""));
      expect(emptyRef.doc.toString()).toBe("Figure \\ref{}");
      expect(emptyRef.selection.main.head).toBe("Figure \\ref{".length);
    });

    test("insertEquation inserts inline $ $ or display equation with caret inside", () => {
      const sInline = makeState("Value ", 6);
      const inline = applySpec(sInline, buildInsertEquationSpec(sInline, false));
      expect(inline.doc.toString()).toBe("Value $ $");
      expect(inline.selection.main.head).toBe(8);

      const sDisplay = makeState("", 0);
      const display = applySpec(sDisplay, buildInsertEquationSpec(sDisplay, true));
      expect(display.doc.toString()).toBe("\\begin{equation}\n  \n\\end{equation}");
      expect(display.selection.main.head).toBe("\\begin{equation}\n  ".length);

      const sWrapped = makeState("E=mc^2", 0, 6);
      const wrapped = applySpec(sWrapped, buildInsertEquationSpec(sWrapped, true));
      expect(wrapped.doc.toString()).toBe("\\begin{equation}\n  E=mc^2\n\\end{equation}");
    });
  });
});
