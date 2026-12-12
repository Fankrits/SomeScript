import { describe, expect, test } from "bun:test";
import { collectLatexLabels } from "./latex-labels";

describe("collectLatexLabels", () => {
  test("collects section, figure, table, and equation labels with nearest heading or caption", () => {
    const tex = `\\section[Short]{Introduction \\textbf{Here}}
\\label{sec:intro}

% \\label{commented:out}

\\begin{figure}[htbp]
  \\centering
  \\caption[List]{System architecture}
  \\label{fig:arch}
\\end{figure}

\\subsection{Results}
\\begin{table}[htbp]
  \\label{tab:metrics}
  \\caption{Benchmark results}
\\end{table}

\\begin{equation}
  E = mc^2 \\label{eq:energy}
\\end{equation}

\\begin{verbatim}
\\label{verb:ignored}
\\end{verbatim}
`;

    expect(collectLatexLabels(tex)).toEqual([
      { key: "sec:intro", context: "Introduction \\textbf{Here}", line: 2 },
      { key: "fig:arch", context: "System architecture", line: 9 },
      { key: "tab:metrics", context: "Benchmark results", line: 14 },
      { key: "eq:energy", context: "Results", line: 19 },
    ]);
  });

  test("ignores empty labels and deduplicates repeated keys", () => {
    const tex = `
\\section{One}
\\label{}
\\label{dup}
\\section{Two}
\\label{dup}
\\label{second}
`;
    expect(collectLatexLabels(tex)).toEqual([
      { key: "dup", context: "One", line: 4 },
      { key: "second", context: "Two", line: 7 },
    ]);
  });
});
