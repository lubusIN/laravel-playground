import React, { useState, useEffect } from "react";
import type { PlaygroundStatus, PhpPlatform } from "../../php/client";
import { ModalTitle } from "./ModalTitle";
import {
  normalizeAllowedOriginPattern,
  type EffectiveNetworkPolicy,
  type NetworkLogEntry,
  type NetworkingMode,
} from "../../networking/networkPolicy";

export type SiteSettingsModalMode = "network" | "runtime";

export function SiteSettingsModal({
  open,
  mode = "runtime",
  status,
  phpPlatform,
  swControlled,
  swStale,
  swActiveByPing,
  networkPolicy,
  networkLogs = [],
  isDedicatedMode = false,
  onUpdateNetworkPolicy,
  onRevokeNetworkPermission,
  onRestoreDedicatedNetwork,
  onClose,
  onOpenCompanion,
  onReset,
  onClearData,
}: {
  open: boolean;
  mode?: SiteSettingsModalMode;
  status: PlaygroundStatus | null;
  phpPlatform: PhpPlatform | null;
  swControlled: boolean;
  swStale: boolean;
  swActiveByPing: boolean;
  networkPolicy?: EffectiveNetworkPolicy;
  networkLogs?: NetworkLogEntry[];
  isDedicatedMode?: boolean;
  onUpdateNetworkPolicy?: (update: {
    mode: NetworkingMode;
    allowedOrigins?: string[];
    writeApproved?: boolean;
    remember?: boolean;
  }) => void;
  onRevokeNetworkPermission?: () => void;
  onRestoreDedicatedNetwork?: () => void;
  onClose: () => void;
  onOpenComposer?: () => void;
  onOpenCompanion: () => void;
  onReset?: () => void;
  onClearData: () => void;
}) {
  const [editNetMode, setEditNetMode] = useState<NetworkingMode>(networkPolicy?.effectiveMode ?? "disabled");
  const [editOriginsText, setEditOriginsText] = useState((networkPolicy?.allowedOrigins || []).join(", "));
  const [editWriteApproved, setEditWriteApproved] = useState(Boolean(networkPolicy?.writeApproved));
  const [netOriginError, setNetOriginError] = useState<string | null>(null);

  useEffect(() => {
    if (!networkPolicy) return;
    setEditNetMode(networkPolicy.effectiveMode);
    setEditOriginsText((networkPolicy.allowedOrigins || []).join(", "));
    setEditWriteApproved(Boolean(networkPolicy.writeApproved));
    setNetOriginError(null);
  }, [networkPolicy, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isNetworkMode = mode === "network";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm animate-in fade-in duration-150 font-sans"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="site-settings-modal-title"
        className="flex max-h-[85vh] w-full max-w-[540px] flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-[0_20px_60px_rgba(0,0,0,0.18)] animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <ModalTitle id="site-settings-modal-title" className="dark:text-slate-100">
              {isNetworkMode ? "Network Access" : "Runtime Info"}
            </ModalTitle>
            {isNetworkMode && networkPolicy ? (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  networkPolicy.effectiveMode === "disabled" || !networkPolicy.approved
                    ? "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                    : networkPolicy.effectiveMode === "restricted"
                      ? "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300"
                      : "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {!networkPolicy.approved || networkPolicy.effectiveMode === "disabled"
                  ? "Disabled"
                  : networkPolicy.effectiveMode === "restricted"
                    ? "Restricted"
                    : "Public"}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition cursor-pointer"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 text-xs">
          {isNetworkMode ? (
            <div className="space-y-5">
              {/* Permissions & Rules */}
              {networkPolicy ? (
                <section className="space-y-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Permissions &amp; Rules
                  </div>

                  {isDedicatedMode ? (
                    <div className="space-y-3">
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {networkPolicy.source === "dedicated-revoked"
                          ? "Outbound networking has been revoked for this browser session."
                          : networkPolicy.approved
                            ? "Outbound networking is approved by this dedicated deployment."
                            : "Outbound networking is disabled for this deployment."}
                      </p>
                      {networkPolicy.allowedOrigins.length > 0 ? (
                        <div className="space-y-1">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Approved origins</div>
                          <div className="font-mono text-[11px] text-slate-800 dark:text-slate-200 break-all">
                            {networkPolicy.allowedOrigins.join(", ")}
                          </div>
                        </div>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {networkPolicy.approved && onRevokeNetworkPermission ? (
                          <button
                            type="button"
                            onClick={onRevokeNetworkPermission}
                            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition cursor-pointer"
                          >
                            Revoke Permission
                          </button>
                        ) : networkPolicy.source === "dedicated-revoked" && onRestoreDedicatedNetwork ? (
                          <button
                            type="button"
                            onClick={onRestoreDedicatedNetwork}
                            className="rounded-lg bg-[var(--brand-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--brand-primary-foreground)] hover:opacity-90 transition cursor-pointer"
                          >
                            Restore Deployment Permission
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-[110px_1fr] items-center gap-3">
                        <label htmlFor="site-settings-net-mode" className="text-slate-700 dark:text-slate-300">
                          Mode
                        </label>
                        <select
                          id="site-settings-net-mode"
                          aria-label="Outbound Network Mode"
                          value={editNetMode}
                          onChange={(e) => {
                            setEditNetMode(e.target.value as NetworkingMode);
                            setNetOriginError(null);
                          }}
                          className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-[var(--brand-primary)] focus:ring-1 focus:ring-[var(--brand-primary-ring)] cursor-pointer"
                        >
                          <option value="disabled">Disabled (No external requests)</option>
                          <option value="public">Public (Supported public internet)</option>
                          <option value="restricted">Restricted (Approved origins only)</option>
                        </select>
                      </div>

                      {editNetMode === "restricted" ? (
                        <div className="space-y-1.5">
                          <label htmlFor="site-settings-net-origins" className="block text-[11px] text-slate-600 dark:text-slate-400">
                            Approved origins (comma-separated, e.g. https://api.example.com)
                          </label>
                          <input
                            id="site-settings-net-origins"
                            aria-label="Approved Origins (Restricted Mode)"
                            type="text"
                            value={editOriginsText}
                            onChange={(e) => {
                              setEditOriginsText(e.target.value);
                              setNetOriginError(null);
                            }}
                            placeholder="https://ui-avatars.com, https://api.example.com"
                            className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-900 dark:text-slate-100 outline-none focus:border-[var(--brand-primary)] focus:ring-1 focus:ring-[var(--brand-primary-ring)]"
                          />
                        </div>
                      ) : null}

                      {editNetMode !== "disabled" ? (
                        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editWriteApproved}
                            onChange={(e) => setEditWriteApproved(e.target.checked)}
                            className="rounded border-slate-300 dark:border-slate-700 accent-[var(--brand-primary)]"
                          />
                          <span>Allow external write operations (POST, PUT, PATCH, DELETE)</span>
                        </label>
                      ) : null}

                      {netOriginError ? (
                        <p className="text-[11px] text-red-600 dark:text-red-400">{netOriginError}</p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            const origins: string[] = [];
                            if (editNetMode === "restricted") {
                              for (const part of editOriginsText.split(",")) {
                                if (!part.trim()) continue;
                                const check = normalizeAllowedOriginPattern(part);
                                if (!check.valid || !check.normalized) {
                                  setNetOriginError(check.error || `Invalid origin: ${part}`);
                                  return;
                                }
                                origins.push(check.normalized);
                              }
                              if (origins.length === 0) {
                                setNetOriginError("Enter at least one valid origin for restricted mode.");
                                return;
                              }
                            }
                            onUpdateNetworkPolicy?.({
                              mode: editNetMode,
                              allowedOrigins: origins,
                              writeApproved: editNetMode !== "disabled" && editWriteApproved,
                              remember: true,
                            });
                          }}
                          className="rounded-lg bg-[var(--brand-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--brand-primary-foreground)] hover:opacity-90 transition cursor-pointer"
                        >
                          Apply Network Settings
                        </button>
                        {networkPolicy.approved && onRevokeNetworkPermission ? (
                          <button
                            type="button"
                            onClick={onRevokeNetworkPermission}
                            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition cursor-pointer"
                          >
                            Revoke Permission
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )}
                </section>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Network policy information is currently unavailable.
                </p>
              )}

              {/* Request Logs */}
              <section className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Recent Outbound Requests
                </div>
                {networkLogs.length > 0 ? (
                  <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 font-mono text-[11px]">
                    {networkLogs.slice(-10).reverse().map((log) => (
                      <div key={log.id} className="flex items-center justify-between gap-3 px-3 py-2 text-slate-700 dark:text-slate-300">
                        <span className="truncate">{log.method} {log.url}</span>
                        <span className={log.blocked ? "text-red-600 dark:text-red-400 shrink-0 font-medium" : "text-emerald-600 dark:text-emerald-400 shrink-0 font-medium"}>
                          {log.blocked ? (log.reason || "blocked") : String(log.status ?? "ok")}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No outbound requests recorded in this session.
                  </p>
                )}
              </section>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {/* Environment Details */}
              <section className="pb-4 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Environment Details
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500 dark:text-slate-400">Framework</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">Laravel 12.x</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500 dark:text-slate-400">PHP Version</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">PHP {phpPlatform?.version ?? "8.3.x"} (Wasm)</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500 dark:text-slate-400">Database</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">SQLite (in-memory / OPFS IndexedDB)</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500 dark:text-slate-400">Base Image</span>
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">
                    {status?.installedLaravel ? "Installed" : status?.rootfsZipAvailable ? "Available" : "Booting…"}
                  </span>
                </div>
              </section>

              {/* Service Worker Diagnostics */}
              <section className="py-4 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Service Worker Diagnostics
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500 dark:text-slate-400">Controller Active</span>
                  <span className={swControlled ? "text-emerald-600 dark:text-emerald-400 font-medium" : "text-amber-600 dark:text-amber-400 font-medium"}>
                    {swControlled ? "Active" : "Not controlling page (reload needed)"}
                  </span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500 dark:text-slate-400">SW Version</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">{swStale ? "Stale" : "Up to date"}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500 dark:text-slate-400">Active by Ping</span>
                  <span className={swActiveByPing ? "text-emerald-600 dark:text-emerald-400 font-medium" : "text-slate-500 dark:text-slate-400"}>
                    {swActiveByPing ? "Yes" : "Waiting for ping response"}
                  </span>
                </div>
              </section>

              {/* Loaded PHP Extensions */}
              <section className="py-4 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Loaded PHP Extensions
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(phpPlatform?.extensions ?? [
                    "pdo_sqlite",
                    "sqlite3",
                    "mbstring",
                    "openssl",
                    "tokenizer",
                    "xml",
                    "ctype",
                    "json",
                    "filter",
                    "hash",
                  ]).map((ext) => (
                    <span
                      key={ext}
                      className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:text-slate-300"
                    >
                      {ext}
                    </span>
                  ))}
                </div>
              </section>

              {/* Local Companion */}
              <section className="py-4 flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">Local Companion</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Connect local host tools &amp; remote builds
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCompanion();
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition cursor-pointer shrink-0"
                >
                  Open
                </button>
              </section>

              {/* Storage & Reset */}
              <section className="pt-4 space-y-3">
                {onReset ? (
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium text-slate-900 dark:text-slate-100">Reset Playground</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Reverts filesystem and database to initial state.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onReset();
                      }}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition cursor-pointer shrink-0"
                    >
                      Reset
                    </button>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">Clear All Stored Data</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Deletes IndexedDB persistence and unregisters Service Worker.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onClearData();
                    }}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition cursor-pointer shrink-0"
                  >
                    Clear Data
                  </button>
                </div>
              </section>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-6 py-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
