import { EditorView, WidgetType } from "@codemirror/view";
import type katexType from "katex";

type KatexRenderResult = { ok: true; html: string } | { ok: false; error: string };
type KatexRenderer = (tex: string, displayMode: boolean) => KatexRenderResult;

let cachedRenderer: KatexRenderer | null = null;
let loadingPromise: Promise<KatexRenderer | null> | null = null;

/**
 * Lazily load KaTeX (a direct dependency of apps/editor). Never invoked unless
 * `MathWidget.toDOM()` actually runs in a DOM environment. KaTeX's default
 * `trust: false` keeps the generated HTML free of scriptable URLs.
 */
// KaTeX faces used by ordinary math (big operators use the Size faces). Loading them before the
// first render matters for navigation: a font arriving after CodeMirror measured the math changes
// line heights without any DOM change it watches, so its height map goes stale and ArrowUp/Down
// skip lines. Rendering only once they are in means that first measurement is already right.
const KATEX_FONTS = ["Main", "Math", "AMS", "Size1", "Size2", "Size3", "Size4"].flatMap((f) => [
  `1em KaTeX_${f}`,
  `bold 1em KaTeX_${f}`,
]);

function loadKatexFonts(): Promise<unknown> {
  if (typeof document === "undefined" || !document.fonts?.load) return Promise.resolve();
  // A face missing from the page (KaTeX CSS not imported) just resolves empty; never block on it.
  return Promise.all(KATEX_FONTS.map((f) => document.fonts.load(f).catch(() => null)));
}

function loadKatexRenderer(): Promise<KatexRenderer | null> {
  if (cachedRenderer) return Promise.resolve(cachedRenderer);
  loadingPromise ??= Promise.all([import("katex"), loadKatexFonts()])
    .then(([mod]) => {
      const katex = ((mod as { default?: typeof katexType }).default ?? mod) as typeof katexType;
      cachedRenderer = (tex, displayMode) => {
        try {
          return {
            ok: true,
            html: katex.renderToString(tex, { displayMode, throwOnError: true }),
          };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      };
      return cachedRenderer;
    })
    .catch(() => null);
  return loadingPromise;
}

function renderMathInto(
  container: HTMLElement,
  renderer: KatexRenderer,
  tex: string,
  rawSource: string,
  displayMode: boolean,
): void {
  const result = renderer(tex, displayMode);
  container.textContent = "";
  container.classList.remove("cm-vl-math-pending", "cm-vl-math-error");
  if (!result.ok) {
    container.classList.add("cm-vl-math-error");
    container.title = result.error;
    container.textContent = rawSource;
    return;
  }
  container.removeAttribute("title");
  container.innerHTML = result.html;
}

export class MathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly rawSource: string,
    readonly displayMode: boolean,
    readonly isBlock: boolean,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof MathWidget &&
      other.tex === this.tex &&
      other.rawSource === this.rawSource &&
      other.displayMode === this.displayMode &&
      other.isBlock === this.isBlock
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const container = document.createElement(this.isBlock ? "div" : "span");
    container.className = this.isBlock ? "cm-vl-math-block" : "cm-vl-math-inline";

    if (cachedRenderer) {
      renderMathInto(container, cachedRenderer, this.tex, this.rawSource, this.displayMode);
      return container;
    }

    container.classList.add("cm-vl-math-pending");
    container.textContent = this.rawSource;

    void loadKatexRenderer().then((renderer) => {
      if (!renderer || !container.isConnected) return;
      renderMathInto(container, renderer, this.tex, this.rawSource, this.displayMode);
      view.requestMeasure();
    });

    return container;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

export class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly resolvedSrc: string | null,
    readonly isBlock: boolean,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof ImageWidget &&
      other.src === this.src &&
      other.resolvedSrc === this.resolvedSrc &&
      other.isBlock === this.isBlock
    );
  }

  toDOM(): HTMLElement {
    if (!this.resolvedSrc) {
      return this.buildPlaceholder();
    }

    const wrap = document.createElement(this.isBlock ? "div" : "span");
    wrap.className = this.isBlock ? "cm-vl-image-wrap" : "cm-vl-image-wrap cm-vl-image-inline";

    const img = document.createElement("img");
    img.className = "cm-vl-image";
    img.src = this.resolvedSrc;
    img.alt = this.src;
    img.draggable = false;
    img.addEventListener("error", () => {
      wrap.replaceChildren(this.buildPlaceholderContent());
      wrap.className = this.isBlock
        ? "cm-vl-image-placeholder cm-vl-image-placeholder-block"
        : "cm-vl-image-placeholder";
    });

    const caption = document.createElement("span");
    caption.className = "cm-vl-image-caption";
    caption.textContent = this.src;

    wrap.append(img, caption);
    return wrap;
  }

  private buildPlaceholder(): HTMLElement {
    const el = document.createElement(this.isBlock ? "div" : "span");
    el.className = this.isBlock
      ? "cm-vl-image-placeholder cm-vl-image-placeholder-block"
      : "cm-vl-image-placeholder";
    el.appendChild(this.buildPlaceholderContent());
    return el;
  }

  private buildPlaceholderContent(): DocumentFragment {
    const frag = document.createDocumentFragment();
    const badge = document.createElement("span");
    badge.className = "cm-vl-image-placeholder-badge";
    badge.textContent = "[image]";

    const path = document.createElement("span");
    path.className = "cm-vl-image-placeholder-path";
    path.textContent = this.src || "(empty path)";

    frag.append(badge, path);
    return frag;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

export class ListMarkerWidget extends WidgetType {
  constructor(
    readonly marker: string,
    readonly kind: "itemize" | "enumerate",
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof ListMarkerWidget && other.marker === this.marker && other.kind === this.kind
    );
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = this.kind === "enumerate" ? "cm-vl-list-number" : "cm-vl-list-bullet";
    span.textContent = this.marker;
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

function createSlidersIcon(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "cm-vl-preamble-icon");

  const paths = ["M2.5 4.5h11", "M2.5 8h11", "M2.5 11.5h11"];
  for (const d of paths) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  const knobs: [string, string][] = [
    ["5.5", "4.5"],
    ["10.5", "8"],
    ["7", "11.5"],
  ];
  for (const [cx, cy] of knobs) {
    const c = document.createElementNS(ns, "circle");
    c.setAttribute("cx", cx);
    c.setAttribute("cy", cy);
    c.setAttribute("r", "1.3");
    c.setAttribute("fill", "currentColor");
    svg.appendChild(c);
  }
  return svg;
}

export class PreambleWidget extends WidgetType {
  constructor(
    readonly docClass: string | null,
    readonly jumpPos: number,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof PreambleWidget &&
      other.docClass === this.docClass &&
      other.jumpPos === this.jumpPos
    );
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-vl-preamble-wrap";

    const chip = document.createElement("span");
    chip.className = "cm-vl-preamble-chip";
    chip.dataset.vlJump = String(this.jumpPos);

    const text = document.createElement("span");
    text.textContent = this.docClass ? `Document settings · ${this.docClass}` : "Document settings";

    chip.append(createSlidersIcon(), text);
    wrap.appendChild(chip);
    return wrap;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

export class TitleBlockWidget extends WidgetType {
  constructor(
    readonly title: string | null,
    readonly author: string | null,
    readonly date: string | null,
    readonly jumpPos: number,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof TitleBlockWidget &&
      other.title === this.title &&
      other.author === this.author &&
      other.date === this.date &&
      other.jumpPos === this.jumpPos
    );
  }

  toDOM(): HTMLElement {
    const block = document.createElement("div");
    block.className = "cm-vl-title-block";
    block.dataset.vlJump = String(this.jumpPos);

    const heading = document.createElement("div");
    heading.className = this.title
      ? "cm-vl-title-heading"
      : "cm-vl-title-heading cm-vl-title-untitled";
    heading.textContent = this.title || "Untitled Document";
    block.appendChild(heading);

    if (this.author) {
      const authorEl = document.createElement("div");
      authorEl.className = "cm-vl-title-author";
      authorEl.textContent = this.author;
      block.appendChild(authorEl);
    }

    if (this.date) {
      const dateEl = document.createElement("div");
      dateEl.className = "cm-vl-title-date";
      dateEl.textContent = this.date;
      block.appendChild(dateEl);
    }

    return block;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

export class SectionLabelWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly jumpPos: number,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof SectionLabelWidget &&
      other.label === this.label &&
      other.jumpPos === this.jumpPos
    );
  }

  toDOM(): HTMLElement {
    const el = document.createElement("div");
    el.className = "cm-vl-section-label";
    el.dataset.vlJump = String(this.jumpPos);
    el.textContent = this.label;
    return el;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

export class CaptionPrefixWidget extends WidgetType {
  constructor(readonly figureNumber: number) {
    super();
  }

  eq(other: WidgetType): boolean {
    return other instanceof CaptionPrefixWidget && other.figureNumber === this.figureNumber;
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-vl-caption-prefix";
    span.textContent = `Figure ${this.figureNumber}: `;
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

export type PillKind = "cite" | "ref" | "eqref" | "label";

export class PillWidget extends WidgetType {
  constructor(
    readonly kind: PillKind,
    readonly label: string,
    readonly raw: string,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof PillWidget &&
      other.kind === this.kind &&
      other.label === this.label &&
      other.raw === this.raw
    );
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    const kindClass =
      this.kind === "cite" ? "cm-vl-cite" : this.kind === "label" ? "cm-vl-label" : "cm-vl-ref";
    span.className = `cm-vl-pill cm-vl-pill-widget ${kindClass}`;
    span.title = this.raw;
    span.textContent =
      this.kind === "cite"
        ? `[${this.label}]`
        : this.kind === "eqref"
          ? `(${this.label})`
          : this.kind === "ref"
            ? `→ ${this.label}`
            : `# ${this.label}`;
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

export class SpaceWidget extends WidgetType {
  eq(other: WidgetType): boolean {
    return other instanceof SpaceWidget;
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-vl-tilde-space";
    span.textContent = " ";
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}
