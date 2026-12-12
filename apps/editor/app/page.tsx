"use client";

import { FileTree } from "@/components/ai-elements/file-tree";
import { TerminalLogViewer } from "@/components/editor/terminal-log-viewer";
import { cn } from "@/lib/utils";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Scissors, Copy, ClipboardPaste, TextCursor, Undo2, Redo2, FileText } from "lucide-react";
import {
  ListTodoIcon,
  FilePlus,
  FolderPlus,
  Sparkles,
  Loader2,
  Home,
  ChevronRight,
  ArrowLeft,
  Clock,
  Trash2,
  Plus,
  Settings,
  Search,
  Download,
  Upload,
  Play,
  ChevronDown,
  FileArchive,
  FileDown,
} from "lucide-react";
import { toast } from "sonner";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PanelImperativeHandle } from "react-resizable-panels";
import { useDefaultLayout } from "react-resizable-panels";
import { useUser, useAuth } from "@clerk/nextjs";
import { useCollaboration, type Collaborator } from "@/hooks/use-collaboration";
import type { Text as YText } from "yjs";
import { Avatar, AvatarImage, AvatarFallback, AvatarGroup } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  SearchPanel,
  type SearchPanelHandle,
  type SearchResult,
  type SearchState,
} from "@/components/editor/search-panel";
import { TasksPanel, TasksPanelHandle } from "@/components/editor/tasks-panel";
import type { Task } from "@/lib/tasks";
import {
  AUTO_COMPILE_DELAY_MS,
  planAutoCompile,
  type AutoCompileBaseline,
} from "@/lib/auto-compile";
import { SearchQuery, setSearchQuery } from "@codemirror/search";
import { setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { parseCompileErrors, type CompileError } from "@/lib/compile-errors";
import { trackEvent, upgradeSession } from "@/components/analytics/clarity";
import nextDynamic from "next/dynamic";

// The PDF stack (@embedpdf/react + @embedpdf/engine WASM/worker bundle) is only
// needed once a compile produces a PDF, so it stays out of the initial editor bundle.
const PdfPreview = nextDynamic(() => import("@/components/editor/pdf-preview"), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 flex items-center justify-center text-xs font-mono text-muted-foreground">
      Loading PDF Engine...
    </div>
  ),
});

// assistant-ui + the Eve runtime are the heaviest imports on this page, and the chat
// panel starts hidden behind a tab. Splitting them out lets the editor paint and
// hydrate without them; the thread still mounts on its own right after, so the
// "somescript:attach-to-chat" listener is in place before anything can fire it.
const EveThread = nextDynamic(
  () => import("@/components/chat/eve-thread").then((m) => m.EveThread),
  { ssr: false },
);

// Custom VS Code style Layout Toggle Icons
const LayoutIconLeft = ({ active }: { active: boolean }) => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="size-4.5"
  >
    <rect x="1.5" y="1.5" width="13" height="13" rx="2" stroke="currentColor" strokeWidth="1.5" />
    <path d="M5.5 1.5V14.5" stroke="currentColor" strokeWidth="1.5" />
    {active && (
      <rect x="2.25" y="2.25" width="2.5" height="11.5" fill="currentColor" opacity="0.8" />
    )}
  </svg>
);

const LayoutIconBottom = ({ active }: { active: boolean }) => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="size-4.5"
  >
    <rect x="1.5" y="1.5" width="13" height="13" rx="2" stroke="currentColor" strokeWidth="1.5" />
    <path d="M1.5 10.5H14.5" stroke="currentColor" strokeWidth="1.5" />
    {active && (
      <rect x="2.25" y="11.25" width="11.5" height="2.5" fill="currentColor" opacity="0.8" />
    )}
  </svg>
);

const LayoutIconRight = ({ active }: { active: boolean }) => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="size-4.5"
  >
    <rect x="1.5" y="1.5" width="13" height="13" rx="2" stroke="currentColor" strokeWidth="1.5" />
    <path d="M10.5 1.5V14.5" stroke="currentColor" strokeWidth="1.5" />
    {active && (
      <rect x="11.25" y="2.25" width="2.5" height="11.5" fill="currentColor" opacity="0.8" />
    )}
  </svg>
);
import CodeMirror, { EditorView, type ViewUpdate } from "@uiw/react-codemirror";
import { undo, redo, undoDepth, redoDepth, selectAll } from "@codemirror/commands";
import { wrapInsert, activeFormats } from "@/lib/latex-insert";
import {
  getListKind,
  getParagraphStyle,
  type ListKind,
  type ParagraphStyle,
} from "@/lib/visual-latex/commands";
import { getLatexOutline } from "@/lib/latex-outline";
import { OutlinePanel } from "@/components/editor/outline-panel";
import { EditorToolbar } from "@/components/editor/editor-toolbar";
import { RemoteCursorAvatars } from "@/components/editor/remote-cursor-avatars";
import { CommandPalette } from "@/components/editor/command-palette";
import { ImageViewer } from "@/components/editor/image-viewer";
import { useCodeMirrorExtensions } from "@/hooks/use-codemirror-extensions";
import { useIsMobile } from "@/hooks/use-mobile";
import Image from "next/image";

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { pickDetectedMainFile } from "@/lib/main-file";
import { resolveImageUrl } from "@/lib/visual-image-resolver";
import {
  fetchThreadIndex,
  saveThreadIndex,
  deleteThread as deleteCloudThread,
  migrateLocalThreads,
  type ThreadMeta,
} from "@/lib/eve-threads-client";
import { fetchEditorPrefs, saveEditorPrefs, type EditorPrefs } from "@/lib/editor-prefs-client";
import {
  versionKey,
  FILE_TREE_VERSION_FIELD,
  TASK_LIST_VERSION_FIELD,
  PROJECT_SETTINGS_VERSION_FIELD,
} from "@/lib/file-tree-sync";

// Types
interface FileNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: FileNode[];
}

// Mock terminal output
const mockTerminalLines = [
  "\u001B[32m✓\u001B[0m Initializing Tectonic LaTeX environment...",
  "\u001B[36m  Loading core engines\u001B[0m: XeTeX, BibTeX, xdvipdfmx",
  "\u001B[36m  Connecting packages cache\u001B[0m: tectonic-cache-repo",
  "",
  "\u001B[32m✓\u001B[0m LaTeX system ready in \u001B[33m0.8s\u001B[0m",
  "",
  "System Status: IDLE",
  "Click 'Compile' on any .tex file to build and render the PDF document.",
];

// SSR-safe storage for useDefaultLayout — its getServerSnapshot touches localStorage directly.
const layoutStorage = {
  getItem: (key: string) =>
    typeof window === "undefined" ? null : window.localStorage.getItem(key),
  setItem: (key: string, value: string) => {
    if (typeof window !== "undefined") window.localStorage.setItem(key, value);
  },
};

// Skeleton shown until the client mounts and the layout is restored from localStorage.
// Mirrors the real layout so there's no shift when the editor appears.
const SkeletonRow = ({ width }: { width: string }) => (
  <div className="h-3 rounded bg-muted/50" style={{ width }} />
);

const EditorSkeleton = () => (
  <div className="flex flex-col h-screen w-screen bg-background overflow-hidden animate-pulse">
    <header className="flex items-center justify-between border-b px-4 h-14 shrink-0">
      <div className="flex items-center gap-3">
        <div className="h-7 w-24 rounded-md bg-muted" />
        <div className="h-4 w-px bg-border" />
        <div className="h-5 w-40 rounded bg-muted/70" />
      </div>
      <div className="flex items-center gap-3">
        <div className="h-9 w-20 rounded-md bg-muted" />
        <div className="h-9 w-28 rounded-md bg-muted/60" />
      </div>
    </header>
    <div className="flex flex-1 overflow-hidden">
      {/* Left sidebar */}
      <div className="w-80 border-r flex flex-col shrink-0">
        <div className="h-11 border-b flex items-center gap-1 px-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex-1 h-7 rounded bg-muted/60" />
          ))}
        </div>
        <div className="p-3 space-y-2.5">
          {Array.from({ length: 9 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-2"
              style={{ paddingLeft: `${(i % 3) * 14}px` }}
            >
              <div className="size-3.5 rounded-sm bg-muted/70 shrink-0" />
              <SkeletonRow width={`${45 + ((i * 13) % 40)}%`} />
            </div>
          ))}
        </div>
      </div>
      {/* Center: editor + pdf, terminal below */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="flex-1 flex overflow-hidden">
          <div className="flex-1 border-r flex flex-col">
            <div className="h-10 border-b flex items-center gap-2 px-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="size-6 rounded bg-muted/50" />
              ))}
            </div>
            <div className="flex-1 p-4 space-y-2.5">
              {Array.from({ length: 16 }).map((_, i) => (
                <SkeletonRow key={i} width={`${25 + ((i * 17) % 60)}%`} />
              ))}
            </div>
          </div>
          <div className="flex-1 flex flex-col bg-muted/5">
            <div className="h-11 border-b flex items-center justify-between px-3">
              <div className="h-7 w-20 rounded-md bg-muted/50" />
              <div className="h-7 w-24 rounded-md bg-muted/50" />
              <div className="h-7 w-7 rounded-md bg-muted/50" />
            </div>
            <div className="flex-1 flex items-start justify-center p-6">
              <div className="w-full max-w-[420px] aspect-[1/1.3] rounded bg-muted/40" />
            </div>
          </div>
        </div>
        <div className="h-40 border-t p-3 space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <SkeletonRow key={i} width={`${40 + ((i * 23) % 50)}%`} />
          ))}
        </div>
      </div>
    </div>
  </div>
);

const SIDEBAR_TABS = [
  { id: "files", label: "Files", Icon: FolderPlus },
  { id: "chat", label: "Agent", Icon: Sparkles },
  { id: "search", label: "Search", Icon: Search },
  { id: "tasks", label: "Tasks", Icon: ListTodoIcon },
  { id: "settings", label: "Settings", Icon: Settings },
] as const;

function getLanguageFromPath(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "ts":
    case "tsx":
      return "typescript";
    case "js":
    case "jsx":
      return "javascript";
    case "json":
      return "json";
    case "css":
      return "css";
    case "md":
      return "markdown";
    case "tex":
      return "latex";
    default:
      return "text";
  }
}

function nodeNameExists(name: string, nodes: FileNode[]): boolean {
  for (const n of nodes) {
    if (n.name === name) return true;
    if (n.children && nodeNameExists(name, n.children)) return true;
  }
  return false;
}

function getViewMode(filePath: string): "code" | "image" | "pdf-standalone" {
  const ext = filePath.includes(".") ? filePath.split(".").pop()!.toLowerCase() : "";
  const imageExts = ["png", "jpg", "jpeg", "gif", "svg", "webp"];
  if (imageExts.includes(ext)) return "image";
  if (ext === "pdf") return "pdf-standalone";
  return "code";
}

/**
 * One-time upload of a browser's pre-cloud-storage Eve chat history into the
 * new server-side store, then clears the local blobs. Guarded by a per-project
 * flag so it runs at most once per browser. Raw localStorage keys (rather than
 * the old lib/thread-history.ts helpers, which are gone) are used here since
 * this is the one remaining reader of that legacy format.
 *
 * Best-effort: on failure the flag is left unset so the next load retries,
 * except for malformed local data, which would fail identically forever —
 * that's marked migrated (nothing recoverable to retry) rather than looping.
 */
async function migrateLocalEveThreads(projectId: string): Promise<void> {
  const flagKey = `eve-migrated-v1-${projectId}`;
  if (localStorage.getItem(flagKey)) return;

  const listRaw = localStorage.getItem(`eve-threads-list-${projectId}`);
  if (!listRaw) {
    localStorage.setItem(flagKey, "1");
    return;
  }

  let list: { id: string; title: string; createdAt: number }[];
  try {
    const parsed = JSON.parse(listRaw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      localStorage.setItem(flagKey, "1");
      return;
    }
    list = parsed;
  } catch {
    localStorage.setItem(flagKey, "1"); // unparseable — nothing to retry
    return;
  }

  const activeThreadId = localStorage.getItem(`eve-active-thread-id-${projectId}`) ?? list[0].id;
  const threads = list.flatMap((t) => {
    const raw = localStorage.getItem(`eve-thread-${t.id}`);
    if (!raw) return [];
    try {
      return [{ id: t.id, snapshot: JSON.parse(raw) }];
    } catch {
      return [];
    }
  });

  const ok = await migrateLocalThreads(projectId, { threads: list, activeThreadId }, threads);
  if (!ok) return; // network/server failure — retry on next load

  localStorage.removeItem(`eve-threads-list-${projectId}`);
  localStorage.removeItem(`eve-active-thread-id-${projectId}`);
  for (const t of list) localStorage.removeItem(`eve-thread-${t.id}`);
  localStorage.setItem(flagKey, "1");
}

const Example = () => {
  // File tree state
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [fileTree, setFileTree] = useState<FileNode[]>([]);

  // Single source of truth for the active project — from the URL, set by the dashboard link.
  const [projectId] = useState<string>(() => {
    if (typeof window === "undefined") return "default";
    return new URLSearchParams(window.location.search).get("projectId") || "default";
  });

  const withProject = useCallback(
    (url: string) =>
      `${url}${url.includes("?") ? "&" : "?"}projectId=${encodeURIComponent(projectId)}`,
    [projectId],
  );

  // SyncTeX/compiler-echoed paths can be absolute container paths (e.g. /app/workspaces/<id>/main.tex).
  // Everything sent to /api/files or /api/compile must be project-relative, so normalize at the boundary.
  const toProjectRelative = useCallback(
    (raw: string): string => {
      if (!raw) return raw;
      const marker = `/${projectId}/`;
      const idx = raw.lastIndexOf(marker);
      if (idx >= 0) return raw.slice(idx + marker.length);
      return raw.replace(/^.*\/workspaces\/[^/]+\//, "").replace(/^\.?\/+/, "");
    },
    [projectId],
  );

  // Code editor state
  const [currentCode, setCurrentCode] = useState<string>("// Select a file to view content");
  const [currentLanguage, setCurrentLanguage] = useState<string>("typescript");
  const [editedCode, setEditedCode] = useState<string>("");
  // Live mirror of the editor state, for callbacks that outlive their closure
  // (event handlers, in-flight fetches). Declared here so both can reach it.
  const stateRef = useRef({ selectedPath, editedCode, currentCode });
  useEffect(() => {
    stateRef.current = { selectedPath, editedCode, currentCode };
  }, [selectedPath, editedCode, currentCode]);
  // Which file's content the buffer above actually holds. selectedPath changes
  // the instant you click, but the content fetch lands later — until it does,
  // editedCode still holds the *previous* file (or "" on first mount). Writing
  // that to the new selectedPath truncates it, which is how main.tex hit 0 bytes.
  const loadedPathRef = useRef<string | null>(null);
  // What the last compile saw (or what a file held when it was opened). Auto-compile runs when the
  // buffer drifts from this, never from the autosave baseline: see lib/auto-compile.ts.
  const autoCompileBaselineRef = useRef<AutoCompileBaseline | null>(null);
  // Set synchronously by handleFileSelect, which fetches the content itself. The
  // selectedPath effect below would otherwise re-fetch the same file immediately —
  // loadedPathRef can't gate that, since it's only set once the fetch lands.
  const selectingPathRef = useRef<string | null>(null);
  const [newItemName, setNewItemName] = useState<string>("");
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  // Latches true the first time a PDF is available and never goes back — see
  // the pdfPreviewPane render below for why: unmounting PdfPreview tears down
  // its Viewer kernel and cancels pending renders, and
  // pdfUrl goes back to null on nearly every non-PDF file selection, so
  // gating the mount on pdfUrl itself thrashes the engine on normal browsing.
  const [hasShownPdf, setHasShownPdf] = useState(false);
  // Latch during render rather than in an effect: set-during-render is React's
  // supported way to adjust state from a prior render, and it avoids the extra
  // effect commit an effect-based latch would add on every PDF appearance.
  if (pdfUrl && !hasShownPdf) setHasShownPdf(true);
  // Project-relative path of the last successfully compiled root .tex — SyncTeX
  // queries resolve the PDF/.synctex.gz from it. null until the first compile.
  const [compiledPath, setCompiledPath] = useState<string | null>(null);
  // Set only on an explicit editor double-click, or a task's page jump — the PDF scrolls
  // to this line/page then, not on cursor moves.
  const [pdfSyncRequest, setPdfSyncRequest] = useState<{
    line?: number;
    frac?: number;
    page?: number;
    nonce: number;
  } | null>(null);
  const [isCompiling, setIsCompiling] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "unsaved" | "idle">("idle");
  // View mode: "code" for text | "image" for images | "pdf-standalone" for PDFs opened from tree
  // | "unsupported" for binary files with no preview (set once /api/files sniffs the content)
  const [viewMode, setViewMode] = useState<"code" | "image" | "pdf-standalone" | "unsupported">(
    "code",
  );

  // Terminal state
  const [terminalOutput, setTerminalOutput] = useState<string>("");
  const [isTerminalStreaming, setIsTerminalStreaming] = useState<boolean>(false);
  // Errors from the last failed compile (cleared as soon as a new compile starts).
  // Drives the terminal badge dot and the editor gutter markers.
  const [compileErrors, setCompileErrors] = useState<CompileError[]>([]);
  const [hasCompileError, setHasCompileError] = useState<boolean>(false);

  // Sidebar states
  const [isLeftSidebarOpen, setIsLeftSidebarOpen] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<"files" | "search" | "chat" | "tasks" | "settings">(
    "files",
  );
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);

  // Gates the skeleton: false until mounted + layout restored from localStorage (SSR-safe).
  const [mounted, setMounted] = useState<boolean>(false);

  // Persisted resizable-panel layouts (native to react-resizable-panels; localStorage-backed).
  const verticalLayout = useDefaultLayout({
    id: "somescript-editor-vertical",
    panelIds: ["editor-main", "terminal"],
    storage: layoutStorage,
  });
  const horizontalLayout = useDefaultLayout({
    id: "somescript-editor-horizontal",
    panelIds: ["code", "pdf"],
    storage: layoutStorage,
  });

  // Search Panel Refs and States
  const searchPanelRef = useRef<SearchPanelHandle>(null);
  const tasksPanelRef = useRef<TasksPanelHandle>(null);
  const [pendingLineJump, setPendingLineJump] = useState<{ path: string; line: number } | null>(
    null,
  );
  const [searchState, setSearchState] = useState<SearchState>({
    query: "",
    options: {
      matchCase: false,
      matchWholeWord: false,
      useRegex: false,
      scope: "all",
      startLine: "",
      endLine: "",
    },
  });

  // Settings State
  const [settings, setSettings] = useState<{
    mainFilePath: string;
    compilerEngine: string;
    tooltipsEnabled: boolean;
    vimModeEnabled: boolean;
    foldingEnabled: boolean;
    autocompleteEnabled: boolean;
    bracketMatchingEnabled: boolean;
    visualModeEnabled: boolean;
    autoCompileEnabled: boolean;
  }>({
    mainFilePath: "main.tex",
    compilerEngine: "tectonic",
    tooltipsEnabled: true,
    vimModeEnabled: false,
    foldingEnabled: true,
    autocompleteEnabled: true,
    bracketMatchingEnabled: true,
    visualModeEnabled: false,
    autoCompileEnabled: true,
  });

  const { user: clerkUser } = useUser();
  // isLoaded matters: getToken() resolves null until Clerk finishes booting, and
  // connecting with no token makes the server close the socket as Unauthorized —
  // at which point @hocuspocus/provider sets shouldConnect=false and never retries,
  // silently killing collaboration for the whole page load. So wait for Clerk.
  const { getToken, isLoaded: clerkAuthLoaded } = useAuth();
  const collabEnabled = process.env.NEXT_PUBLIC_COLLAB_ENABLED === "true" && clerkAuthLoaded;
  const collabUser = useMemo(
    () =>
      clerkUser
        ? {
            name:
              `${clerkUser.firstName || ""} ${clerkUser.lastName || ""}`.trim() ||
              clerkUser.username ||
              "Collaborator",
            avatar: clerkUser.imageUrl,
          }
        : { name: "Local Editor" },
    [clerkUser],
  );
  const collab = useCollaboration({
    roomName: `project:${projectId}`,
    enabled: collabEnabled,
    getToken,
    user: collabUser,
  });

  // Bind CodeMirror to the file's shared Y.Text — but ONLY once the editor's
  // content and the shared text are already identical.
  //
  // y-codemirror.next's sync plugin does not reconcile the two at bind time: it
  // just starts observing. Binding while they differ leaves them silently
  // divergent, and the first delta then applies at positions that don't match
  // the other side — which is how an open file got blanked. Requiring equality
  // up front makes that impossible; until it holds we simply stay in ordinary
  // single-user mode (autosave still running), so the user's work is never at risk.
  const [bound, setBound] = useState<{ path: string; ytext: YText } | null>(null);
  useEffect(() => {
    if (
      !collabEnabled ||
      collab.status !== "connected" ||
      !collab.synced ||
      !selectedPath ||
      viewMode !== "code" ||
      loadedPathRef.current !== selectedPath
    ) {
      setBound(null);
      return;
    }
    // Already bound to this file — yCollab owns editor<->doc sync from here.
    // (Re-checking equality mid-session would flap, since React state trails
    // CodeMirror by a render.)
    if (bound?.path === selectedPath) return;

    const ytext = collab.getYTextForFile(selectedPath);
    // Covers a file created after the room loaded (upload / new file / Eve write),
    // which the server's onLoadDocument never saw.
    collab.seedFile(selectedPath, currentCode);

    const roomText = ytext.toString();
    if (roomText === editedCode) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- this effect synchronizes React binding state with the CodeMirror/Yjs external system, the rule's own documented carve-out; binding must happen here, only once room text equals editor text
      setBound({ path: selectedPath, ytext });
      return;
    }
    // The room holds different content — a peer's newer edits, or the server's
    // copy from storage. Adopt it into the editor first (only when there are no
    // unsaved local edits to lose); the next pass sees them equal and binds.
    if (roomText.length > 0 && editedCode === currentCode) {
      setEditedCode(roomText);
    }
    setBound(null);
  }, [
    collabEnabled,
    collab,
    selectedPath,
    viewMode,
    currentCode,
    editedCode,
    bound,
    collab.seedFile,
    collab.getYTextForFile,
  ]);

  const contentBound = !!bound && bound.path === selectedPath;
  const boundYText = contentBound ? bound.ytext : undefined;

  // Same source CodeMirror renders (see the `value` prop below) — collaboration's
  // Y.Text once bound, otherwise the local buffer — so the outline never drifts
  // from what's actually on screen.
  const activeFileContent = contentBound && boundYText ? boundYText.toString() : editedCode;
  const outline = useMemo(
    () => (currentLanguage === "latex" ? getLatexOutline(activeFileContent) : []),
    [activeFileContent, currentLanguage],
  );

  // Broadcast which file we're viewing for peer presence (file-tree dots,
  // header avatars, jump target) — independent of whether it's a bound text file.
  useEffect(() => {
    if (collabEnabled && selectedPath) collab.setActiveFile(selectedPath);
  }, [collabEnabled, selectedPath, collab]);

  const isTexFile = selectedPath.toLowerCase().endsWith(".tex");
  const projectFilePaths = useMemo(() => {
    const out: string[] = [];
    const walk = (nodes: FileNode[]) => {
      for (const n of nodes) {
        if (n.isDir) walk(n.children ?? []);
        else out.push(n.path);
      }
    };
    walk(fileTree);
    return out;
  }, [fileTree]);
  // Stable identity on purpose: a new function would rebuild every extension,
  // yCollab included (new UndoManager = lost undo history), and refreshWorkspace
  // replaces fileTree after every save/compile. The visual plugin calls this on
  // each decoration rebuild, so it picks up the latest tree from the ref.
  const imageCtxRef = useRef({ selectedPath, projectFilePaths, projectId, mainFilePath: "" });
  useEffect(() => {
    imageCtxRef.current = {
      selectedPath,
      projectFilePaths,
      projectId,
      mainFilePath: settings.mainFilePath,
    };
  }, [selectedPath, projectFilePaths, projectId, settings.mainFilePath]);
  const resolveImage = useCallback((src: string) => {
    const { selectedPath: doc, projectFilePaths: files, ...opts } = imageCtxRef.current;
    return resolveImageUrl(src, doc, files, opts);
  }, []);
  const extensions = useCodeMirrorExtensions(
    settings,
    currentLanguage,
    {
      ytext: boundYText,
      awareness: contentBound ? collab.provider?.awareness : undefined,
    },
    { resolveImage },
  );

  useEffect(() => {
    if (pendingLineJump && selectedPath === pendingLineJump.path && editorViewRef.current) {
      const view = editorViewRef.current;
      const line = pendingLineJump.line;
      const timer = setTimeout(() => {
        try {
          if (view.state.doc.length > 0) {
            const lineObj = view.state.doc.line(Math.min(line, view.state.doc.lines));
            // Select the whole line and focus so the jump target is visibly highlighted —
            // an unfocused CodeMirror renders no cursor/selection at all.
            view.dispatch({
              selection: { anchor: lineObj.from, head: lineObj.to },
              effects: EditorView.scrollIntoView(lineObj.from, { y: "center" }),
            });
            view.focus();
            setPendingLineJump(null);
          }
        } catch (e) {
          console.error("Error jumping to line:", e);
        }
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [pendingLineJump, selectedPath, editedCode]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setActiveTab("search");
        if (!isLeftSidebarOpen) {
          setIsLeftSidebarOpen(true);
        }
        setTimeout(() => {
          searchPanelRef.current?.focusSearch();
        }, 50);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isLeftSidebarOpen]);

  useEffect(() => {
    if (editorViewRef.current) {
      try {
        editorViewRef.current.dispatch({
          effects: setSearchQuery.of(
            new SearchQuery({
              search: searchState.query,
              caseSensitive: searchState.options.matchCase,
              literal: !searchState.options.useRegex,
              regexp: searchState.options.useRegex,
              wholeWord: searchState.options.matchWholeWord,
            }),
          ),
        });
      } catch (e) {
        console.error("Error dispatching search query to CodeMirror:", e);
      }
    }
  }, [searchState, currentCode]);

  // Personal editor preferences — NOT mainFilePath/compilerEngine, those are
  // project properties and load from the server below. Cloud-stored per
  // (user, project) via lib/editor-prefs-storage.ts, same reasoning as the
  // per-project scoping this used to do in localStorage: switching projects
  // in the same browser must not leak one project's prefs into another.
  // Also feeds the last-open-file restore effect further down, so that
  // effect doesn't issue its own duplicate fetch of the same prefs blob.
  const [initialPrefs, setInitialPrefs] = useState<EditorPrefs | null>(null);
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    void fetchEditorPrefs(projectId).then((prefs) => {
      if (cancelled || !prefs) return;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch: prefs hydrate from the server after mount
      setSettings((prev) => ({
        ...prev,
        tooltipsEnabled: prefs.tooltipsEnabled,
        vimModeEnabled: prefs.vimModeEnabled,
        foldingEnabled: prefs.foldingEnabled,
        autocompleteEnabled: prefs.autocompleteEnabled,
        bracketMatchingEnabled: prefs.bracketMatchingEnabled,
        visualModeEnabled: prefs.visualModeEnabled,
        autoCompileEnabled: prefs.autoCompileEnabled,
      }));
      setInitialPrefs(prefs);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Project settings (mainFilePath, compilerEngine) — server-backed so every
  // collaborator sees the same values instead of each browser guessing its
  // own; see api/project-settings/route.ts. Live-refreshed by the
  // remoteProjectSettingsVersionKey watch further down.
  const loadProjectSettings = useCallback(async () => {
    try {
      const res = await fetch(withProject("/api/project-settings"));
      const data = await res.json();
      if (data.settings) {
        setSettings((prev) => ({
          ...prev,
          mainFilePath: data.settings.mainFilePath ?? prev.mainFilePath,
          compilerEngine: data.settings.compilerEngine ?? prev.compilerEngine,
        }));
      }
    } catch (err) {
      console.error("Failed to load project settings", err);
    }
  }, [withProject]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data-fetch on mount; loadProjectSettings only calls setState after awaiting fetch, so it is not the synchronous set the rule targets
    void loadProjectSettings();
  }, [loadProjectSettings]);

  // Restore sidebar open state from localStorage, then reveal the editor (hide skeleton).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedSidebar = localStorage.getItem("somescript-sidebar-open");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- SSR-safe: hydrate layout from localStorage after mount
    if (savedSidebar !== null) setIsLeftSidebarOpen(savedSidebar === "true");
    setMounted(true);

    // After the layout is restored from localStorage, ensure the code panel is never
    // stuck collapsed on load. A brief rAF delay lets react-resizable-panels finish
    // its own restoration before we inspect / correct the panel state.
    const raf = requestAnimationFrame(() => {
      if (codePanelRef.current?.isCollapsed()) {
        codePanelRef.current.expand();
      }
    });
    return () => cancelAnimationFrame(raf);
    // codePanelRef is a stable ref — safe to omit from deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist sidebar open state whenever it changes (post-mount to avoid clobbering the stored value).
  useEffect(() => {
    if (mounted) localStorage.setItem("somescript-sidebar-open", String(isLeftSidebarOpen));
  }, [isLeftSidebarOpen, mounted]);

  // Arrow-key navigation for the sidebar tablist. Roles without this would
  // announce "tab" to a screen reader while not behaving like one.
  const handleTabKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      const i = SIDEBAR_TABS.findIndex((t) => t.id === activeTab);
      const next = SIDEBAR_TABS[(i + dir + SIDEBAR_TABS.length) % SIDEBAR_TABS.length];
      setActiveTab(next.id);
      document.getElementById(`sidebar-tab-${next.id}`)?.focus();
    },
    [activeTab],
  );

  const saveSettings = useCallback(
    (newSettings: typeof settings) => {
      setSettings(newSettings);

      if (projectId) {
        // Partial update — lastOpenFile (written independently from
        // handleFileSelect) is merged server-side, not overwritten here.
        void saveEditorPrefs(projectId, {
          tooltipsEnabled: newSettings.tooltipsEnabled,
          vimModeEnabled: newSettings.vimModeEnabled,
          foldingEnabled: newSettings.foldingEnabled,
          autocompleteEnabled: newSettings.autocompleteEnabled,
          bracketMatchingEnabled: newSettings.bracketMatchingEnabled,
          visualModeEnabled: newSettings.visualModeEnabled,
          autoCompileEnabled: newSettings.autoCompileEnabled,
        });
      }

      fetch("/api/project-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          settings: {
            mainFilePath: newSettings.mainFilePath,
            compilerEngine: newSettings.compilerEngine,
          },
        }),
      })
        .then((r) => {
          if (r.ok) collab.notifyProjectSettingsChanged();
          else toast.error("Failed to save project settings");
        })
        .catch(() => toast.error("Failed to save project settings"));
    },
    [projectId, collab],
  );

  const handleToggleVisualMode = useCallback(() => {
    saveSettings({ ...settings, visualModeEnabled: !settings.visualModeEnabled });
  }, [settings, saveSettings]);

  // Recursively collect all .tex files in project
  const getTexFiles = useCallback((nodes: FileNode[]): string[] => {
    const files: string[] = [];
    const traverse = (list: FileNode[]) => {
      for (const node of list) {
        if (node.isDir && node.children) {
          traverse(node.children);
        } else if (!node.isDir && node.name.endsWith(".tex")) {
          files.push(node.path);
        }
      }
    };
    traverse(nodes);
    return files;
  }, []);

  // Query the official synctex CLI (via /api/synctex -> compiler) per sync request.
  // type "view": { texRelativePath, line } -> { records }; type "edit": { page, x, y } -> { input, line }.
  // Return shape mirrors SynctexQuery in components/editor/pdf-preview.tsx.
  const synctexQuery = useCallback(
    async (
      query: Record<string, unknown>,
    ): Promise<{
      records?: {
        page: number;
        x: number;
        y: number;
        h: number;
        v: number;
        W: number;
        H: number;
      }[];
      input?: string;
      line?: number;
    } | null> => {
      if (!compiledPath) return null;
      try {
        const res = await fetch("/api/synctex", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId, path: compiledPath, ...query }),
        });
        if (!res.ok) return null;
        return await res.json();
      } catch (err) {
        console.warn("SyncTeX query failed:", err);
        return null;
      }
    },
    [projectId, compiledPath],
  );

  // Chat History / Multi-thread states — persisted server-side, per signed-in
  // user, via lib/eve-threads-storage.ts (see lib/eve-threads-client.ts for
  // the fetch wrappers). No client cache: cloud is the sole source of truth.
  const [threads, setThreads] = useState<ThreadMeta[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>("");
  const [showHistory, setShowHistory] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;

    const syncThreads = async () => {
      if (typeof window === "undefined") return;
      await migrateLocalEveThreads(projectId);
      if (cancelled) return;

      const index = await fetchThreadIndex(projectId).catch(() => ({
        threads: [] as ThreadMeta[],
        activeThreadId: "",
      }));
      if (cancelled) return;

      let currentList = index.threads;
      let currentActiveId = index.activeThreadId;

      // If no threads exist, generate a default one
      if (currentList.length === 0) {
        const defaultId =
          typeof crypto !== "undefined"
            ? crypto.randomUUID()
            : Math.random().toString(36).substring(2);
        currentList = [{ id: defaultId, title: "New Chat", createdAt: Date.now() }];
        currentActiveId = defaultId;
        await saveThreadIndex(projectId, { threads: currentList, activeThreadId: currentActiveId });
      } else if (!currentList.some((t) => t.id === currentActiveId)) {
        // Active id missing or pointing at a deleted thread: fall back to the
        // first thread. An empty id leaves <EveThread> unmounted, which
        // silently drops "somescript:attach-to-chat" events (no composer to
        // receive them).
        currentActiveId = currentList[0].id;
        await saveThreadIndex(projectId, { threads: currentList, activeThreadId: currentActiveId });
      }

      if (cancelled) return;
      setThreads(currentList);
      setActiveThreadId(currentActiveId);
    };

    void syncThreads();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const handleNewChat = useCallback(() => {
    const newId =
      typeof crypto !== "undefined" ? crypto.randomUUID() : Math.random().toString(36).substring(2);
    const newThread = { id: newId, title: "New Chat", createdAt: Date.now() };
    const updatedList = [newThread, ...threads];
    setThreads(updatedList);
    setActiveThreadId(newId);
    setShowHistory(false);
    void saveThreadIndex(projectId, { threads: updatedList, activeThreadId: newId });
  }, [threads, projectId]);

  const handleSwitchChat = useCallback(
    (id: string) => {
      setActiveThreadId(id);
      setShowHistory(false);
      void saveThreadIndex(projectId, { threads, activeThreadId: id });
    },
    [threads, projectId],
  );

  const handleDeleteChat = useCallback(
    (id: string, e: React.MouseEvent) => {
      e.stopPropagation();
      const updatedList = threads.filter((t) => t.id !== id);
      void deleteCloudThread(projectId, id);

      let nextActiveId = activeThreadId;
      if (activeThreadId === id) {
        if (updatedList.length > 0) {
          nextActiveId = updatedList[0].id;
        } else {
          const newId =
            typeof crypto !== "undefined"
              ? crypto.randomUUID()
              : Math.random().toString(36).substring(2);
          const newThread = { id: newId, title: "New Chat", createdAt: Date.now() };
          updatedList.push(newThread);
          nextActiveId = newId;
        }
      }

      setThreads(updatedList);
      setActiveThreadId(nextActiveId);
      void saveThreadIndex(projectId, { threads: updatedList, activeThreadId: nextActiveId });
    },
    [threads, activeThreadId, projectId],
  );

  // Eve names the thread after the first user message (see the title-write
  // effect in hooks/use-eve-runtime.ts) — this is where that candidate title
  // actually gets applied. Guarded so a user's manual rename (once that UI
  // exists) is never clobbered by a late-arriving default title.
  const handleTitleChange = useCallback(
    (title: string) => {
      setThreads((prev) => {
        const idx = prev.findIndex((t) => t.id === activeThreadId);
        if (idx === -1) return prev;
        const current = prev[idx].title;
        if (current !== "New Chat" && !current.startsWith("[projectId:")) return prev;
        const updated = prev.map((t) => (t.id === activeThreadId ? { ...t, title } : t));
        void saveThreadIndex(projectId, { threads: updated, activeThreadId });
        return updated;
      });
    },
    [activeThreadId, projectId],
  );

  // Resizable Panel Refs & States
  const codePanelRef = useRef<PanelImperativeHandle>(null);
  const pdfPanelRef = useRef<PanelImperativeHandle>(null);
  const terminalPanelRef = useRef<PanelImperativeHandle>(null);
  const [isCodeCollapsed, setIsCodeCollapsed] = useState<boolean>(false);
  const [isPdfCollapsed, setIsPdfCollapsed] = useState<boolean>(false);
  const [isTerminalCollapsed, setIsTerminalCollapsed] = useState<boolean>(false);
  const [isAnimatingTerminal, setIsAnimatingTerminal] = useState<boolean>(false);
  const [isAnimatingPdf, setIsAnimatingPdf] = useState<boolean>(false);

  // Mobile has no room for resizable split panes: below the mobile breakpoint, the
  // center content renders exactly one of these full-screen instead, and the
  // persisted resizable-panel layout (verticalLayout/horizontalLayout below) is
  // never mounted, so it's never read from or written to localStorage.
  const isMobile = useIsMobile();
  const [mobileView, setMobileView] = useState<"code" | "pdf" | "terminal">("code");

  // CodeMirror instance & History States
  const editorViewRef = useRef<EditorView | null>(null);
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const [canUndo, setCanUndo] = useState<boolean>(false);
  const [canRedo, setCanRedo] = useState<boolean>(false);
  // Comma-joined formats the caret sits inside (e.g. "bold,math"); a stable string
  // so React skips re-rendering the toolbar when the format context is unchanged.
  const [activeFormatKey, setActiveFormatKey] = useState<string>("");
  const [paragraphStyle, setParagraphStyle] = useState<ParagraphStyle>("normal");
  const [listKind, setListKind] = useState<ListKind | null>(null);

  const handleUpdate = useCallback(
    (update: ViewUpdate) => {
      if (update.docChanged || update.selectionSet) {
        const view = editorViewRef.current;
        if (view) {
          setCanUndo(undoDepth(view.state) > 0);
          setCanRedo(redoDepth(view.state) > 0);
          setActiveFormatKey(activeFormats(view.state));
          setParagraphStyle(getParagraphStyle(view.state));
          setListKind(getListKind(view.state));
          // Publish our live caret into awareness so peers can jump to it.
          if (contentBound) {
            const { anchor, head } = view.state.selection.main;
            collab.setCursor({
              selection: { anchor, head },
              cursorLine: view.state.doc.lineAt(head).number,
            });
          }
        }
      }

      // Optimistically drop a gutter error marker the moment its own line gets
      // edited — a real re-check only happens on the next compile, but this
      // makes the marker feel responsive to "you're fixing it" instead of
      // sitting there stale until you hit Compile again.
      if (update.docChanged) {
        const relPath = selectedPath ? toProjectRelative(selectedPath) : null;
        setCompileErrors((prev) => {
          if (!relPath || prev.length === 0) return prev;
          const remaining = prev.filter((err) => {
            if (err.file !== relPath) return true;
            if (err.line < 1 || err.line > update.startState.doc.lines) return true;
            const { from, to } = update.startState.doc.line(err.line);
            return !update.changes.touchesRange(from, to);
          });
          if (remaining.length === prev.length) return prev;
          if (remaining.length === 0) setHasCompileError(false);
          return remaining;
        });
      }
    },
    [selectedPath, toProjectRelative, contentBound, collab],
  );

  // Pushes the current compileErrors into the CodeMirror gutter (via
  // @codemirror/lint's lintGutter, added in useCodeMirrorExtensions) whenever
  // the error set changes or the user switches to a different file — only
  // errors for the currently-open file get a marker.
  useEffect(() => {
    const view = editorViewRef.current;
    if (!view) return;
    const relPath = selectedPath ? toProjectRelative(selectedPath) : null;
    const diagnostics: Diagnostic[] = relPath
      ? compileErrors
          .filter((err) => err.file === relPath)
          .map((err) => {
            const lineNum = Math.min(Math.max(err.line, 1), view.state.doc.lines);
            const { from, to } = view.state.doc.line(lineNum);
            return { from, to, severity: "error", message: err.message };
          })
      : [];
    view.dispatch(setDiagnostics(view.state, diagnostics));
  }, [compileErrors, selectedPath, toProjectRelative]);

  // Double-click in the editor jumps the PDF to that line (forward SyncTeX).
  // The `nonce` lets the same line re-trigger a scroll on a repeat double-click.
  // `frac` = how far into the source line the click was — a wrapped paragraph is one
  // source line, so this picks the right typeset line within its y-range in the PDF.
  const handleSyncToPdf = useCallback(() => {
    const view = editorViewRef.current;
    if (!view) return;
    try {
      const head = view.state.selection.main.head;
      const lineObj = view.state.doc.lineAt(head);
      const frac = lineObj.length > 0 ? (head - lineObj.from) / lineObj.length : 0;
      setPdfSyncRequest({ line: lineObj.number, frac, nonce: Date.now() });
    } catch {
      // ignore
    }
  }, []);

  const handleUndo = useCallback(() => {
    if (editorViewRef.current) {
      undo(editorViewRef.current);
      editorViewRef.current.focus();
    }
  }, []);

  const handleRedo = useCallback(() => {
    if (editorViewRef.current) {
      redo(editorViewRef.current);
      editorViewRef.current.focus();
    }
  }, []);

  const handleInsertText = useCallback((text: string, cursorOffset = 0) => {
    const view = editorViewRef.current;
    if (!view) return;
    wrapInsert(view, text, cursorOffset);
  }, []);

  const handlePdfDoubleClick = useCallback(() => {
    const codePanel = codePanelRef.current;
    const pdfPanel = pdfPanelRef.current;
    if (!codePanel || !pdfPanel) return;

    setIsAnimatingPdf(true);
    const isCodeClosed = codePanel.isCollapsed();
    const isPdfClosed = pdfPanel.isCollapsed();

    if (!isCodeClosed && !isPdfClosed) {
      // Both open: collapse PDF (show code only)
      pdfPanel.collapse();
    } else if (!isCodeClosed && isPdfClosed) {
      // Code only: collapse code, expand PDF (show PDF only)
      pdfPanel.expand();
      codePanel.collapse();
    } else {
      // PDF only: expand code (show both)
      codePanel.expand();
    }
    setTimeout(() => setIsAnimatingPdf(false), 300);
  }, []);

  const handleTerminalDoubleClick = useCallback(() => {
    const panel = terminalPanelRef.current;
    if (!panel) return;
    setIsAnimatingTerminal(true);
    if (panel.isCollapsed()) {
      panel.expand();
    } else {
      panel.collapse();
    }
    setTimeout(() => setIsAnimatingTerminal(false), 300);
  }, []);

  // Right-click → "Add to chat". Attaches the selection (or the whole file when
  // nothing is selected) as a composer chip named "path:from-to", so the agent
  // gets the code *and* where it lives instead of having to grep for it.
  const [hasEditorSelection, setHasEditorSelection] = useState<boolean>(false);

  const handleSendCodeToChat = useCallback(() => {
    const view = editorViewRef.current;
    if (!view || !selectedPath) return;

    const { from, to } = view.state.selection.main;
    const rel = toProjectRelative(selectedPath);
    const text = from === to ? view.state.doc.toString() : view.state.sliceDoc(from, to);
    if (!text.trim()) return;

    // `to` sitting at column 0 belongs to the previous line, not the next one.
    const name =
      from === to
        ? rel
        : `${rel}:${view.state.doc.lineAt(from).number}-${view.state.doc.lineAt(Math.max(from, to - 1)).number}`;

    setIsLeftSidebarOpen(true);
    setActiveTab("chat");
    window.dispatchEvent(new CustomEvent("somescript:attach-to-chat", { detail: { name, text } }));
  }, [selectedPath, toProjectRelative]);

  // Right-click → "Create task". Unlike handleSendCodeToChat, hands the selection to the
  // tasks panel directly via ref — no event bus needed, TasksPanel is a direct child of
  // this component (unlike the chat composer, which lives inside <EveThread>).
  const handleCreateTask = useCallback((text: string, source?: Task["source"]) => {
    setIsLeftSidebarOpen(true);
    setActiveTab("tasks");
    tasksPanelRef.current?.addTask(text, source);
  }, []);

  const handleCreateTaskFromSelection = useCallback(() => {
    const view = editorViewRef.current;
    if (!view || !selectedPath) return;
    const { from, to } = view.state.selection.main;
    if (from === to) return;
    const text = view.state.sliceDoc(from, to);
    if (!text.trim()) return;
    handleCreateTask(text.trim(), {
      path: toProjectRelative(selectedPath),
      line: view.state.doc.lineAt(from).number,
      endLine: view.state.doc.lineAt(Math.max(from, to - 1)).number,
    });
  }, [selectedPath, toProjectRelative, handleCreateTask]);

  // The context menu replaces the browser's native one, so the clipboard basics
  // have to be re-served on top of the async Clipboard API.
  const handleClipboard = useCallback(async (cut: boolean) => {
    const view = editorViewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    if (from === to) return;
    try {
      // Delete only once the text is safely on the clipboard: a rejected write
      // followed by an unconditional cut would destroy it with no copy anywhere.
      await navigator.clipboard.writeText(view.state.sliceDoc(from, to));
      if (cut) {
        view.dispatch({ changes: { from, to, insert: "" }, userEvent: "delete.cut" });
      }
    } catch {
      // Clipboard blocked: nothing copied, so nothing cut either.
    }
    view.focus();
  }, []);

  const handlePasteFromClipboard = useCallback(async () => {
    const view = editorViewRef.current;
    if (!view) return;
    view.focus();
    try {
      const text = await navigator.clipboard.readText();
      if (text) handleInsertText(text);
    } catch {
      // ponytail: readText needs the clipboard-read permission and Firefox never
      // grants it to page scripts. Focus is already back in the editor, so the
      // ⌘V the menu advertises still works. Revisit only if that trips people up.
    }
  }, [handleInsertText]);

  const handleSelectAll = useCallback(() => {
    const view = editorViewRef.current;
    if (!view) return;
    selectAll(view);
    view.focus();
  }, []);

  const handleSendTerminalToChat = useCallback(
    (customText?: string) => {
      let textToSend: string;
      let filename: string;

      if (typeof customText === "string" && customText.trim()) {
        textToSend = customText.trim();
        filename = `error-${new Date().toTimeString().slice(0, 8).replace(/:/g, "-")}.log`;
      } else {
        // ponytail: last 300 lines, ANSI stripped — full Tectonic logs are megabytes
        // of context. Bump/summarize if the agent starts missing earlier errors.
        // oxlint-disable-next-line no-control-regex -- ESC is intentional: this strips ANSI color codes.
        const clean = terminalOutput.replace(/\u001B\[[0-9;]*m/g, "");
        const lines = clean.split("\n");
        textToSend = lines.length > 300 ? `…(truncated)\n${lines.slice(-300).join("\n")}` : clean;
        filename = `terminal-${new Date().toTimeString().slice(0, 8).replace(/:/g, "-")}.log`;
      }

      setIsLeftSidebarOpen(true);
      setActiveTab("chat");
      window.dispatchEvent(
        new CustomEvent("somescript:attach-to-chat", {
          detail: {
            name: filename,
            text: textToSend.trim(),
          },
        }),
      );
    },
    [terminalOutput],
  );

  /**
   * The one place the editor buffer is written to disk. Returns false without
   * writing when there is nothing to save, or when the buffer does not belong
   * to the selected file yet — never write a buffer to a path it wasn't loaded
   * from, or the file gets truncated/clobbered.
   */
  const saveCurrentFile = useCallback(async (): Promise<boolean> => {
    const {
      selectedPath: savePath,
      editedCode: saveEditedCode,
      currentCode: saveCurrentCode,
    } = stateRef.current;
    if (!savePath) return false;
    if (loadedPathRef.current !== savePath) return false;
    if (saveEditedCode === saveCurrentCode) return false;

    // Last line of defense against the collaboration wipe: never let an empty
    // buffer overwrite a file that has content on disk while collab is on. A
    // desynced CRDT bind can blank the editor, and persisting that blanking is
    // what actually destroys the file. Only applies with collab enabled, so
    // clearing a file normally still works.
    if (collabEnabled && saveEditedCode.length === 0 && saveCurrentCode.length > 0) {
      console.warn(`[collab] refused to overwrite ${savePath} with an empty buffer`);
      return false;
    }

    setSaveStatus("saving");
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          action: "save",
          path: savePath,
          content: saveEditedCode,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setSaveStatus("unsaved");
        return false;
      }
      setCurrentCode(saveEditedCode);
      stateRef.current = { ...stateRef.current, currentCode: saveEditedCode };
      setSaveStatus("saved");
      return true;
    } catch (err) {
      console.error("Failed to save file content", err);
      setSaveStatus("unsaved");
      return false;
    }
  }, [projectId, collabEnabled]);

  // Handle file selection
  const handleFileSelect = useCallback(
    async (path: string) => {
      path = toProjectRelative(path);
      // Already open: nothing to load. Re-selecting would reload the PDF (new t= URL),
      // which unloads/reloads the document — the preview "disappears" and scroll resets —
      // and the content re-fetch races the pendingLineJump cursor jump.
      if (path === selectedPath) return;
      await saveCurrentFile();

      setSelectedPath(path);
      selectingPathRef.current = path;
      // Mirror the selection into stateRef now, not when React commits it. The stale-body check
      // below compares against stateRef, and the content fetch can answer before React has
      // rendered this update and run the effect that syncs the mirror (a local server answers in
      // a millisecond; a busy page, such as the first paint of a project, takes far longer). A
      // lagging mirror made that check discard the file's own content, leaving a blank editor
      // that autosave and auto-compile then ignored for good (loadedPathRef never matched).
      stateRef.current = { ...stateRef.current, selectedPath: path };
      // Partial update — merged server-side with the settings toggles saved
      // independently from saveSettings, so neither clobbers the other.
      if (projectId) void saveEditorPrefs(projectId, { lastOpenFile: path });

      const mode = getViewMode(path);
      setViewMode(mode);

      if (mode === "image") {
        // Image files: no text to load, clear the PDF pane
        setPdfUrl(null);
        loadedPathRef.current = path;
        setCurrentCode("");
        setEditedCode("");
        return;
      }

      if (mode === "pdf-standalone") {
        // Show the PDF in the right PDF pane (same mechanism as compiled PDFs)
        const url = withProject(
          `${window.location.origin}/api/files?path=${encodeURIComponent(path)}&t=${Date.now()}`,
        );
        setPdfUrl(url);
        loadedPathRef.current = path;
        setCurrentCode("");
        setEditedCode("");
        // Expand PDF pane if it was collapsed (desktop) / switch to it (mobile)
        if (pdfPanelRef.current?.isCollapsed()) {
          pdfPanelRef.current.expand();
        }
        setMobileView("pdf");
        return;
      }

      if (path.endsWith(".tex")) {
        const pdfPath = path.replace(/\.tex$/, ".pdf");
        const previewPath = `.preview-cache/${pdfPath}`;
        fetch(withProject(`/api/files?path=${encodeURIComponent(previewPath)}`))
          .then((res) => {
            if (res.ok) {
              setPdfUrl(
                withProject(
                  `${window.location.origin}/api/files?path=${encodeURIComponent(previewPath)}&t=${Date.now()}`,
                ),
              );
            } else {
              setPdfUrl(null);
            }
          })
          .catch(() => setPdfUrl(null));
      } else {
        setPdfUrl(null);
      }

      try {
        const res = await fetch(withProject(`/api/files?path=${encodeURIComponent(path)}`));
        const data = await res.json();
        // Selection moved again while this was in flight (rapid A→B clicks) —
        // drop the stale body or B's editor would show A's content.
        if (stateRef.current.selectedPath !== path) return;
        if (data.unsupported) {
          loadedPathRef.current = path;
          setViewMode("unsupported");
          setCurrentCode("");
          setEditedCode("");
          setSaveStatus("saved");
          return;
        }
        if (data.content !== undefined) {
          loadedPathRef.current = path;
          setCurrentCode(data.content);
          setEditedCode(data.content);
          setCurrentLanguage(getLanguageFromPath(path));
          setSaveStatus("saved");
        }
      } catch (err) {
        console.error("Failed to read file", err);
      }
    },
    [selectedPath, projectId, withProject, toProjectRelative, saveCurrentFile],
  );

  const handleJumpToCollaborator = useCallback(
    (collaborator: Collaborator) => {
      if (!collaborator.activeFile) return;

      if (collaborator.activeFile !== selectedPath) {
        void handleFileSelect(collaborator.activeFile);
      }

      toast.info(`Jumping to ${collaborator.user.name}'s location in ${collaborator.activeFile}`);

      setTimeout(() => {
        const view = editorViewRef.current;
        if (!view) return;

        try {
          if (collaborator.selection?.head !== undefined && collaborator.selection.head !== null) {
            const pos = Math.min(collaborator.selection.head, view.state.doc.length);
            view.dispatch({
              selection: { anchor: pos, head: pos },
              effects: EditorView.scrollIntoView(pos, { y: "center" }),
            });
            view.focus();
          } else if (collaborator.cursorLine !== undefined) {
            const lineObj = view.state.doc.line(
              Math.min(collaborator.cursorLine, view.state.doc.lines),
            );
            view.dispatch({
              selection: { anchor: lineObj.from, head: lineObj.to },
              effects: EditorView.scrollIntoView(lineObj.from, { y: "center" }),
            });
            view.focus();
          }
        } catch (e) {
          console.error("Error jumping to collaborator location:", e);
        }
      }, 150);
    },
    [selectedPath, handleFileSelect],
  );

  // Load file tree
  const refreshWorkspace = useCallback(async () => {
    try {
      const res = await fetch(withProject("/api/files"));
      const data = await res.json();
      if (data.tree) {
        setFileTree(data.tree);
        toast.dismiss("file-tree-error");
        return;
      }
      throw new Error(data.error || `HTTP ${res.status}`);
    } catch (err) {
      console.error("Failed to load file tree", err);
      // Without this a storage/auth failure just leaves an empty tree, which
      // reads as "this project has no files".
      toast.error("Couldn't load project files", {
        id: "file-tree-error",
        description: "The file service didn't respond correctly. Try again in a moment.",
        duration: Infinity,
        action: { label: "Retry", onClick: () => void refreshWorkspace() },
      });
    }
  }, [withProject]);

  const remoteFileTreeVersionKey = useMemo(
    () => versionKey(collab.collaborators, FILE_TREE_VERSION_FIELD),
    [collab.collaborators],
  );
  const lastRemoteFileTreeVersionKey = useRef("");

  useEffect(() => {
    const previousKey = lastRemoteFileTreeVersionKey.current;
    lastRemoteFileTreeVersionKey.current = remoteFileTreeVersionKey;
    if (!remoteFileTreeVersionKey || previousKey === remoteFileTreeVersionKey) return;
    void refreshWorkspace();
  }, [refreshWorkspace, remoteFileTreeVersionKey]);

  // Same shape as the file-tree watch above, for the tasks panel's
  // notifyTasksChanged (use-collaboration.ts) — it has no CRDT to sync via,
  // so a peer's save can only be surfaced as "go refetch."
  const remoteTaskListVersionKey = useMemo(
    () => versionKey(collab.collaborators, TASK_LIST_VERSION_FIELD),
    [collab.collaborators],
  );
  const lastRemoteTaskListVersionKey = useRef("");

  useEffect(() => {
    const previousKey = lastRemoteTaskListVersionKey.current;
    lastRemoteTaskListVersionKey.current = remoteTaskListVersionKey;
    if (!remoteTaskListVersionKey || previousKey === remoteTaskListVersionKey) return;
    tasksPanelRef.current?.refresh();
  }, [remoteTaskListVersionKey]);

  // Same shape again, for mainFilePath/compilerEngine (api/project-settings/route.ts).
  const remoteProjectSettingsVersionKey = useMemo(
    () => versionKey(collab.collaborators, PROJECT_SETTINGS_VERSION_FIELD),
    [collab.collaborators],
  );
  const lastRemoteProjectSettingsVersionKey = useRef("");

  useEffect(() => {
    const previousKey = lastRemoteProjectSettingsVersionKey.current;
    lastRemoteProjectSettingsVersionKey.current = remoteProjectSettingsVersionKey;
    if (!remoteProjectSettingsVersionKey || previousKey === remoteProjectSettingsVersionKey) return;
    void loadProjectSettings();
  }, [remoteProjectSettingsVersionKey, loadProjectSettings]);

  // Reload current file content (defined before handleReplaceAll, which uses it)
  const refreshCurrentFile = useCallback(async () => {
    if (!selectedPath) return;
    // Skip binary files — PDFs and images are served as raw bytes, not JSON
    const mode = getViewMode(selectedPath);
    if (mode === "pdf-standalone" || mode === "image") return;
    try {
      const res = await fetch(withProject(`/api/files?path=${encodeURIComponent(selectedPath)}`));
      const data = await res.json();
      // Selection moved while this was in flight (e.g. Eve opened the file it
      // just wrote) — dropping the stale body keeps content matching the tab.
      if (stateRef.current.selectedPath !== selectedPath) return;
      // Never replace a buffer that became dirty while the reload was in flight.
      // The caller saves before search replacement, but the user can still type
      // during the network round trip.
      if (stateRef.current.editedCode !== stateRef.current.currentCode) return;
      if (data.content !== undefined) {
        loadedPathRef.current = selectedPath;
        setCurrentCode(data.content);
        setEditedCode(data.content);
        setCurrentLanguage(getLanguageFromPath(selectedPath));
        setSaveStatus("saved");
      }
    } catch (err) {
      console.error("Failed to reload file content", err);
    }
  }, [selectedPath, withProject]);

  const handleSelectMatch = useCallback(
    (filePath: string, line: number) => {
      // Normalize here too so pendingLineJump.path always matches the (normalized) selectedPath;
      // a mismatch means the editor jump silently never fires.
      const rel = toProjectRelative(filePath);
      setPendingLineJump({ path: rel, line });
      void handleFileSelect(rel);
      setMobileView("code");
    },
    [handleFileSelect, toProjectRelative],
  );

  const handleSelectPdfPage = useCallback((page: number) => {
    if (pdfPanelRef.current?.isCollapsed()) pdfPanelRef.current.expand();
    setMobileView("pdf");
    setPdfSyncRequest({ page, nonce: Date.now() });
  }, []);

  const ensureCurrentFileSavedBeforeExternalWrite = useCallback(
    async (filePath: string): Promise<boolean> => {
      const snapshot = stateRef.current;
      if (
        snapshot.selectedPath !== filePath ||
        loadedPathRef.current !== filePath ||
        snapshot.editedCode === snapshot.currentCode
      ) {
        return true;
      }

      const saved = await saveCurrentFile();
      if (saved) return true;

      const latest = stateRef.current;
      if (latest.selectedPath === filePath && latest.editedCode !== latest.currentCode) {
        toast.error("Save your edits before replacing a search result");
        return false;
      }
      return true;
    },
    [saveCurrentFile],
  );

  const handleReplace = useCallback(
    async (match: SearchResult, replaceText: string, replaceSearchState: SearchState) => {
      try {
        if (!(await ensureCurrentFileSavedBeforeExternalWrite(match.fileId))) return;
        const res = await fetch("/api/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId,
            query: replaceSearchState.query,
            replaceText,
            matchCase: replaceSearchState.options.matchCase,
            matchWholeWord: replaceSearchState.options.matchWholeWord,
            useRegex: replaceSearchState.options.useRegex,
            scope: replaceSearchState.options.scope,
            startLine: replaceSearchState.options.startLine,
            endLine: replaceSearchState.options.endLine,
            selectedPath: selectedPath || "",
            target: {
              fileId: match.fileId,
              line: match.line,
              matchIndex: match.matchIndex,
              lineText: match.text,
            },
          }),
        });
        const data = await res.json();
        if (!data.success) {
          toast.error(data.error || "Could not replace this match");
          return;
        }

        void refreshWorkspace();
        if (
          selectedPath &&
          Array.isArray(data.modifiedFiles) &&
          data.modifiedFiles.includes(selectedPath)
        ) {
          void refreshCurrentFile();
        }
        searchPanelRef.current?.refresh();
      } catch (err) {
        console.error(err);
        toast.error("Could not replace this match");
      }
    },
    [
      projectId,
      selectedPath,
      refreshWorkspace,
      refreshCurrentFile,
      ensureCurrentFileSavedBeforeExternalWrite,
    ],
  );

  const handleReplaceAll = useCallback(
    async (replaceText: string, replaceSearchState: SearchState) => {
      try {
        if (selectedPath && !(await ensureCurrentFileSavedBeforeExternalWrite(selectedPath)))
          return;
        const res = await fetch("/api/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId,
            query: replaceSearchState.query,
            replaceText,
            matchCase: replaceSearchState.options.matchCase,
            matchWholeWord: replaceSearchState.options.matchWholeWord,
            useRegex: replaceSearchState.options.useRegex,
            scope: replaceSearchState.options.scope,
            startLine: replaceSearchState.options.startLine,
            endLine: replaceSearchState.options.endLine,
            selectedPath: selectedPath || "",
          }),
        });
        const data = await res.json();
        if (Array.isArray(data.modifiedFiles) && data.modifiedFiles.length > 0) {
          void refreshWorkspace();
          if (selectedPath && data.modifiedFiles.includes(selectedPath)) {
            void refreshCurrentFile();
          }
        }
        searchPanelRef.current?.refresh();
        if (!data.success) {
          toast.error(data.error || "Some files could not be replaced");
          return;
        }
      } catch (err) {
        console.error(err);
      }
    },
    [
      projectId,
      selectedPath,
      refreshWorkspace,
      refreshCurrentFile,
      ensureCurrentFileSavedBeforeExternalWrite,
    ],
  );

  const handleSearchChange = useCallback(
    (
      query: string,
      options: { matchCase: boolean; matchWholeWord: boolean; useRegex: boolean },
    ) => {
      setSearchState((previous) => ({
        query,
        options: { ...previous.options, ...options },
      }));
    },
    [],
  );

  const handleCreateResourceSubmit = useCallback(
    async (isDir: boolean) => {
      let targetPath = newItemName.trim();
      if (!targetPath) {
        const baseName = isDir ? "untitled-folder" : "untitled.tex";
        targetPath = baseName;

        let counter = 1;
        while (nodeNameExists(targetPath, fileTree)) {
          if (isDir) {
            targetPath = `untitled-folder-${counter}`;
          } else {
            targetPath = `untitled-${counter}.tex`;
          }
          counter++;
        }
      }

      try {
        const res = await fetch("/api/files", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId, action: "create", path: targetPath, isDir }),
        });
        const data = await res.json();
        if (data.success) {
          setNewItemName("");
          collab.notifyFileTreeChanged();
          void refreshWorkspace();
        }
      } catch (err) {
        console.error("Failed to create resource", err);
      }
    },
    [projectId, newItemName, fileTree, refreshWorkspace, collab],
  );

  const handleFileMove = useCallback(
    async (oldPath: string, newPath: string) => {
      try {
        const res = await fetch("/api/files", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId, action: "move", oldPath, newPath }),
        });
        const data = await res.json();
        if (data.success) {
          if (selectedPath === oldPath) {
            setSelectedPath(newPath);
          }
          collab.notifyFileTreeChanged();
          void refreshWorkspace();
        }
      } catch (err) {
        console.error("Failed to move file", err);
      }
    },
    [projectId, selectedPath, refreshWorkspace, collab],
  );

  const [deletePath, setDeletePath] = useState<string | null>(null);

  const handleFileDelete = useCallback(
    async (path: string) => {
      try {
        const res = await fetch("/api/files", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId, action: "delete", path }),
        });
        const data = await res.json();
        if (data.success) {
          if (selectedPath === path) {
            loadedPathRef.current = null;
            setSelectedPath("");
            setCurrentCode("// Select a file to view content");
            setEditedCode("");
          }
          collab.notifyFileTreeChanged();
          void refreshWorkspace();
        }
      } catch (err) {
        console.error("Failed to delete file", err);
      }
    },
    [projectId, selectedPath, refreshWorkspace, collab],
  );

  const handleFileDuplicate = useCallback(
    async (path: string) => {
      const exists = (candidate: string, nodes: FileNode[]): boolean => {
        for (const n of nodes) {
          if (n.path === candidate) return true;
          if (n.children && exists(candidate, n.children)) return true;
        }
        return false;
      };

      const findNode = (candidate: string, nodes: FileNode[]): FileNode | undefined => {
        for (const n of nodes) {
          if (n.path === candidate) return n;
          if (n.children) {
            const found = findNode(candidate, n.children);
            if (found) return found;
          }
        }
        return undefined;
      };

      const lastSlash = path.lastIndexOf("/");
      const dir = lastSlash >= 0 ? path.slice(0, lastSlash) : "";
      const name = lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
      const isDir = findNode(path, fileTree)?.isDir ?? false;
      const dotIdx = isDir ? -1 : name.lastIndexOf(".");
      const base = dotIdx > 0 ? name.slice(0, dotIdx) : name;
      const ext = dotIdx > 0 ? name.slice(dotIdx) : "";

      let candidateName = `${base} copy${ext}`;
      let counter = 2;
      while (exists(dir ? `${dir}/${candidateName}` : candidateName, fileTree)) {
        candidateName = `${base} copy ${counter}${ext}`;
        counter++;
      }
      const newPath = dir ? `${dir}/${candidateName}` : candidateName;

      try {
        const res = await fetch("/api/files", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId, action: "copy", path, newPath }),
        });
        const data = await res.json();
        if (data.success) {
          collab.notifyFileTreeChanged();
          void refreshWorkspace();
        }
      } catch (err) {
        console.error("Failed to duplicate file", err);
      }
    },
    [projectId, fileTree, refreshWorkspace, collab],
  );

  const handleFileDownload = useCallback(
    (path: string) => {
      const url = withProject(`/api/files?path=${encodeURIComponent(path)}&download=1`);
      const link = document.createElement("a");
      link.href = url;
      link.download = path.split("/").pop() || path;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    },
    [withProject],
  );

  const handleUploadFiles = useCallback(
    async (files: FileList, targetDir: string): Promise<string[]> => {
      if (isUploading) return [];
      setIsUploading(true);

      const formData = new FormData();
      formData.append("projectId", projectId);
      formData.append("path", targetDir);
      Array.from(files).forEach((file) => formData.append("files", file));

      try {
        const res = await fetch("/api/files/upload", { method: "POST", body: formData });
        const data = await res.json();
        if (data.success) {
          collab.notifyFileTreeChanged();
          void refreshWorkspace();
          return Array.isArray(data.saved) ? (data.saved as string[]) : [];
        } else {
          toast.error(data.error || "Failed to upload files");
          return [];
        }
      } catch (err) {
        console.error("Failed to upload files", err);
        toast.error("Failed to upload files");
        return [];
      } finally {
        setIsUploading(false);
      }
    },
    [projectId, refreshWorkspace, isUploading, collab],
  );

  const handleUploadImage = useCallback(
    (files: FileList) => handleUploadFiles(files, ""),
    [handleUploadFiles],
  );

  // Autosave useEffect with debounce
  useEffect(() => {
    // When a file is bound to the collab CRDT, the Hocuspocus server persists it
    // (debounced onStoreDocument) — a client-side autosave would be a redundant
    // second writer. Explicit saves (before compile, on file switch / unload)
    // still run, guaranteeing the compiler reads the latest bytes.
    if (contentBound) return;
    if (!selectedPath || loadedPathRef.current !== selectedPath || editedCode === currentCode) {
      return;
    }

    setSaveStatus("unsaved");

    const timer = setTimeout(saveCurrentFile, 1000);

    return () => clearTimeout(timer);
  }, [contentBound, selectedPath, editedCode, currentCode, saveCurrentFile]);

  /**
   * Resolve the project's configured root document, in the same order
   * Overleaf's CLSI resolves one: the configured main file (if it still
   * exists) → a file literally named main.tex or Main.tex → the project's
   * only .tex file, if there's exactly one. Otherwise null. Used directly by
   * Download, and as Compile's fallback when the currently open file can't
   * stand alone (see handleCompileLatex below).
   */
  const resolveMainFile = useCallback((): string | null => {
    const texFiles = getTexFiles(fileTree);

    const configured = settings.mainFilePath && toProjectRelative(settings.mainFilePath);
    if (configured && texFiles.includes(configured)) return configured;

    if (texFiles.includes("main.tex")) return "main.tex";
    if (texFiles.includes("Main.tex")) return "Main.tex";

    return texFiles.length === 1 ? texFiles[0] : null;
  }, [settings.mainFilePath, fileTree, getTexFiles, toProjectRelative]);

  // Content-based fallback for resolveMainFile, e.g. right after a zip import
  // with several .tex files and no main.tex: only the LaTeX root document
  // contains \documentclass, so the one file that has it is the root. Reuses
  // the existing search API (greps every project file server-side) instead of
  // fetching each candidate file. Persists a unique match so this only runs
  // once per project.
  // ponytail: plain substring match, doesn't strip comments — a commented-out
  // `%\documentclass{...}` in a chapter would false-positive; upgrade to a
  // comment-aware scan if that shows up in practice.
  const detectMainFile = useCallback(async (): Promise<string | null> => {
    const texFiles = getTexFiles(fileTree);
    if (texFiles.length < 2) return null;
    try {
      const res = await fetch(
        withProject(`/api/search?query=${encodeURIComponent("\\documentclass")}`),
      );
      if (!res.ok) return null;
      const data = await res.json();
      const detected = pickDetectedMainFile(texFiles, Object.keys(data.resultsByFile ?? {}));
      if (!detected) return null;
      saveSettings({ ...settings, mainFilePath: detected });
      return detected;
    } catch {
      return null;
    }
  }, [fileTree, getTexFiles, withProject, settings, saveSettings]);

  // resolveMainFile with the detectMainFile fallback folded in, plus the
  // user-facing error when neither finds anything to compile.
  const resolveOrToastMainFile = useCallback(
    async (silent = false): Promise<string | null> => {
      const mainPath = resolveMainFile() ?? (await detectMainFile());
      if (!mainPath && !silent) {
        toast.error(
          "No main file specified. This project has multiple .tex files and none is named main.tex or Main.tex — set the Main Entry File in the Settings tab.",
        );
      }
      return mainPath;
    },
    [resolveMainFile, detectMainFile],
  );

  // Compiles one already-resolved path and streams its log into the terminal.
  // A pure "run this compile" primitive — callers own picking compilePath and
  // guarding re-entrancy (see handleCompileLatex/handleDownloadPdf), since
  // handleCompileLatex below may need to run this twice in one click (current
  // file, then the main-file fallback) without the button re-enabling in between.
  const runCompile = useCallback(
    async (
      compilePath: string,
    ): Promise<
      { pdfPath: string; compilePath: string } | { pdfPath: null; compilePath: string; log: string }
    > => {
      setTerminalOutput("");
      setIsTerminalStreaming(true);
      // Clear stale error state as soon as a new attempt starts — including the
      // first of two attempts in handleCompileLatex's open-file/main-file fallback,
      // since a real failure gets set again by the caller once all attempts are exhausted.
      setCompileErrors([]);
      setHasCompileError(false);

      try {
        // First save the current file content to ensure it compiles current edits
        await saveCurrentFile();

        const res = await fetch("/api/compile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId, path: compilePath }),
        });

        if (!res.ok) {
          const contentType = res.headers.get("content-type");
          if (contentType && contentType.includes("application/json")) {
            const errData = await res.json().catch(() => ({}));
            if (errData.error) {
              setTerminalOutput(errData.error);
              return { pdfPath: null, compilePath, log: errData.error };
            }
          }
          throw new Error("Failed to start compilation");
        }

        const reader = res.body?.getReader();
        if (!reader) {
          throw new Error("No readable stream from compiler");
        }

        const decoder = new TextDecoder();
        let logBuffer = "";
        let pdfPath: string | null = null;
        // ponytail: fixed 100ms cadence instead of per-chunk. A cold-cache
        // compile that fetches packages streams megabytes of progress lines —
        // re-rendering (and re-parsing errors from, see TerminalLogViewer) the
        // whole growing buffer on every chunk pegs the main thread.
        let lastFlush = 0;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;

          const text = decoder.decode(value, { stream: true });
          logBuffer += text;
          const now = Date.now();
          if (now - lastFlush >= 100) {
            setTerminalOutput(logBuffer);
            lastFlush = now;
          }

          // Check if stream finished with success
          if (logBuffer.includes("[SUCCESS]") || logBuffer.includes("[CACHE HIT]")) {
            pdfPath = ".preview-cache/main.pdf";
            const match = logBuffer.match(/\[SUCCESS\]\s+(.*)/);
            if (match && match[1]) {
              // Normalize in case the compiler echoes an absolute container path.
              const rawPdfPath = toProjectRelative(match[1].trim());
              pdfPath = rawPdfPath.startsWith(".preview-cache/")
                ? rawPdfPath
                : `.preview-cache/${rawPdfPath}`;
            } else {
              // Derive PDF filename from the file we actually compiled.
              pdfPath = `.preview-cache/${compilePath.replace(/\.tex$/, ".pdf")}`;
            }
          }
        }
        setTerminalOutput(logBuffer); // final flush — the throttle above may have skipped the last chunk(s)

        if (pdfPath) {
          trackEvent("compile_success");
        } else {
          trackEvent("compile_failed");
          upgradeSession("compile_failed");
        }
        return pdfPath ? { pdfPath, compilePath } : { pdfPath: null, compilePath, log: logBuffer };
      } catch (err) {
        console.error("Compilation error", err);
        const errMessage = err instanceof Error ? err.message : String(err);
        // Put compilation error into the terminal output
        const errLog = `\u001B[31mError compiling LaTeX:\u001B[0m ${errMessage}\n`;
        setTerminalOutput((prev) => `${prev}\n${errLog}`);
        trackEvent("compile_failed");
        upgradeSession("compile_failed");
        return { pdfPath: null, compilePath, log: errLog };
      } finally {
        setIsTerminalStreaming(false);
      }
    },
    [projectId, toProjectRelative, saveCurrentFile],
  );

  // Final-failure handler: parses the failed compile's log for `error: file:line:
  // message` entries (Tectonic's own format) and surfaces them as a toast, a
  // badge dot on the terminal toggle, and gutter markers on the errored lines.
  // Callers must only invoke this after every fallback attempt is exhausted —
  // runCompile itself stays a silent "compile this path" primitive so an
  // expected intermediate failure (e.g. the open file can't stand alone) never
  // flashes an error before the main-file fallback gets a chance to succeed.
  const surfaceCompileFailure = useCallback(
    (result: { compilePath: string; log: string }, silent = false) => {
      const errs = parseCompileErrors(result.log, result.compilePath);
      setCompileErrors(errs);
      setHasCompileError(true);
      // Auto-compile runs silently in the background \u2014 errors still land in the
      // gutter and the terminal badge, just without a toast on every idle pause.
      if (silent) return;
      toast.error(
        errs[0]
          ? `Compile failed \u2014 line ${errs[0].line}: ${errs[0].message}`
          : "Compile failed \u2014 see terminal for details",
      );
    },
    [],
  );

  // Single Compile action: try the currently open .tex file as its own root
  // document first (fast, precise — e.g. a self-contained chapter); only fall
  // back to the project's configured main file if that fails or nothing's
  // open. Skips the redundant re-run when the open file already *is* the main
  // file. isCompiling is owned here (not inside runCompile) so the button
  // stays disabled across both attempts, not just each one individually.
  const handleCompileLatex = useCallback(
    async (silent = false) => {
      if (isCompiling) return;
      // Whatever is in the buffer now is what this compile sees (runCompile saves it first), so
      // auto-compile only needs to run again for edits made after this point.
      if (selectedPath) {
        autoCompileBaselineRef.current = {
          path: selectedPath,
          code: stateRef.current.editedCode,
        };
      }
      setIsCompiling(true);
      try {
        const currentPath =
          selectedPath && selectedPath.endsWith(".tex") ? toProjectRelative(selectedPath) : null;

        let result = currentPath ? await runCompile(currentPath) : null;

        if (!result || result.pdfPath === null) {
          const mainPath = await resolveOrToastMainFile(silent);
          if (mainPath && mainPath !== currentPath) {
            result = await runCompile(mainPath);
          }
        }

        if (!result || result.pdfPath === null) {
          if (result) surfaceCompileFailure(result, silent);
          return;
        }
        setPdfUrl(
          withProject(
            `${window.location.origin}/api/files?path=${encodeURIComponent(result.pdfPath)}&t=${Date.now()}`,
          ),
        );
        setCompiledPath(result.compilePath);
      } finally {
        setIsCompiling(false);
      }
    },
    [
      isCompiling,
      selectedPath,
      toProjectRelative,
      runCompile,
      resolveOrToastMainFile,
      withProject,
      surfaceCompileFailure,
    ],
  );

  // Auto-compile after the user pauses editing for a bit — not on every
  // keystroke. Deliberately does NOT mirror the autosave effect's `if
  // (contentBound) return` bail: compiling still needs to happen in
  // collaborative mode, and the compile route flushes the Hocuspocus room to
  // disk itself before Tectonic reads, so it doesn't depend on local
  // autosave having run first. Silent so a mid-edit syntax error (e.g. an
  // unclosed brace while still typing) doesn't toast on every idle pause —
  // failures still surface via the gutter markers and terminal badge.
  //
  // "Edited" means "differs from what the last compile saw", NOT "differs from
  // what is on disk": autosave fires after 1s and would otherwise cancel this
  // 3s timer every time (lib/auto-compile.ts).
  useEffect(() => {
    const plan = planAutoCompile({
      enabled: settings.autoCompileEnabled,
      selectedPath,
      loadedPath: loadedPathRef.current,
      editedCode,
      baseline: autoCompileBaselineRef.current,
    });
    if (plan.kind === "adopt") autoCompileBaselineRef.current = plan.baseline;
    if (plan.kind !== "schedule") return;

    const timer = setTimeout(() => void handleCompileLatex(true), AUTO_COMPILE_DELAY_MS);

    return () => clearTimeout(timer);
  }, [settings.autoCompileEnabled, selectedPath, editedCode, handleCompileLatex]);

  // Always the project's main file, never "whatever's open" — a download is
  // the finished project, not whichever chapter happens to be open.
  const handleDownloadPdf = useCallback(async () => {
    if (isCompiling) return;
    setIsCompiling(true);
    try {
      const mainPath = await resolveOrToastMainFile();
      if (!mainPath) return;
      const result = await runCompile(mainPath);
      if (result.pdfPath === null) {
        surfaceCompileFailure(result);
        return;
      }
      const url = withProject(
        `${window.location.origin}/api/files?path=${encodeURIComponent(result.pdfPath)}&t=${Date.now()}`,
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "document.pdf";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setIsCompiling(false);
    }
  }, [isCompiling, resolveOrToastMainFile, runCompile, withProject, surfaceCompileFailure]);

  // Load tree on mount
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load: fetches the workspace tree on mount
    void refreshWorkspace();
  }, [refreshWorkspace]);

  // Reopen the file the user last had open in this project. Reuses the fetch
  // from the settings-hydration effect above instead of re-fetching the same
  // /api/editor-prefs blob.
  const didRestoreFile = useRef(false);
  useEffect(() => {
    if (didRestoreFile.current || !initialPrefs) return;
    didRestoreFile.current = true;
    if (initialPrefs.lastOpenFile) void handleFileSelect(initialPrefs.lastOpenFile);
  }, [initialPrefs, handleFileSelect]);

  // Reload current file when selectedPath changes — but not when handleFileSelect
  // set it, since that already fetched the content. Renames (which set selectedPath
  // directly) still land here, and need to: they leave loadedPathRef on the old
  // name, which blocks autosave until the content is re-read under the new one.
  useEffect(() => {
    if (selectingPathRef.current === selectedPath) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load: fetches file content when the selection changes
    void refreshCurrentFile();
  }, [selectedPath, refreshCurrentFile]);

  // Listen for custom events to coordinate real-time saves and refreshes with the AI agent
  useEffect(() => {
    const handleForceSave = (e: Event) => {
      const customEvent = e as CustomEvent<{ promises: Promise<unknown>[] }>;
      customEvent.detail.promises.push(saveCurrentFile());
    };

    const handleRefreshWorkspace = () => {
      void refreshWorkspace();
      void refreshCurrentFile();
      void loadProjectSettings();
      collab.notifyFileTreeChanged();
      collab.notifyProjectSettingsChanged();
    };

    // Eve wrote a file — show it. Already-open files no-op here and are picked
    // up by refreshCurrentFile above instead.
    const handleOpenFile = (e: Event) => {
      const path = (e as CustomEvent<string>).detail;
      if (path) void handleFileSelect(path);
    };

    // Eve started a compile — same terminal reset the Compile button does
    // (see runCompile), so the panel doesn't sit on the previous run's log.
    const handleCompiling = () => {
      setTerminalOutput("");
      setIsTerminalStreaming(true);
      setCompileErrors([]);
      setHasCompileError(false);
    };

    // Eve finished a compile. Mirrors the tail of handleCompileLatex so the PDF
    // pane, terminal and gutter marks end up exactly where a manual compile leaves
    // them — the log is the same string the compiler returned either way.
    // Deliberately does NOT call surfaceCompileFailure: its toast would fire
    // underneath Eve's own explanation of the error it's about to fix.
    const handleCompiled = (e: Event) => {
      const { ok, path, pdfPath, log } = (
        e as CustomEvent<{
          ok: boolean;
          path: string;
          pdfPath: string | null;
          log: string | null;
        }>
      ).detail;

      setIsTerminalStreaming(false);
      if (log === null) return; // compile never ran; leave the terminal alone

      setTerminalOutput(log);
      if (ok && pdfPath) {
        setPdfUrl(
          withProject(
            `${window.location.origin}/api/files?path=${encodeURIComponent(pdfPath)}&t=${Date.now()}`,
          ),
        );
        setCompiledPath(path);
      } else {
        setCompileErrors(parseCompileErrors(log, path));
        setHasCompileError(true);
      }
    };

    window.addEventListener("somescript:force-save", handleForceSave);
    window.addEventListener("somescript:refresh-workspace", handleRefreshWorkspace);
    window.addEventListener("somescript:open-file", handleOpenFile);
    window.addEventListener("somescript:compiling", handleCompiling);
    window.addEventListener("somescript:compiled", handleCompiled);

    return () => {
      window.removeEventListener("somescript:force-save", handleForceSave);
      window.removeEventListener("somescript:refresh-workspace", handleRefreshWorkspace);
      window.removeEventListener("somescript:open-file", handleOpenFile);
      window.removeEventListener("somescript:compiling", handleCompiling);
      window.removeEventListener("somescript:compiled", handleCompiled);
    };
  }, [
    refreshWorkspace,
    refreshCurrentFile,
    loadProjectSettings,
    handleFileSelect,
    projectId,
    withProject,
    collab,
    saveCurrentFile,
  ]);

  // Static boot banner. This used to be typed out a line at a time over 800ms, which
  // re-rendered the whole editor eight times during the slowest part of startup — for
  // text that is the same every session.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot mount banner
    setTerminalOutput(`${mockTerminalLines.join("\n")}\n`);
  }, []);

  const [dashboardUrl, setDashboardUrl] = useState<string>(
    process.env.NEXT_PUBLIC_WEB_URL ? `${process.env.NEXT_PUBLIC_WEB_URL}/dashboard` : "/dashboard",
  );
  const [projectName, setProjectName] = useState<string>("my-new-project");

  useEffect(() => {
    if (typeof window === "undefined") return;

    // Dashboard URL: NEXT_PUBLIC_WEB_URL takes priority; fall back to the local-dev
    // port heuristic only when it's unset (e.g. running without .env.local configured).
    if (!process.env.NEXT_PUBLIC_WEB_URL) {
      const hostname = window.location.hostname;
      const port = window.location.port;
      /* eslint-disable react-hooks/set-state-in-effect -- client-only value derived from window.location */
      if (port === "3002" || port === "3001" || port === "3000") {
        setDashboardUrl(`http://${hostname}:3000/dashboard`);
      }
      /* eslint-enable react-hooks/set-state-in-effect */
    }

    // Project Name
    fetch(withProject("/api/project/name"))
      .then((r) => r.json())
      .then((data) => {
        if (data.name) {
          setProjectName(data.name);
        } else {
          setProjectName(projectId);
        }
      })
      .catch(() => {
        setProjectName(projectId);
      });
  }, [withProject, projectId]);

  const handleExportProject = useCallback(
    async (type: "pdf" | "zip") => {
      const label = type.toUpperCase();
      const toastId = toast.loading(`Preparing ${label}…`);
      try {
        const res = await fetch(withProject(`/api/project/export?type=${type}`));
        if (!res.ok) {
          const data: { error?: string } = await res.json().catch(() => ({}));
          const message =
            res.status === 422
              ? "Couldn't export PDF — fix the compile errors and try again"
              : data.error || `Failed to export ${label}`;
          toast.error(message, { id: toastId });
          return;
        }
        const blob = await res.blob();
        const disposition = res.headers.get("Content-Disposition") ?? "";
        const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `${projectName}.${type}`;
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast.success(`${label} exported`, { id: toastId });
      } catch (err) {
        console.error(`Failed to export ${label}`, err);
        toast.error(`Failed to export ${label}`, { id: toastId });
      }
    },
    [withProject, projectName],
  );

  const handleDuplicateProject = useCallback(async () => {
    const toastId = toast.loading("Duplicating project…");
    try {
      const res = await fetch("/api/project/clone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      const data: { error?: string } = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Failed to duplicate project", { id: toastId });
        return;
      }
      toast.success(`Duplicated "${projectName}"`, {
        id: toastId,
        description: "Find the copy in your dashboard.",
      });
    } catch (err) {
      console.error("Failed to duplicate project", err);
      toast.error("Failed to duplicate project", { id: toastId });
    }
  }, [projectId, projectName]);

  if (!mounted) return <EditorSkeleton />;

  // Shared between the desktop resizable-panel layout and the mobile single-pane
  // switcher below, so neither has to duplicate this JSX.
  const codeEditorPane = (
    <div className="h-full relative flex flex-col min-w-0">
      {selectedPath && viewMode === "code" && (
        <EditorToolbar
          onInsert={handleInsertText}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={canUndo}
          canRedo={canRedo}
          tooltipsEnabled={true}
          active={activeFormatKey}
          visualModeEnabled={settings.visualModeEnabled}
          isTexFile={isTexFile}
          onToggleVisualMode={handleToggleVisualMode}
          view={editorView}
          paragraphStyle={paragraphStyle}
          listKind={listKind}
          projectId={projectId}
          projectFilePaths={projectFilePaths}
          onUploadImage={handleUploadImage}
          collaborators={collab.collaborators}
        />
      )}
      <div className="flex-1 relative overflow-auto">
        {selectedPath && viewMode === "image" ? (
          <ImageViewer path={selectedPath} />
        ) : selectedPath && viewMode === "pdf-standalone" ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm font-mono bg-background">
            <span className="opacity-60">PDF displayed in preview pane →</span>
          </div>
        ) : selectedPath && viewMode === "unsupported" ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm font-mono bg-background">
            <span className="opacity-60">Preview is not available for this file type</span>
          </div>
        ) : selectedPath && viewMode === "code" ? (
          <ContextMenu
            onOpenChange={(open) => {
              if (open) {
                setHasEditorSelection(!editorViewRef.current?.state.selection.main.empty);
              }
            }}
          >
            {/* `select-text` undoes the trigger's default select-none,
                which would otherwise make the editor unselectable. */}
            <ContextMenuTrigger asChild className="select-text">
              <div className="absolute inset-0" onDoubleClick={handleSyncToPdf}>
                <CodeMirror
                  // NEVER pass undefined here: @uiw/react-codemirror defaults a
                  // missing `value` to '' (index.js), and its sync effect then
                  // sees '' !== doc and replaces the whole document with empty —
                  // which blanked open files the moment collaboration bound.
                  // While bound, the Y.Text is the source of truth and yCollab
                  // keeps doc === ytext synchronously on every edit (local and
                  // remote), so feeding it back as `value` always matches the
                  // document and the effect never force-resets anything.
                  value={contentBound && boundYText ? boundYText.toString() : editedCode}
                  height="100%"
                  // Theme, line numbers and active-line highlight live in
                  // useCodeMirrorExtensions (see the note there).
                  theme="none"
                  extensions={extensions}
                  basicSetup={{
                    lineNumbers: false,
                    highlightActiveLineGutter: false,
                    highlightActiveLine: false,
                    foldGutter: false,
                    bracketMatching: false,
                    autocompletion: false,
                  }}
                  onChange={(value) => setEditedCode(value)}
                  onCreateEditor={(view) => {
                    // eslint-disable-next-line react-hooks/immutability -- storing the imperative CodeMirror EditorView handle in a ref
                    editorViewRef.current = view;
                    setEditorView(view);
                    setActiveFormatKey(activeFormats(view.state));
                    setParagraphStyle(getParagraphStyle(view.state));
                    setListKind(getListKind(view.state));
                  }}
                  onUpdate={handleUpdate}
                  className="absolute inset-0 w-full h-full text-sm font-mono border-none focus:outline-none"
                />
                {contentBound && (
                  <RemoteCursorAvatars
                    view={editorView}
                    ytext={boundYText ?? null}
                    collaborators={collab.collaborators}
                  />
                )}
              </div>
            </ContextMenuTrigger>
            {/* Focus is handed back to CodeMirror by each action, so
                don't let the menu pull it onto the trigger on close. */}
            <ContextMenuContent className="w-56" onCloseAutoFocus={(e) => e.preventDefault()}>
              <ContextMenuItem onClick={handleSendCodeToChat}>
                <Sparkles className="size-3.5" />
                {hasEditorSelection ? "Add selection to chat" : "Add file to chat"}
              </ContextMenuItem>
              <ContextMenuItem
                disabled={!hasEditorSelection}
                onClick={handleCreateTaskFromSelection}
              >
                <ListTodoIcon className="size-3.5" />
                Create task from selection
              </ContextMenuItem>
              <ContextMenuItem onClick={handleSyncToPdf}>
                <FileText className="size-3.5" />
                Show in PDF
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem disabled={!hasEditorSelection} onClick={() => handleClipboard(true)}>
                <Scissors className="size-3.5" />
                Cut
                <ContextMenuShortcut>⌘X</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem
                disabled={!hasEditorSelection}
                onClick={() => handleClipboard(false)}
              >
                <Copy className="size-3.5" />
                Copy
                <ContextMenuShortcut>⌘C</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem onClick={handlePasteFromClipboard}>
                <ClipboardPaste className="size-3.5" />
                Paste
                <ContextMenuShortcut>⌘V</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem onClick={handleSelectAll}>
                <TextCursor className="size-3.5" />
                Select all
                <ContextMenuShortcut>⌘A</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem disabled={!canUndo} onClick={handleUndo}>
                <Undo2 className="size-3.5" />
                Undo
                <ContextMenuShortcut>⌘Z</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem disabled={!canRedo} onClick={handleRedo}>
                <Redo2 className="size-3.5" />
                Redo
                <ContextMenuShortcut>⇧⌘Z</ContextMenuShortcut>
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        ) : (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm font-mono bg-background">
            {"// Select a file from the sidebar to edit"}
          </div>
        )}
      </div>
    </div>
  );

  const pdfPreviewPane = (
    <div className="h-full flex flex-col bg-muted/5 min-w-0 pdf-viewer-workspace">
      <div className="flex-1 relative overflow-hidden">
        {hasShownPdf ? (
          <PdfPreview
            pdfUrl={pdfUrl}
            isCompiling={isCompiling}
            synctexQuery={synctexQuery}
            selectedPath={toProjectRelative(selectedPath)}
            pdfSyncRequest={pdfSyncRequest}
            onSelectLine={handleSelectMatch}
            onDownload={handleDownloadPdf}
            onCreateTask={(text, page) => handleCreateTask(text, { page })}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-xs font-mono text-muted-foreground">
            {isCompiling ? "Compiling document..." : "Click Compile to generate PDF"}
          </div>
        )}
      </div>
    </div>
  );

  const compilePath = compiledPath || selectedPath || "main.tex";
  const projectPath = projectId;

  const terminalPane = (
    <TerminalLogViewer
      output={terminalOutput}
      isStreaming={isTerminalStreaming}
      compilePath={compilePath}
      onSelectError={(file, line) => {
        const fullPath = file.startsWith("/")
          ? file
          : `${projectPath}/${file.replace(/^\.\//, "")}`;
        handleSelectMatch(fullPath, line);
      }}
      onSendToChat={handleSendTerminalToChat}
      onClear={() => setTerminalOutput("")}
    />
  );

  return (
    <div className="relative flex flex-col h-screen w-screen bg-background overflow-hidden">
      {/* Top Header */}
      <header className="flex items-center justify-between gap-2 border-b px-2 sm:px-4 h-14 bg-background z-30 xl:grid xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          <div className="flex items-center gap-2.5 shrink-0" aria-label="SomeScript Editor">
            <Image src="/icon.svg" alt="" width={28} height={28} className="size-7" priority />
            <div className="hidden sm:flex items-baseline gap-1.5 leading-none">
              <span className="text-sm font-semibold tracking-tight text-foreground">
                SomeScript
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Editor
              </span>
            </div>
          </div>
          <div className="h-4 w-px bg-border shrink-0" />
          <a
            href={dashboardUrl}
            title="Dashboard"
            className="flex items-center gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground rounded-md border bg-muted/10 hover:bg-muted/30 transition-all cursor-pointer shrink-0"
          >
            <ArrowLeft className="size-3.5" />
            <span className="hidden sm:inline">Dashboard</span>
          </a>
          <div className="hidden md:block h-4 w-px bg-border shrink-0" />
          <nav className="hidden md:flex items-center gap-2 text-sm text-muted-foreground min-w-0">
            <Home className="size-4 text-muted-foreground/80 shrink-0" />
            <ChevronRight className="size-3.5 text-muted-foreground/50 shrink-0" />
            <span className="font-semibold text-foreground bg-muted/40 px-2 py-0.5 rounded text-xs shrink-0">
              {projectName}
            </span>
            {selectedPath && (
              <>
                <ChevronRight className="size-3.5 text-muted-foreground/50 shrink-0" />
                <span className="font-mono text-xs text-foreground bg-muted/10 px-2 py-0.5 rounded font-medium truncate">
                  {selectedPath}
                </span>
              </>
            )}
          </nav>
        </div>

        {/* Command palette trigger: centered on xl+, between the two clusters below */}
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Search commands"
          title="Search commands and symbols (⌘K)"
          className="flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-border/60 bg-muted/30 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors shrink-0 cursor-pointer"
        >
          <Search className="size-3.5 shrink-0" />
          <span className="hidden sm:inline">Search</span>
        </button>

        {/* Top Header Right Controls */}
        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0 xl:justify-self-end">
          {/* Active Collaborators Avatars in Top Header next to Compile */}
          {collab.collaborators.length > 0 && (
            <div className="flex items-center gap-1.5 pl-1 pr-2 border-r border-border/50">
              <AvatarGroup data-size="sm">
                {collab.collaborators.map((c) => {
                  const initials = c.user.name
                    ? c.user.name
                        .split(" ")
                        .map((n) => n[0])
                        .join("")
                        .toUpperCase()
                        .slice(0, 2)
                    : "U";
                  return (
                    <Tooltip key={c.clientId}>
                      <TooltipTrigger asChild>
                        <Avatar
                          size="sm"
                          onClick={() => handleJumpToCollaborator(c)}
                          className="size-5 border-2 ring-2 ring-background cursor-pointer hover:scale-110 hover:z-20 transition-all shadow-md"
                          style={{ borderColor: c.user.color || "#3b82f6" }}
                        >
                          {c.user.avatar && <AvatarImage src={c.user.avatar} alt={c.user.name} />}
                          <AvatarFallback
                            className="text-[8px] font-semibold text-white"
                            style={{ backgroundColor: c.user.color || "#3b82f6" }}
                          >
                            {initials}
                          </AvatarFallback>
                        </Avatar>
                      </TooltipTrigger>
                      <TooltipContent side="bottom" className="text-xs font-mono">
                        <p className="font-semibold">{c.user.name}</p>
                        {c.activeFile && (
                          <p className="text-[10px] text-muted-foreground">
                            Editing: {c.activeFile}
                          </p>
                        )}
                      </TooltipContent>
                    </Tooltip>
                  );
                })}
              </AvatarGroup>
            </div>
          )}

          {/* Compile Button — current file first, falls back to the project's main file */}
          {getTexFiles(fileTree).length > 0 && (
            <button
              onClick={() => handleCompileLatex()}
              disabled={isCompiling}
              title="Compiles the open file; falls back to the project's main file if it can't compile alone"
              className="rounded-md border bg-muted/20 hover:bg-muted text-muted-foreground/80 hover:text-foreground px-2 sm:px-3 h-[36px] text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors flex items-center gap-1.5 shadow-sm"
            >
              {isCompiling ? (
                <>
                  <Loader2 className="size-3 animate-spin" />
                  <span className="hidden sm:inline">Compiling...</span>
                </>
              ) : (
                <>
                  <Play className="size-3.5 sm:hidden" />
                  <span className="hidden sm:inline">Compile</span>
                </>
              )}
            </button>
          )}

          {/* Download PDF Button */}
          {pdfUrl && (
            <button
              onClick={handleDownloadPdf}
              className="rounded-md border bg-emerald-500/10 border-emerald-500/20 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 px-2 sm:px-3 h-[36px] text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1.5 shadow-sm"
              title="Download compiled PDF"
            >
              <Download className="size-3.5" />
              <span className="hidden sm:inline">Download PDF</span>
            </button>
          )}

          {/* VS Code Style Layout Toggles */}
          <div className="flex items-center gap-1 border rounded-md p-0.5 bg-muted/20 shrink-0">
            <button
              onClick={() => setIsLeftSidebarOpen((prev) => !prev)}
              className={cn(
                "p-1.5 rounded-sm hover:bg-muted cursor-pointer transition-colors",
                isLeftSidebarOpen
                  ? "text-foreground bg-muted/50"
                  : "text-muted-foreground/60 hover:text-foreground",
              )}
              title="Toggle Primary Side Bar (Left Sidebar)"
            >
              <LayoutIconLeft active={isLeftSidebarOpen} />
            </button>
            <button
              onClick={() => {
                if (isMobile) {
                  setMobileView((v) => (v === "terminal" ? "code" : "terminal"));
                  return;
                }
                const panel = terminalPanelRef.current;
                if (panel) {
                  setIsAnimatingTerminal(true);
                  if (panel.isCollapsed()) {
                    panel.expand();
                  } else {
                    panel.collapse();
                  }
                  setTimeout(() => setIsAnimatingTerminal(false), 300);
                }
              }}
              className={cn(
                "relative p-1.5 rounded-sm hover:bg-muted cursor-pointer transition-colors",
                (isMobile ? mobileView === "terminal" : !isTerminalCollapsed)
                  ? "text-foreground bg-muted/50"
                  : "text-muted-foreground/60 hover:text-foreground",
              )}
              title={
                hasCompileError
                  ? "Toggle Panel (Bottom Terminal) — last compile failed"
                  : "Toggle Panel (Bottom Terminal)"
              }
            >
              <LayoutIconBottom
                active={isMobile ? mobileView === "terminal" : !isTerminalCollapsed}
              />
              {hasCompileError && (isMobile ? mobileView !== "terminal" : isTerminalCollapsed) && (
                <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-red-500" />
              )}
            </button>
            <button
              onClick={() => {
                if (isMobile) {
                  setMobileView((v) => (v === "pdf" ? "code" : "pdf"));
                  return;
                }
                const panel = pdfPanelRef.current;
                if (panel) {
                  setIsAnimatingPdf(true);
                  if (panel.isCollapsed()) {
                    panel.expand();
                  } else {
                    panel.collapse();
                  }
                  setTimeout(() => setIsAnimatingPdf(false), 300);
                }
              }}
              className={cn(
                "p-1.5 rounded-sm hover:bg-muted cursor-pointer transition-colors",
                (isMobile ? mobileView === "pdf" : !isPdfCollapsed)
                  ? "text-foreground bg-muted/50"
                  : "text-muted-foreground/60 hover:text-foreground",
              )}
              title="Toggle PDF Preview (Right Sidebar)"
            >
              <LayoutIconRight active={isMobile ? mobileView === "pdf" : !isPdfCollapsed} />
            </button>
          </div>
        </div>
      </header>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onInsert={handleInsertText}
        visualModeEnabled={settings.visualModeEnabled}
        isTexFile={isTexFile}
        onToggleVisualMode={handleToggleVisualMode}
        view={editorView}
        paragraphStyle={paragraphStyle}
        listKind={listKind}
        projectId={projectId}
        projectFilePaths={projectFilePaths}
        onUploadImage={handleUploadImage}
      />

      {/* Main body wrapper */}
      <div className="relative flex flex-1 w-full overflow-hidden">
        {/* Backdrops for mobile view */}
        {isLeftSidebarOpen && (
          // Dismiss-on-click scrim, not a control — the sidebar's own toggle button
          // stays the keyboard/screen-reader way to close it.
          // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
          <div
            onClick={() => setIsLeftSidebarOpen(false)}
            className="lg:hidden absolute inset-0 z-30 bg-background/80 backdrop-blur-sm"
          />
        )}

        {/* Left Sidebar - File Tree & AI Chat Tabs */}
        <div
          className={cn(
            "flex flex-col border-r transition-all duration-300 ease-in-out overflow-hidden z-40 bg-background lg:static absolute top-0 bottom-0 left-0 shadow-lg lg:shadow-none",
            isLeftSidebarOpen ? "w-80" : "w-0 border-r-0",
          )}
        >
          {/* Tabs header — WAI-ARIA tabs: roving tabIndex, arrow-key navigation,
            and each panel below wired up via aria-controls/aria-labelledby. */}
          {/* oxlint-disable-next-line jsx-a11y/interactive-supports-focus -- the WAI-ARIA APG tabs pattern keeps the tablist container itself out of tab order; each child tab already has tabIndex={selected ? 0 : -1} (roving tabindex) below. */}
          <div
            role="tablist"
            aria-label="Sidebar panels"
            aria-orientation="horizontal"
            onKeyDown={handleTabKeyDown}
            className="border-b px-2 bg-muted/10 flex items-center justify-around gap-1 h-11"
          >
            {SIDEBAR_TABS.map(({ id, label, Icon }) => {
              const selected = activeTab === id;
              return (
                <button
                  key={id}
                  id={`sidebar-tab-${id}`}
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`sidebar-panel-${id}`}
                  aria-label={label}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(id)}
                  className={cn(
                    "flex-1 flex justify-center items-center gap-1.5 py-1.5 px-2 rounded text-[11px] font-semibold cursor-pointer transition-colors",
                    selected
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:bg-muted/5 hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" />
                  {selected && <span>{label}</span>}
                </button>
              );
            })}
          </div>

          <div
            id="sidebar-panel-files"
            role="tabpanel"
            aria-labelledby="sidebar-tab-files"
            className={cn(
              "flex-1 flex flex-col overflow-hidden",
              activeTab !== "files" && "hidden",
            )}
          >
            <div className="border-b px-3 py-2 bg-muted/10 flex items-center justify-between shrink-0">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Project actions"
                    className="flex items-center gap-1 -ml-1 px-1 py-0.5 rounded cursor-pointer text-[10px] font-semibold text-muted-foreground hover:text-foreground hover:bg-muted/50 uppercase tracking-wider transition-colors data-[state=open]:bg-muted data-[state=open]:text-foreground"
                  >
                    Project Files
                    <ChevronDown className="size-3 opacity-60" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-[200px]">
                  <DropdownMenuItem
                    className="gap-2"
                    onSelect={() => void handleCreateResourceSubmit(false)}
                  >
                    <FilePlus className="size-3.5" />
                    <span>New File</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="gap-2"
                    onSelect={() => void handleCreateResourceSubmit(true)}
                  >
                    <FolderPlus className="size-3.5" />
                    <span>New Folder</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="gap-2"
                    disabled={isUploading}
                    onSelect={() => uploadInputRef.current?.click()}
                  >
                    <Upload className="size-3.5" />
                    <span>Upload Files</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="gap-2"
                    onSelect={() => void handleExportProject("pdf")}
                  >
                    <FileDown className="size-3.5" />
                    <span>Export PDF</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="gap-2"
                    onSelect={() => void handleExportProject("zip")}
                  >
                    <FileArchive className="size-3.5" />
                    <span>Export ZIP</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="gap-2"
                    disabled={projectId === "default"}
                    title={projectId === "default" ? "Save the project to duplicate it" : undefined}
                    onSelect={() => void handleDuplicateProject()}
                  >
                    <Copy className="size-3.5" />
                    <span>Duplicate Project</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <div className="flex gap-1.5 items-center">
                <button
                  type="button"
                  onClick={() => handleCreateResourceSubmit(false)}
                  className="p-1 rounded border hover:bg-muted cursor-pointer text-muted-foreground hover:text-foreground transition-colors"
                  title="New File"
                >
                  <FilePlus className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateResourceSubmit(true)}
                  className="p-1 rounded border hover:bg-muted cursor-pointer text-muted-foreground hover:text-foreground transition-colors"
                  title="New Folder"
                >
                  <FolderPlus className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  disabled={isUploading}
                  className={cn(
                    "p-1 rounded border hover:bg-muted cursor-pointer text-muted-foreground hover:text-foreground transition-colors",
                    isUploading && "opacity-50 cursor-not-allowed hover:bg-transparent",
                  )}
                  title="Upload Files"
                >
                  <Upload className="size-3.5" />
                </button>
                <input
                  ref={uploadInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void handleUploadFiles(e.target.files, "");
                    }
                    e.target.value = "";
                  }}
                />
              </div>
            </div>
            <div className="flex-1 overflow-auto p-1">
              <FileTree
                className="border-none"
                data={fileTree}
                onSelect={handleFileSelect}
                selectedPath={selectedPath}
                activeCollaborators={collab.collaborators}
                onMove={handleFileMove}
                onDelete={setDeletePath}
                onDuplicate={handleFileDuplicate}
                onDownload={handleFileDownload}
                onUploadFiles={handleUploadFiles}
              />
            </div>
            <div className="border-b border-t px-3 py-2 bg-muted/10 flex items-center justify-between shrink-0">
              <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                Outline
              </span>
            </div>
            <div className="flex-1 overflow-auto p-1">
              <OutlinePanel
                outline={outline}
                isLatex={currentLanguage === "latex"}
                onSelect={(line) => setPendingLineJump({ path: selectedPath, line })}
              />
            </div>
          </div>

          <div
            id="sidebar-panel-search"
            role="tabpanel"
            aria-labelledby="sidebar-tab-search"
            className={cn(
              "flex-1 flex flex-col overflow-hidden bg-background",
              activeTab !== "search" && "hidden",
            )}
          >
            <SearchPanel
              ref={searchPanelRef}
              selectedPath={selectedPath}
              onSelectMatch={handleSelectMatch}
              onReplace={handleReplace}
              onReplaceAll={handleReplaceAll}
              onSearchChange={handleSearchChange}
            />
          </div>

          <div
            id="sidebar-panel-chat"
            role="tabpanel"
            aria-labelledby="sidebar-tab-chat"
            className={cn(
              "flex-1 flex flex-col overflow-hidden bg-background",
              activeTab !== "chat" && "hidden",
            )}
          >
            {/* Header Bar */}
            <div className="border-b px-3 h-10 flex items-center justify-between bg-muted/5 select-none shrink-0">
              <button
                onClick={handleNewChat}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md hover:bg-muted text-xs font-semibold cursor-pointer text-muted-foreground hover:text-foreground transition-all duration-150 border border-transparent hover:border-border"
                title="Start a fresh conversation"
              >
                <Plus className="size-3.5 text-primary" />
                <span>New Chat</span>
              </button>

              <button
                onClick={() => setShowHistory((prev) => !prev)}
                className={cn(
                  "flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-all duration-150 border border-transparent",
                  showHistory
                    ? "bg-primary/10 text-primary border-primary/20"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground hover:border-border",
                )}
                title="View saved conversations"
              >
                <Clock className="size-3.5" />
                <span>History</span>
              </button>
            </div>

            <div className="flex-1 relative flex flex-col overflow-hidden">
              {/* Sliding History Drawer */}
              <div
                className={cn(
                  "absolute inset-x-0 top-0 z-30 bg-background/95 border-b backdrop-blur-md flex flex-col transition-all duration-200 ease-in-out overflow-hidden shadow-md max-h-[250px]",
                  showHistory
                    ? "opacity-100 translate-y-0"
                    : "opacity-0 -translate-y-2 pointer-events-none max-h-0",
                )}
              >
                <div className="p-2 border-b bg-muted/5 flex items-center justify-between">
                  <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider pl-1">
                    Saved Conversations
                  </span>
                  <span className="text-[10px] text-muted-foreground pr-1">
                    {threads.length} chats
                  </span>
                </div>
                <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
                  {threads.map((t) => (
                    <div
                      key={t.id}
                      role="button"
                      tabIndex={0}
                      aria-current={t.id === activeThreadId ? "true" : undefined}
                      onClick={() => handleSwitchChat(t.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleSwitchChat(t.id);
                        }
                      }}
                      className={cn(
                        "flex items-center justify-between px-2.5 py-2 rounded-md text-xs cursor-pointer transition-all duration-150 group border",
                        t.id === activeThreadId
                          ? "bg-primary/5 border-primary/20 text-primary font-medium"
                          : "border-transparent hover:bg-muted/40 hover:text-foreground text-muted-foreground",
                      )}
                    >
                      <div className="flex items-center gap-2 truncate pr-2">
                        <Sparkles
                          className={cn(
                            "size-3.5 shrink-0",
                            t.id === activeThreadId ? "text-primary" : "text-muted-foreground/50",
                          )}
                        />
                        <span className="truncate">{t.title}</span>
                      </div>
                      <button
                        onClick={(e) => handleDeleteChat(t.id, e)}
                        className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-destructive/10 hover:text-destructive transition-all duration-150 cursor-pointer"
                        title="Delete chat history"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Chat thread itself */}
              {activeThreadId && (
                <div className="flex-1 flex flex-col overflow-hidden min-w-0 w-full">
                  <EveThread
                    key={activeThreadId}
                    threadId={activeThreadId}
                    projectId={projectId}
                    onTitleChange={handleTitleChange}
                    openFile={selectedPath ? toProjectRelative(selectedPath) : null}
                  />
                </div>
              )}
            </div>
          </div>

          <div
            id="sidebar-panel-settings"
            role="tabpanel"
            aria-labelledby="sidebar-tab-settings"
            className={cn(
              "flex-1 flex flex-col overflow-hidden bg-background",
              activeTab !== "settings" && "hidden",
            )}
          >
            <div className="border-b px-3 h-10 flex items-center justify-between bg-muted/5 select-none shrink-0">
              <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                Project Settings
              </span>
            </div>

            <div className="flex-1 overflow-auto p-4 space-y-4.5">
              {/* Main File Selector */}
              <div className="space-y-1.5 flex flex-col">
                <div className="text-xs font-semibold text-muted-foreground">Main Entry File</div>
                <div className="text-[11px] text-muted-foreground leading-relaxed">
                  Choose the main LaTeX document to run when compiling.
                </div>
                <Select
                  value={settings.mainFilePath}
                  onValueChange={(val) => saveSettings({ ...settings, mainFilePath: val })}
                >
                  <SelectTrigger className="w-full text-xs h-8 justify-between bg-background border border-border">
                    <SelectValue placeholder="Select main file" />
                  </SelectTrigger>
                  <SelectContent className="z-[999]">
                    {getTexFiles(fileTree).length === 0 ? (
                      <SelectItem value="none" disabled>
                        No .tex files found
                      </SelectItem>
                    ) : (
                      getTexFiles(fileTree).map((path) => (
                        <SelectItem key={path} value={path}>
                          {path}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>

              <hr className="border-border/60" />

              {/* Compiler Engine */}
              <div className="space-y-1.5 flex flex-col">
                <div className="text-xs font-semibold text-muted-foreground">
                  LaTeX Compiler Engine
                </div>
                <div className="text-[11px] text-muted-foreground leading-relaxed">
                  Select the build engine used to compile your documents.
                </div>
                <Select
                  value={settings.compilerEngine}
                  onValueChange={(val) => saveSettings({ ...settings, compilerEngine: val })}
                >
                  <SelectTrigger className="w-full text-xs h-8 justify-between bg-background border border-border">
                    <SelectValue placeholder="Select compiler engine" />
                  </SelectTrigger>
                  <SelectContent className="z-[999]">
                    <SelectItem value="tectonic">Tectonic (Auto-selects Engine)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <hr className="border-border/60" />

              {/* Tooltip feature toggle */}
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <label
                    htmlFor="tooltips-enabled"
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    Editor Tooltips
                  </label>
                  <div className="text-[11px] text-muted-foreground leading-relaxed">
                    Toggle hover assistance tooltips for LaTeX commands in the code editor.
                  </div>
                </div>
                <input
                  id="tooltips-enabled"
                  type="checkbox"
                  checked={settings.tooltipsEnabled}
                  onChange={(e) => saveSettings({ ...settings, tooltipsEnabled: e.target.checked })}
                  className="mt-0.5 size-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                />
              </div>

              <hr className="border-border/60" />

              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <label
                    htmlFor="vim-mode-toggle"
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    Vim Keybindings
                  </label>
                  <div className="text-[11px] text-muted-foreground leading-relaxed">
                    Enable Vim keybindings and modal editing in the code editor.
                  </div>
                </div>
                <input
                  id="vim-mode-toggle"
                  type="checkbox"
                  checked={settings.vimModeEnabled}
                  onChange={(e) => saveSettings({ ...settings, vimModeEnabled: e.target.checked })}
                  className="mt-0.5 size-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                />
              </div>

              <hr className="border-border/60" />

              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <label
                    htmlFor="folding-toggle"
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    Code Folding
                  </label>
                  <div className="text-[11px] text-muted-foreground leading-relaxed">
                    Enable code folding gutters to collapse sections and blocks.
                  </div>
                </div>
                <input
                  id="folding-toggle"
                  type="checkbox"
                  checked={settings.foldingEnabled}
                  onChange={(e) => saveSettings({ ...settings, foldingEnabled: e.target.checked })}
                  className="mt-0.5 size-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                />
              </div>

              <hr className="border-border/60" />

              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <label
                    htmlFor="autocomplete-toggle"
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    Autocompletion
                  </label>
                  <div className="text-[11px] text-muted-foreground leading-relaxed">
                    Enable automatic code completion and suggestions.
                  </div>
                </div>
                <input
                  id="autocomplete-toggle"
                  type="checkbox"
                  checked={settings.autocompleteEnabled}
                  onChange={(e) =>
                    saveSettings({ ...settings, autocompleteEnabled: e.target.checked })
                  }
                  className="mt-0.5 size-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                />
              </div>

              <hr className="border-border/60" />

              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <label
                    htmlFor="bracket-matching-toggle"
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    Bracket Matching
                  </label>
                  <div className="text-[11px] text-muted-foreground leading-relaxed">
                    Enable highlighting of matching brackets, parentheses, and braces.
                  </div>
                </div>
                <input
                  id="bracket-matching-toggle"
                  type="checkbox"
                  checked={settings.bracketMatchingEnabled}
                  onChange={(e) =>
                    saveSettings({ ...settings, bracketMatchingEnabled: e.target.checked })
                  }
                  className="mt-0.5 size-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                />
              </div>

              <hr className="border-border/60" />

              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <label
                    htmlFor="auto-compile-toggle"
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    Auto-Compile
                  </label>
                  <div className="text-[11px] text-muted-foreground leading-relaxed">
                    Automatically compile a few seconds after you stop editing.
                  </div>
                </div>
                <input
                  id="auto-compile-toggle"
                  type="checkbox"
                  checked={settings.autoCompileEnabled}
                  onChange={(e) =>
                    saveSettings({ ...settings, autoCompileEnabled: e.target.checked })
                  }
                  className="mt-0.5 size-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                />
              </div>

              <hr className="border-border/60" />

              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <label
                    htmlFor="visual-mode-toggle"
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    Visual Mode
                  </label>
                  <div className="text-[11px] text-muted-foreground leading-relaxed">
                    Render headings, math, formatting, and images inline in .tex files without
                    modifying your source.
                  </div>
                </div>
                <input
                  id="visual-mode-toggle"
                  type="checkbox"
                  checked={settings.visualModeEnabled}
                  onChange={(e) =>
                    saveSettings({ ...settings, visualModeEnabled: e.target.checked })
                  }
                  className="mt-0.5 size-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                />
              </div>
            </div>
          </div>

          <div
            id="sidebar-panel-tasks"
            role="tabpanel"
            aria-labelledby="sidebar-tab-tasks"
            className={cn(
              "flex-1 flex flex-col overflow-hidden bg-background",
              activeTab !== "tasks" && "hidden",
            )}
          >
            <TasksPanel
              ref={tasksPanelRef}
              projectId={projectId}
              onSelectMatch={handleSelectMatch}
              onSelectPdfPage={handleSelectPdfPage}
              notifyTasksChanged={collab.notifyTasksChanged}
            />
          </div>
        </div>

        {/* Center Panel - Code + Terminal */}
        {isMobile ? (
          // Mobile: no room for a resizable split — exactly one pane fills the screen,
          // switched via the header's terminal/PDF toggle buttons (see mobileView).
          // The desktop layout's useDefaultLayout persistence never mounts here, so
          // nothing is read from or written to its localStorage-backed layout.
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 overflow-hidden">
              {mobileView === "code" && codeEditorPane}
              {mobileView === "pdf" && pdfPreviewPane}
              {mobileView === "terminal" && terminalPane}
            </div>
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            <ResizablePanelGroup
              orientation="vertical"
              defaultLayout={verticalLayout.defaultLayout}
              onLayoutChanged={verticalLayout.onLayoutChanged}
            >
              <ResizablePanel
                id="editor-main"
                defaultSize={75}
                minSize={30}
                className={cn(isAnimatingTerminal && "panel-transition")}
              >
                {/* Editor + PDF Split Pane */}
                <ResizablePanelGroup
                  orientation="horizontal"
                  defaultLayout={horizontalLayout.defaultLayout}
                  onLayoutChanged={horizontalLayout.onLayoutChanged}
                >
                  {/* Left: CodeMirror Editor */}
                  <ResizablePanel
                    id="code"
                    panelRef={codePanelRef}
                    collapsible
                    collapsedSize={0}
                    defaultSize={50}
                    minSize={25}
                    onResize={(size) => {
                      setIsCodeCollapsed(size.asPercentage <= 1);
                    }}
                    className={cn(isAnimatingPdf && "panel-transition")}
                  >
                    {codeEditorPane}
                  </ResizablePanel>

                  <ResizableHandle
                    onDoubleClick={handlePdfDoubleClick}
                    className={cn((isPdfCollapsed || isCodeCollapsed) && "cursor-pointer")}
                  />

                  {/* Right: PDF Preview */}
                  <ResizablePanel
                    id="pdf"
                    panelRef={pdfPanelRef}
                    collapsible
                    collapsedSize={0}
                    defaultSize={50}
                    minSize={25}
                    onResize={(size) => {
                      setIsPdfCollapsed(size.asPercentage <= 1);
                    }}
                    className={cn(isAnimatingPdf && "panel-transition")}
                  >
                    {pdfPreviewPane}
                  </ResizablePanel>
                </ResizablePanelGroup>
              </ResizablePanel>

              <ResizableHandle
                onDoubleClick={handleTerminalDoubleClick}
                className={cn(isTerminalCollapsed && "cursor-pointer")}
              />

              <ResizablePanel
                id="terminal"
                panelRef={terminalPanelRef}
                collapsible
                collapsedSize={0}
                defaultSize={25}
                minSize={10}
                onResize={(size) => {
                  setIsTerminalCollapsed(size.asPercentage <= 2);
                }}
                className={cn(isAnimatingTerminal && "panel-transition")}
              >
                {terminalPane}
              </ResizablePanel>
            </ResizablePanelGroup>
          </div>
        )}
      </div>

      <AlertDialog open={deletePath !== null} onOpenChange={(open) => !open && setDeletePath(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete file</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete {deletePath}? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deletePath) void handleFileDelete(deletePath);
                setDeletePath(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default Example;
