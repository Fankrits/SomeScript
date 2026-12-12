import { describe, expect, test } from "bun:test";
import { EditorSelection, EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { history, undo, undoDepth } from "@codemirror/commands";
import { latex } from "codemirror-lang-latex";
import { vim } from "@replit/codemirror-vim";
import { buildToggleFormatSpec, buildToggleListSpec } from "./commands";
import {
  buildHeadingBackspaceSpec,
  buildListEnterSpec,
  buildListIndentSpec,
  buildListOutdentSpec,
  escapeTypedChar,
  visualLatexEditing,
} from "./keymap";

function makeState(
  doc: string,
  anchor: number,
  head = anchor,
  extraExtensions = [visualLatexEditing(), history()],
) {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.range(anchor, head),
    extensions: [latex(), ...extraExtensions],
  });
  ensureSyntaxTree(state, doc.length, 2000);
  return state;
}

describe("visual-latex keymap & editing behaviour", () => {
  describe("list Enter", () => {
    test("inserts a new \\item at the same indent inside a non-empty item", () => {
      const doc = "\\begin{itemize}\n  \\item Alpha\n\\end{itemize}";
      const s = makeState(doc, doc.indexOf("Alpha") + "Alpha".length);
      const spec = buildListEnterSpec(s);
      expect(spec).not.toBeNull();
      const next = s.update(spec!).state;
      expect(next.doc.toString()).toBe(
        "\\begin{itemize}\n  \\item Alpha\n  \\item \n\\end{itemize}",
      );
      expect(next.selection.main.head).toBe("\\begin{itemize}\n  \\item Alpha\n  \\item ".length);
    });

    test("splits text onto new \\item line when cursor is mid-item", () => {
      const doc = "\\begin{enumerate}\n    \\item HelloWorld\n\\end{enumerate}";
      const s = makeState(doc, doc.indexOf("World"));
      const next = s.update(buildListEnterSpec(s)!).state;
      expect(next.doc.toString()).toBe(
        "\\begin{enumerate}\n    \\item Hello\n    \\item World\n\\end{enumerate}",
      );
    });

    test("empty item in non-empty list removes item and moves cursor to plain line after \\end", () => {
      const doc = "\\begin{itemize}\n  \\item Alpha\n  \\item \n\\end{itemize}";
      const s = makeState(doc, doc.indexOf("  \\item \n") + "  \\item ".length);
      const next = s.update(buildListEnterSpec(s)!).state;
      expect(next.doc.toString()).toBe("\\begin{itemize}\n  \\item Alpha\n\\end{itemize}\n");
      expect(next.selection.main.head).toBe(next.doc.length);
    });

    test("empty sole item removes the entire list environment", () => {
      const doc = "\\begin{itemize}\n  \\item \n\\end{itemize}";
      const s = makeState(doc, doc.indexOf("  \\item ") + "  \\item ".length);
      const next = s.update(buildListEnterSpec(s)!).state;
      expect(next.doc.toString()).toBe("");
      expect(next.selection.main.head).toBe(0);
    });

    test("returns null outside lists", () => {
      const s = makeState("Plain line", 5);
      expect(buildListEnterSpec(s)).toBeNull();
    });
  });

  describe("list Tab / Shift-Tab", () => {
    test("returns null outside lists so default Tab applies", () => {
      const s = makeState("Plain line", 5);
      expect(buildListIndentSpec(s)).toBeNull();
      expect(buildListOutdentSpec(s)).toBeNull();
    });

    test("Tab nests an item into a sub-list of the same kind", () => {
      const doc = "\\begin{itemize}\n  \\item One\n  \\item Two\n\\end{itemize}";
      const s = makeState(doc, doc.indexOf("Two") + 3);
      const next = s.update(buildListIndentSpec(s)!).state;
      expect(next.doc.toString()).toBe(
        [
          "\\begin{itemize}",
          "  \\item One",
          "  \\begin{itemize}",
          "    \\item Two",
          "  \\end{itemize}",
          "\\end{itemize}",
        ].join("\n"),
      );
      expect(next.sliceDoc(next.selection.main.head - 3, next.selection.main.head)).toBe("Two");
    });

    test("Tab merges into immediately preceding sibling sub-list of the same kind", () => {
      const doc = [
        "\\begin{enumerate}",
        "  \\item One",
        "  \\begin{enumerate}",
        "    \\item Sub1",
        "  \\end{enumerate}",
        "  \\item Two",
        "\\end{enumerate}",
      ].join("\n");
      const s = makeState(doc, doc.indexOf("Two") + 3);
      const next = s.update(buildListIndentSpec(s)!).state;
      expect(next.doc.toString()).toBe(
        [
          "\\begin{enumerate}",
          "  \\item One",
          "  \\begin{enumerate}",
          "    \\item Sub1",
          "    \\item Two",
          "  \\end{enumerate}",
          "\\end{enumerate}",
        ].join("\n"),
      );
      expect(next.sliceDoc(next.selection.main.head - 3, next.selection.main.head)).toBe("Two");
    });

    test("Shift-Tab unnests sole item and removes nested \\begin/\\end", () => {
      const doc = [
        "\\begin{itemize}",
        "  \\item One",
        "  \\begin{itemize}",
        "    \\item Two",
        "  \\end{itemize}",
        "\\end{itemize}",
      ].join("\n");
      const s = makeState(doc, doc.indexOf("Two") + 3);
      const next = s.update(buildListOutdentSpec(s)!).state;
      expect(next.doc.toString()).toBe(
        ["\\begin{itemize}", "  \\item One", "  \\item Two", "\\end{itemize}"].join("\n"),
      );
      expect(next.sliceDoc(next.selection.main.head - 3, next.selection.main.head)).toBe("Two");
    });

    test("Shift-Tab unnests first, middle, and last item from multi-item sub-list", () => {
      const doc = [
        "\\begin{itemize}",
        "  \\item One",
        "  \\begin{itemize}",
        "    \\item A",
        "    \\item B",
        "    \\item C",
        "  \\end{itemize}",
        "\\end{itemize}",
      ].join("\n");

      const first = makeState(doc, doc.indexOf("A") + 1);
      expect(first.update(buildListOutdentSpec(first)!).state.doc.toString()).toBe(
        [
          "\\begin{itemize}",
          "  \\item One",
          "  \\item A",
          "  \\begin{itemize}",
          "    \\item B",
          "    \\item C",
          "  \\end{itemize}",
          "\\end{itemize}",
        ].join("\n"),
      );

      const middle = makeState(doc, doc.indexOf("B") + 1);
      expect(middle.update(buildListOutdentSpec(middle)!).state.doc.toString()).toBe(
        [
          "\\begin{itemize}",
          "  \\item One",
          "  \\begin{itemize}",
          "    \\item A",
          "  \\end{itemize}",
          "  \\item B",
          "  \\begin{itemize}",
          "    \\item C",
          "  \\end{itemize}",
          "\\end{itemize}",
        ].join("\n"),
      );

      const last = makeState(doc, doc.indexOf("C") + 1);
      expect(last.update(buildListOutdentSpec(last)!).state.doc.toString()).toBe(
        [
          "\\begin{itemize}",
          "  \\item One",
          "  \\begin{itemize}",
          "    \\item A",
          "    \\item B",
          "  \\end{itemize}",
          "  \\item C",
          "\\end{itemize}",
        ].join("\n"),
      );
    });

    test("Shift-Tab on top-level item returns null", () => {
      const doc = "\\begin{itemize}\n  \\item One\n\\end{itemize}";
      const s = makeState(doc, doc.indexOf("One"));
      expect(buildListOutdentSpec(s)).toBeNull();
    });
  });

  describe("heading Backspace", () => {
    test("converts heading to normal paragraph when caret is at start of visible text", () => {
      const doc = "\\section[Short]{Heading}";
      const s = makeState(doc, doc.indexOf("Heading"));
      const next = s.update(buildHeadingBackspaceSpec(s)!).state;
      expect(next.doc.toString()).toBe("Heading");
      expect(next.selection.main.head).toBe(0);
    });

    test("returns null when caret is inside heading text after the first character", () => {
      const doc = "\\subsection{Heading}";
      const s = makeState(doc, doc.indexOf("eading"));
      expect(buildHeadingBackspaceSpec(s)).toBeNull();
    });
  });

  describe("safe typing escaping (inputHandler helper)", () => {
    test("escapes %, &, #, _ in plain prose and inside formatting", () => {
      for (const [ch, expected] of [
        ["%", "\\%"],
        ["&", "\\&"],
        ["#", "\\#"],
        ["_", "\\_"],
      ] as const) {
        const s = makeState("Hello world", 5);
        const spec = escapeTypedChar(s, 5, 5, ch);
        expect(spec).not.toBeNull();
        const next = s.update(spec!).state;
        expect(next.doc.toString()).toBe(`Hello${expected} world`);

        const bold = makeState("\\textbf{bold}", "\\textbf{bo".length);
        const boldSpec = escapeTypedChar(bold, "\\textbf{bo".length, "\\textbf{bo".length, ch);
        expect(boldSpec).not.toBeNull();
        expect(bold.update(boldSpec!).state.doc.toString()).toBe(`\\textbf{bo${expected}ld}`);
      }
    });

    test("does not touch $, \\, {, }, ^, ~ or multi-char paste or already-escaped chars", () => {
      const s = makeState("Hello ", 6);
      for (const ch of ["$", "\\", "{", "}", "^", "~", "a"]) {
        expect(escapeTypedChar(s, 6, 6, ch)).toBeNull();
      }
      expect(escapeTypedChar(s, 6, 6, "50% & 100%")).toBeNull();

      const afterSlash = makeState("\\", 1);
      expect(escapeTypedChar(afterSlash, 1, 1, "%")).toBeNull();
      expect(escapeTypedChar(afterSlash, 1, 1, "_")).toBeNull();
    });

    test("does not escape inside math environments", () => {
      const inline = makeState("$x  y$", 3);
      expect(escapeTypedChar(inline, 3, 3, "_")).toBeNull();
      expect(escapeTypedChar(inline, 3, 3, "&")).toBeNull();

      const afterInline = makeState("$x$ ", 4);
      expect(escapeTypedChar(afterInline, 4, 4, "%")).not.toBeNull();

      const paren = makeState("\\(a  b\\)", 4);
      expect(escapeTypedChar(paren, 4, 4, "_")).toBeNull();

      const bracket = makeState("\\[a  b\\]", 4);
      expect(escapeTypedChar(bracket, 4, 4, "_")).toBeNull();

      const eq = makeState("\\begin{equation}\nx  y\n\\end{equation}", 19);
      expect(escapeTypedChar(eq, 19, 19, "_")).toBeNull();
    });

    test("does not escape inside verbatim, \\verb, lstlisting, \\lstinline", () => {
      const verb = makeState("\\verb|a b|", 7);
      expect(escapeTypedChar(verb, 7, 7, "_")).toBeNull();
      expect(escapeTypedChar(verb, 7, 7, "%")).toBeNull();

      const unclosedVerb = makeState("\\verb|ab", 8);
      expect(escapeTypedChar(unclosedVerb, 8, 8, "#")).toBeNull();

      const lstInline = makeState("\\lstinline|a b|", 12);
      expect(escapeTypedChar(lstInline, 12, 12, "&")).toBeNull();

      const verbatim = makeState("\\begin{verbatim}\na b\n\\end{verbatim}", 18);
      expect(escapeTypedChar(verbatim, 18, 18, "%")).toBeNull();

      const lst = makeState("\\begin{lstlisting}\na b\n\\end{lstlisting}", 20);
      expect(escapeTypedChar(lst, 20, 20, "_")).toBeNull();
    });

    test("does not escape inside comments, but escapes on following line", () => {
      const doc = "% comment\nnext";
      const inComment = makeState(doc, 5);
      expect(escapeTypedChar(inComment, 5, 5, "%")).toBeNull();
      expect(escapeTypedChar(inComment, 5, 5, "_")).toBeNull();

      const onNextLine = makeState(doc, 10);
      expect(escapeTypedChar(onNextLine, 10, 10, "%")).not.toBeNull();
    });

    test("does not escape inside command names or raw-key arguments", () => {
      const cmd = makeState("\\mycmd", 6);
      expect(escapeTypedChar(cmd, 6, 6, "_")).toBeNull();

      const rawDocs = [
        ["\\label{sec:a}", "\\label{sec:".length],
        ["\\ref{fig:a}", "\\ref{fig:".length],
        ["\\cite{k1}", "\\cite{k".length],
        ["\\includegraphics{img}", "\\includegraphics{img".length],
        ["\\url{https://a}", "\\url{https://a".length],
        ["\\href{https://a}{txt}", "\\href{https://a".length],
      ] as const;

      for (const [doc, pos] of rawDocs) {
        const s = makeState(doc, pos);
        expect(escapeTypedChar(s, pos, pos, "_")).toBeNull();
        expect(escapeTypedChar(s, pos, pos, "%")).toBeNull();
        expect(escapeTypedChar(s, pos, pos, "&")).toBeNull();
      }

      // Second arg of \href IS prose and SHOULD escape
      const hrefText = "\\href{https://a}{tx}";
      const pos2 = hrefText.indexOf("tx") + 1;
      const sHref2 = makeState(hrefText, pos2);
      expect(escapeTypedChar(sHref2, pos2, pos2, "&")).not.toBeNull();
    });

    test("inside tabular does not escape &, but still escapes %, #, _", () => {
      const doc = "\\begin{tabular}{cc}\na  b \\\\\n\\end{tabular}";
      const pos = doc.indexOf("a  b") + 2;
      const s = makeState(doc, pos);
      expect(escapeTypedChar(s, pos, pos, "&")).toBeNull();
      expect(escapeTypedChar(s, pos, pos, "%")).not.toBeNull();
      expect(escapeTypedChar(s, pos, pos, "#")).not.toBeNull();
      expect(escapeTypedChar(s, pos, pos, "_")).not.toBeNull();
    });
  });

  describe("deletion protection (transactionFilter)", () => {
    test("blocks deleting only closing brace or opening command syntax", () => {
      const doc = "\\textbf{hello}";
      const s = makeState(doc, doc.length);

      // Delete `}` alone
      const trClose = s.update({
        changes: { from: 13, to: 14, insert: "" },
        userEvent: "delete.backward",
      });
      expect(trClose.state.doc.toString()).toBe(doc);

      // Delete `\textbf{` alone
      const trOpen = s.update({
        changes: { from: 0, to: 8, insert: "" },
        userEvent: "delete.forward",
      });
      expect(trOpen.state.doc.toString()).toBe(doc);
    });

    test("shrinks partial syntax deletion to visible text only when argument stays non-empty", () => {
      const doc = "\\textbf{hello}";
      const s = makeState(doc, 10, 14);
      const tr = s.update({
        changes: { from: 10, to: 14, insert: "" },
        userEvent: "delete.selection",
      });
      expect(tr.state.doc.toString()).toBe("\\textbf{he}");

      const doc2 = "foo \\textbf{hello}";
      const s2 = makeState(doc2, 0, 15); // "foo \textbf{hel"
      const tr2 = s2.update({
        changes: { from: 0, to: 15, insert: "" },
        userEvent: "delete.selection",
      });
      expect(tr2.state.doc.toString()).toBe("\\textbf{lo}");
    });

    test("deletes whole command when partial syntax cut would empty the argument", () => {
      const doc = "a \\textbf{hello} b";
      const s = makeState(doc, 10, 16); // "hello}"
      const tr = s.update({
        changes: { from: 10, to: 16, insert: "" },
        userEvent: "delete.selection",
      });
      expect(tr.state.doc.toString()).toBe("a  b");

      const emptyBold = makeState("\\textbf{}", 8);
      const trEmpty = emptyBold.update({
        changes: { from: 7, to: 8, insert: "" },
        userEvent: "delete.backward",
      });
      expect(trEmpty.state.doc.toString()).toBe("");
    });

    test("selection spanning whole command deletes it whole", () => {
      const doc = "a \\textbf{hello} b";
      const s = makeState(doc, 2, 16);
      const tr = s.update({
        changes: { from: 2, to: 16, insert: "" },
        userEvent: "delete.selection",
      });
      expect(tr.state.doc.toString()).toBe("a  b");
    });

    test("protects headings and \\item syntax, plus typing over selection", () => {
      const h = makeState("\\section{Title}", 12, 15); // "le}"
      expect(
        h
          .update({ changes: { from: 12, to: 15, insert: "" }, userEvent: "delete.selection" })
          .state.doc.toString(),
      ).toBe("\\section{Tit}");

      const hType = makeState("\\textbf{hello}", 10, 14); // type "x" over "llo}"
      expect(
        hType
          .update({ changes: { from: 10, to: 14, insert: "x" }, userEvent: "input.type" })
          .state.doc.toString(),
      ).toBe("\\textbf{hex}");

      const listDoc = "\\begin{itemize}\n  \\item Alpha\n\\end{itemize}";
      const l = makeState(listDoc, 22, 26); // "m Al"
      expect(
        l
          .update({ changes: { from: 22, to: 26, insert: "" }, userEvent: "delete.selection" })
          .state.doc.toString(),
      ).toBe("\\begin{itemize}\n  \\item pha\n\\end{itemize}");
    });

    test("leaves math, verbatim, unknown commands, paste, and remote collab changes untouched", () => {
      const math = makeState("$x$", 2, 3);
      expect(
        math
          .update({ changes: { from: 2, to: 3, insert: "" }, userEvent: "delete.backward" })
          .state.doc.toString(),
      ).toBe("$x");

      const unknown = makeState("\\mycmd{abc}", 10, 11);
      expect(
        unknown
          .update({ changes: { from: 10, to: 11, insert: "" }, userEvent: "delete.backward" })
          .state.doc.toString(),
      ).toBe("\\mycmd{abc");

      const verb = makeState("\\begin{verbatim}a}\\end{verbatim}", 17, 18);
      expect(
        verb
          .update({ changes: { from: 17, to: 18, insert: "" }, userEvent: "delete.backward" })
          .state.doc.toString(),
      ).toBe("\\begin{verbatim}a\\end{verbatim}");

      // Remote collab change (no userEvent)
      const bold = makeState("\\textbf{hello}", 14);
      expect(bold.update({ changes: { from: 13, to: 14, insert: "" } }).state.doc.toString()).toBe(
        "\\textbf{hello",
      );

      // Paste over selection (input.paste)
      expect(
        bold
          .update({ changes: { from: 13, to: 14, insert: "" }, userEvent: "input.paste" })
          .state.doc.toString(),
      ).toBe("\\textbf{hello");
    });
  });

  describe("undo grouping & Vim compatibility", () => {
    test("one user action equals one undo step", () => {
      let state = makeState("hello world", 0, 5);
      expect(undoDepth(state)).toBe(0);

      state = state.update(buildToggleFormatSpec(state, "bold")!).state;
      expect(state.doc.toString()).toBe("\\textbf{hello} world");
      expect(undoDepth(state)).toBe(1);

      state = state.update(buildToggleListSpec(state, "itemize")!).state;
      expect(state.doc.toString()).toBe(
        "\\begin{itemize}\n  \\item \\textbf{hello} world\n\\end{itemize}",
      );
      expect(undoDepth(state)).toBe(2);

      // Filtered deletion is also 1 undo step, and blocked deletion adds 0 steps
      const beforeBlock = state;
      const blocked = beforeBlock.update({
        changes: {
          from: beforeBlock.doc.toString().indexOf("}"),
          to: beforeBlock.doc.toString().indexOf("}") + 1,
          insert: "",
        },
        userEvent: "delete.backward",
      }).state;
      expect(undoDepth(blocked)).toBe(2);

      undo({
        state,
        dispatch: (tr) => {
          state = tr.state;
        },
      });
      expect(state.doc.toString()).toBe("\\textbf{hello} world");

      undo({
        state,
        dispatch: (tr) => {
          state = tr.state;
        },
      });
      expect(state.doc.toString()).toBe("hello world");
    });

    test("visualLatexEditing({ vim: true }) mounts cleanly with @replit/codemirror-vim", () => {
      const state = makeState("\\textbf{hi}", 8, 8, [vim(), visualLatexEditing({ vim: true })]);
      expect(state.doc.toString()).toBe("\\textbf{hi}");
    });
  });
});
