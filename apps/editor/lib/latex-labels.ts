import { parser } from "codemirror-lang-latex";

type SyntaxTree = ReturnType<typeof parser.parse>;
type SyntaxNode = SyntaxTree["topNode"];

export interface LatexLabelEntry {
  key: string;
  context?: string;
  line: number;
}

function cleanText(raw: string): string | undefined {
  const normalized = raw.replace(/\s+/g, " ").trim();
  return normalized.length > 0 ? normalized : undefined;
}

function extractSectionTitle(content: string, cmdNode: SyntaxNode): string | undefined {
  const secArg = cmdNode.getChild("SectioningArgument");
  const longArg = secArg?.getChild("LongArg");
  if (!longArg) return undefined;
  return cleanText(content.slice(longArg.from, longArg.to));
}

function extractCaptionText(content: string, captionNode: SyntaxNode): string | undefined {
  const textArg = captionNode.getChild("TextArgument");
  const longArg = textArg?.getChild("LongArg");
  if (!longArg) return undefined;
  return cleanText(content.slice(longArg.from, longArg.to));
}

function findDirectOrNestedCaption(
  content: string,
  tree: SyntaxTree,
  envNode: SyntaxNode,
): string | undefined {
  let found: string | undefined;
  tree.iterate({
    from: envNode.from,
    to: envNode.to,
    enter(ref) {
      if (found) return false;
      if (ref.name === "Caption") {
        found = extractCaptionText(content, ref.node);
        return false;
      }
      // Don't descend into a nested float environment for the outer caption.
      if (
        ref.from > envNode.from &&
        (ref.name === "FigureEnvironment" || ref.name === "TableEnvironment")
      ) {
        return false;
      }
    },
  });
  return found;
}

function extractLabelKey(content: string, labelNode: SyntaxNode): string | undefined {
  const shortArg = labelNode
    .getChild("LabelArgument")
    ?.getChild("ShortTextArgument")
    ?.getChild("ShortArg");
  if (!shortArg) return undefined;
  return cleanText(content.slice(shortArg.from, shortArg.to));
}

/**
 * Collect `\label{...}` keys from a LaTeX document using `codemirror-lang-latex`
 * (ignoring comments and verbatim blocks) along with the nearest enclosing
 * caption or preceding heading text.
 */
export function collectLatexLabels(content: string, tree?: SyntaxTree): LatexLabelEntry[] {
  const parsed = tree ?? parser.parse(content);
  const entries: LatexLabelEntry[] = [];
  const seen = new Set<string>();

  let currentHeading: string | undefined;
  const floatCaptions: Array<{ to: number; caption?: string }> = [];

  // Single-pass 1-based line counter as we visit labels in document order.
  let line = 1;
  let cursorPos = 0;
  const lineAtPos = (pos: number): number => {
    for (let i = cursorPos; i < pos; i++) {
      if (content.charCodeAt(i) === 10) line++;
    }
    cursorPos = pos;
    return line;
  };

  parsed.iterate({
    enter(ref) {
      while (floatCaptions.length > 0 && ref.from >= floatCaptions[floatCaptions.length - 1].to) {
        floatCaptions.pop();
      }

      if (ref.name === "FigureEnvironment" || ref.name === "TableEnvironment") {
        const caption = findDirectOrNestedCaption(content, parsed, ref.node);
        floatCaptions.push({ to: ref.to, caption });
        return;
      }

      if (ref.name === "SectioningCommand") {
        const title = extractSectionTitle(content, ref.node);
        if (title) currentHeading = title;
        return false;
      }

      if (ref.name === "Label") {
        const key = extractLabelKey(content, ref.node);
        if (!key || seen.has(key)) return false;
        seen.add(key);

        let context: string | undefined;
        for (let i = floatCaptions.length - 1; i >= 0; i--) {
          if (floatCaptions[i].caption) {
            context = floatCaptions[i].caption;
            break;
          }
        }
        if (!context) context = currentHeading;

        entries.push({
          key,
          ...(context ? { context } : {}),
          line: lineAtPos(ref.from),
        });
        return false;
      }
    },
  });

  return entries;
}
