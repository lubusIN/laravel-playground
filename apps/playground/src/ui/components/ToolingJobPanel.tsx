import React, { useEffect, useRef, useState } from "react";
import type { ToolingJobView } from "../remoteTooling/jobs";

function formatElapsed(startedAt: string, now: number): string {
  const elapsed = Math.max(0, now - Date.parse(startedAt));
  const seconds = Math.floor(elapsed / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function ToolingJobPanel({
  job,
  onCancel
}: {
  job: ToolingJobView | null;
  onCancel: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  const outputRef = useRef<HTMLPreElement | null>(null);
  const active = job?.status === "queued" || job?.status === "running";

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  useEffect(() => {
    if (!outputRef.current) return;
    outputRef.current.scrollTop = outputRef.current.scrollHeight;
  }, [job?.logs]);

  if (!job) return null;

  const progress = Math.max(0, Math.min(100, Math.round(job.progress * 100)));
  const tone = job.status === "failed"
    ? "text-red-700"
    : job.status === "cancelled"
      ? "text-amber-700"
      : job.status === "succeeded"
        ? "text-emerald-700"
        : "text-slate-900";

  return (
    <div className="border-t border-slate-100 bg-slate-50/80 px-6 py-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs">
            <span className={`font-semibold capitalize ${tone}`}>{job.status}</span>
            <span className="truncate text-slate-600">{job.message}</span>
            <span className="ml-auto shrink-0 text-slate-400 font-mono text-[11px]">{formatElapsed(job.createdAt, now)}</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200">
            <div className="h-full rounded-full bg-[#ff2d20] transition-[width] duration-300" style={{ width: `${progress}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-[11px] text-slate-500 font-medium">
            <span className="capitalize">{job.phase.replaceAll("-", " ")}</span>
            <span>{progress}%</span>
          </div>
        </div>
        {active && job.id ? (
          <button
            className="shrink-0 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 hover:border-red-300 transition shadow-xs"
            onClick={onCancel}
          >
            Cancel
          </button>
        ) : null}
      </div>
      {job.logs ? (
        <pre ref={outputRef} className="font-mono mt-3 max-h-36 overflow-auto whitespace-pre-wrap rounded-xl bg-slate-900 p-3 text-[11px] leading-relaxed text-slate-100 shadow-inner">
          {job.logs}
        </pre>
      ) : active ? (
        <div className="mt-2 text-xs text-slate-400 italic">Waiting for command output…</div>
      ) : null}
      {job.error ? <div className="mt-2 whitespace-pre-wrap text-xs text-red-700 font-medium">{job.error}</div> : null}
    </div>
  );
}
