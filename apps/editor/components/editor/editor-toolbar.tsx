"use client";

import type { EditorView } from "@codemirror/view";
import { Braces, ChevronDown, Code2, Redo2, Undo2 } from "lucide-react";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ListKind, ParagraphStyle } from "@/lib/visual-latex/commands";
import { GROUPS, VISUAL_MODE_ACTION, type ToolItem } from "./toolbar-config";
import { ToolbarContext, ToolButton, ToolDivider } from "./toolbar-primitives";
import { VisualToolbar } from "./visual-toolbar";

const MAX_LEVEL = 4;
const EMPTY_PATHS: readonly string[] = [];

type Insert = (text: string, cursorOffset?: number) => void;

interface EditorToolbarProps {
  onInsert: Insert;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  tooltipsEnabled?: boolean;
  /** Comma-joined active formats at the caret (see activeFormats), e.g. "bold,math". */
  active?: string;
  visualModeEnabled?: boolean;
  isTexFile?: boolean;
  onToggleVisualMode?: () => void;
  view?: EditorView | null;
  paragraphStyle?: ParagraphStyle;
  listKind?: ListKind | null;
  projectId?: string;
  projectFilePaths?: readonly string[];
  onUploadImage?: (files: FileList) => Promise<string[]>;
  collaborators?: Array<{
    clientId: number;
    user: {
      name: string;
      color?: string;
      avatar?: string;
    };
    activeFile?: string;
  }>;
}

// Code | Visual as a two-segment radio group (selecting the active segment is a no-op).
const ViewModeSwitch = memo(
  ({
    visual,
    disabled,
    compact,
    onToggle,
  }: {
    visual: boolean;
    disabled: boolean;
    compact: boolean;
    onToggle: () => void;
  }) => {
    const { tooltipsEnabled } = useContext(ToolbarContext);
    const segments = [
      { value: false, label: "Code", Icon: Code2 },
      {
        value: true,
        label: VISUAL_MODE_ACTION.shortLabel ?? VISUAL_MODE_ACTION.label,
        Icon: VISUAL_MODE_ACTION.icon,
      },
    ];

    return (
      <div
        role="radiogroup"
        aria-label="Editor mode"
        title={
          tooltipsEnabled && disabled
            ? `${VISUAL_MODE_ACTION.label} (available for .tex files)`
            : undefined
        }
        className="inline-flex shrink-0 items-center rounded-md border border-border/60 p-0.5"
      >
        {segments.map(({ value, label, Icon }) => {
          const checked = visual === value;
          const off = disabled && value;
          return (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={label}
              title={compact ? label : undefined}
              disabled={off}
              onClick={() => !checked && onToggle()}
              className={cn(
                "flex items-center gap-1.5 rounded-[5px] px-2 py-1 text-xs font-medium transition-colors",
                checked
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/50 cursor-pointer",
                off && "cursor-not-allowed opacity-40 hover:bg-transparent",
              )}
            >
              <Icon className="size-3.5" />
              {!compact && <span>{label}</span>}
            </button>
          );
        })}
      </div>
    );
  },
);
ViewModeSwitch.displayName = "ViewModeSwitch";

// Renders one dropdown's items. Reused by both the per-group caret menu and the
// "More" overflow menu.
const MenuItems = ({ items, onInsert }: { items: ToolItem[]; onInsert: Insert }) => (
  <>
    {items.map((item) => {
      const Icon = item.icon;
      return (
        <DropdownMenuItem key={item.label} onClick={() => onInsert(item.text, item.cursorOffset)}>
          {Icon ? <Icon className="size-3.5" /> : <span className="size-3.5" />}
          <span>{item.label}</span>
          {item.shortcut && <DropdownMenuShortcut>{item.shortcut}</DropdownMenuShortcut>}
        </DropdownMenuItem>
      );
    })}
  </>
);

// The long tail of LaTeX snippets (extra formats, headings, math, environments,
// inserts, references): one menu, one submenu per group. Same in both edit modes.
const SnippetMenu = ({ onInsert, compact }: { onInsert: Insert; compact: boolean }) => {
  const { tooltipsEnabled } = useContext(ToolbarContext);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title={tooltipsEnabled ? "LaTeX snippets" : undefined}
          aria-label="LaTeX snippets"
          className="flex items-center gap-1 px-2 py-1 rounded-md transition-colors cursor-pointer shrink-0 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 data-[state=open]:bg-muted data-[state=open]:text-foreground"
        >
          <Braces className="size-3.5" />
          {!compact && <span>Snippets</span>}
          <ChevronDown className="size-3 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[170px]">
        {GROUPS.filter((g) => g.menu).map((group) => (
          <DropdownMenuSub key={group.id}>
            <DropdownMenuSubTrigger>{group.menuLabel ?? group.title}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-[200px]">
              <MenuItems items={group.menu!} onInsert={onInsert} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export const EditorToolbar = memo(
  ({
    onInsert,
    onUndo,
    onRedo,
    canUndo = true,
    canRedo = true,
    tooltipsEnabled = true,
    active = "",
    visualModeEnabled = false,
    isTexFile = true,
    onToggleVisualMode,
    view = null,
    paragraphStyle = "normal",
    listKind = null,
    projectId = "default",
    projectFilePaths = EMPTY_PATHS,
    onUploadImage,
    // Accepted for the caller's contract but not yet rendered — see chat/PR notes.
    collaborators: _collaborators,
  }: EditorToolbarProps) => {
    const barRef = useRef<HTMLDivElement>(null);
    const activeSet = useMemo(() => new Set(active ? active.split(",") : []), [active]);

    // Responsive tiers, driven by the bar's own width (not the viewport) so they react to
    // the editor pane shrinking under the PDF split. Higher level = fewer inline tools:
    //   1 icon-only labels, 2 insert tools -> More, 3 lists -> More too, 4 style label hidden.
    // Each level's real content width is measured while it is rendered, so we step down
    // only on actual overflow and back up once that width is available again.
    const contentRef = useRef<HTMLDivElement>(null);
    const switchRef = useRef<HTMLDivElement>(null);
    const needed = useRef<number[]>([]);
    const [level, setLevel] = useState(0);
    const checkFit = useCallback(() => {
      const bar = barRef.current;
      const content = contentRef.current;
      if (!bar || !content) return;
      // + px-2 padding (16) and the gap between content and switch (2)
      needed.current[level] = content.offsetWidth + (switchRef.current?.offsetWidth ?? 0) + 18;
      const width = bar.clientWidth;
      if (needed.current[level] > width && level < MAX_LEVEL) setLevel(level + 1);
      else if (
        level > 0 &&
        needed.current[level - 1] !== undefined &&
        width >= needed.current[level - 1]
      )
        setLevel(level - 1);
    }, [level]);
    useLayoutEffect(checkFit);
    useEffect(() => {
      const el = barRef.current;
      if (!el) return;
      const ro = new ResizeObserver(checkFit);
      ro.observe(el);
      return () => ro.disconnect();
    }, [checkFit]);
    const compact = level >= 1;

    return (
      <ToolbarContext.Provider value={{ tooltipsEnabled }}>
        <div
          ref={barRef}
          className="relative z-20 flex flex-nowrap items-center gap-0.5 px-2 border-b bg-muted/10 h-11 w-full select-none overflow-x-auto"
        >
          <div ref={contentRef} className="flex items-center gap-0.5 shrink-0">
            {/* History */}
            <div className="flex items-center">
              <ToolButton
                icon={Undo2}
                label="Undo"
                shortcut="⌘Z"
                disabled={!canUndo}
                onClick={onUndo}
              />
              <ToolButton
                icon={Redo2}
                label="Redo"
                shortcut="⌘⇧Z"
                disabled={!canRedo}
                onClick={onRedo}
              />
            </div>

            <ToolDivider />
            <VisualToolbar
              view={view}
              activeSet={activeSet}
              paragraphStyle={paragraphStyle}
              listKind={listKind}
              projectId={projectId}
              projectFilePaths={projectFilePaths}
              onUploadImage={onUploadImage}
              foldInserts={level >= 2}
              foldLists={level >= 3}
              compactStyle={level >= 4}
            />
            <ToolDivider />
            <SnippetMenu onInsert={onInsert} compact={compact} />
          </div>

          {onToggleVisualMode && (
            <div ref={switchRef} className="ml-auto flex items-center shrink-0">
              <ViewModeSwitch
                visual={Boolean(visualModeEnabled && isTexFile)}
                disabled={!isTexFile}
                compact={compact}
                onToggle={onToggleVisualMode}
              />
            </div>
          )}
        </div>
      </ToolbarContext.Provider>
    );
  },
);

EditorToolbar.displayName = "EditorToolbar";
