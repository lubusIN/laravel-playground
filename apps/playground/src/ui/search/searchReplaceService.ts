/**
 * Laravel Playground — Project-wide Search & Replace Service
 * Handles search indexing, matching, regex parsing, file grouping,
 * single-match replace, project-wide batch replace, and undo operations.
 */

import type { PlaygroundApi, SearchMatch } from "../../php/client";
import { parseFilePath } from "./searchUtils";
import { fileChangeNotifier } from "../preview/autoRefreshService";
import { getActiveProjectId } from "../projects/projectService";

export type SearchScope = "project" | "file";

export interface SearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  isRegex?: boolean;
  includeVendor?: boolean;
  scope?: SearchScope;
  targetPath?: string;
  query?: string;
}

export interface CodeMatchItem extends SearchMatch {
  id: string;
  relativePath: string;
  filename: string;
  dir: string;
  matchLength: number;
  matchText: string;
  previewBefore: string;
  previewMatch: string;
  previewAfter: string;
}

export interface FileMatchGroup {
  path: string;
  relativePath: string;
  filename: string;
  dir: string;
  matches: CodeMatchItem[];
  collapsed?: boolean;
}

export interface ReplacePreviewItem {
  path: string;
  relativePath: string;
  filename: string;
  count: number;
  hasUnsavedChanges?: boolean;
}

export interface ReplacePlan {
  query: string;
  replaceText: string;
  totalMatches: number;
  fileCount: number;
  files: ReplacePreviewItem[];
  proposedReplacements: Map<string, string>;
  originalContents: Map<string, string>;
}

export interface UndoOperation {
  id: string;
  timestamp: number;
  query: string;
  replaceText: string;
  fileCount: number;
  totalReplaced: number;
  previousContents: Record<string, string>;
}

/**
 * Escape special regex characters in plain text string
 */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds a valid RegExp object from search query and options
 */
export function buildSearchRegex(query: string, options: SearchOptions = {}): RegExp | null {
  if (!query) return null;
  const { caseSensitive = false, wholeWord = false, isRegex = false } = options;

  let pattern = isRegex ? query : escapeRegex(query);
  if (wholeWord) {
    pattern = `\\b(?:${pattern})\\b`;
  }

  const flags = caseSensitive ? "g" : "gi";
  try {
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

/**
 * Detects line ending convention in text (\r\n vs \n)
 */
export function detectLineEnding(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

/**
 * Normalizes replacement text line endings to match target text
 */
export function normalizeLineEndings(text: string, targetLineEnding: "\r\n" | "\n"): string {
  if (targetLineEnding === "\r\n") {
    return text.replace(/\r?\n/g, "\r\n");
  }
  return text.replace(/\r\n/g, "\n");
}

/**
 * Find all matching occurrences inside a given text string
 */
export function findMatchesInText(
  path: string,
  text: string,
  query: string,
  options: SearchOptions = {}
): CodeMatchItem[] {
  if (!query || !text) return [];

  const regex = buildSearchRegex(query, options);
  if (!regex) return [];

  const { relativePath, filename, dir } = parseFilePath(path);
  const matches: CodeMatchItem[] = [];

  const lineStarts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10 /* \n */) {
      lineStarts.push(i + 1);
    }
  }

  function getLineCol(offset: number): { line: number; col: number; lineStart: number } {
    let lo = 0;
    let hi = lineStarts.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (lineStarts[mid]! <= offset) lo = mid + 1;
      else hi = mid;
    }
    const lineIdx = Math.max(0, lo - 1);
    const lineStart = lineStarts[lineIdx] ?? 0;
    return { line: lineIdx + 1, col: offset - lineStart + 1, lineStart };
  }

  let match: RegExpExecArray | null;
  let matchCounter = 0;

  while ((match = regex.exec(text)) !== null) {
    const start = match.index;
    const matchText = match[0];
    const matchLength = matchText.length;

    // Guard against zero-length matches (e.g. ^ or \b in regex)
    if (matchLength === 0) {
      regex.lastIndex++;
      continue;
    }

    const { line, col, lineStart } = getLineCol(start);
    const nextNewline = text.indexOf("\n", lineStart);
    const lineEnd = nextNewline === -1 ? text.length : nextNewline;
    const rawLine = text.slice(lineStart, lineEnd).replace(/\r$/, "");

    const colIdx = col - 1;
    const previewBefore = rawLine.slice(0, colIdx);
    const previewMatch = rawLine.slice(colIdx, colIdx + matchLength);
    const previewAfter = rawLine.slice(colIdx + matchLength);

    matches.push({
      id: `${path}:${line}:${col}:${matchCounter++}`,
      path,
      relativePath,
      filename,
      dir,
      line,
      column: col,
      matchLength,
      matchText,
      lineText: rawLine,
      previewBefore,
      previewMatch,
      previewAfter
    });
  }

  return matches;
}

/**
 * Transforms raw SearchMatch[] from API or in-memory search into structured CodeMatchItem[]
 */
export function formatSearchMatches(
  rawMatches: SearchMatch[],
  query: string,
  options: SearchOptions = {}
): CodeMatchItem[] {
  return rawMatches.map((m, idx) => {
    const { relativePath, filename, dir } = parseFilePath(m.path);
    const colIdx = Math.max(0, m.column - 1);
    const length = m.matchLength && m.matchLength > 0 ? m.matchLength : query.length;
    const matchText = m.lineText.slice(colIdx, colIdx + length) || query;
    const previewBefore = m.lineText.slice(0, colIdx);
    const previewMatch = m.lineText.slice(colIdx, colIdx + length);
    const previewAfter = m.lineText.slice(colIdx + length);

    return {
      id: `${m.path}:${m.line}:${m.column}:${idx}`,
      path: m.path,
      relativePath,
      filename,
      dir,
      line: m.line,
      column: m.column,
      matchLength: length,
      matchText,
      lineText: m.lineText,
      previewBefore,
      previewMatch,
      previewAfter
    };
  });
}

/**
 * Groups search matches by file for clean structured results view
 */
export function groupMatchesByFile(matches: CodeMatchItem[]): FileMatchGroup[] {
  const map = new Map<string, FileMatchGroup>();

  for (const m of matches) {
    let group = map.get(m.path);
    if (!group) {
      group = {
        path: m.path,
        relativePath: m.relativePath,
        filename: m.filename,
        dir: m.dir,
        matches: []
      };
      map.set(m.path, group);
    }
    group.matches.push(m);
  }

  return Array.from(map.values()).sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

/**
 * Replace a single occurrence inside a file's content
 */
export function replaceOneInText(
  text: string,
  match: { line: number; column: number; matchLength: number; matchText?: string },
  replaceWith: string,
  options: SearchOptions = {}
): string {
  const lineStarts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }

  const lineStart = lineStarts[match.line - 1];
  if (lineStart === undefined) return text;

  const offset = lineStart + match.column - 1;
  const currentChunk = text.slice(offset, offset + match.matchLength);

  let replacement = replaceWith;
  if (options.isRegex && match.matchText) {
    try {
      const singleRegex = new RegExp(options.query || match.matchText, options.caseSensitive ? "" : "i");
      replacement = match.matchText.replace(singleRegex, replaceWith);
    } catch {
      replacement = replaceWith;
    }
  }

  // Preserve line ending convention
  const lineEnding = detectLineEnding(text);
  replacement = normalizeLineEndings(replacement, lineEnding);

  return text.slice(0, offset) + replacement + text.slice(offset + match.matchLength);
}

/**
 * Replace all occurrences inside a file's content
 */
export function replaceAllInText(
  text: string,
  query: string,
  replaceWith: string,
  options: SearchOptions = {}
): { newText: string; count: number } {
  const regex = buildSearchRegex(query, options);
  if (!regex) return { newText: text, count: 0 };

  const lineEnding = detectLineEnding(text);
  const normalizedReplacement = normalizeLineEndings(replaceWith, lineEnding);

  let count = 0;
  const newText = text.replace(regex, (m) => {
    count++;
    if (options.isRegex) {
      try {
        const pattern = options.wholeWord ? `\\b(?:${query})\\b` : query;
        return m.replace(new RegExp(pattern, options.caseSensitive ? "" : "i"), normalizedReplacement);
      } catch {
        return normalizedReplacement;
      }
    }
    return normalizedReplacement;
  });

  return { newText, count };
}

/**
 * Calculates a complete Replace All plan across all files without modifying disk
 */
export async function calculateReplaceAllPlan(
  api: PlaygroundApi,
  fileGroups: FileMatchGroup[],
  query: string,
  replaceWith: string,
  options: SearchOptions = {},
  fileBuffers: Record<string, { text: string; dirty: boolean }> = {}
): Promise<ReplacePlan> {
  const proposedReplacements = new Map<string, string>();
  const originalContents = new Map<string, string>();
  const previewFiles: ReplacePreviewItem[] = [];
  let totalMatches = 0;

  for (const group of fileGroups) {
    const isBufferDirty = Boolean(fileBuffers[group.path]?.dirty);
    let originalText = "";

    if (fileBuffers[group.path]) {
      originalText = fileBuffers[group.path]!.text;
    } else {
      try {
        originalText = await api.readText(group.path);
      } catch {
        continue;
      }
    }

    const { newText, count } = replaceAllInText(originalText, query, replaceWith, options);
    if (count > 0) {
      originalContents.set(group.path, originalText);
      proposedReplacements.set(group.path, newText);
      totalMatches += count;

      previewFiles.push({
        path: group.path,
        relativePath: group.relativePath,
        filename: group.filename,
        count,
        hasUnsavedChanges: isBufferDirty
      });
    }
  }

  return {
    query,
    replaceText: replaceWith,
    totalMatches,
    fileCount: previewFiles.length,
    files: previewFiles,
    proposedReplacements,
    originalContents
  };
}

/**
 * Applies a Replace All plan to the filesystem and returns an UndoOperation
 */
export async function applyReplaceAllPlan(
  api: PlaygroundApi,
  plan: ReplacePlan,
  projectId?: string
): Promise<UndoOperation> {
  const previousContents: Record<string, string> = {};
  const effectiveProjectId = projectId || getActiveProjectId() || "default";

  for (const [path, newContent] of plan.proposedReplacements.entries()) {
    const orig = plan.originalContents.get(path) ?? "";
    previousContents[path] = orig;
    await api.writeText(path, newContent, { projectId: effectiveProjectId });
    fileChangeNotifier.notify({
      projectId: effectiveProjectId,
      path,
      operation: "update",
      source: "search-replace",
      forceReload: true,
      content: newContent,
      timestamp: Date.now()
    });
  }

  return {
    id: `undo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    query: plan.query,
    replaceText: plan.replaceText,
    fileCount: plan.fileCount,
    totalReplaced: plan.totalMatches,
    previousContents
  };
}

/**
 * Reverts an UndoOperation by writing previous file contents back to the filesystem
 */
export async function applyUndoOperation(
  api: PlaygroundApi,
  undoOp: UndoOperation,
  projectId?: string
): Promise<void> {
  const effectiveProjectId = projectId || getActiveProjectId() || "default";
  for (const [path, prevText] of Object.entries(undoOp.previousContents)) {
    await api.writeText(path, prevText, { projectId: effectiveProjectId });
    fileChangeNotifier.notify({
      projectId: effectiveProjectId,
      path,
      operation: "update",
      source: "search-replace",
      forceReload: true,
      content: prevText,
      timestamp: Date.now()
    });
  }
}

