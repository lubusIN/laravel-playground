import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ToolingJobView } from "../remoteTooling/jobs";
import type { RemoteToolingConfig, ToolingCacheStats } from "../remoteTooling/types";
import { ToolingJobPanel } from "./ToolingJobPanel";

export function RemoteToolingModal({
  open,
  connected,
  config,
  busy,
  cache,
  cacheBusy,
  error,
  notice,
  job,
  onClose,
  onSave,
  onTest,
  onBuild,
  onRefreshCache,
  onClearCache,
  onCancelJob,
}: {
  open: boolean;
  connected: boolean;
  config: RemoteToolingConfig;
  busy: boolean;
  cache: ToolingCacheStats | null;
  cacheBusy: boolean;
  error: string | null;
  notice: string | null;
  job: ToolingJobView | null;
  onClose: () => void;
  onSave: (config: RemoteToolingConfig) => void;
  onTest: (config: RemoteToolingConfig) => void;
  onBuild: (config: RemoteToolingConfig) => void;
  onRefreshCache: () => void;
  onClearCache: () => void;
  onCancelJob: () => void;
}) {
  const [url, setUrl] = useState(config.url);
  const [token, setToken] = useState(config.token);
  const [allowPreviewOutbound, setAllowPreviewOutbound] = useState(config.allowPreviewOutbound);
  const urlRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setUrl(config.url);
    setToken(config.token);
    setAllowPreviewOutbound(config.allowPreviewOutbound);
    setTimeout(() => urlRef.current?.focus(), 0);
  }, [config.allowPreviewOutbound, config.token, config.url, open]);

  const canTest = useMemo(() => !busy && !cacheBusy && !!url.trim(), [busy, cacheBusy, url]);
  const canBuild = useMemo(() => !busy && !cacheBusy && !!url.trim() && (connected || !!token.trim()), [busy, cacheBusy, connected, token, url]);

  const nextConfig: RemoteToolingConfig = useMemo(() => {
    return { url: url.trim(), token: token.trim(), allowPreviewOutbound };
  }, [allowPreviewOutbound, token, url]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        className="flex w-full max-w-[800px] flex-col overflow-hidden rounded-2xl bg-white text-slate-900 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 px-6 pt-5 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-100 shadow-xs">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 14.25h13.5m-13.5 0a3 3 0 0 1-3-3m3 3a3 3 0 1 0 0 6h13.5a3 3 0 1 0 0-6m-16.5-3a3 3 0 0 1 3-3h13.5a3 3 0 0 1 3 3m-19.5 0a4.5 4.5 0 0 1 .9-2.7L5.75 5.1a2.25 2.25 0 0 1 1.8-.9h8.9a2.25 2.25 0 0 1 1.8.9l2.1 3.45a4.5 4.5 0 0 1 .9 2.7" />
              </svg>
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight">Local Companion</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Run <span className="font-mono">composer</span> and <span className="font-mono">npm</span> locally in an isolated container
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium border ${
                connected
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200/60"
                  : "bg-amber-50 text-amber-700 border-amber-200/60"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${connected ? "bg-emerald-500" : "bg-amber-500"}`} />
              {connected ? "Connected" : "Disconnected"}
            </span>
            <button
              className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
              onClick={onClose}
              aria-label="Close"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-6 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3.5">
            <div className="grid gap-3.5 md:grid-cols-2">
              <label className="block">
                <div className="text-xs font-bold text-slate-800">Companion URL</div>
                <div className="mt-0.5 text-[11px] text-slate-500">Default: http://127.0.0.1:8080</div>
                <input
                  ref={urlRef}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 shadow-xs transition"
                  placeholder="http://127.0.0.1:8080"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  disabled={busy || cacheBusy}
                />
              </label>
              <label className="block">
                <div className="text-xs font-bold text-slate-800">Pairing Code</div>
                <div className="mt-0.5 text-[11px] text-slate-500">Shown by the companion CLI (session only)</div>
                <input
                  type="password"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 shadow-xs transition"
                  placeholder={connected ? "Connected for this tab" : "Enter pairing code"}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  disabled={busy || cacheBusy}
                />
              </label>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700 pt-1">
              <input
                type="checkbox"
                className="rounded text-red-600 accent-[#ff2d20]"
                checked={allowPreviewOutbound}
                onChange={(e) => setAllowPreviewOutbound(e.target.checked)}
                disabled={busy || cacheBusy}
              />
              <span>
                Allow preview assets from companion <span className="text-slate-500">(reserved for Vite development mode)</span>
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/80">
              <button
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs disabled:opacity-50"
                disabled={busy || cacheBusy}
                onClick={() => onSave(nextConfig)}
              >
                Save
              </button>
              <button
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs disabled:opacity-50"
                disabled={!canTest}
                onClick={() => onTest(nextConfig)}
              >
                {busy ? "Connecting…" : connected ? "Reconnect" : "Connect"}
              </button>
              <div className="flex-1" />
              <button
                className="rounded-xl bg-[#ff2d20] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#e02619] active:scale-[0.98] transition disabled:opacity-50"
                disabled={!canBuild}
                onClick={() => onBuild(nextConfig)}
              >
                {busy ? "Building…" : "Build assets (composer + npm)"}
              </button>
            </div>
          </div>

          {connected ? (
            <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-slate-900">Download Cache</div>
                <div className="mt-0.5 text-[11px] text-slate-500" aria-live="polite">
                  {cache
                    ? cache.enabled
                      ? `${(cache.bytes / 1048576).toFixed(1)} MiB / ${(cache.maxBytes / 1048576).toFixed(0)} MiB retained · Fresh installs every time`
                      : "Caching is disabled in the companion"
                    : "Refresh to check cache usage"}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 transition shadow-xs disabled:opacity-50"
                  disabled={busy || cacheBusy}
                  onClick={onRefreshCache}
                >
                  Refresh
                </button>
                <button
                  className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 transition shadow-xs disabled:opacity-50"
                  disabled={busy || cacheBusy || cache?.active}
                  onClick={onClearCache}
                >
                  {cacheBusy ? "Working…" : "Clear cache"}
                </button>
              </div>
            </div>
          ) : null}

          <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-3 text-[11px] text-slate-500 leading-relaxed">
            Package scripts can execute arbitrary code. The companion runs in an isolated Docker container by default.
          </div>

          {error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 font-medium">
              {error}
            </div>
          ) : null}

          {notice ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 font-medium">
              {notice}
            </div>
          ) : null}
        </div>

        {job ? <ToolingJobPanel job={job} onCancel={onCancelJob} /> : null}

        {/* Footer */}
        <div className="flex justify-end border-t border-slate-100 bg-slate-50/70 px-6 py-3.5">
          <button
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
