import { expect, test } from "bun:test";
import { resolveImageUrl } from "./visual-image-resolver";

test("resolves a relative path from root and subdirectory documents", () => {
  expect(resolveImageUrl("figures/plot.png", "main.tex")).toBe(
    "/api/files?path=figures%2Fplot.png&projectId=default",
  );
  expect(resolveImageUrl("./img/diagram.jpg", "chapters/intro.tex")).toBe(
    "/api/files?path=chapters%2Fimg%2Fdiagram.jpg&projectId=default",
  );
  expect(
    resolveImageUrl("figures/plot.png", "main.tex", undefined, { projectId: "proj-123" }),
  ).toBe("/api/files?path=figures%2Fplot.png&projectId=proj-123");
});

test("resolves ../ inside the project", () => {
  expect(resolveImageUrl("../figures/plot.png", "chapters/intro.tex")).toBe(
    "/api/files?path=figures%2Fplot.png&projectId=default",
  );
  expect(
    resolveImageUrl("../../assets/./chart.svg", "chapters/sub/part.tex", ["assets/chart.svg"]),
  ).toBe("/api/files?path=assets%2Fchart.svg&projectId=default");
});

test("refuses ../ escaping the project root", () => {
  expect(resolveImageUrl("../secret.png", "main.tex")).toBeNull();
  expect(resolveImageUrl("../../secret.png", "chapters/intro.tex")).toBeNull();
  expect(resolveImageUrl("../../secret.png", "chapters/intro.tex", ["secret.png"])).toBeNull();
  expect(resolveImageUrl("/etc/passwd", "main.tex")).toBeNull();
  expect(resolveImageUrl("..\\secret.png", "chapters/intro.tex")).toBeNull();
});

test("probes missing extensions in standard graphicx order against projectFiles", () => {
  expect(
    resolveImageUrl("figures/plot", "main.tex", ["figures/plot.jpg", "figures/plot.pdf"]),
  ).toBe("/api/files?path=figures%2Fplot.jpg&projectId=default");

  expect(
    resolveImageUrl("figures/plot", "main.tex", ["figures/plot.png", "figures/plot.jpg"]),
  ).toBe("/api/files?path=figures%2Fplot.png&projectId=default");

  expect(
    resolveImageUrl("figures/v1.2/my.diagram", "main.tex", ["figures/v1.2/my.diagram.svg"]),
  ).toBe("/api/files?path=figures%2Fv1.2%2Fmy.diagram.svg&projectId=default");

  expect(resolveImageUrl("figures/missing.png", "main.tex", ["figures/missing.jpg"])).toBeNull();

  expect(resolveImageUrl("figures/missing", "main.tex", ["figures/other.png"])).toBeNull();
});

test("falls back to mainFilePath / project root when projectFiles has no currentDocPath match", () => {
  expect(resolveImageUrl("figures/plot", "chapters/intro.tex", ["figures/plot.pdf"])).toBe(
    "/api/files?path=figures%2Fplot.pdf&projectId=default",
  );

  expect(
    resolveImageUrl("figures/plot", "paper/chapters/intro.tex", ["paper/figures/plot.png"], {
      mainFilePath: "paper/main.tex",
    }),
  ).toBe("/api/files?path=paper%2Ffigures%2Fplot.png&projectId=default");
});

test("does not pass through absolute or external URLs", () => {
  expect(resolveImageUrl("https://example.com/a.png", "main.tex")).toBeNull();
  expect(resolveImageUrl("http://example.com/a.png", "main.tex")).toBeNull();
  expect(resolveImageUrl("data:image/png;base64,AAA", "main.tex")).toBeNull();
  expect(resolveImageUrl("blob:https://localhost/123", "main.tex")).toBeNull();
});
