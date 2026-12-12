"use client";

import { syntaxTree } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import { ArrowUpRight, BookOpen, Image as ImageIcon, type LucideIcon, Table } from "lucide-react";
import { useState } from "react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { collectLatexLabels, type LatexLabelEntry } from "@/lib/latex-labels";
import { searchEntries } from "@/lib/palette-search";
import {
  insertCitation,
  insertEquation,
  insertFigure,
  insertReference,
  insertTable,
  setParagraphStyle,
  toggleFormat,
  toggleList,
  type ListKind,
  type ParagraphStyle,
} from "@/lib/visual-latex/commands";
import {
  GROUPS,
  LATEX_SYMBOLS,
  VISUAL_EQUATION_OPTIONS,
  VISUAL_INLINE_FORMATS,
  VISUAL_LIST_KINDS,
  VISUAL_MODE_ACTION,
  VISUAL_PARAGRAPH_STYLES,
} from "./toolbar-config";
import {
  CitationPickerContent,
  ImagePickerContent,
  PickerSubHeader,
  ReferencePickerContent,
  TableGridPicker,
} from "./visual-pickers";

const EMPTY_PATHS: readonly string[] = [];

type PaletteSubMode = "root" | "image" | "table" | "citation" | "reference";

interface PaletteEntry {
  id: string;
  /** Section heading; entries sharing one are listed together. */
  group: string;
  label: string;
  keywords?: string;
  Icon?: LucideIcon;
  /** Unicode glyph shown instead of an icon (symbols). */
  glyph?: string;
  shortcut?: string;
  mono?: boolean;
  checked?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

// "\begin{figure}..." -> "figure \figure"; "\textbf{}" -> "textbf \textbf": lets users search by command.
function commandKeywords(text: string): string {
  const m = text.match(/^\\begin\{(\w+)\}/) ?? text.match(/^\\([A-Za-z]+)/);
  return m ? `${m[1]} \\${m[1]}` : "";
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInsert: (text: string, cursorOffset?: number) => void;
  visualModeEnabled?: boolean;
  isTexFile?: boolean;
  onToggleVisualMode?: () => void;
  view?: EditorView | null;
  paragraphStyle?: ParagraphStyle;
  listKind?: ListKind | null;
  projectId?: string;
  projectFilePaths?: readonly string[];
  onUploadImage?: (files: FileList) => Promise<string[]>;
}

/**
 * ⌘K palette: searchable index of every toolbar command plus the LaTeX symbol
 * table — the scalable home for the long tail a fixed toolbar can't hold. When
 * Visual mode is active on a `.tex` file, exposes the Word-style formatting,
 * heading, list, and smart insert actions alongside the standard items.
 */
export function CommandPalette({
  open,
  onOpenChange,
  onInsert,
  visualModeEnabled = false,
  isTexFile = true,
  onToggleVisualMode,
  view = null,
  paragraphStyle = "normal",
  listKind = null,
  projectId = "default",
  projectFilePaths = EMPTY_PATHS,
  onUploadImage,
}: CommandPaletteProps) {
  const [subMode, setSubMode] = useState<PaletteSubMode>("root");
  const [query, setQuery] = useState("");
  const [docLabels, setDocLabels] = useState<LatexLabelEntry[]>([]);
  const VisualIcon = VISUAL_MODE_ACTION.icon;
  const showVisualActions = Boolean(visualModeEnabled && isTexFile && view);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSubMode("root");
      setQuery("");
    }
    onOpenChange(nextOpen);
  };

  const closeAndFocusView = () => {
    setSubMode("root");
    setQuery("");
    onOpenChange(false);
    if (view) {
      requestAnimationFrame(() => view.focus());
    }
  };

  const run = (text: string, cursorOffset?: number) => {
    onInsert(text, cursorOffset);
    handleOpenChange(false);
  };

  const runVisual = (fn: (v: EditorView) => boolean) => {
    if (!view) return;
    fn(view);
    closeAndFocusView();
  };

  // Every action as flat data, then ranked by Fuse (lib/palette-search.ts) while typing.
  // Only built while open: the page re-renders on every caret move.
  const sections = open && subMode === "root" ? buildSections() : [];

  function buildSections(): [string, PaletteEntry[]][] {
    const all: PaletteEntry[] = [];
    if (showVisualActions) {
      for (const item of VISUAL_PARAGRAPH_STYLES) {
        all.push({
          id: `visual-style:${item.style}`,
          group: "Paragraph style",
          label: item.label,
          keywords: `style ${item.keywords}`,
          Icon: item.icon,
          checked: paragraphStyle === item.style,
          onSelect: () => runVisual((v) => setParagraphStyle(v, item.style)),
        });
      }
      for (const item of VISUAL_INLINE_FORMATS) {
        all.push({
          id: `visual-format:${item.format}`,
          group: "Formatting",
          label: item.label,
          keywords: "format toggle",
          Icon: item.icon,
          shortcut: item.shortcut,
          onSelect: () => runVisual((v) => toggleFormat(v, item.format)),
        });
      }
      for (const item of VISUAL_LIST_KINDS) {
        all.push({
          id: `visual-list:${item.kind}`,
          group: "Lists",
          label: item.label,
          keywords: item.keywords,
          Icon: item.icon,
          checked: listKind === item.kind,
          onSelect: () => runVisual((v) => toggleList(v, item.kind)),
        });
      }
      all.push(
        {
          id: "visual-insert:image",
          group: "Insert",
          label: "Insert image…",
          keywords: "figure picture photo",
          Icon: ImageIcon,
          onSelect: () => setSubMode("image"),
        },
        {
          id: "visual-insert:table",
          group: "Insert",
          label: "Insert table…",
          keywords: "grid tabular",
          Icon: Table,
          onSelect: () => setSubMode("table"),
        },
      );
      for (const opt of VISUAL_EQUATION_OPTIONS) {
        all.push({
          id: `visual-eq:${opt.label}`,
          group: "Insert",
          label: opt.label,
          keywords: opt.keywords,
          Icon: opt.icon,
          shortcut: opt.shortcut,
          onSelect: () => runVisual((v) => insertEquation(v, opt.display)),
        });
      }
      all.push(
        {
          id: "visual-insert:citation",
          group: "Insert",
          label: "Insert citation…",
          keywords: "cite bibtex bibliography",
          Icon: BookOpen,
          onSelect: () => setSubMode("citation"),
        },
        {
          id: "visual-insert:reference",
          group: "Insert",
          label: "Insert cross-reference…",
          keywords: "ref label link",
          Icon: ArrowUpRight,
          onSelect: () => {
            if (view) {
              setDocLabels(collectLatexLabels(view.state.doc.toString(), syntaxTree(view.state)));
            }
            setSubMode("reference");
          },
        },
      );
    }

    for (const group of GROUPS) {
      for (const item of [...(group.primary ?? []), ...(group.menu ?? [])]) {
        all.push({
          id: `${group.id}:${item.label}`,
          group: group.title,
          label: item.label,
          keywords: commandKeywords(item.text),
          Icon: item.icon,
          shortcut: item.shortcut,
          onSelect: () => run(item.text, item.cursorOffset),
        });
      }
    }

    for (const sym of LATEX_SYMBOLS) {
      all.push({
        id: `symbol:${sym.text}`,
        group: "Symbols",
        label: sym.label,
        keywords: `${sym.keywords ?? ""} ${sym.preview} ${sym.text}`,
        glyph: sym.preview,
        shortcut: sym.text,
        mono: true,
        onSelect: () => run(sym.text, sym.cursorOffset ?? 0),
      });
    }

    if (onToggleVisualMode) {
      all.push({
        id: "view:visual-mode",
        group: "View",
        label: VISUAL_MODE_ACTION.label,
        keywords: VISUAL_MODE_ACTION.keywords,
        Icon: VisualIcon,
        shortcut: isTexFile ? undefined : ".tex only",
        disabled: !isTexFile,
        checked: Boolean(visualModeEnabled && isTexFile),
        onSelect: () => {
          if (!isTexFile) return;
          onToggleVisualMode();
          handleOpenChange(false);
        },
      });
    }

    // Sections in first-appearance order, items in rank order (best match first).
    const bySection = new Map<string, PaletteEntry[]>();
    for (const e of searchEntries(all, query)) {
      const list = bySection.get(e.group);
      if (list) list.push(e);
      else bySection.set(e.group, [e]);
    }
    return [...bySection];
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={showVisualActions ? "Visual Commands & LaTeX" : "Insert LaTeX"}
      description="Search commands and symbols"
    >
      {subMode === "image" && view ? (
        <ImagePickerContent
          header={<PickerSubHeader title="Insert image" onBack={() => setSubMode("root")} />}
          projectFilePaths={projectFilePaths}
          onUploadImage={onUploadImage}
          onSelect={(path) => runVisual((v) => insertFigure(v, path))}
        />
      ) : subMode === "table" && view ? (
        <TableGridPicker
          header={<PickerSubHeader title="Insert table" onBack={() => setSubMode("root")} />}
          onSelect={(rows, cols) => runVisual((v) => insertTable(v, rows, cols))}
        />
      ) : subMode === "citation" && view ? (
        <CitationPickerContent
          header={<PickerSubHeader title="Insert citation" onBack={() => setSubMode("root")} />}
          projectId={projectId}
          projectFilePaths={projectFilePaths}
          onSelect={(key) => runVisual((v) => insertCitation(v, key))}
        />
      ) : subMode === "reference" && view ? (
        <ReferencePickerContent
          header={
            <PickerSubHeader title="Insert cross-reference" onBack={() => setSubMode("root")} />
          }
          labels={docLabels}
          onSelect={(label) => runVisual((v) => insertReference(v, label))}
        />
      ) : (
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Search commands and symbols…"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>No matching command.</CommandEmpty>
            {sections.map(([heading, items]) => (
              <CommandGroup key={heading} heading={heading}>
                {items.map((e) => (
                  <CommandItem
                    key={e.id}
                    value={e.id}
                    disabled={e.disabled}
                    data-checked={e.checked}
                    onSelect={e.onSelect}
                  >
                    {e.glyph ? (
                      <span className="w-5 text-center font-mono text-base leading-none">
                        {e.glyph}
                      </span>
                    ) : e.Icon ? (
                      <e.Icon className="size-3.5" />
                    ) : (
                      <span className="size-3.5" />
                    )}
                    <span>{e.label}</span>
                    {e.shortcut && (
                      <CommandShortcut className={e.mono ? "font-mono" : undefined}>
                        {e.shortcut}
                      </CommandShortcut>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      )}
    </CommandDialog>
  );
}
