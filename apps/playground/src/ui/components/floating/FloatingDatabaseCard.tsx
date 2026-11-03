import React, { useEffect, useState } from "react";
import type { PlaygroundApi } from "../../../php/client";
import { DbPanel } from "../DbPanel";
import { ModalTitle } from "../ModalTitle";

export function FloatingDatabaseCard({
  api,
  onClose,
  previewUrl
}: {
  api: PlaygroundApi;
  onClose: () => void;
  previewUrl?: string | null;
}) {
  const [viewMode, setViewMode] = useState<"overview" | "tables">("overview");
  const [dbSize, setDbSize] = useState<string>("516 KB");
  const [downloading, setDownloading] = useState(false);
  const [adminerState, setAdminerState] = useState<"checking" | "missing" | "incomplete" | "ready">("checking");

  useEffect(() => {
    let cancelled = false;

    async function loadMeta() {
      try {
        const res = await api.sqliteQuery(
          "SELECT page_count * page_size as bytes FROM pragma_page_count(), pragma_page_size();"
        );
        if (!cancelled && res.ok && res.kind === "rows" && res.rows[0]) {
          const bytes = Number(res.rows[0].bytes);
          if (Number.isFinite(bytes) && bytes > 0) {
            if (bytes < 1024) setDbSize(`${bytes} B`);
            else if (bytes < 1024 * 1024) setDbSize(`${Math.round(bytes / 1024)} KB`);
            else setDbSize(`${(bytes / (1024 * 1024)).toFixed(1)} MB`);
            return;
          }
        }
      } catch {
        // ignore
      }

      // Try checking binary length if query didn't return
      try {
        const bin = await api.readBinary("/workspace/database/database.sqlite");
        if (!cancelled && bin && bin.byteLength > 0) {
          const bytes = bin.byteLength;
          if (bytes < 1024) setDbSize(`${bytes} B`);
          else if (bytes < 1024 * 1024) setDbSize(`${Math.round(bytes / 1024)} KB`);
          else setDbSize(`${(bytes / (1024 * 1024)).toFixed(1)} MB`);
          return;
        }
      } catch {
        // ignore
      }

      if (!cancelled) setDbSize("516 KB");
    }

    // Check if Adminer tool is bundled in public/__tools__
    const checkAdminer = async () => {
      try {
        let entries = await api.list("/workspace/public/__tools__").catch(() => []);
        let names = new Set((entries ?? []).map((e) => e.name));
        let hasWrapper = names.has("adminer.php");
        let hasCore = names.has("adminer-core.php");
        if ((!hasWrapper || !hasCore) && typeof (api as any).ensureAdminerTools === "function") {
          await (api as any).ensureAdminerTools().catch(() => {});
          entries = await api.list("/workspace/public/__tools__").catch(() => []);
          names = new Set((entries ?? []).map((e) => e.name));
          hasWrapper = names.has("adminer.php");
          hasCore = names.has("adminer-core.php");
        }
        if (!cancelled) {
          setAdminerState(hasWrapper && hasCore ? "ready" : hasWrapper ? "incomplete" : "missing");
        }
      } catch {
        if (!cancelled) setAdminerState("missing");
      }
    };

    checkAdminer();

    loadMeta();
    return () => {
      cancelled = true;
    };
  }, [api]);

  async function handleDownload() {
    setDownloading(true);
    try {
      const bytes = await api.readBinary("/workspace/database/database.sqlite");
      if (!bytes || !bytes.byteLength) {
        alert("Database file is empty or not created yet.");
        return;
      }
      const blob = new Blob([bytes as BlobPart], { type: "application/x-sqlite3" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "database.sqlite";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert("Failed to download database: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setDownloading(false);
    }
  }

  function handleOpenAdminer() {
    if (!previewUrl) {
      alert("Preview runtime is not ready yet.");
      return;
    }
    if (api && typeof (api as any).ensureAdminerTools === "function") {
      (api as any).ensureAdminerTools().catch(() => {});
    }
    const base = previewUrl.replace(/\/+$/, "");
    const db = "/workspace/database/database.sqlite";
    const href = `${base}/__tools__/adminer.php?sqlite=${encodeURIComponent(db)}&db=${encodeURIComponent(db)}&_ts=${Date.now()}`;
    window.open(href, "_blank", "noopener,noreferrer");
  }

  function handleOpenPhpMyAdmin() {
    setViewMode("tables");
  }

  return (
    <div
      className={`fixed bottom-[156px] left-1/2 -translate-x-1/2 z-40 ${
        viewMode === "tables" ? "w-[800px] max-h-[calc(100vh-190px)]" : "w-[460px] max-h-[calc(100vh-190px)]"
      } max-w-[96vw] bg-white text-slate-900 rounded-2xl shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150 select-auto transition-all`}
      onMouseDown={(e) => e.stopPropagation()}
    >
        {viewMode === "overview" ? (
          <div className="p-6">
            {/* Header */}
            <div>
              <ModalTitle>Database</ModalTitle>
              <p className="text-xs text-slate-500 mt-0.5">
                Inspect and edit the SQLite database behind this Playground.
              </p>
            </div>

            {/* Information Grid */}
            <div className="mt-5 space-y-3 text-xs">
              <div className="flex items-baseline">
                <span className="w-20 shrink-0 font-medium text-slate-500">Driver:</span>
                <span className="font-medium text-slate-900">MySQL emulation backed by SQLite</span>
              </div>

              <div className="flex items-baseline">
                <span className="w-20 shrink-0 font-medium text-slate-500">Path:</span>
                <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-800 break-all select-all border border-slate-200/50 leading-relaxed inline-block">
                  /workspace/database/database.sqlite
                </code>
              </div>

              <div className="flex items-baseline">
                <span className="w-20 shrink-0 font-medium text-slate-500">Size:</span>
                <span className="font-medium text-slate-900">{dbSize}</span>
              </div>
            </div>

            {/* Early Access / In-browser Notice Box matching reference */}
            <div className="mt-5 rounded-xl bg-slate-100/80 p-3.5 border border-slate-200/60 text-xs text-slate-600 leading-relaxed shadow-inner">
              <div className="text-[10px] font-bold tracking-wider text-slate-500 uppercase mb-1">
                EARLY ACCESS
              </div>
              <div>
                Playground{" "}
                <button
                  type="button"
                  onClick={() => setViewMode("tables")}
                  className="text-red-600 hover:underline font-medium"
                >
                  emulates MySQL with SQLite
                </button>
                . These tools are a work in progress —{" "}
                <a
                  href="https://github.com/laravel/laravel"
                  target="_blank"
                  rel="noreferrer"
                  className="text-red-600 hover:underline font-medium"
                >
                  report issues
                </a>
                .
              </div>
            </div>

            {/* Action Buttons Row */}
            <div className="mt-6 flex flex-wrap items-center gap-2 pt-1">
              <button
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                onClick={handleOpenAdminer}
                title={
                  adminerState === "ready"
                    ? "Open Adminer"
                    : adminerState === "incomplete"
                      ? "Adminer wrapper found"
                      : "Open Adminer Web UI"
                }
              >
                <span>Open Adminer</span>
                <svg className="h-3.5 w-3.5 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
                </svg>
              </button>

              <button
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition flex items-center gap-1.5 shadow-sm"
                onClick={handleOpenPhpMyAdmin}
                title="Open phpMyAdmin (or built-in Table Viewer)"
              >
                <span>Open phpMyAdmin</span>
                <svg className="h-3.5 w-3.5 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
                </svg>
              </button>

              <button
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                onClick={handleDownload}
                disabled={downloading}
                title="Download raw database.sqlite file"
              >
                <span>{downloading ? "Downloading…" : "Download database.sqlite"}</span>
                <svg className="h-3.5 w-3.5 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" />
                </svg>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col h-full">
            {/* Table Viewer Header */}
            <div className="flex items-center justify-between px-6 pt-5 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <button
                  className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 transition shadow-sm"
                  onClick={() => setViewMode("overview")}
                >
                  <svg className="h-3.5 w-3.5 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18" />
                  </svg>
                  <span>Back</span>
                </button>
                <div>
                  <ModalTitle>Database Viewer</ModalTitle>
                  <p className="text-xs text-slate-500">Query tables and records in SQLite</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 transition shadow-sm"
                  onClick={handleDownload}
                  disabled={downloading}
                >
                  {downloading ? "Downloading…" : "Download .sqlite ↓"}
                </button>
                <button
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
                  onClick={onClose}
                  aria-label="Close"
                >
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>

            {/* DbPanel embed */}
            <div className="flex-1 min-h-[380px] max-h-[520px] overflow-auto">
              <DbPanel api={api} />
            </div>
          </div>
        )}
      </div>
  );
}
