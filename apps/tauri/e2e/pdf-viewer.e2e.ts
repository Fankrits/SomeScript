import { expect, openEditor, test, typeInEditor } from "./fixtures";

function twoPagePdf(): Buffer {
  const page1Stream = "BT /F1 24 Tf 72 700 Td (Page One Content) Tj ET";
  const page2Stream = "BT /F1 24 Tf 72 700 Td (Page Two Sync Target) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${page1Stream.length} >>\nstream\n${page1Stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 7 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${page2Stream.length} >>\nstream\n${page2Stream}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

async function compileAndWaitReady(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Compile", exact: true }).click();
  await expect(page.getByRole("button", { name: /Download PDF/ })).toBeVisible();
  const renderedImg = page.locator('[data-page-index="0"] img').first();
  await expect(renderedImg).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(async () =>
      renderedImg.evaluate((el) => {
        const img = el as HTMLImageElement;
        return img.complete && img.naturalWidth > 0;
      }),
    )
    .toBe(true);
}

test.describe("pdf viewer (embedpdf v3)", () => {
  test("renders compiled PDF locally with non-blank pixels and zero external requests", async ({
    page,
    project,
  }) => {
    const externalRequests: string[] = [];
    const pageErrors: string[] = [];

    page.on("request", (req) => {
      const url = req.url();
      if (
        !url.startsWith("http://127.0.0.1") &&
        !url.startsWith("http://localhost") &&
        !url.startsWith("blob:") &&
        !url.startsWith("data:")
      ) {
        externalRequests.push(url);
      }
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await openEditor(page, project);
    await compileAndWaitReady(page);

    // Sample rendered pixels from the <img> output onto an offscreen canvas to prove
    // actual glyph rasterization (both light paper background and dark ink pixels).
    const pixelStats = await page
      .locator('[data-page-index="0"] img')
      .first()
      .evaluate((el) => {
        const img = el as HTMLImageElement;
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) return { ok: false, darkPixels: 0, lightPixels: 0 };
        ctx.drawImage(img, 0, 0);
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let darkPixels = 0;
        let lightPixels = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          if (r > 240 && g > 240 && b > 240) lightPixels++;
          else if (r < 120 && g < 120 && b < 120) darkPixels++;
        }
        return {
          ok: true,
          width: canvas.width,
          height: canvas.height,
          darkPixels,
          lightPixels,
        };
      });

    expect(pixelStats.ok).toBe(true);
    expect(pixelStats.lightPixels).toBeGreaterThan(1000);
    expect(pixelStats.darkPixels).toBeGreaterThan(20);
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
    await expect(page.getByText("1 / 1")).toBeVisible();
  });

  test("zoom controls change rendered page scale and survive recompiles", async ({
    page,
    project,
  }) => {
    await openEditor(page, project);
    await compileAndWaitReady(page);

    const pageEl = page.locator('[data-page-index="0"]');
    const fitWidthBtn = page.getByTitle("Fit to Width");

    const parseZoomPct = (txt: string | null) => Number((txt ?? "").replace("%", "").trim());

    const initialPct = parseZoomPct(await fitWidthBtn.textContent());
    const initialWidth = (await pageEl.boundingBox())!.width;
    expect(initialPct).toBeGreaterThan(20);
    expect(initialWidth).toBeGreaterThan(100);

    await page.getByTitle("Zoom In").click();
    await expect
      .poll(async () => parseZoomPct(await fitWidthBtn.textContent()))
      .toBeGreaterThan(initialPct);
    const zoomedInPct = parseZoomPct(await fitWidthBtn.textContent());
    const zoomedInWidth = (await pageEl.boundingBox())!.width;
    expect(zoomedInWidth).toBeGreaterThan(initialWidth);

    await page.getByTitle("Zoom Out").click();
    await expect
      .poll(async () => parseZoomPct(await fitWidthBtn.textContent()))
      .toBeLessThan(zoomedInPct);

    // Jump to Actual size (100%) via context menu, then re-compile and ensure zoom is preserved.
    await pageEl.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Actual size" }).click();
    await expect(fitWidthBtn).toHaveText("100%");
    const actualWidth = (await pageEl.boundingBox())!.width;
    expect(actualWidth).toBeGreaterThan(initialWidth);

    await typeInEditor(page, "\n% trigger recompile");
    const compileDone = page.waitForResponse(
      (r) => r.url().includes("/api/compile") && r.status() === 200,
    );
    await page.getByRole("button", { name: "Compile", exact: true }).click();
    await compileDone;
    await expect(page.locator('[data-page-index="0"] img').first()).toBeVisible();
    await expect(fitWidthBtn).toHaveText("100%");

    // Clicking the readout returns to Fit to Width.
    await fitWidthBtn.click();
    await expect.poll(async () => parseZoomPct(await fitWidthBtn.textContent())).not.toBe(100);
  });

  test("search highlights matches, reports count, and steps next/previous", async ({
    page,
    project,
  }) => {
    await openEditor(page, project);
    await compileAndWaitReady(page);

    await page.getByTitle("Search document").click();
    const searchInput = page.getByPlaceholder("Find in document...");
    await expect(searchInput).toBeFocused();

    // "Compiled by the test engine" contains 4 occurrences of "e" (Compiled, the, test, enginex2? -> Compil[e]d, th[e], t[e]st, [e]ngin[e] = 5).
    await searchInput.fill("engine");
    await expect(page.getByText("1/1")).toBeVisible({ timeout: 10_000 });

    await searchInput.fill("e");
    await expect(page.getByText(/^1\/\d+$/)).toBeVisible({ timeout: 10_000 });
    const countText = (await page.getByText(/^1\/\d+$/).textContent())!;
    const total = Number(countText.split("/")[1]);
    expect(total).toBeGreaterThanOrEqual(4);

    await searchInput.press("Enter");
    await expect(page.getByText(`2/${total}`)).toBeVisible();

    await searchInput.press("Shift+Enter");
    await expect(page.getByText(`1/${total}`)).toBeVisible();

    await page.getByTitle("Close search").click();
    await expect(searchInput).toHaveCount(0);
  });

  test("selection, right-click preservation, clipboard copy, tool switch, and inverse synctex work", async ({
    browserName,
    context,
    page,
    project,
  }) => {
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    } else {
      // WebKit throws on `grantPermissions(["clipboard-write"])`; intercept writeText to verify copy payload.
      await page.addInitScript(() => {
        let lastCopied = "";
        (window as unknown as { __lastClipboardText?: () => string }).__lastClipboardText = () =>
          lastCopied;
        const original = navigator.clipboard?.writeText?.bind(navigator.clipboard);
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (text: string) => {
              lastCopied = text;
              if (original) {
                await original(text).catch(() => {});
              }
            },
            readText: async () => lastCopied,
          },
        });
      });
    }
    await openEditor(page, project);
    await compileAndWaitReady(page);

    const pageEl = page.locator('[data-page-index="0"]');

    // Toggle hand pan tool and back to pointer select tool.
    const panBtn = page.getByTitle("Pan Hand Tool");
    const pointerBtn = page.getByTitle("Text Select Pointer");
    await panBtn.click();
    await expect(panBtn).toHaveClass(/bg-muted/);
    await pointerBtn.click();
    await expect(pointerBtn).toHaveClass(/bg-muted/);

    // Drag across the Helvetica text line in PDF coordinates (mediaBox 595x842, text baseline at y=142pt).
    await expect(async () => {
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0, { timeout: 1_000 });
      const box = (await pageEl.boundingBox())!;
      const scale = box.width / 595;
      const y = box.y + 132 * scale;
      await page.mouse.move(box.x + 70 * scale, y);
      await page.mouse.down();
      await page.mouse.move(box.x + 430 * scale, y, { steps: 10 });
      await page.mouse.up();
      await page.mouse.click(box.x + 220 * scale, y, { button: "right" });
      await expect(page.getByRole("menuitem", { name: /Copy/ })).toBeEnabled({
        timeout: 1_000,
      });
    }).toPass({ timeout: 15_000 });

    await expect(page.getByRole("menuitem", { name: "Deselect" })).toBeEnabled();
    await page.getByRole("menuitem", { name: /Copy/ }).click();

    await expect
      .poll(async () =>
        page.evaluate(() => {
          const spy = (window as unknown as { __lastClipboardText?: () => string })
            .__lastClipboardText;
          return spy ? spy() : navigator.clipboard.readText();
        }),
      )
      .toContain("Compiled by the test engine");

    // Verify double-click dispatches an inverse SyncTeX query with PDF point coordinates.
    let synctexBody: Record<string, unknown> | null = null;
    await page.route("**/api/synctex**", async (route) => {
      synctexBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ input: "main.tex", line: 1 }),
      });
    });

    const box = (await pageEl.boundingBox())!;
    const scale = box.width / 595;
    await page.mouse.dblclick(box.x + 150 * scale, box.y + 132 * scale);
    await expect.poll(() => synctexBody).not.toBeNull();
    expect(synctexBody).toMatchObject({
      type: "edit",
      page: 1,
    });
    expect(Number(synctexBody!["x"])).toBeGreaterThan(100);
    expect(Number(synctexBody!["x"])).toBeLessThan(200);
    expect(Number(synctexBody!["y"])).toBeGreaterThan(100);
    expect(Number(synctexBody!["y"])).toBeLessThan(170);
  });

  test("continuous multi-page scroll, page navigation, Show in editor, and forward SyncTeX work", async ({
    page,
    project,
  }) => {
    const multiPdf = twoPagePdf();
    await page.route("**/api/files**", async (route) => {
      if (route.request().method() === "GET" && route.request().url().includes(".pdf")) {
        await route.fulfill({
          status: 200,
          contentType: "application/pdf",
          body: multiPdf,
        });
        return;
      }
      await route.continue();
    });

    let lastSynctexQuery: Record<string, unknown> | null = null;
    await page.route("**/api/synctex**", async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      lastSynctexQuery = body;
      if (body.type === "view") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            records: [{ page: 2, x: 72, y: 142, h: 72, v: 142, W: 180, H: 14 }],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ input: "main.tex", line: 3 }),
      });
    });

    await openEditor(page, project);
    await compileAndWaitReady(page);

    await expect(page.getByText("1 / 2")).toBeVisible();
    await page.getByTitle("Next Page").click();
    await expect(page.getByText("2 / 2")).toBeVisible();
    await page.getByTitle("Previous Page").click();
    await expect(page.getByText("1 / 2")).toBeVisible();

    // Forward SyncTeX: double-clicking inside CodeMirror jumps to page 2 and shows .synctex-flash.
    const cmContent = page.locator(".cm-content");
    await cmContent.click();
    await cmContent.dblclick();
    await expect.poll(() => lastSynctexQuery?.type).toBe("view");
    await expect(page.getByText("2 / 2")).toBeVisible();
    await expect(page.locator('[data-page-index="1"] .synctex-flash')).toBeVisible();

    // Context menu -> Show in editor fires inverse SyncTeX on the clicked page.
    await page.locator('[data-page-index="1"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "Show in editor" }).click();
    await expect.poll(() => lastSynctexQuery?.type).toBe("edit");
    expect(lastSynctexQuery).toMatchObject({ type: "edit", page: 2 });
  });
});
