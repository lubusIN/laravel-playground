import { DiffEditor } from "@monaco-editor/react";
import React, { useEffect, useRef } from "react";
import { ModalTitle } from "./ModalTitle";

export function DiffModal({
  open,
  title,
  language,
  baseline,
  current,
  note,
  loading,
  error,
  onClose
}: {
  open: boolean;
  title: string;
  language: string;
  baseline: string | null;
  current: string | null;
  note?: string;
  loading: boolean;
  error: string | null;
  onClose: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/20 p-4" onMouseDown={onClose}>
      <div
        className="mt-10 flex h-[80vh] w-full max-w-[1200px] flex-col overflow-hidden rounded-lg border border-border bg-panel shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
        ref={containerRef}
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="min-w-0">
            <ModalTitle as="div" className="mono truncate">
              {title}
            </ModalTitle>
            <div className="mt-1 text-xs text-muted">Baseline (left) vs Current (right)</div>
          </div>
          <div className="flex items-center gap-2">
            <button className="rounded-lg border border-border bg-black/5 px-2 py-1 text-xs hover:border-slate-300" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        {note ? (
          <div className="border-b border-border bg-black/5 px-4 py-2 text-xs text-muted">{note}</div>
        ) : null}
        {error ? <div className="border-b border-border bg-red-500/10 px-4 py-2 text-xs text-red-700">{error}</div> : null}

        <div className="min-h-0 flex-1 bg-bg">
          {loading ? (
            <div className="p-4 text-xs text-muted">Loading…</div>
          ) : baseline === null && current === null ? (
            <div className="p-4 text-xs text-muted">No diff available.</div>
          ) : (
            <DiffEditor
              height="100%"
              language={language}
              original={baseline ?? ""}
              modified={current ?? ""}
              onMount={(editor, monaco) => {
                if (typeof document !== "undefined" && (document as any).fonts?.ready) {
                  (document as any).fonts.ready.then(() => {
                    try {
                      monaco.editor?.remeasureFonts?.();
                      editor?.layout?.();
                    } catch {}
                  });
                }
              }}
              options={{
                readOnly: true,
                renderSideBySide: true,
                minimap: { enabled: false },
                fontFamily: "'JetBrains Mono', 'SFMono-Regular', Consolas, monospace",
                fontSize: 14,
                fontWeight: "400",
                lineHeight: 22.4,
                fontLigatures: false,
                wordWrap: "on",
                scrollBeyondLastLine: false
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
