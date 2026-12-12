"use client";

import { syntaxTree } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  Image as ImageIcon,
  MoreHorizontal,
  Sigma,
  Table,
} from "lucide-react";
import { memo, useContext, useRef, useState } from "react";
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { collectLatexLabels, type LatexLabelEntry } from "@/lib/latex-labels";
import { cn } from "@/lib/utils";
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
  VISUAL_EQUATION_OPTIONS,
  VISUAL_INLINE_FORMATS,
  VISUAL_LIST_KINDS,
  VISUAL_PARAGRAPH_STYLES,
} from "./toolbar-config";
import { ToolbarContext, ToolButton, ToolDivider } from "./toolbar-primitives";
import {
  CitationPickerContent,
  ImagePickerContent,
  PickerSubHeader,
  ReferencePickerContent,
  TableGridPicker,
} from "./visual-pickers";

type OpenPicker = "image" | "table" | "citation" | "reference" | null;
type CompactMoreView = "menu" | "image" | "table" | "citation" | "reference";

export interface VisualToolbarProps {
  view: EditorView | null;
  activeSet: Set<string>;
  paragraphStyle: ParagraphStyle;
  listKind: ListKind | null;
  projectId: string;
  projectFilePaths: readonly string[];
  onUploadImage?: (files: FileList) => Promise<string[]>;
  /** Responsive tiers, set by the parent from its own width: fold groups into "More". */
  foldLists?: boolean;
  foldInserts?: boolean;
  /** Paragraph-style trigger shows only its icon. */
  compactStyle?: boolean;
}

/**
 * Word-style toolbar rendered in place of the raw LaTeX snippet groups when
 * Visual mode is active on a `.tex` file.
 */
export const VisualToolbar = memo(
  ({
    view,
    activeSet,
    paragraphStyle,
    listKind,
    projectId,
    projectFilePaths,
    onUploadImage,
    foldLists = false,
    foldInserts = false,
    compactStyle = false,
  }: VisualToolbarProps) => {
    const { tooltipsEnabled } = useContext(ToolbarContext);
    const [openPicker, setOpenPicker] = useState<OpenPicker>(null);
    const [moreOpen, setMoreOpen] = useState(false);
    const [moreView, setMoreView] = useState<CompactMoreView>("menu");
    const [docLabels, setDocLabels] = useState<LatexLabelEntry[]>([]);
    const restoreEditorFocusRef = useRef(false);

    const activeStyle =
      VISUAL_PARAGRAPH_STYLES.find((s) => s.style === paragraphStyle) ?? VISUAL_PARAGRAPH_STYLES[0];
    const StyleIcon = activeStyle.icon;

    const refreshLabels = () => {
      if (!view) {
        setDocLabels([]);
        return;
      }
      setDocLabels(collectLatexLabels(view.state.doc.toString(), syntaxTree(view.state)));
    };

    const handleMenuCloseAutoFocus = (e: Event) => {
      if (restoreEditorFocusRef.current) {
        e.preventDefault();
        restoreEditorFocusRef.current = false;
        view?.focus();
      }
    };

    const closePickersAndFocus = () => {
      restoreEditorFocusRef.current = true;
      setOpenPicker(null);
      setMoreOpen(false);
      setMoreView("menu");
      view?.focus();
    };

    const styleTrigger = (
      <button
        type="button"
        disabled={!view}
        aria-label="Paragraph style"
        className={cn(
          "flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium transition-colors shrink-0",
          !view
            ? "text-muted-foreground/30 cursor-not-allowed"
            : "text-muted-foreground hover:text-foreground hover:bg-muted/50 cursor-pointer data-[state=open]:bg-muted data-[state=open]:text-foreground",
        )}
      >
        <StyleIcon className="size-3.5 shrink-0" />
        {!compactStyle && <span className="truncate max-w-[92px]">{activeStyle.label}</span>}
        <ChevronDown className="size-3 opacity-60 shrink-0" />
      </button>
    );

    const equationTrigger = (
      <button
        type="button"
        disabled={!view}
        aria-label="Insert equation"
        className={cn(
          "flex items-center gap-0.5 p-1.5 rounded-md transition-colors shrink-0",
          !view
            ? "text-muted-foreground/30 cursor-not-allowed"
            : "text-muted-foreground hover:text-foreground hover:bg-muted/50 cursor-pointer data-[state=open]:bg-muted data-[state=open]:text-foreground",
        )}
      >
        <Sigma className="size-3.5" />
        <ChevronDown className="size-3 opacity-60" />
      </button>
    );

    return (
      <div className="flex items-center gap-0.5 shrink-0">
        {/* Paragraph style dropdown */}
        <DropdownMenu>
          {tooltipsEnabled ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>{styleTrigger}</DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="center" className="text-xs">
                Paragraph style
              </TooltipContent>
            </Tooltip>
          ) : (
            <DropdownMenuTrigger asChild>{styleTrigger}</DropdownMenuTrigger>
          )}
          <DropdownMenuContent
            align="start"
            className="min-w-[170px]"
            onCloseAutoFocus={handleMenuCloseAutoFocus}
          >
            <DropdownMenuRadioGroup
              value={paragraphStyle}
              onValueChange={(value) => {
                if (!view) return;
                restoreEditorFocusRef.current = true;
                setParagraphStyle(view, value as ParagraphStyle);
              }}
            >
              {VISUAL_PARAGRAPH_STYLES.map((item) => {
                const Icon = item.icon;
                return (
                  <DropdownMenuRadioItem key={item.style} value={item.style}>
                    <Icon className="size-3.5 text-muted-foreground" />
                    <span>{item.label}</span>
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <ToolDivider />

        {/* Inline formatting toggles: Bold, Italic, Underline */}
        <div className="flex items-center">
          {VISUAL_INLINE_FORMATS.map((item) => (
            <ToolButton
              key={item.format}
              icon={item.icon}
              label={item.label}
              shortcut={item.shortcut}
              disabled={!view}
              active={activeSet.has(item.format)}
              onClick={() => {
                if (!view) return;
                toggleFormat(view, item.format);
                view.focus();
              }}
            />
          ))}
        </div>

        {!foldLists && (
          <>
            <ToolDivider />

            {/* List toggles: Bulleted, Numbered */}
            <div className="flex items-center">
              {VISUAL_LIST_KINDS.map((item) => (
                <ToolButton
                  key={item.kind}
                  icon={item.icon}
                  label={item.label}
                  disabled={!view}
                  active={listKind === item.kind}
                  onClick={() => {
                    if (!view) return;
                    toggleList(view, item.kind);
                    view.focus();
                  }}
                />
              ))}
            </div>
          </>
        )}

        {!foldInserts && (
          <>
            <ToolDivider />

            {/* Insert group: Image, Table, Equation, Citation, Cross-reference */}
            <div className="flex items-center">
              <Popover
                open={openPicker === "image"}
                onOpenChange={(open) => setOpenPicker(open ? "image" : null)}
              >
                <PopoverTrigger asChild>
                  <ToolButton icon={ImageIcon} label="Insert image" disabled={!view} />
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="w-72 p-0"
                  onCloseAutoFocus={handleMenuCloseAutoFocus}
                >
                  <ImagePickerContent
                    projectFilePaths={projectFilePaths}
                    onUploadImage={onUploadImage}
                    onSelect={(path) => {
                      if (!view) return;
                      insertFigure(view, path);
                      closePickersAndFocus();
                    }}
                  />
                </PopoverContent>
              </Popover>

              <Popover
                open={openPicker === "table"}
                onOpenChange={(open) => setOpenPicker(open ? "table" : null)}
              >
                <PopoverTrigger asChild>
                  <ToolButton icon={Table} label="Insert table" disabled={!view} />
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="w-auto p-0"
                  onCloseAutoFocus={handleMenuCloseAutoFocus}
                >
                  <TableGridPicker
                    onSelect={(rows, cols) => {
                      if (!view) return;
                      insertTable(view, rows, cols);
                      closePickersAndFocus();
                    }}
                  />
                </PopoverContent>
              </Popover>

              <DropdownMenu>
                {tooltipsEnabled ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <DropdownMenuTrigger asChild>{equationTrigger}</DropdownMenuTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" align="center" className="text-xs">
                      Insert equation
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <DropdownMenuTrigger asChild>{equationTrigger}</DropdownMenuTrigger>
                )}
                <DropdownMenuContent
                  align="start"
                  className="min-w-[180px]"
                  onCloseAutoFocus={handleMenuCloseAutoFocus}
                >
                  {VISUAL_EQUATION_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    return (
                      <DropdownMenuItem
                        key={opt.label}
                        onClick={() => {
                          if (!view) return;
                          restoreEditorFocusRef.current = true;
                          insertEquation(view, opt.display);
                        }}
                      >
                        <Icon className="size-3.5" />
                        <span>{opt.label}</span>
                        <DropdownMenuShortcut>{opt.shortcut}</DropdownMenuShortcut>
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>

              <Popover
                open={openPicker === "citation"}
                onOpenChange={(open) => setOpenPicker(open ? "citation" : null)}
              >
                <PopoverTrigger asChild>
                  <ToolButton icon={BookOpen} label="Insert citation" disabled={!view} />
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="w-80 p-0"
                  onCloseAutoFocus={handleMenuCloseAutoFocus}
                >
                  <CitationPickerContent
                    projectId={projectId}
                    projectFilePaths={projectFilePaths}
                    onSelect={(key) => {
                      if (!view) return;
                      insertCitation(view, key);
                      closePickersAndFocus();
                    }}
                  />
                </PopoverContent>
              </Popover>

              <Popover
                open={openPicker === "reference"}
                onOpenChange={(open) => {
                  if (open) refreshLabels();
                  setOpenPicker(open ? "reference" : null);
                }}
              >
                <PopoverTrigger asChild>
                  <ToolButton icon={ArrowUpRight} label="Insert cross-reference" disabled={!view} />
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="w-80 p-0"
                  onCloseAutoFocus={handleMenuCloseAutoFocus}
                >
                  <ReferencePickerContent
                    labels={docLabels}
                    onSelect={(label) => {
                      if (!view) return;
                      insertReference(view, label);
                      closePickersAndFocus();
                    }}
                  />
                </PopoverContent>
              </Popover>
            </div>
          </>
        )}

        {(foldLists || foldInserts) && (
          <>
            <ToolDivider />
            <Popover
              open={moreOpen}
              onOpenChange={(open) => {
                setMoreOpen(open);
                if (!open) setMoreView("menu");
              }}
            >
              <PopoverTrigger asChild>
                <ToolButton icon={MoreHorizontal} label="More tools" disabled={!view} />
              </PopoverTrigger>
              <PopoverContent
                align="end"
                className="w-72 p-0"
                onCloseAutoFocus={handleMenuCloseAutoFocus}
              >
                {moreView === "menu" && (
                  <Command>
                    <CommandList className="max-h-80">
                      {foldLists && (
                        <CommandGroup heading="Lists">
                          {VISUAL_LIST_KINDS.map((item) => {
                            const Icon = item.icon;
                            const isActive = listKind === item.kind;
                            return (
                              <CommandItem
                                key={item.kind}
                                value={item.label}
                                onSelect={() => {
                                  if (!view) return;
                                  toggleList(view, item.kind);
                                  closePickersAndFocus();
                                }}
                              >
                                <Icon className="size-3.5" />
                                <span>{item.label}</span>
                                {isActive && <Check className="ml-auto size-3.5 text-primary" />}
                              </CommandItem>
                            );
                          })}
                        </CommandGroup>
                      )}
                      {foldInserts && (
                        <CommandGroup heading="Insert">
                          <CommandItem value="Insert image" onSelect={() => setMoreView("image")}>
                            <ImageIcon className="size-3.5" />
                            <span>Image…</span>
                          </CommandItem>
                          <CommandItem value="Insert table" onSelect={() => setMoreView("table")}>
                            <Table className="size-3.5" />
                            <span>Table…</span>
                          </CommandItem>
                          {VISUAL_EQUATION_OPTIONS.map((opt) => {
                            const Icon = opt.icon;
                            return (
                              <CommandItem
                                key={opt.label}
                                value={opt.label}
                                onSelect={() => {
                                  if (!view) return;
                                  insertEquation(view, opt.display);
                                  closePickersAndFocus();
                                }}
                              >
                                <Icon className="size-3.5" />
                                <span>{opt.label}</span>
                                <CommandShortcut>{opt.shortcut}</CommandShortcut>
                              </CommandItem>
                            );
                          })}
                          <CommandItem
                            value="Insert citation"
                            onSelect={() => setMoreView("citation")}
                          >
                            <BookOpen className="size-3.5" />
                            <span>Citation…</span>
                          </CommandItem>
                          <CommandItem
                            value="Insert cross-reference"
                            onSelect={() => {
                              refreshLabels();
                              setMoreView("reference");
                            }}
                          >
                            <ArrowUpRight className="size-3.5" />
                            <span>Cross-reference…</span>
                          </CommandItem>
                        </CommandGroup>
                      )}
                    </CommandList>
                  </Command>
                )}

                {moreView === "image" && (
                  <ImagePickerContent
                    header={
                      <PickerSubHeader title="Insert image" onBack={() => setMoreView("menu")} />
                    }
                    projectFilePaths={projectFilePaths}
                    onUploadImage={onUploadImage}
                    onSelect={(path) => {
                      if (!view) return;
                      insertFigure(view, path);
                      closePickersAndFocus();
                    }}
                  />
                )}

                {moreView === "table" && (
                  <TableGridPicker
                    header={
                      <PickerSubHeader title="Insert table" onBack={() => setMoreView("menu")} />
                    }
                    onSelect={(rows, cols) => {
                      if (!view) return;
                      insertTable(view, rows, cols);
                      closePickersAndFocus();
                    }}
                  />
                )}

                {moreView === "citation" && (
                  <CitationPickerContent
                    header={
                      <PickerSubHeader title="Insert citation" onBack={() => setMoreView("menu")} />
                    }
                    projectId={projectId}
                    projectFilePaths={projectFilePaths}
                    onSelect={(key) => {
                      if (!view) return;
                      insertCitation(view, key);
                      closePickersAndFocus();
                    }}
                  />
                )}

                {moreView === "reference" && (
                  <ReferencePickerContent
                    header={
                      <PickerSubHeader
                        title="Insert cross-reference"
                        onBack={() => setMoreView("menu")}
                      />
                    }
                    labels={docLabels}
                    onSelect={(label) => {
                      if (!view) return;
                      insertReference(view, label);
                      closePickersAndFocus();
                    }}
                  />
                )}
              </PopoverContent>
            </Popover>
          </>
        )}
      </div>
    );
  },
);
VisualToolbar.displayName = "VisualToolbar";
