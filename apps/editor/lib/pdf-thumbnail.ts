import { createLocalEngine } from "@embedpdf/engine";
import sharp from "sharp";

/**
 * Rasterizes page 1 of a PDF to a PNG using @embedpdf/engine's in-thread
 * runtime (PDFium native addon when available, WASM fallback otherwise) —
 * reuses the official PDFium runtime already in this repo instead of shelling
 * out to a separate rasterizer.
 */
export async function renderPdfThumbnail(pdfBuffer: Buffer, width = 600): Promise<Buffer> {
  const engine = createLocalEngine();
  try {
    const doc = await engine.open({
      kind: "bytes",
      bytes: new Uint8Array(pdfBuffer),
    });
    try {
      const { pages } = await doc.pages.list();
      const firstPage = pages[0];
      if (!firstPage) throw new Error("PDF has no pages");

      // Render at 2x target width and let sharp downsample to preserve crisp
      // glyph anti-aliasing at card thumbnail sizes.
      const raw = await doc.page(firstPage.ref).render.raw({
        viewport: { kind: "width", width: width * 2 },
      });
      const rowBytes = raw.width * 4;
      let pixels = Buffer.from(raw.data);
      if (raw.stride > rowBytes) {
        const packed = Buffer.allocUnsafe(rowBytes * raw.height);
        for (let y = 0; y < raw.height; y++) {
          pixels.copy(packed, y * rowBytes, y * raw.stride, y * raw.stride + rowBytes);
        }
        pixels = packed;
      }

      return await sharp(pixels, {
        raw: { width: raw.width, height: raw.height, channels: 4 },
      })
        .resize({ width })
        .png()
        .toBuffer();
    } finally {
      await doc.close().catch(() => {});
    }
  } finally {
    await engine.destroy().catch(() => {});
  }
}
