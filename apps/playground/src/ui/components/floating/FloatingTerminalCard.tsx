import React, { useState } from "react";
import type { PlaygroundApi } from "../../../php/client";
import { Terminal } from "../Terminal";

export function FloatingTerminalCard({
  api,
  onClose,
  onReloadPreview
}: {
  api: PlaygroundApi | null;
  onClose: () => void;
  onReloadPreview: () => void;
}) {
  const [activeCmd, setActiveCmd] = useState<string>("php artisan route:list");

  const examples = [
    { label: "php -v", cmd: "php -v" },
    { label: "php artisan route:list", cmd: "php artisan route:list" },
    { label: "php artisan migrate", cmd: "php artisan migrate" },
    { label: "php -r ...", cmd: 'php -r "echo \'Laravel \' . app()->version() . PHP_EOL;"' },
    { label: "node --version", cmd: "node --version" },
    { label: "npm run build", cmd: "npm run build" },
    { label: "npm install", cmd: "npm install" }
  ];

  return (
    <div
      className="fixed bottom-[156px] left-1/2 -translate-x-1/2 z-40 w-[840px] max-w-[95vw] h-[580px] max-h-[calc(100vh-175px)] bg-white text-slate-900 rounded-2xl shadow-[0_20px_60px_-15px_rgba(0,0,0,0.3)] border border-slate-200/90 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Header bar: Title & close button */}
      <div className="px-5 py-3.5 flex items-center justify-between border-b border-slate-100 shrink-0">
        <h2 className="text-sm font-bold text-slate-900 tracking-tight">Terminal</h2>

        <button
          type="button"
          className="rounded-lg p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
          onClick={onClose}
          title="Close terminal"
          aria-label="Close terminal"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Examples row: Single compact horizontal scroll row with explicit prefixes */}
      <div className="px-5 py-2 flex items-center gap-2 border-b border-slate-100 bg-slate-50/40 text-xs shrink-0">
        <span className="text-[11px] font-medium text-slate-400 select-none shrink-0">Examples:</span>
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          {examples.map((ex) => (
            <button
              key={ex.label}
              type="button"
              className="inline-flex shrink-0 items-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 transition shadow-2xs"
              onClick={() => {
                setActiveCmd(ex.cmd);
              }}
            >
              {ex.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main unified terminal area */}
      <div className="flex-1 min-h-0 flex flex-col p-4 overflow-hidden">
        {api ? (
          <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
            <Terminal
              api={api}
              onAfterRun={onReloadPreview}
              hideHeader
              initialCommand={activeCmd}
            />
          </div>
        ) : (
          <div className="p-4 text-xs text-slate-500">Playground API initializing...</div>
        )}
      </div>
    </div>
  );
}
