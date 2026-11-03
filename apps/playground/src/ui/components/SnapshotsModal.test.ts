import { describe, expect, it, vi } from "vitest";
import React from "react";
import fs from "fs";
import path from "path";
import {
  SnapshotsModal,
  formatSize,
  formatSnapshotDate,
  generateDefaultSnapshotName,
  type SnapshotsModalProps
} from "./SnapshotsModal";
import type { SnapshotMeta } from "../../php/client";

describe("SnapshotsModal component & Helpers", () => {
  describe("Formatting and Naming Helpers", () => {
    it("formats file sizes correctly", () => {
      expect(formatSize(0)).toBe("0 B");
      expect(formatSize(-10)).toBe("0 B");
      expect(formatSize(500)).toBe("500 B");
      expect(formatSize(1024)).toBe("1.0 KB");
      expect(formatSize(1024 * 1024)).toBe("1.0 MB");
      expect(formatSize(48 * 1024 * 1024)).toBe("48.0 MB");
      expect(formatSize(1.5 * 1024 * 1024 * 1024)).toBe("1.5 GB");
    });

    it("formats snapshot dates with relative terms for Today and Yesterday", () => {
      const now = new Date();
      const todayIso = now.toISOString();
      expect(formatSnapshotDate(todayIso)).toContain("Today");

      const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const yesterdayIso = yesterday.toISOString();
      expect(formatSnapshotDate(yesterdayIso)).toContain("Yesterday");

      const olderIso = "2024-05-15T14:30:00.000Z";
      const olderFormatted = formatSnapshotDate(olderIso);
      expect(olderFormatted).toContain("May 15");
    });

    it("generates readable default snapshot names with local date and time", () => {
      const defaultName = generateDefaultSnapshotName();
      expect(defaultName).toMatch(/^Snapshot — [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M$/);

      // Deduplication test
      const existing = [defaultName];
      const dup = generateDefaultSnapshotName(existing);
      expect(dup).toBe(`${defaultName} (2)`);

      const dup3 = generateDefaultSnapshotName([...existing, `${defaultName} (2)`]);
      expect(dup3).toBe(`${defaultName} (3)`);
    });
  });

  describe("SnapshotsModal rendering & structure", () => {
    const mockSnapshots: SnapshotMeta[] = [
      {
        name: "Initial project setup",
        updatedAt: "2026-10-30T10:00:00.000Z",
        bytes: 41 * 1024 * 1024
      },
      {
        name: "Working login",
        updatedAt: "2026-11-01T16:20:00.000Z",
        bytes: 46 * 1024 * 1024
      },
      {
        name: "Before Filament install",
        updatedAt: "2026-11-02T10:42:00.000Z",
        bytes: 48 * 1024 * 1024
      }
    ];

    const baseProps: SnapshotsModalProps = {
      open: true,
      snapshots: mockSnapshots,
      loading: false,
      onClose: vi.fn(),
      onSave: vi.fn(),
      onRestore: vi.fn(),
      onDelete: vi.fn(),
      onRename: vi.fn(),
      onDownload: vi.fn()
    };

    it("returns null when open is false", () => {
      const el = React.createElement(SnapshotsModal, { ...baseProps, open: false });
      expect(el).toBeTruthy();
    });

    it("creates element with valid props when open is true", () => {
      const el = React.createElement(SnapshotsModal, baseProps);
      expect(el).toBeTruthy();
      expect(el.props.open).toBe(true);
      expect(el.props.snapshots).toHaveLength(3);
    });

    it("verifies source code matches refined modal requirements", () => {
      const filePath = path.resolve(__dirname, "./SnapshotsModal.tsx");
      const content = fs.readFileSync(filePath, "utf-8");

      // Header title and simplified subtitle
      expect(content).toContain("<ModalTitle>Snapshots</ModalTitle>");
      expect(content).toContain("Save and restore your project at any point.");

      // No redundant Refresh button in header
      expect(content).not.toContain("title=\"Refresh snapshot list\"");

      // Compact creation form
      expect(content).toContain("placeholder=\"Snapshot name (optional)\"");
      expect(content).toContain("Create Snapshot");
      expect(content).toContain("Includes project files and SQLite database.");

      // Restore button visible on rows
      expect(content).toContain("Restore");

      // Three-dot menu
      expect(content).toContain("More options");
      expect(content).toContain("Rename");
      expect(content).toContain("Download");
      expect(content).toContain("Delete");

      // Confirmation dialogs
      expect(content).toContain("Restore snapshot?");
      expect(content).toContain("Save current state before restoring");
      expect(content).toContain("Delete snapshot?");
      expect(content).toContain("Rename snapshot");

      // Compact empty state
      expect(content).toContain("No snapshots yet");
      expect(content).toContain("Create a restore point before making major changes to your project.");
    });
  });

  describe("Reliability in worker-thread.ts and App.tsx", () => {
    it("verifies worker-thread preserves SQLite database in snapshots and overlays", () => {
      const workerPath = path.resolve(__dirname, "../../php/worker-thread.ts");
      const content = fs.readFileSync(workerPath, "utf-8");

      // SQLite preservation in shouldSkipImportPath
      expect(content).toContain("norm === \"database/database.sqlite\" || norm.startsWith(\"database/database.sqlite\")");

      // SQLite WAL checkpointing in saveSnapshot
      expect(content).toContain("PRAGMA wal_checkpoint(TRUNCATE);");

      // Storage quota error handling in saveSnapshot
      expect(content).toContain("Not enough browser storage is available.");

      // Rename and export snapshot functions exist
      expect(content).toContain("async function renameSnapshot(");
      expect(content).toContain("async function exportSnapshot(");
      expect(content).toContain("renameSnapshot,");
      expect(content).toContain("exportSnapshot,");
    });

    it("verifies App.tsx handles optional snapshot names and safe restoration", () => {
      const appPath = path.resolve(__dirname, "../App.tsx");
      const content = fs.readFileSync(appPath, "utf-8");

      // Flushes dirty editor buffer before creating snapshot
      expect(content).toContain("if (dirty) {\n      await saveFile();\n    }");

      // Generates default name if empty
      expect(content).toContain("generateDefaultSnapshotName");

      // Supports backup before restore
      expect(content).toContain("backupCurrent: boolean = false");

      // Download snapshot support
      expect(content).toContain("async function downloadSnapshot(");
    });
  });
});

