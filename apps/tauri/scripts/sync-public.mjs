// Copies static assets the editor UI expects at the site root out of apps/editor.
// EmbedPDF v3 bundles embedpdf.wasm and its workers automatically via Vite/Next,
// so the legacy v2 pdfium.wasm copy is no longer needed. Output is gitignored.
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const copies = [["../editor/app/icon.svg", "public/icon.svg"]];

// Remove stale v2 pdfium.wasm from previous syncs so dist stays clean.
rmSync(resolve(root, "public/pdfium.wasm"), { force: true });

for (const [from, to] of copies) {
  const dest = resolve(root, to);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(resolve(root, from), dest);
}
