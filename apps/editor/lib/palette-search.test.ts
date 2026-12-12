import { expect, test } from "bun:test";
import { searchEntries } from "./palette-search";

const entries = [
  { label: "Figure", keywords: "figure includegraphics image" },
  { label: "Reference", keywords: "ref cross-reference" },
  { label: "Equation reference", keywords: "eqref" },
  { label: "Page reference", keywords: "pageref" },
  { label: "Bold", keywords: "textbf" },
  { label: "alpha", keywords: "α" },
];
const labels = (q: string) => searchEntries(entries, q).map((e) => e.label);

test("partial word finds references, not Figure", () => {
  const r = labels("referen");
  expect(r[0]).toBe("Reference");
  expect(r).not.toContain("Figure");
});
test("typo tolerant", () => expect(labels("refrence")[0]).toBe("Reference"));
test("matches keywords and command names", () => {
  expect(labels("textbf")).toEqual(["Bold"]);
  expect(labels("α")).toEqual(["alpha"]);
});
test("empty query keeps order", () => expect(labels("  ")).toEqual(entries.map((e) => e.label)));
