import { describe, expect, test } from "bun:test";
import { collectBibFiles, parseBibtexEntries } from "./bibtex";

describe("collectBibFiles", () => {
  test("filters .bib files case-insensitively and sorts", () => {
    expect(collectBibFiles(["main.tex", "refs/b.bib", "a.BIB", "fig.png", "bib.tex"])).toEqual([
      "a.BIB",
      "refs/b.bib",
    ]);
  });
});

describe("parseBibtexEntries", () => {
  test("parses standard @article, @book, and paren-delimited entries with titles", () => {
    const bib = `
% Leading comment with @fake{ignored, title={Nope}}
@article{knuth1984,
  author = {Knuth, Donald E.},
  title = {Literate {Programming}},
  journal = {Comput. J.},
  year = {1984}
}

@book(lamport1994,
  author = "Lamport, Leslie",
  TITLE = "LaTeX: A Document {Preparation} System",
  year = 1994
)
`;
    expect(parseBibtexEntries(bib, "refs.bib")).toEqual([
      {
        key: "knuth1984",
        entryType: "article",
        title: "Literate Programming",
        sourceFile: "refs.bib",
      },
      {
        key: "lamport1994",
        entryType: "book",
        title: "LaTeX: A Document Preparation System",
        sourceFile: "refs.bib",
      },
    ]);
  });

  test("skips @string, @preamble, and @comment blocks", () => {
    const bib = `
@STRING{j = "Journal of Testing"}
@PREAMBLE{"\\newcommand{\\noop}[1]{}"}
@COMMENT{This is not a citation @article{ghost, title={Ghost}}}
@inproceedings{vaswani2017attention,
  title = {Attention Is All You Need},
  booktitle = {NeurIPS},
}
`;
    expect(parseBibtexEntries(bib)).toEqual([
      {
        key: "vaswani2017attention",
        entryType: "inproceedings",
        title: "Attention Is All You Need",
      },
    ]);
  });

  test("handles nested braces, escaped quotes, # concatenation, and missing titles", () => {
    const bib = `
@misc{einstein:1905_a,
  author = {Einstein, Albert},
  note = {No title here}
}
@article{quoted2020,
  title = "The \\"Quoted\\" {Title} " # "Part 2",
  year = 2020
}
`;
    expect(parseBibtexEntries(bib)).toEqual([
      { key: "einstein:1905_a", entryType: "misc" },
      { key: "quoted2020", entryType: "article", title: 'The "Quoted" Title Part 2' },
    ]);
  });

  test("ignores malformed or unclosed entries without throwing", () => {
    const bib = `
@article{broken
@article{ , title={Empty key}}
@article{validKey, title={Recovered}}
`;
    expect(parseBibtexEntries(bib)).toEqual([
      { key: "validKey", entryType: "article", title: "Recovered" },
    ]);
  });
});
