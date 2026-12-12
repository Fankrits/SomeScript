import { expect, openEditor, test } from "./fixtures";

test.describe("visual toolbar", () => {
  test("toggles Visual mode and applies Heading 1 and Bold", async ({ page, project, api }) => {
    await api.writeFile(
      project.id,
      "main.tex",
      "\\documentclass{article}\n\\begin{document}\nHello world\n\\end{document}\n",
    );
    await openEditor(page, project);

    await page.getByRole("button", { name: "Visual mode", exact: true }).click();
    await expect(page.getByRole("button", { name: "Paragraph style" })).toBeVisible();

    await page.locator(".cm-content").getByText("Hello world").click();
    await page.getByRole("button", { name: "Paragraph style" }).click();
    await page.getByRole("menuitemradio", { name: "Heading 1" }).click();

    await expect.poll(() => api.files(project.id, "main.tex")).toContain("\\section{Hello world}");

    await page.getByRole("button", { name: "Bold", exact: true }).click();
    await page.keyboard.type("bold text");

    await expect.poll(() => api.files(project.id, "main.tex")).toContain("\\textbf{bold text}");
  });
});
