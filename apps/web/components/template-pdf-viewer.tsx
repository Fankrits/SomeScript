"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Hand,
  Loader2,
  Minus,
  MousePointer,
  Plus,
  Search,
} from "lucide-react";
import { localEngine } from "@embedpdf/engine";
import { DocumentGate, Viewer, useDocument, useDocuments } from "@embedpdf/react/runtime";
import {
  Scrollbar,
  Stage,
  ZoomMode,
  stagePlugin,
  useStage,
  useStageState,
} from "@embedpdf/react/stage";
import { RenderLayer, renderPlugin } from "@embedpdf/react/render";
import {
  interactionPlugin,
  useInteraction,
  useInteractionState,
} from "@embedpdf/react/interaction";
import { SearchLayer, searchPlugin, useSearch, useSearchState } from "@embedpdf/react/search";
import {
  SelectionClipboard,
  SelectionHandles,
  SelectionLayer,
  selectionPlugin,
} from "@embedpdf/react/selection";
import { Button } from "@/components/ui/button";

// The local engine constructs synchronously and boots PDFium in a Web Worker
// lazily on first use, so module-scope instantiation is safe under SSR and
// preserves the initialized worker across route transitions.
const engine = localEngine();

const pdfPlugins = [
  stagePlugin({
    // Must use a fit mode rather than a fixed numeric level so the stage
    // resolves width-filling zoom once the container measures non-zero pixels.
    zoom: { mode: ZoomMode.FitWidth },
    padding: 16,
    gap: 16,
  }),
  renderPlugin(),
  interactionPlugin(),
  searchPlugin(),
  selectionPlugin({
    color: "rgba(59, 130, 246, 0.35)",
  }),
];

const viewerContainerStyle: React.CSSProperties & Record<"--epdf-scrollbar-thumb", string> = {
  "--epdf-scrollbar-thumb": "color-mix(in srgb, var(--foreground) 35%, transparent)",
};

const pageViewerSettings = {
  background: "#ffffff",
  shadow:
    "0 0 0 1px var(--border), 0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)",
};

function buildPdfRequestUrl(pdfUrl: string, cacheBust: number): string {
  const url = new URL(pdfUrl, window.location.origin);
  if (cacheBust > 0 && (url.protocol === "http:" || url.protocol === "https:")) {
    url.searchParams.set("t", String(cacheBust));
  }
  return url.href;
}

interface TemplatePdfViewerProps {
  pdfUrl: string;
  templateName?: string;
}

function TemplatePdfViewerContent({ pdfUrl, templateName }: TemplatePdfViewerProps) {
  const documents = useDocuments();
  const activeDocument = useDocument();
  const docSeqRef = useRef(0);
  const [currentDocId, setCurrentDocId] = useState<string>("");
  const [reloadState, setReloadState] = useState<{ url: string; nonce: number }>({
    url: pdfUrl,
    nonce: 0,
  });

  const effectiveNonce = reloadState.url === pdfUrl ? reloadState.nonce : 0;

  useEffect(() => {
    if (!pdfUrl) return;
    docSeqRef.current += 1;
    const newDocId = `doc-${Date.now()}-${docSeqRef.current}`;
    const requestUrl = buildPdfRequestUrl(pdfUrl, effectiveNonce);

    setCurrentDocId(newDocId);
    void documents
      .open({ kind: "url", url: requestUrl, id: newDocId }, { activate: true })
      .catch(() => {
        // Document open failures surface through useDocument().status === "error".
      });

    return () => {
      void documents.close(newDocId).catch(() => {});
    };
  }, [pdfUrl, effectiveNonce, documents]);

  const [isTimedOut, setIsTimedOut] = useState(false);

  const handleRetry = () => {
    setIsTimedOut(false);
    setReloadState({ url: pdfUrl, nonce: Date.now() });
  };

  useEffect(() => {
    setIsTimedOut(false);
    if (activeDocument?.status === "ready") {
      return;
    }
    const timer = setTimeout(() => {
      if (!activeDocument || activeDocument.status !== "ready") {
        setIsTimedOut(true);
      }
    }, 10000);
    return () => clearTimeout(timer);
    // Tracks activeDocument?.status deliberately, not the whole object:
    // depending on the whole object risks resetting this 10s timeout on unrelated re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfUrl, effectiveNonce, activeDocument?.status]);

  const isCurrentDoc = Boolean(currentDocId) && activeDocument.id === currentDocId;

  if (isCurrentDoc && activeDocument.status === "error") {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-card">
        <p className="text-sm font-medium text-foreground">PDF preview currently unavailable</p>
        <p className="text-xs text-muted-foreground mt-1 mb-4 max-w-md break-words">
          {activeDocument.error?.message ||
            "The template is compiling or could not generate a preview PDF."}
        </p>
        <Button variant="outline" size="sm" onClick={handleRetry}>
          Reload Preview
        </Button>
      </div>
    );
  }

  if (!isCurrentDoc || activeDocument.status !== "ready") {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-card">
        <Loader2 className="h-8 w-8 animate-spin text-primary mb-3" />
        <p className="text-sm font-medium text-foreground">
          {isTimedOut ? "Compiling LaTeX Template Source..." : "Rendering PDF Preview..."}
        </p>
        {isTimedOut && (
          <Button variant="outline" size="sm" className="mt-4" onClick={handleRetry}>
            Retry Preview
          </Button>
        )}
      </div>
    );
  }

  return (
    <DocumentGate
      fallback={
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-card">
          <Loader2 className="h-8 w-8 animate-spin text-primary mb-3" />
          <p className="text-sm font-medium text-foreground">Rendering PDF Preview...</p>
        </div>
      }
    >
      <TemplatePdfViewerInner pdfUrl={pdfUrl} templateName={templateName} />
    </DocumentGate>
  );
}

function TemplatePdfViewerInner({
  pdfUrl,
  templateName,
}: {
  pdfUrl: string;
  templateName?: string;
}) {
  const stage = useStage();
  const stageState = useStageState();
  const interaction = useInteraction();
  const activeToolId = useInteractionState((s) => s.activeToolId);
  const search = useSearch();
  const searchState = useSearchState();

  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const totalPages = Math.max(1, stageState.pageCount);
  const currentPage = stageState.currentPageIndex + 1;
  const currentZoom = Math.round(stageState.zoomLevel * 100);
  const isPanning = activeToolId === "pan";

  const activeSearchResultIndex = searchState.activeHitIndex;
  const totalSearchResults = searchState.hitCount;

  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    if (val.trim()) {
      void search.search({ text: val }).catch(() => {});
    } else {
      search.clear();
    }
  };

  return (
    <div className="w-full h-full flex flex-col min-w-0 bg-muted/5 relative overflow-hidden select-none">
      {/* Aligned Branded Custom Toolbar (Identical to Editor) */}
      <div className="flex items-center justify-between px-3 border-b bg-muted/10 h-11 w-full shrink-0 gap-2 z-20">
        {/* Pointer / Pan Tools */}
        <div className="flex items-center gap-1 shrink-0 bg-muted/40 p-0.5 rounded-lg border border-border/40">
          <Button
            variant="ghost"
            size="icon"
            className={`h-7 w-7 rounded-md transition-all duration-150 ${
              !isPanning
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => {
              if (isPanning) interaction.activateTool("pointer");
            }}
            title="Text Select Pointer"
          >
            <MousePointer className="h-3.5 w-3.5" />
          </Button>

          <Button
            variant="ghost"
            size="icon"
            className={`h-7 w-7 rounded-md transition-all duration-150 ${
              isPanning
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => {
              if (!isPanning) interaction.activateTool("pan");
            }}
            title="Pan Hand Tool"
          >
            <Hand className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Zoom controls */}
        <div className="flex items-center gap-1 shrink-0 bg-muted/40 p-0.5 rounded-lg border border-border/40">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => stage.zoomOut()}
            disabled={!stage.canZoomOut()}
            title="Zoom Out"
            className="h-7 w-7 rounded-md text-muted-foreground hover:text-foreground"
          >
            <Minus className="h-3.5 w-3.5" />
          </Button>

          <Button
            variant="ghost"
            className="h-7 px-2 text-[10px] font-semibold text-muted-foreground hover:text-foreground rounded-md transition-all whitespace-nowrap cursor-pointer"
            onClick={() => stage.fitWidth()}
            title="Fit to Width"
          >
            {currentZoom}%
          </Button>

          <Button
            variant="ghost"
            size="icon"
            onClick={() => stage.zoomIn()}
            disabled={!stage.canZoomIn()}
            title="Zoom In"
            className="h-7 w-7 rounded-md text-muted-foreground hover:text-foreground"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Search & Download */}
        <div className="flex items-center gap-1.5 max-w-[240px] sm:max-w-[320px] justify-end">
          {showSearch ? (
            <div className="flex items-center border border-border/40 rounded-md bg-background px-2 h-7 gap-1">
              <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <input
                type="text"
                placeholder="Find in document..."
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (e.shiftKey) {
                      search.previousHit();
                    } else {
                      search.nextHit();
                    }
                  } else if (e.key === "Escape") {
                    setShowSearch(false);
                    handleSearchChange("");
                  }
                }}
                className="text-[11px] outline-none border-none bg-transparent w-20 sm:w-32 font-sans text-foreground"
                autoFocus
              />
              {totalSearchResults > 0 && (
                <>
                  <span className="text-[9px] font-mono text-muted-foreground shrink-0 select-none">
                    {activeSearchResultIndex >= 0 ? activeSearchResultIndex + 1 : 0}/
                    {totalSearchResults}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-5 w-5 rounded text-muted-foreground hover:text-foreground"
                    onClick={() => search.previousHit()}
                    title="Previous match"
                  >
                    <ChevronUp className="h-3 w-3" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-5 w-5 rounded text-muted-foreground hover:text-foreground"
                    onClick={() => search.nextHit()}
                    title="Next match"
                  >
                    <ChevronDown className="h-3 w-3" />
                  </Button>
                </>
              )}
            </div>
          ) : (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 rounded-md text-muted-foreground hover:text-foreground"
              onClick={() => setShowSearch(true)}
              title="Search document"
            >
              <Search className="h-3.5 w-3.5" />
            </Button>
          )}
          {showSearch && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 rounded-md text-muted-foreground hover:text-foreground"
              onClick={() => {
                setShowSearch(false);
                handleSearchChange("");
              }}
              title="Close search"
            >
              <Plus className="h-3.5 w-3.5 rotate-45" />
            </Button>
          )}

          <a
            href={pdfUrl}
            download={`${templateName || "template"}.pdf`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center rounded-md h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
            title="Download PDF"
          >
            <Download className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* EmbedPDF Stage & Scroll Area */}
      <div className="flex-1 relative overflow-hidden">
        <SelectionClipboard />

        {/* Floating Page Navigation */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-[40] flex items-center gap-1 bg-background/90 backdrop-blur-md px-2.5 py-1.5 rounded-full border border-border/80 shadow-lg select-none">
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => stage.previousPage()}
            disabled={currentPage <= 1}
            title="Previous Page"
            className="h-6 w-6 rounded-full hover:bg-muted"
          >
            <ChevronLeft className="size-3.5" />
          </Button>
          <span className="text-[10px] font-semibold text-foreground px-2 whitespace-nowrap min-w-[36px] text-center font-mono">
            {currentPage} / {totalPages}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => stage.nextPage()}
            disabled={currentPage >= totalPages}
            title="Next Page"
            className="h-6 w-6 rounded-full hover:bg-muted"
          >
            <ChevronRight className="size-3.5" />
          </Button>
        </div>

        <Stage
          className="w-full h-full"
          overlay={
            <>
              <SelectionHandles />
              <Scrollbar axis="y" />
              <Scrollbar axis="x" />
            </>
          }
        >
          {() => (
            <>
              <RenderLayer />
              <SearchLayer onHitClick={(hit) => search.goToHit(hit)} />
              <SelectionLayer />
            </>
          )}
        </Stage>
      </div>
    </div>
  );
}

export default function TemplatePdfViewer(props: TemplatePdfViewerProps) {
  return (
    <div
      className="flex-1 flex flex-col h-full w-full overflow-hidden relative min-h-[500px]"
      style={viewerContainerStyle}
    >
      <Viewer
        engine={engine}
        plugins={pdfPlugins}
        accent="#3b82f6"
        page={pageViewerSettings}
        fallback={
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-card">
            <Loader2 className="h-8 w-8 animate-spin text-primary mb-3" />
            <p className="text-sm font-medium text-foreground">Loading EmbedPDF Engine...</p>
          </div>
        }
        renderError={() => (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-card">
            <p className="text-sm font-medium text-destructive">
              Failed to initialize EmbedPDF Engine
            </p>
          </div>
        )}
      >
        <TemplatePdfViewerContent {...props} />
      </Viewer>
    </div>
  );
}
