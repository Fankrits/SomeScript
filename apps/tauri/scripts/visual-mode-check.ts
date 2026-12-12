// Browser check for the editor's Visual mode engine (apps/editor/lib/visual-latex).
//
// Unit tests build decorations without a DOM, so they can't see layout bugs: CodeMirror moves the
// cursor up/down by on-screen geometry, and a widget it measured wrong (a CSS margin, KaTeX fonts
// loading late) makes ArrowUp/ArrowDown skip whole paragraphs. This mounts the real engine on a
// sample paper in Chromium and drives it with real key presses.
//
//   bun scripts/visual-mode-check.ts      (from apps/tauri; needs `bun run e2e:install` once)
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Page } from "@playwright/test";

const editor = resolve(dirname(fileURLToPath(import.meta.url)), "../../editor");

// Line numbers below refer to this document. Lines not listed in VISIBLE are hidden markup
// (\begin{abstract}, list and center delimiters) or block objects (title, equation, figure).
const DOC = String.raw`\documentclass{article}
\usepackage{amsmath}
\usepackage{graphicx}
\title{A Study of Visual Editing}
\author{Jane Doe}
\begin{document}
\maketitle
\begin{abstract}
We show that \textbf{visual editing} helps.
\end{abstract}
\section{Introduction}
Prior work \cite{knuth84} uses \emph{markup}. See Section~\ref{sec:method}.
% TODO: expand this
The energy is $E = mc^2$ and the integral is \(\int_0^1 x\,dx\).
\begin{itemize}
  \item First point with \textbf{bold}
  \item Second point
\end{itemize}
\section{Method}\label{sec:method}
\begin{equation}
  f(x) = \sum_{i=1}^{n} \frac{x_i}{i}
\end{equation}
\begin{figure}[htbp]
  \centering
  \includegraphics[width=0.5\textwidth]{plot}
  \caption{Results of the experiment.}
\end{figure}
\begin{table}[htbp]
  \begin{tabular}{|c|c|}
    A & B \\
  \end{tabular}
\end{table}
% --- Final section ---
\begin{center}
made with love by \textbf{someone}
\end{center}
\end{document}`;

const VISIBLE_FROM_ABSTRACT = [9, 11, 12, 13, 14, 16, 17, 19, 26, 28, 29, 30, 31, 32, 33, 35];

const ENTRY = `
import { EditorView, keymap } from "@codemirror/view";
import { EditorState, EditorSelection } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { latex } from "codemirror-lang-latex";
import { visualLatex } from ${JSON.stringify(join(editor, "lib/visual-latex/index.ts"))};
const view = new EditorView({
  state: EditorState.create({
    doc: ${JSON.stringify(DOC)},
    extensions: [latex(), EditorView.lineWrapping, visualLatex({ resolveImage: () => null }),
      history(), keymap.of([...defaultKeymap, ...historyKeymap])],
  }),
  parent: document.getElementById("ed"),
});
Object.assign(window, { view, EditorSelection });
`;

type Check = { name: string; ok: boolean; detail?: string };
const results: Check[] = [];
const check = (name: string, ok: boolean, detail?: string) => results.push({ name, ok, detail });

const lineOf = (page: Page) =>
  page.evaluate(() => {
    const v = (window as any).view;
    return v.state.doc.lineAt(v.state.selection.main.head).number as number;
  });
const setCursor = (page: Page, line: number, col: number) =>
  page.evaluate(
    ([l, c]) => {
      const w = window as any;
      const ln = w.view.state.doc.line(l);
      w.view.dispatch({ selection: w.EditorSelection.cursor(Math.min(ln.from + c, ln.to)) });
      w.view.focus();
    },
    [line, col],
  );
const lineText = (page: Page, line: number) =>
  page.evaluate((l) => (window as any).view.state.doc.line(l).text as string, line);
const walk = async (page: Page, key: string, steps: number) => {
  const seen = [await lineOf(page)];
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press(key);
    const ln = await lineOf(page);
    if (ln !== seen[seen.length - 1]) seen.push(ln);
  }
  return seen;
};

async function main() {
  // Bundle in a temp dir whose node_modules is the editor's, so every @codemirror package
  // resolves to the single copy the engine itself imports.
  const dir = mkdtempSync(join(tmpdir(), "visual-mode-check-"));
  try {
    symlinkSync(join(editor, "node_modules"), join(dir, "node_modules"));
    writeFileSync(join(dir, "entry.ts"), ENTRY);
    const built = await Bun.build({
      entrypoints: [join(dir, "entry.ts")],
      outdir: dir,
      target: "browser",
    });
    if (!built.success) throw new AggregateError(built.logs, "bundling the harness failed");
    const katexCss = pathToFileURL(join(editor, "node_modules/katex/dist/katex.min.css")).href;
    writeFileSync(
      join(dir, "index.html"),
      `<!doctype html><meta charset=utf-8><link rel=stylesheet href="${katexCss}">
<style>body{margin:0} #ed{height:100vh} .cm-editor{height:100%}</style>
<div id=ed></div><script src="entry.js"></script>`,
    );

    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 1300 } });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(pathToFileURL(join(dir, "index.html")).href);
      await page.waitForSelector(".cm-vl-doc");
      // Let KaTeX render and its fonts load: the layout bugs this guards only show after that.
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(800);

      // Rendering
      const text = await page.locator(".cm-content").innerText();
      check(
        "preamble collapses to the Document settings chip",
        (await page.locator(".cm-vl-preamble-chip").count()) === 1,
      );
      check(
        "\\maketitle renders the title block",
        (await page.locator(".cm-vl-title-block").innerText()).includes(
          "A Study of Visual Editing",
        ),
      );
      check("math renders with KaTeX", (await page.locator(".katex").count()) >= 3);
      check(
        "center body is centred",
        (await page.locator(".cm-vl-center-line").innerText()).includes("made with love"),
      );
      for (const raw of [
        "\\begin{itemize}",
        "\\begin{center}",
        "\\begin{abstract}",
        "\\textbf{",
        "\\section{",
      ]) {
        check(`markup hidden: ${raw}`, !text.includes(raw));
      }
      check("tables stay raw LaTeX", text.includes("\\begin{tabular}"));

      // Vertical navigation must visit every visible line, in order, both ways.
      await setCursor(page, 9, 3);
      const down = await walk(page, "ArrowDown", VISIBLE_FROM_ABSTRACT.length + 2);
      check(
        "ArrowDown visits every visible line",
        VISIBLE_FROM_ABSTRACT.every((l, i) => down[i] === l),
        `visited ${down.join(",")}`,
      );
      await setCursor(page, 35, 3);
      const up = await walk(page, "ArrowUp", VISIBLE_FROM_ABSTRACT.length + 2);
      const expectUp = [...VISIBLE_FROM_ABSTRACT].reverse();
      check(
        "ArrowUp visits every visible line",
        expectUp.every((l, i) => up[i] === l),
        `visited ${up.join(",")}`,
      );

      // Editing with real key presses
      const mod = process.platform === "darwin" ? "Meta" : "Control";
      await setCursor(page, 17, 99);
      await page.keyboard.press("Enter");
      check(
        "Enter in a bullet starts a new \\item",
        (await lineText(page, 18)).trim() === "\\item",
      );
      await page.keyboard.press("Enter");
      check(
        "Enter on an empty bullet leaves the list",
        (await lineText(page, 18)).trim() === "\\end{itemize}",
      );
      await page.keyboard.press("Backspace");

      await setCursor(page, 13, 99);
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Done 50% & #1");
      check(
        "typing % & # escapes them",
        (await lineText(page, 14)).trim() === "Done 50\\% \\& \\#1",
        await lineText(page, 14),
      );

      await page.evaluate(() => {
        const w = window as any;
        const doc = w.view.state.doc.toString();
        const at = doc.indexOf("helps");
        w.view.dispatch({ selection: w.EditorSelection.range(at, at + 5) });
        w.view.focus();
      });
      await page.keyboard.press(`${mod}+b`);
      check(
        "Mod+B wraps the selection in \\textbf",
        (await lineText(page, 9)).includes("\\textbf{helps}"),
      );
      await page.keyboard.press(`${mod}+b`);
      check(
        "Mod+B again unwraps it",
        (await lineText(page, 9)).endsWith("} helps."),
        await lineText(page, 9),
      );

      check("no page errors", errors.length === 0, errors.join(" | "));
    } finally {
      await browser.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  for (const r of results)
    console.log(`${r.ok ? "✓" : "✗"} ${r.name}${!r.ok && r.detail ? `  (${r.detail})` : ""}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

await main();
