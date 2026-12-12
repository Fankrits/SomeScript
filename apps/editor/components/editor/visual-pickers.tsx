"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, BookOpen, FileImage, Hash, Loader2, Upload } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { collectBibFiles, fetchProjectBibEntries, type BibtexEntry } from "@/lib/bibtex";
import type { LatexLabelEntry } from "@/lib/latex-labels";
import { cn } from "@/lib/utils";
import { collectProjectImages, VISUAL_IMAGE_EXTENSIONS } from "./toolbar-config";

const MAX_TABLE_ROWS = 8;
const MAX_TABLE_COLS = 8;

const IMAGE_ACCEPT = [...VISUAL_IMAGE_EXTENSIONS, "image/*"].join(",");

export function PickerSubHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="flex items-center gap-1.5 border-b px-2 py-1.5 text-xs text-muted-foreground">
      <button
        type="button"
        onClick={onBack}
        aria-label="Back"
        className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted hover:text-foreground cursor-pointer"
      >
        <ArrowLeft className="size-3" />
        <span>Back</span>
      </button>
      <span className="font-medium text-foreground truncate">{title}</span>
    </div>
  );
}

export function ImagePickerContent({
  projectFilePaths,
  onSelect,
  onUploadImage,
  header,
}: {
  projectFilePaths: readonly string[];
  onSelect: (imagePath: string) => void;
  onUploadImage?: (files: FileList) => Promise<string[]>;
  header?: ReactNode;
}) {
  const images = useMemo(() => collectProjectImages(projectFilePaths), [projectFilePaths]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const handleFileChange = async (files: FileList | null) => {
    if (!files || files.length === 0 || !onUploadImage) return;
    setUploading(true);
    try {
      const saved = await onUploadImage(files);
      if (saved.length > 0) {
        onSelect(saved[0]);
      }
    } finally {
      setUploading(false);
    }
  };

  return (
    <Command>
      {header}
      <CommandInput placeholder="Search project images…" autoFocus />
      <CommandList>
        <CommandEmpty>
          {images.length === 0 ? "No images in project yet." : "No matching image."}
        </CommandEmpty>
        {images.length > 0 && (
          <CommandGroup heading="Project images">
            {images.map((path) => {
              const slashIdx = path.lastIndexOf("/");
              const name = slashIdx >= 0 ? path.slice(slashIdx + 1) : path;
              const dir = slashIdx >= 0 ? path.slice(0, slashIdx) : "";
              return (
                <CommandItem key={path} value={path} onSelect={() => onSelect(path)}>
                  <FileImage className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium">{name}</span>
                  {dir && (
                    <span className="ml-auto truncate text-xs text-muted-foreground">{dir}</span>
                  )}
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}
      </CommandList>
      {onUploadImage && (
        <div className="border-t p-1">
          <input
            ref={fileInputRef}
            type="file"
            accept={IMAGE_ACCEPT}
            className="hidden"
            onChange={(e) => {
              void handleFileChange(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className={cn(
              "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-xs font-medium text-foreground hover:bg-muted cursor-pointer transition-colors",
              uploading && "opacity-50 cursor-not-allowed",
            )}
          >
            {uploading ? (
              <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
            ) : (
              <Upload className="size-3.5 text-muted-foreground" />
            )}
            <span>{uploading ? "Uploading…" : "Upload image…"}</span>
          </button>
        </div>
      )}
    </Command>
  );
}

export function TableGridPicker({
  onSelect,
  header,
}: {
  onSelect: (rows: number, cols: number) => void;
  header?: ReactNode;
}) {
  const [hovered, setHovered] = useState<{ rows: number; cols: number }>({ rows: 3, cols: 3 });
  const cellRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const focusCell = (r: number, c: number) => {
    setHovered({ rows: r, cols: c });
    cellRefs.current[(r - 1) * MAX_TABLE_COLS + (c - 1)]?.focus();
  };

  const handleCellKeyDown = (e: KeyboardEvent<HTMLButtonElement>, r: number, c: number) => {
    switch (e.key) {
      case "ArrowRight":
        e.preventDefault();
        focusCell(r, Math.min(MAX_TABLE_COLS, c + 1));
        break;
      case "ArrowLeft":
        e.preventDefault();
        focusCell(r, Math.max(1, c - 1));
        break;
      case "ArrowDown":
        e.preventDefault();
        focusCell(Math.min(MAX_TABLE_ROWS, r + 1), c);
        break;
      case "ArrowUp":
        e.preventDefault();
        focusCell(Math.max(1, r - 1), c);
        break;
      default:
        break;
    }
  };

  return (
    <div className="flex flex-col">
      {header}
      <div className="p-2.5 flex flex-col gap-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-foreground">Insert table</span>
          <span className="font-mono text-muted-foreground">
            {hovered.rows} × {hovered.cols}
          </span>
        </div>
        <div
          role="grid"
          aria-label="Table dimensions"
          className="grid gap-1"
          style={{ gridTemplateColumns: `repeat(${MAX_TABLE_COLS}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: MAX_TABLE_ROWS }, (_, rowIdx) =>
            Array.from({ length: MAX_TABLE_COLS }, (_, colIdx) => {
              const r = rowIdx + 1;
              const c = colIdx + 1;
              const active = r <= hovered.rows && c <= hovered.cols;
              return (
                <button
                  key={`${r}x${c}`}
                  ref={(el) => {
                    cellRefs.current[rowIdx * MAX_TABLE_COLS + colIdx] = el;
                  }}
                  type="button"
                  role="gridcell"
                  aria-label={`${r} by ${c} table`}
                  tabIndex={r === 1 && c === 1 ? 0 : -1}
                  onMouseEnter={() => setHovered({ rows: r, cols: c })}
                  onFocus={() => setHovered({ rows: r, cols: c })}
                  onKeyDown={(e) => handleCellKeyDown(e, r, c)}
                  onClick={() => onSelect(r, c)}
                  className={cn(
                    "size-4 rounded-[2px] border transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-primary",
                    active
                      ? "bg-primary/25 border-primary"
                      : "bg-muted/30 border-border hover:border-muted-foreground/50",
                  )}
                />
              );
            }),
          )}
        </div>
      </div>
    </div>
  );
}

export function CitationPickerContent({
  projectId,
  projectFilePaths,
  onSelect,
  header,
}: {
  projectId: string;
  projectFilePaths: readonly string[];
  onSelect: (key: string) => void;
  header?: ReactNode;
}) {
  const bibPaths = useMemo(() => collectBibFiles(projectFilePaths), [projectFilePaths]);
  const [entries, setEntries] = useState<BibtexEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(bibPaths.length > 0);

  useEffect(() => {
    if (bibPaths.length === 0) return;
    let cancelled = false;
    void fetchProjectBibEntries(projectId, bibPaths).then((res) => {
      if (cancelled) return;
      setEntries(res);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, bibPaths]);

  return (
    <Command>
      {header}
      <CommandInput placeholder="Search citations by key or title…" autoFocus />
      <CommandList>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            <span>Loading bibliography…</span>
          </div>
        ) : (
          <>
            <CommandEmpty>
              {bibPaths.length === 0
                ? "No .bib files found in project."
                : entries.length === 0
                  ? "No BibTeX entries found."
                  : "No matching citation."}
            </CommandEmpty>
            {entries.length > 0 && (
              <CommandGroup heading="Citations">
                {entries.map((entry) => (
                  <CommandItem
                    key={entry.key}
                    value={`${entry.key} ${entry.title ?? ""} ${entry.entryType}`}
                    onSelect={() => onSelect(entry.key)}
                    className="items-start"
                  >
                    <BookOpen className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-mono text-xs font-medium">{entry.key}</span>
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          @{entry.entryType}
                        </span>
                      </div>
                      {entry.title && (
                        <span className="truncate text-xs text-muted-foreground">
                          {entry.title}
                        </span>
                      )}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </>
        )}
      </CommandList>
    </Command>
  );
}

export function ReferencePickerContent({
  labels,
  onSelect,
  header,
}: {
  labels: readonly LatexLabelEntry[];
  onSelect: (key: string) => void;
  header?: ReactNode;
}) {
  return (
    <Command>
      {header}
      <CommandInput placeholder="Search labels in document…" autoFocus />
      <CommandList>
        <CommandEmpty>
          {labels.length === 0
            ? "No \\label{...} keys found in this document."
            : "No matching label."}
        </CommandEmpty>
        {labels.length > 0 && (
          <CommandGroup heading="Labels">
            {labels.map((item) => (
              <CommandItem
                key={item.key}
                value={`${item.key} ${item.context ?? ""}`}
                onSelect={() => onSelect(item.key)}
                className="items-start"
              >
                <Hash className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-mono text-xs font-medium">{item.key}</span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">
                      L{item.line}
                    </span>
                  </div>
                  {item.context && (
                    <span className="truncate text-xs text-muted-foreground">{item.context}</span>
                  )}
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  );
}
