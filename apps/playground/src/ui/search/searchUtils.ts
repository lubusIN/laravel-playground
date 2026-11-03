/**
 * Search utilities for Laravel Playground Quick Search.
 * Supports tiered relevance ranking, fuzzy character matching, highlighted segments,
 * and per-project recent files persistence.
 */

export type FileSearchMatch = {
  path: string;
  relativePath: string;
  filename: string;
  dir: string;
  tier: 1 | 2 | 3 | 4 | 5;
  score: number;
  highlightIndices: number[]; // indices in filename
  dirHighlightIndices?: number[]; // indices in dir (for tier 5)
};

export type TextSegment = {
  text: string;
  highlight: boolean;
};

/**
 * Splits path into relativePath, filename, and directory.
 */
export function parseFilePath(fullPath: string): { relativePath: string; filename: string; dir: string } {
  const clean = fullPath.replace(/^\/workspace\/?/, "").replace(/^\/+/, "");
  const lastSlash = clean.lastIndexOf("/");
  if (lastSlash === -1) {
    return {
      relativePath: clean,
      filename: clean,
      dir: ""
    };
  }
  return {
    relativePath: clean,
    filename: clean.slice(lastSlash + 1),
    dir: clean.slice(0, lastSlash + 1)
  };
}

/**
 * Fuzzy matching algorithm that returns match status, score, and matched character indices.
 */
export function matchFuzzy(text: string, query: string): { matched: boolean; score: number; indices: number[] } {
  const tLower = text.toLowerCase();
  const qLower = query.toLowerCase();

  if (!qLower) return { matched: true, score: 0, indices: [] };
  if (qLower.length > tLower.length) return { matched: false, score: 0, indices: [] };

  let tIdx = 0;
  let qIdx = 0;
  const indices: number[] = [];
  let score = 0;
  let consecutive = 0;

  while (tIdx < text.length && qIdx < query.length) {
    if (tLower[tIdx] === qLower[qIdx]) {
      indices.push(tIdx);
      qIdx++;
      consecutive++;
      // Score bonuses:
      score += 5 * consecutive; // consecutive character bonus
      // Word boundary bonus (start of string, camelCase, after slash, dot, underscore, dash)
      if (
        tIdx === 0 ||
        text[tIdx - 1] === "/" ||
        text[tIdx - 1] === "_" ||
        text[tIdx - 1] === "-" ||
        text[tIdx - 1] === "."
      ) {
        score += 15;
      } else if (text[tIdx] >= "A" && text[tIdx] <= "Z" && text[tIdx - 1] >= "a" && text[tIdx - 1] <= "z") {
        score += 10;
      }
    } else {
      consecutive = 0;
    }
    tIdx++;
  }

  if (qIdx === query.length) {
    return { matched: true, score, indices };
  }
  return { matched: false, score: 0, indices: [] };
}

/**
 * Breaks a string into highlighted and non-highlighted segments based on character indices.
 */
export function getHighlightedSegments(text: string, highlightIndices: number[]): TextSegment[] {
  if (!highlightIndices.length) {
    return [{ text, highlight: false }];
  }

  const indexSet = new Set(highlightIndices);
  const segments: TextSegment[] = [];
  let currentHighlight = indexSet.has(0);
  let currentText = text[0] ?? "";

  for (let i = 1; i < text.length; i++) {
    const isHigh = indexSet.has(i);
    if (isHigh === currentHighlight) {
      currentText += text[i];
    } else {
      if (currentText) segments.push({ text: currentText, highlight: currentHighlight });
      currentHighlight = isHigh;
      currentText = text[i]!;
    }
  }

  if (currentText) {
    segments.push({ text: currentText, highlight: currentHighlight });
  }

  return segments;
}

/**
 * Returns matching substring indices [start, start + 1, ..., end - 1].
 */
export function getSubstringIndices(startIndex: number, length: number): number[] {
  const indices: number[] = [];
  for (let i = 0; i < length; i++) {
    indices.push(startIndex + i);
  }
  return indices;
}

/**
 * Ranks all project files according to the 5 tiered relevance criteria:
 * 1. Exact filename match
 * 2. Filename starts with query
 * 3. Filename contains query
 * 4. Fuzzy filename match
 * 5. Relative path match
 */
export function rankFileMatches(files: string[], query: string, limit = 60): FileSearchMatch[] {
  const q = query.trim();
  if (!q) return [];
  const qLower = q.toLowerCase();

  const results: FileSearchMatch[] = [];

  for (const fullPath of files) {
    const { relativePath, filename, dir } = parseFilePath(fullPath);
    const fnLower = filename.toLowerCase();
    const fnNoExt = fnLower.replace(/\.[^.]+$/, "");
    const qNoExt = qLower.replace(/\.[^.]+$/, "");

    // 1. Exact filename match (e.g. "web.php" === "web.php" or "web" === "web" for "web.php")
    if (fnLower === qLower || fnNoExt === qNoExt) {
      const matchLen = fnLower === qLower ? q.length : (fnLower.startsWith(qLower) ? q.length : fnNoExt.length);
      results.push({
        path: fullPath,
        relativePath,
        filename,
        dir,
        tier: 1,
        score: 10000 - filename.length,
        highlightIndices: getSubstringIndices(0, Math.min(matchLen, filename.length))
      });
      continue;
    }

    // 2. Filename starts with query
    if (fnLower.startsWith(qLower)) {
      results.push({
        path: fullPath,
        relativePath,
        filename,
        dir,
        tier: 2,
        score: 8000 - filename.length,
        highlightIndices: getSubstringIndices(0, q.length)
      });
      continue;
    }

    // 3. Filename contains query as substring
    const substrIdx = fnLower.indexOf(qLower);
    if (substrIdx !== -1) {
      results.push({
        path: fullPath,
        relativePath,
        filename,
        dir,
        tier: 3,
        score: 6000 - substrIdx * 10 - filename.length,
        highlightIndices: getSubstringIndices(substrIdx, q.length)
      });
      continue;
    }

    // 4. Fuzzy filename match
    const fuzzy = matchFuzzy(filename, q);
    if (fuzzy.matched) {
      results.push({
        path: fullPath,
        relativePath,
        filename,
        dir,
        tier: 4,
        score: 4000 + fuzzy.score - filename.length,
        highlightIndices: fuzzy.indices
      });
      continue;
    }

    // 5. Relative path match (directory contains or matches query)
    const dirLower = dir.toLowerCase();
    const dirSubstrIdx = dirLower.indexOf(qLower);
    if (dirSubstrIdx !== -1) {
      results.push({
        path: fullPath,
        relativePath,
        filename,
        dir,
        tier: 5,
        score: 2000 - dirSubstrIdx * 5 - relativePath.length,
        highlightIndices: [],
        dirHighlightIndices: getSubstringIndices(dirSubstrIdx, q.length)
      });
      continue;
    }

    // Fuzzy path match
    const fuzzyDir = matchFuzzy(relativePath, q);
    if (fuzzyDir.matched) {
      // Split indices into dir vs filename
      const fnStartInRel = relativePath.length - filename.length;
      const fnIndices = fuzzyDir.indices
        .filter((idx) => idx >= fnStartInRel)
        .map((idx) => idx - fnStartInRel);
      const dirIndices = fuzzyDir.indices.filter((idx) => idx < fnStartInRel);

      results.push({
        path: fullPath,
        relativePath,
        filename,
        dir,
        tier: 5,
        score: 1000 + fuzzyDir.score - relativePath.length,
        highlightIndices: fnIndices,
        dirHighlightIndices: dirIndices
      });
    }
  }

  // Sort by tier ascending (1 is highest), then score descending, then filename length
  results.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (b.score !== a.score) return b.score - a.score;
    return a.filename.localeCompare(b.filename);
  });

  return results.slice(0, limit);
}

// ---------------------------------------------------------------------------
// Recent Files Storage (Per Project)
// ---------------------------------------------------------------------------

const RECENT_FILES_KEY_PREFIX = "lp_recent_files_";
const inMemoryRecents = new Map<string, string[]>();

function getStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== "undefined" && (globalThis as any).localStorage) {
      return (globalThis as any).localStorage;
    }
  } catch {
    // ignore
  }
  return null;
}

export function getRecentFiles(projectName: string): string[] {
  const key = `${RECENT_FILES_KEY_PREFIX}${projectName || "default"}`;
  const storage = getStorage();
  if (!storage) {
    return inMemoryRecents.get(key) ?? [];
  }
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

export function addRecentFile(projectName: string, path: string): void {
  const key = `${RECENT_FILES_KEY_PREFIX}${projectName || "default"}`;
  const recents = getRecentFiles(projectName);
  const updated = [path, ...recents.filter((p) => p !== path)].slice(0, 20);
  const storage = getStorage();
  if (!storage) {
    inMemoryRecents.set(key, updated);
    return;
  }
  try {
    storage.setItem(key, JSON.stringify(updated));
  } catch {
    inMemoryRecents.set(key, updated);
  }
}

export function clearRecentFiles(projectName: string): void {
  const key = `${RECENT_FILES_KEY_PREFIX}${projectName || "default"}`;
  inMemoryRecents.delete(key);
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // ignore
  }
}
