import React, { useMemo, useRef } from "react";
import type { LogEntry } from "../../php/client";

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return iso;
  }
}

export function LogsPanel({
  logs,
  onClear,
  onCopy,
  errorsOnly,
  onToggleErrorsOnly
}: {
  logs: LogEntry[];
  onClear: () => void;
  onCopy: () => void;
  errorsOnly: boolean;
  onToggleErrorsOnly: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    if (!errorsOnly) return logs;
    return logs.filter((l) => l.level !== "info");
  }, [errorsOnly, logs]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <div className="text-xs text-muted">Preview Logs</div>
        <div className="flex items-center gap-2">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={errorsOnly} onChange={onToggleErrorsOnly} />
            errors only
          </label>
          <button className="rounded-lg border border-border bg-black/5 px-2 py-1 text-xs hover:border-slate-300" onClick={onCopy}>
            Copy
          </button>
          <button className="rounded-lg border border-border bg-black/5 px-2 py-1 text-xs hover:border-slate-300" onClick={onClear}>
            Clear
          </button>
        </div>
      </div>

      <div ref={ref} className="mono flex-1 overflow-auto px-3 py-2 text-xs leading-5">
        {!filtered.length ? (
          <div className="text-muted">No logs yet.</div>
        ) : (
          filtered.map((l, idx) => (
            <div key={`${l.ts}_${idx}`} className="whitespace-pre-wrap">
              <span className="text-muted">[{formatTime(l.ts)}]</span>{" "}
              <span className={l.level === "error" ? "text-red-600" : l.level === "warn" ? "text-amber-600" : "text-muted"}>
                {l.source}
              </span>{" "}
              <span>{l.message}</span>
              {l.data && typeof (l.data as any).errors === "string" && (l.data as any).errors ? (
                <div className="mt-1 rounded-md border border-border bg-black/5 p-2 text-[11px] text-muted">
                  {(l.data as any).errors}
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
