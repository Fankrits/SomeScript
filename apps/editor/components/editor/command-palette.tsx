"use client";

import { syntaxTree } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import { ArrowUpRight, BookOpen, Image as ImageIcon, Table } from "lucide-react";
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
  const [docLabels, setDocLabels] = useState<LatexLabelEntry[]>([]);
  const VisualIcon = VISUAL_MODE_ACTION.icon;
  const showVisualActions = Boolean(visualModeEnabled && isTexFile && view);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) setSubMode("root");
    onOpenChange(nextOpen);
  };

  const closeAndFocusView = () => {
    setSubMode("root");
    onOpenChange(false);
    if (view) {
      requestAnimationFrame(() => view.focus());
    }
  };

  const run = (text: string, cursorOffset?: number) => {
    onInsert(text, cursorOffset);
    setSubMode("root");
    onOpenChange(false);
  };

  const runVisual = (fn: (v: EditorView) => boolean) => {
    if (!view) return;
    fn(view);
    closeAndFocusView();
  };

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
        <Command>
          <CommandInput placeholder="Search commands and symbols…" />
          <CommandList>
            <CommandEmpty>No matching command.</CommandEmpty>

            {showVisualActions && (
              <>
                <CommandGroup heading="Paragraph style">
                  {VISUAL_PARAGRAPH_STYLES.map((item) => {
                    const Icon = item.icon;
                    return (
                      <CommandItem
                        key={`visual-style:${item.style}`}
                        value={`visual style ${item.label} ${item.keywords}`}
                        data-checked={paragraphStyle === item.style}
                        onSelect={() => runVisual((v) => setParagraphStyle(v, item.style))}
                      >
                        <Icon className="size-3.5" />
                        <span>{item.label}</span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>

                <CommandGroup heading="Formatting">
                  {VISUAL_INLINE_FORMATS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <CommandItem
                        key={`visual-format:${item.format}`}
                        value={`visual format ${item.label} toggle`}
                        onSelect={() => runVisual((v) => toggleFormat(v, item.format))}
                      >
                        <Icon className="size-3.5" />
                        <span>{item.label}</span>
                        <CommandShortcut>{item.shortcut}</CommandShortcut>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>

                <CommandGroup heading="Lists">
                  {VISUAL_LIST_KINDS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <CommandItem
                        key={`visual-list:${item.kind}`}
                        value={`visual list ${item.label} ${item.keywords}`}
                        data-checked={listKind === item.kind}
                        onSelect={() => runVisual((v) => toggleList(v, item.kind))}
                      >
                        <Icon className="size-3.5" />
                        <span>{item.label}</span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>

                <CommandGroup heading="Insert (Visual)">
                  <CommandItem
                    value="visual insert image figure picture"
                    onSelect={() => setSubMode("image")}
                  >
                    <ImageIcon className="size-3.5" />
                    <span>Insert image…</span>
                  </CommandItem>
                  <CommandItem
                    value="visual insert table grid tabular"
                    onSelect={() => setSubMode("table")}
                  >
                    <Table className="size-3.5" />
                    <span>Insert table…</span>
                  </CommandItem>
                  {VISUAL_EQUATION_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    return (
                      <CommandItem
                        key={`visual-eq:${opt.label}`}
                        value={`visual insert ${opt.label} ${opt.keywords}`}
                        onSelect={() => runVisual((v) => insertEquation(v, opt.display))}
                      >
                        <Icon className="size-3.5" />
                        <span>{opt.label}</span>
                        <CommandShortcut>{opt.shortcut}</CommandShortcut>
                      </CommandItem>
                    );
                  })}
                  <CommandItem
                    value="visual insert citation cite bibtex"
                    onSelect={() => setSubMode("citation")}
                  >
                    <BookOpen className="size-3.5" />
                    <span>Insert citation…</span>
                  </CommandItem>
                  <CommandItem
                    value="visual insert cross reference ref label"
                    onSelect={() => {
                      if (view) {
                        setDocLabels(
                          collectLatexLabels(view.state.doc.toString(), syntaxTree(view.state)),
                        );
                      }
                      setSubMode("reference");
                    }}
                  >
                    <ArrowUpRight className="size-3.5" />
                    <span>Insert cross-reference…</span>
                  </CommandItem>
                </CommandGroup>
              </>
            )}

            {GROUPS.map((group) => (
              <CommandGroup key={group.id} heading={group.title}>
                {[...(group.primary ?? []), ...(group.menu ?? [])].map((item) => {
                  const Icon = item.icon;
                  return (
                    <CommandItem
                      key={`${group.id}:${item.label}`}
                      value={`${item.label} ${item.text}`}
                      onSelect={() => run(item.text, item.cursorOffset)}
                    >
                      {Icon ? <Icon className="size-3.5" /> : <span className="size-3.5" />}
                      <span>{item.label}</span>
                      {item.shortcut && <CommandShortcut>{item.shortcut}</CommandShortcut>}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}

            <CommandGroup heading="Symbols">
              {LATEX_SYMBOLS.map((sym) => (
                <CommandItem
                  key={sym.text}
                  value={`${sym.label} ${sym.text} ${sym.keywords ?? ""}`}
                  onSelect={() => run(sym.text, sym.cursorOffset ?? 0)}
                >
                  <span className="w-5 text-center font-mono text-base leading-none">
                    {sym.preview}
                  </span>
                  <span>{sym.label}</span>
                  <CommandShortcut className="font-mono">{sym.text}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>

            {onToggleVisualMode && (
              <CommandGroup heading="View">
                <CommandItem
                  value={`${VISUAL_MODE_ACTION.label} ${VISUAL_MODE_ACTION.keywords ?? ""}`}
                  disabled={!isTexFile}
                  data-checked={Boolean(visualModeEnabled && isTexFile)}
                  onSelect={() => {
                    if (!isTexFile) return;
                    onToggleVisualMode();
                    setSubMode("root");
                    onOpenChange(false);
                  }}
                >
                  <VisualIcon className="size-3.5" />
                  <span>{VISUAL_MODE_ACTION.label}</span>
                  {!isTexFile && <CommandShortcut>.tex only</CommandShortcut>}
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      )}
    </CommandDialog>
  );
}
