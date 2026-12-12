"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileCode,
  Hand,
  ListTodo,
  Loader2,
  Maximize2,
  Minus,
  MousePointer,
  Plus,
  Scan,
  Search,
  SquareDashedMousePointer,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { localEngine } from "@embedpdf/engine";
import {
  DocumentGate,
  Viewer,
  isCancelled,
  useDocument,
  useDocuments,
} from "@embedpdf/react/runtime";
import {
  Scrollbar,
  Stage,
  stagePlugin,
  useStage,
  useStageState,
  type StageViewState,
} from "@embedpdf/react/stage";
import { RenderLayer, renderPlugin } from "@embedpdf/react/render";
import {
  interactionPlugin,
  useInteraction,
  useInteractionState,
} from "@embedpdf/react/interaction";
import { SearchLayer, searchPlugin, useSearch, useSearchState } from "@embedpdf/react/search";
import {
  SelectionLayer,
  copySelection,
  selectionPlugin,
  useSelection,
  useSelectionState,
} from "@embedpdf/react/selection";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// Module-scope lazy singleton: localEngine() allocates nothing until first use
// and keeps the local PDFium Web Worker + WASM warm across remounts without
// hitting external CDNs (essential for desktop/offline builds).
const pdfEngine = localEngine();

const pdfPlugins = [
  stagePlugin({
    zoom: { mode: "automatic" },
    scrollChaining: false,
  }),
  renderPlugin(),
  interactionPlugin(),
  searchPlugin(),
  selectionPlugin({
    color: "rgba(59, 130, 246, 0.35)",
  }),
];

// One `synctex view` result box, in PDF points from the page's top-left:
// (x, y) visual box origin, (h, v) box left edge / baseline, W x H box size.
interface SynctexViewRecord {
  page: number;
  x: number;
  y: number;
  h: number;
  v: number;
  W: number;
  H: number;
}

// `view` answers with records, `edit` with an input/line pair — one endpoint, both shapes.
type SynctexQuery = (
  query: Record<string, unknown>,
) => Promise<{ records?: SynctexViewRecord[]; input?: string; line?: number } | null>;

interface PdfSyncRequest {
  line?: number;
  frac?: number;
  page?: number;
  nonce: number;
}

interface HeadlessPdfViewerProps {
  pdfUrl: string | null;
  isCompiling?: boolean;
  synctexQuery: SynctexQuery;
  selectedPath: string;
  pdfSyncRequest: PdfSyncRequest | null;
  onSelectLine: (filePath: string, line: number) => void;
  onDownload: () => void;
  onCreateTask: (text: string, page: number) => void;
}

interface SyncHighlight {
  page: number;
  y: number;
  h: number;
  nonce: number;
}

interface PdfPoint {
  page: number;
  x: number;
  y: number;
}

type ToolMode = "pointer" | "pan";

function stripCacheBuster(url: string): string {
  try {
    const parsed = new URL(url, "http://localhost");
    parsed.searchParams.delete("t");
    return `${parsed.pathname}?${parsed.searchParams.toString()}`;
  } catch {
    return url.replace(/([?&])t=[^&]*&?/g, "$1").replace(/[?&]$/, "");
  }
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}

interface PdfToolbarProps {
  isReady: boolean;
  toolMode: ToolMode;
  zoomPercent: number;
  canZoomOut: boolean;
  canZoomIn: boolean;
  showSearchInput: boolean;
  searchQuery: string;
  activeHitIndex: number;
  hitCount: number;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onSelectTool: (tool: ToolMode) => void;
  onZoomOut: () => void;
  onFitWidth: () => void;
  onZoomIn: () => void;
  onOpenSearch: () => void;
  onCloseSearch: () => void;
  onSearchChange: (value: string) => void;
  onSearchNext: () => void;
  onSearchPrev: () => void;
}

function PdfToolbar({
  isReady,
  toolMode,
  zoomPercent,
  canZoomOut,
  canZoomIn,
  showSearchInput,
  searchQuery,
  activeHitIndex,
  hitCount,
  searchInputRef,
  onSelectTool,
  onZoomOut,
  onFitWidth,
  onZoomIn,
  onOpenSearch,
  onCloseSearch,
  onSearchChange,
  onSearchNext,
  onSearchPrev,
}: PdfToolbarProps) {
  return (
    <div className="h-11 min-h-11 max-h-11 border-b bg-background px-3 flex items-center justify-between gap-2 shrink-0">
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "h-7 w-7 text-muted-foreground hover:text-foreground",
            toolMode === "pointer" && "bg-muted text-foreground",
          )}
          onClick={() => onSelectTool("pointer")}
          disabled={!isReady}
          title="Text Select Pointer"
        >
          <MousePointer className="w-3.5 h-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "h-7 w-7 text-muted-foreground hover:text-foreground",
            toolMode === "pan" && "bg-muted text-foreground",
          )}
          onClick={() => onSelectTool("pan")}
          disabled={!isReady}
          title="Pan Hand Tool"
        >
          <Hand className="w-3.5 h-3.5" />
        </Button>
      </div>

      <div className="flex items-center gap-1 bg-muted/50 px-1.5 py-0.5 rounded-md border">
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 text-muted-foreground hover:text-foreground"
          onClick={onZoomOut}
          disabled={!canZoomOut}
          title="Zoom Out"
        >
          <Minus className="w-3 h-3" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-xs font-mono text-foreground min-w-[3.2rem]"
          onClick={onFitWidth}
          disabled={!isReady}
          title="Fit to Width"
        >
          {zoomPercent}%
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 text-muted-foreground hover:text-foreground"
          onClick={onZoomIn}
          disabled={!canZoomIn}
          title="Zoom In"
        >
          <Plus className="w-3 h-3" />
        </Button>
      </div>

      <div className="flex items-center gap-1">
        {showSearchInput ? (
          <div className="flex items-center gap-1 bg-muted/40 border rounded-md px-2 h-7">
            <Search className="w-3 h-3 text-muted-foreground shrink-0" />
            <Input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (e.shiftKey) onSearchPrev();
                  else onSearchNext();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  onCloseSearch();
                }
              }}
              placeholder="Find in document..."
              className="h-6 border-0 bg-transparent px-1 py-0 text-xs focus-visible:ring-0 w-28 shadow-none"
            />
            {searchQuery.trim().length > 0 && (
              <div className="flex items-center gap-0.5">
                <span className="text-[10px] text-muted-foreground whitespace-nowrap font-mono px-1">
                  {hitCount > 0 ? `${activeHitIndex + 1}/${hitCount}` : "0/0"}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5 text-muted-foreground hover:text-foreground"
                  onClick={onSearchPrev}
                  disabled={hitCount === 0}
                  title="Previous Match"
                >
                  <ChevronLeft className="w-3 h-3" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5 text-muted-foreground hover:text-foreground"
                  onClick={onSearchNext}
                  disabled={hitCount === 0}
                  title="Next Match"
                >
                  <ChevronRight className="w-3 h-3" />
                </Button>
              </div>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="h-5 w-5 text-muted-foreground hover:text-foreground"
              onClick={onCloseSearch}
              title="Close search"
            >
              ×
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={onOpenSearch}
            disabled={!isReady}
            title="Search document"
          >
            <Search className="w-3.5 h-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}

function PdfPreviewWorkspace({
  pdfUrl,
  isCompiling,
  synctexQuery,
  selectedPath,
  pdfSyncRequest,
  onSelectLine,
  onDownload,
  onCreateTask,
}: HeadlessPdfViewerProps) {
  const documents = useDocuments();
  const activeDoc = useDocument();
  const stage = useStage();
  const stageState = useStageState((s) => ({
    zoomLevel: s.zoomLevel,
    currentPageIndex: s.currentPageIndex,
    pageCount: s.pageCount,
  }));
  const interaction = useInteraction();
  const activeInteractionTool = useInteractionState((s) => s.activeToolId);
  const search = useSearch();
  const searchState = useSearchState((s) => ({
    hitCount: s.hitCount,
    activeHitIndex: s.activeHitIndex,
  }));
  const selection = useSelection();
  const selectionState = useSelectionState((s) => ({
    hasSelection: s.hasSelection,
  }));

  const isReady = activeDoc.status === "ready";
  const activeDocId = activeDoc.id || null;

  const [toolMode, setToolMode] = useState<ToolMode>("pointer");
  const [searchQuery, setSearchQuery] = useState("");
  const [showSearchInput, setShowSearchInput] = useState(false);
  const [syncHighlight, setSyncHighlight] = useState<SyncHighlight | null>(null);
  const [contextPoint, setContextPoint] = useState<PdfPoint | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const stageContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearSelectionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeqRef = useRef(0);
  const openedUrlsRef = useRef<Map<string, string>>(new Map());
  const pendingViewRestoreRef = useRef<{ docId: string; viewState: StageViewState } | null>(null);
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const searchRef = useRef(search);
  searchRef.current = search;
  const searchQueryRef = useRef(searchQuery);
  searchQueryRef.current = searchQuery;
  const showSearchInputRef = useRef(showSearchInput);
  showSearchInputRef.current = showSearchInput;
  const activeDocStatusRef = useRef(activeDoc.status);
  activeDocStatusRef.current = activeDoc.status;

  // Sync controlled tool state when interaction hub switches tools (e.g. shortcuts).
  useEffect(() => {
    if (activeInteractionTool === "pointer" || activeInteractionTool === "pan") {
      setToolMode(activeInteractionTool);
    }
  }, [activeInteractionTool]);

  // Open/reload PDF URLs without flashing empty screens during recompiles, and
  // preserve scroll + zoom when reloading the same PDF path.
  useEffect(() => {
    const seq = ++requestSeqRef.current;

    if (!pdfUrl) {
      pendingViewRestoreRef.current = null;
      openedUrlsRef.current.clear();
      setOpenError(null);
      void documents.closeAll().catch(() => {});
      return;
    }

    const controller = new AbortController();
    const prevDocId = documents.getActiveId();
    const nextDocId = `pdf-${seq}`;

    void (async () => {
      try {
        const { document: nextDoc } = await documents.open(
          { kind: "url", url: pdfUrl, id: nextDocId },
          { activate: !prevDocId, signal: controller.signal },
        );

        if (controller.signal.aborted || seq !== requestSeqRef.current) {
          void documents.close(nextDoc.id).catch(() => {});
          return;
        }

        openedUrlsRef.current.set(nextDoc.id, pdfUrl);
        setOpenError(null);

        const prevUrl = prevDocId ? openedUrlsRef.current.get(prevDocId) : undefined;
        const canRestoreView =
          Boolean(prevDocId) &&
          activeDocStatusRef.current === "ready" &&
          prevUrl !== undefined &&
          stripCacheBuster(prevUrl) === stripCacheBuster(pdfUrl);

        if (canRestoreView) {
          try {
            const currentView = stageRef.current.getViewState();
            const clampedPage = Math.max(
              0,
              Math.min(currentView.pageIndex, Math.max(0, nextDoc.pageCount - 1)),
            );
            pendingViewRestoreRef.current = {
              docId: nextDoc.id,
              viewState: {
                ...currentView,
                pageIndex: clampedPage,
              },
            };
          } catch {
            pendingViewRestoreRef.current = null;
          }
        } else {
          pendingViewRestoreRef.current = null;
        }

        if (documents.getActiveId() !== nextDoc.id) {
          documents.setActive(nextDoc.id);
        }

        for (const existing of documents.list()) {
          if (existing.id !== nextDoc.id) {
            openedUrlsRef.current.delete(existing.id);
            void documents.close(existing.id).catch(() => {});
          }
        }
      } catch (err) {
        if (controller.signal.aborted || isCancelled(err)) return;
        if (seq !== requestSeqRef.current) return;

        setOpenError(getErrorMessage(err));
        if (documents.has(nextDocId)) {
          void documents.close(nextDocId).catch(() => {});
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [pdfUrl, documents]);

  // Restore saved zoom & scroll anchor once the newly activated document's Stage mounts,
  // and refresh active search hits if a search is open.
  useEffect(() => {
    if (!isReady || !activeDocId) return;

    const pending = pendingViewRestoreRef.current;
    let rafId = 0;

    if (pending && pending.docId === activeDocId) {
      pendingViewRestoreRef.current = null;
      const apply = () => {
        try {
          stageRef.current.applyViewState(pending.viewState);
        } catch {
          // Document may have closed concurrently.
        }
      };
      if (stageRef.current.getViewportSize().width > 0) {
        apply();
      } else {
        rafId = requestAnimationFrame(apply);
      }
    }

    const activeQuery = searchQueryRef.current.trim();
    if (showSearchInputRef.current && activeQuery.length > 0) {
      void searchRef.current.search({ text: activeQuery }).catch(() => {});
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isReady, activeDocId]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      if (clearSelectionTimerRef.current) clearTimeout(clearSelectionTimerRef.current);
      void documents.closeAll().catch(() => {});
    };
  }, [documents]);

  // Forward SyncTeX: scroll to target position / page and flash the 3-line highlight band.
  useEffect(() => {
    if (!pdfSyncRequest || !isReady) return;
    let cancelled = false;

    if (pdfSyncRequest.page !== undefined) {
      const targetPageIndex = Math.max(
        0,
        Math.min(pdfSyncRequest.page - 1, Math.max(0, stageState.pageCount - 1)),
      );
      try {
        stageRef.current.goToPage(targetPageIndex, { behavior: "instant" });
      } catch (e) {
        console.warn("Failed to jump to page:", e);
      }
      return;
    }

    if (pdfSyncRequest.line === undefined) return;
    const syncLine = pdfSyncRequest.line;
    const syncNonce = pdfSyncRequest.nonce;
    const syncFrac = pdfSyncRequest.frac ?? 0;

    void (async () => {
      const data = await synctexQuery({
        type: "view",
        texRelativePath: selectedPath,
        line: syncLine,
      });
      if (cancelled) return;
      const records: SynctexViewRecord[] = data?.records ?? [];
      if (records.length === 0) return;

      // A wrapped paragraph is one source line typeset across several PDF lines (one
      // record per box); interpolate by the click's fraction within the source line
      // across the records' baseline range to land on the right typeset line.
      const pageNumber = records[0].page;
      const baselines = records.filter((r) => r.page === pageNumber).map((r) => r.v);
      const minV = Math.min(...baselines);
      const maxV = Math.max(...baselines);
      const targetY = minV + (maxV - minV) * Math.min(1, Math.max(0, syncFrac));

      try {
        // Instant jump avoids Chromium canceling smooth scrolling under competing input.
        stageRef.current.reveal(pageNumber - 1, {
          rect: {
            x: records[0].h,
            y: targetY,
            width: Math.max(1, records[0].W || 1),
            height: Math.max(1, records[0].H || 1),
          },
          align: { x: "keep", y: 0.5 },
          zoom: "keep",
          behavior: "instant",
        });
      } catch (e) {
        console.warn("Failed to scroll to SyncTeX position:", e);
      }

      setSyncHighlight({
        page: pageNumber,
        y: targetY,
        h: records[0].H,
        nonce: syncNonce,
      });
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => setSyncHighlight(null), 2200);
    })();

    return () => {
      cancelled = true;
    };
  }, [pdfSyncRequest, isReady, selectedPath, synctexQuery, stageState.pageCount]);

  // Clear active search and focus input cleanly when toggling the find bar.
  useEffect(() => {
    if (showSearchInput) {
      const id = setTimeout(() => searchInputRef.current?.focus(), 40);
      return () => clearTimeout(id);
    }
    setSearchQuery("");
    if (isReady) {
      searchRef.current.clear();
    }
  }, [showSearchInput, isReady]);

  const handleCopy = useCallback(async () => {
    if (!isReady) return;
    if (!selection.hasSelection()) return;

    try {
      const text = await selection.readText();
      if (!text) {
        selection.clear();
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        await copySelection(selection);
      }
      if (clearSelectionTimerRef.current) clearTimeout(clearSelectionTimerRef.current);
      // Leave the highlight visible briefly as copy confirmation before clearing.
      clearSelectionTimerRef.current = setTimeout(() => {
        try {
          selection.clear();
        } catch {
          // Document may have closed before timeout.
        }
      }, 1200);
    } catch (err) {
      console.error("Failed to copy PDF selection to clipboard:", err);
      try {
        selection.clear();
      } catch {
        // Ignore if doc closed.
      }
    }
  }, [isReady, selection]);

  const handleCreateTask = useCallback(async () => {
    if (!isReady || !selection.hasSelection()) return;

    const firstPageRef = selection.listSelectedPages()[0];
    const startPageIndex = firstPageRef ? documents.getPageIndex(firstPageRef) : -1;
    const pageNumber = startPageIndex >= 0 ? startPageIndex + 1 : stageState.currentPageIndex + 1;

    try {
      const text = (await selection.readText()).trim();
      if (text) {
        onCreateTask(text, pageNumber);
        selection.clear();
      }
    } catch (err) {
      console.error("Failed to read PDF selection for task:", err);
    }
  }, [isReady, selection, documents, stageState.currentPageIndex, onCreateTask]);

  // Cmd/Ctrl+C keyboard copy (guarded so editor/input copy isn't hijacked).
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c") {
        const active = document.activeElement;
        if (
          active &&
          (active.tagName === "INPUT" ||
            active.tagName === "TEXTAREA" ||
            (active instanceof HTMLElement && active.closest(".cm-editor")))
        ) {
          return;
        }
        const domSelection = window.getSelection()?.toString();
        if (domSelection && domSelection.length > 0) return;
        if (isReady && selection.hasSelection()) {
          e.preventDefault();
          void handleCopy();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isReady, selection, handleCopy]);

  const handleSelectTool = useCallback(
    (nextTool: ToolMode) => {
      setToolMode(nextTool);
      if (isReady) {
        interaction.activateTool(nextTool);
      }
    },
    [isReady, interaction],
  );

  const handleToolChange = useCallback((toolId: string) => {
    if (toolId === "pointer" || toolId === "pan") {
      setToolMode(toolId);
    }
  }, []);

  const handleSearchChange = useCallback(
    (val: string) => {
      setSearchQuery(val);
      if (!isReady) return;
      const trimmed = val.trim();
      if (!trimmed) {
        search.clear();
        return;
      }
      void search.search({ text: trimmed }).catch(() => {});
    },
    [isReady, search],
  );

  const handleSearchNext = useCallback(() => {
    if (!isReady || searchState.hitCount === 0) return;
    search.nextHit();
  }, [isReady, search, searchState.hitCount]);

  const handleSearchPrev = useCallback(() => {
    if (!isReady || searchState.hitCount === 0) return;
    search.previousHit();
  }, [isReady, search, searchState.hitCount]);

  const pointFromClient = useCallback(
    (clientX: number, clientY: number): PdfPoint | null => {
      if (!isReady || !stageContainerRef.current) return null;
      const rect = stageContainerRef.current.getBoundingClientRect();
      const hit = stage.getPageAt({
        x: clientX - rect.left,
        y: clientY - rect.top,
      });
      if (!hit) return null;
      const pageIndex = documents.getPageIndex(hit.ref);
      if (pageIndex < 0) return null;
      return {
        page: pageIndex + 1,
        x: hit.point.x,
        y: hit.point.y,
      };
    },
    [isReady, stage, documents],
  );

  const jumpToEditor = useCallback(
    async (point: PdfPoint | null) => {
      if (!point) return;
      const data = await synctexQuery({
        type: "edit",
        page: point.page,
        x: point.x,
        y: point.y,
      });
      if (data && data.input && data.line !== undefined) {
        onSelectLine(data.input, data.line);
      }
    },
    [synctexQuery, onSelectLine],
  );

  const handleDoubleClick = useCallback(
    async (e: React.MouseEvent<HTMLDivElement>) => {
      await jumpToEditor(pointFromClient(e.clientX, e.clientY));
    },
    [pointFromClient, jumpToEditor],
  );

  const canZoomOut = isReady && stage.canZoomOut();
  const canZoomIn = isReady && stage.canZoomIn();
  const canGoPrevious = isReady && stage.canGoPrevious();
  const canGoNext = isReady && stage.canGoNext();
  const zoomPercent = Math.round((isReady ? stageState.zoomLevel : 1) * 100);
  const currentPageDisplay =
    isReady && stageState.pageCount > 0 ? stageState.currentPageIndex + 1 : 0;
  const totalPages = isReady ? stageState.pageCount : 0;
  const hasSelection = isReady && selectionState.hasSelection;

  if (!pdfUrl) {
    return (
      <div className="h-full flex items-center justify-center p-8 text-muted-foreground text-sm">
        <div className="flex flex-col items-center gap-2 text-center">
          {isCompiling && <Loader2 className="h-5 w-5 animate-spin text-primary" />}
          <span>{isCompiling ? "Compiling document..." : "Click Compile to generate PDF"}</span>
        </div>
      </div>
    );
  }

  if (openError && !isReady) {
    return (
      <div className="h-full flex flex-col">
        <PdfToolbar
          isReady={false}
          toolMode={toolMode}
          zoomPercent={100}
          canZoomOut={false}
          canZoomIn={false}
          showSearchInput={false}
          searchQuery=""
          activeHitIndex={-1}
          hitCount={0}
          searchInputRef={searchInputRef}
          onSelectTool={handleSelectTool}
          onZoomOut={() => {}}
          onFitWidth={() => {}}
          onZoomIn={() => {}}
          onOpenSearch={() => {}}
          onCloseSearch={() => {}}
          onSearchChange={() => {}}
          onSearchNext={() => {}}
          onSearchPrev={() => {}}
        />
        <div className="flex-1 flex items-center justify-center p-8 text-destructive text-sm text-center">
          <div className="flex flex-col items-center gap-1">
            <span className="font-medium">Failed to load PDF document</span>
            <span className="text-xs text-muted-foreground">{openError}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col overflow-hidden bg-background">
      <PdfToolbar
        isReady={isReady}
        toolMode={toolMode}
        zoomPercent={zoomPercent}
        canZoomOut={canZoomOut}
        canZoomIn={canZoomIn}
        showSearchInput={showSearchInput}
        searchQuery={searchQuery}
        activeHitIndex={searchState.activeHitIndex}
        hitCount={searchState.hitCount}
        searchInputRef={searchInputRef}
        onSelectTool={handleSelectTool}
        onZoomOut={() => isReady && stage.zoomOut()}
        onFitWidth={() => isReady && stage.fitWidth()}
        onZoomIn={() => isReady && stage.zoomIn()}
        onOpenSearch={() => setShowSearchInput(true)}
        onCloseSearch={() => setShowSearchInput(false)}
        onSearchChange={handleSearchChange}
        onSearchNext={handleSearchNext}
        onSearchPrev={handleSearchPrev}
      />

      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={stageContainerRef}
            className="flex-1 bg-muted/15 relative overflow-hidden"
            onContextMenuCapture={(e) => {
              setContextPoint(pointFromClient(e.clientX, e.clientY));
            }}
            onPointerDownCapture={(e) => {
              // Preserve any active PDF text selection on right-click before opening
              // the context menu so Copy and Create task stay active.
              if (e.button !== 0 || (e.button === 0 && e.ctrlKey)) {
                e.stopPropagation();
              }
            }}
            onDoubleClick={handleDoubleClick}
          >
            {isCompiling && (
              <div className="absolute top-3 right-3 z-30 bg-background/90 backdrop-blur-sm border px-2.5 py-1 rounded-md shadow-xs text-[11px] font-medium flex items-center gap-1.5 text-foreground">
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
                <span>Compiling...</span>
              </div>
            )}

            <DocumentGate
              fallback={
                <div className="h-full w-full flex items-center justify-center p-8 text-muted-foreground text-sm">
                  <div className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-primary" />
                    <span>{isCompiling ? "Compiling document..." : "Loading document..."}</span>
                  </div>
                </div>
              }
              error={(failedDoc) => (
                <div className="h-full w-full flex items-center justify-center p-8 text-destructive text-sm text-center">
                  <div className="flex flex-col items-center gap-1">
                    <span className="font-medium">Failed to load PDF document</span>
                    <span className="text-xs text-muted-foreground">{failedDoc.error.message}</span>
                  </div>
                </div>
              )}
            >
              <Stage
                className="h-full w-full"
                tool={toolMode}
                onToolChange={handleToolChange}
                overlay={
                  <>
                    <Scrollbar axis="y" />
                    <Scrollbar axis="x" />
                  </>
                }
              >
                {(page) => (
                  <div data-page-index={page.pageIndex} className="relative h-full w-full">
                    <RenderLayer />
                    <SearchLayer onHitClick={(hit) => search.goToHit(hit)} />
                    <SelectionLayer />
                    {syncHighlight && syncHighlight.page === page.pageIndex + 1 && (
                      // Span full page width (left/right 6px) across 3 lines around the
                      // SyncTeX baseline to reflect SyncTeX's line-level precision.
                      <div
                        key={syncHighlight.nonce}
                        className="synctex-flash"
                        style={{
                          position: "absolute",
                          left: 6,
                          right: 6,
                          top: Math.max(
                            0,
                            (syncHighlight.y - syncHighlight.h) * page.transform.viewScale -
                              Math.max(
                                syncHighlight.h * page.transform.viewScale,
                                page.transform.viewScale * 11,
                              ),
                          ),
                          height:
                            Math.max(
                              syncHighlight.h * page.transform.viewScale,
                              page.transform.viewScale * 11,
                            ) * 3,
                          pointerEvents: "none",
                          zIndex: 30,
                        }}
                      />
                    )}
                  </div>
                )}
              </Stage>

              {totalPages > 0 && (
                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 bg-background/95 backdrop-blur-md px-2.5 py-1 rounded-full shadow-lg border text-xs pointer-events-auto">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 rounded-full text-muted-foreground hover:text-foreground"
                    disabled={!canGoPrevious}
                    onClick={() => stage.previousPage()}
                    title="Previous Page"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </Button>
                  <span className="font-mono text-[11px] font-medium text-foreground px-1 select-none">
                    {currentPageDisplay} / {totalPages}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 rounded-full text-muted-foreground hover:text-foreground"
                    disabled={!canGoNext}
                    onClick={() => stage.nextPage()}
                    title="Next Page"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Button>
                </div>
              )}
            </DocumentGate>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-56">
          <ContextMenuItem disabled={!hasSelection} onClick={handleCopy}>
            <Copy className="w-4 h-4 mr-2 text-muted-foreground" />
            Copy
            <ContextMenuShortcut>⌘C</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!hasSelection}
            onClick={() => {
              if (isReady) selection.clear();
            }}
          >
            <SquareDashedMousePointer className="w-4 h-4 mr-2 text-muted-foreground" />
            Deselect
          </ContextMenuItem>
          <ContextMenuItem disabled={!contextPoint} onClick={() => void jumpToEditor(contextPoint)}>
            <FileCode className="w-4 h-4 mr-2 text-muted-foreground" />
            Show in editor
          </ContextMenuItem>
          <ContextMenuItem disabled={!hasSelection} onClick={() => void handleCreateTask()}>
            <ListTodo className="w-4 h-4 mr-2 text-muted-foreground" />
            Create task from selection
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={!canZoomIn} onClick={() => isReady && stage.zoomIn()}>
            <ZoomIn className="w-4 h-4 mr-2 text-muted-foreground" />
            Zoom in
          </ContextMenuItem>
          <ContextMenuItem disabled={!canZoomOut} onClick={() => isReady && stage.zoomOut()}>
            <ZoomOut className="w-4 h-4 mr-2 text-muted-foreground" />
            Zoom out
          </ContextMenuItem>
          <ContextMenuItem disabled={!isReady} onClick={() => isReady && stage.fitWidth()}>
            <Maximize2 className="w-4 h-4 mr-2 text-muted-foreground" />
            Fit width
          </ContextMenuItem>
          <ContextMenuItem disabled={!isReady} onClick={() => isReady && stage.zoomTo(1)}>
            <Scan className="w-4 h-4 mr-2 text-muted-foreground" />
            Actual size
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            disabled={!canGoPrevious}
            onClick={() => isReady && stage.previousPage()}
          >
            <ChevronLeft className="w-4 h-4 mr-2 text-muted-foreground" />
            Previous page
          </ContextMenuItem>
          <ContextMenuItem disabled={!canGoNext} onClick={() => isReady && stage.nextPage()}>
            <ChevronRight className="w-4 h-4 mr-2 text-muted-foreground" />
            Next page
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            disabled={!isReady}
            onClick={() => {
              setShowSearchInput(true);
            }}
          >
            <Search className="w-4 h-4 mr-2 text-muted-foreground" />
            Find in document
          </ContextMenuItem>
          <ContextMenuItem onClick={onDownload}>
            <Download className="w-4 h-4 mr-2 text-muted-foreground" />
            Download PDF
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}

export default function PdfPreview(props: HeadlessPdfViewerProps) {
  return (
    <Viewer
      engine={pdfEngine}
      plugins={pdfPlugins}
      fallback={
        <div className="h-full flex items-center justify-center p-8 text-muted-foreground text-sm">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>Loading PDF Engine...</span>
          </div>
        </div>
      }
      renderError={(err) => (
        <div className="h-full flex items-center justify-center p-8 text-destructive text-sm text-center">
          <div className="flex flex-col items-center gap-1">
            <span>Failed to load PDF Engine</span>
            <span className="text-xs text-muted-foreground">{getErrorMessage(err)}</span>
          </div>
        </div>
      )}
    >
      <PdfPreviewWorkspace {...props} />
    </Viewer>
  );
}
