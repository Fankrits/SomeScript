import Fuse from "fuse.js";

export interface Searchable {
  label: string;
  /** Extra search terms (synonyms, LaTeX command name, glyph). */
  keywords?: string;
}

/**
 * Ranked fuzzy search for the ⌘K palette, powered by Fuse.js (github.com/krisk/Fuse,
 * v7). Matches the label first, synonyms second; the raw LaTeX snippet body is
 * deliberately not indexed, so "referen" no longer finds "Figure" through its `\label{}`.
 * Empty query returns the input order unchanged.
 */
export function searchEntries<T extends Searchable>(entries: readonly T[], query: string): T[] {
  const q = query.trim();
  if (!q) return [...entries];
  const fuse = new Fuse(entries, {
    keys: [
      { name: "label", weight: 0.7 },
      { name: "keywords", weight: 0.3 },
    ],
    threshold: 0.2, // 0 = exact, 1 = anything; 0.2 tolerates one typo in a longer word
    ignoreLocation: true, // match anywhere in the string, not just near the start
    minMatchCharLength: Math.min(2, q.length),
  });
  return fuse.search(q).map((r) => r.item);
}
