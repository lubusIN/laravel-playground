import React, { useState, useEffect } from "react";
import type { PlaygroundApi, PlaygroundStatus, PhpPlatform } from "../../php/client";
import { ModalTitle } from "./ModalTitle";
import { useBranding } from "../branding/BrandingContext";
import { PoweredByPlayground, ProductLogo } from "./Brand";
import {
  normalizeAllowedOriginPattern,
  type EffectiveNetworkPolicy,
  type NetworkLogEntry,
  type NetworkingMode,
} from "../../networking/networkPolicy";

export function SiteSettingsModal({
  open,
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
  onOpenComposer,
  onOpenCompanion,
  onReset,
  onClearData
}: {
  open: boolean;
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
  onOpenComposer: () => void;
  onOpenCompanion: () => void;
  onReset?: () => void;
  onClearData: () => void;
}) {
  const { branding } = useBranding();
  const [tab, setTab] = useState<"general" | "runtime">("general");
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

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        className="mt-10 flex max-h-[85vh] w-full max-w-[700px] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#1e2028] text-slate-100 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-500/20 text-orange-400">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            </div>
            <div>
              <ModalTitle className="text-white">Config</ModalTitle>
              <p className="text-xs text-slate-400">Configure playground environment, runtime, packages, and storage</p>
            </div>
          </div>
          <button
            className="rounded-lg border border-transparent p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition"
            onClick={onClose}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex border-b border-white/10 bg-[#191b22] px-5">
          <button
            className={`border-b-2 px-3 py-2.5 text-xs font-medium transition ${
              tab === "general"
                ? "border-red-500 text-red-400"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
            onClick={() => setTab("general")}
          >
            Overview & Quick Tools
          </button>
          <button
            className={`border-b-2 px-3 py-2.5 text-xs font-medium transition ${
              tab === "runtime"
                ? "border-red-500 text-red-400"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
            onClick={() => setTab("runtime")}
          >
            PHP & Service Worker Info
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-5 space-y-4">
          {tab === "general" ? (
            <div className="space-y-4">
              {/* Quick links to existing tooling */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <button
                  className="flex flex-col items-start gap-1 rounded-lg border border-white/10 bg-[#191b22] p-3 text-left hover:border-red-500/50 hover:bg-white/5 transition"
                  onClick={() => {
                    onClose();
                    onOpenComposer();
                  }}
                >
                  <div className="text-xs font-semibold text-white">Composer Packages</div>
                  <div className="text-[11px] text-slate-400">Install and manage PHP dependencies</div>
                </button>

                <button
                  className="flex flex-col items-start gap-1 rounded-lg border border-white/10 bg-[#191b22] p-3 text-left hover:border-red-500/50 hover:bg-white/5 transition"
                  onClick={() => {
                    onClose();
                    onOpenCompanion();
                  }}
                >
                  <div className="text-xs font-semibold text-white">Local Companion</div>
                  <div className="text-[11px] text-slate-400">Connect local host tools & remote builds</div>
                </button>
              </div>

              {/* About / Project Branding */}
              {branding.source !== "default" ? (
                <div className="rounded-lg border border-white/10 bg-[#16181f] p-4 text-xs space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <ProductLogo
                      appName={branding.appName}
                      logoUrl={branding.assets.logo}
                      logoDarkUrl={branding.assets.logoDark}
                      primaryColor={branding.primaryColor}
                      primaryForeground={branding.primaryForeground}
                      website={branding.website}
                      surface="dark"
                      size="small"
                    />
                    {branding.sourceFile ? (
                      <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                        {branding.sourceFile}
                      </span>
                    ) : null}
                  </div>
                  {branding.description ? (
                    <p className="text-slate-400 leading-relaxed">{branding.description}</p>
                  ) : null}
                  {(branding.website || branding.showPoweredBy) ? (
                    <div className="flex items-center justify-between pt-1 text-[11px]">
                      {branding.website ? (
                        <a
                          href={branding.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-slate-300 hover:text-white underline underline-offset-2"
                        >
                          {branding.website}
                        </a>
                      ) : (
                        <span />
                      )}
                      {branding.showPoweredBy ? <PoweredByPlayground surface="dark" /> : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Status summary */}
              <div className="rounded-lg border border-white/10 bg-[#16181f] p-4 text-xs space-y-2.5">
                <div className="font-semibold text-white text-xs mb-1">Environment Details</div>
                <div className="flex justify-between text-slate-300">
                  <span className="text-slate-500">Framework:</span>
                  <span className="font-mono text-white">Laravel 12.x</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span className="text-slate-500">PHP Version:</span>
                  <span className="font-mono text-white">PHP {phpPlatform?.version ?? "8.3.x"} (Wasm)</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span className="text-slate-500">Database:</span>
                  <span className="font-mono text-white">SQLite (in-memory / OPFS IndexedDB)</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span className="text-slate-500">Base Image:</span>
                  <span className="text-emerald-400 font-medium">
                    {status?.installedLaravel ? "Installed" : status?.rootfsZipAvailable ? "Available" : "Booting…"}
                  </span>
                </div>
              </div>

              {/* Outbound Networking Permissions */}
              {networkPolicy ? (
                <div className="rounded-lg border border-white/10 bg-[#16181f] p-4 text-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="font-semibold text-white text-xs">Outbound Networking</div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        networkPolicy.effectiveMode === "disabled"
                          ? "bg-slate-500/20 text-slate-300"
                          : networkPolicy.effectiveMode === "restricted"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-emerald-500/20 text-emerald-300"
                      }`}
                    >
                      {networkPolicy.effectiveMode === "disabled"
                        ? "Disabled"
                        : networkPolicy.effectiveMode === "restricted"
                          ? "Restricted"
                          : "Public"}
                    </span>
                  </div>

                  {isDedicatedMode ? (
                    <div className="space-y-2.5">
                      <p className="text-[11px] text-slate-400">
                        {networkPolicy.source === "dedicated-revoked"
                          ? "Outbound networking has been revoked for this browser session."
                          : networkPolicy.approved
                            ? "Outbound networking is approved by this dedicated deployment."
                            : "Outbound networking is disabled for this deployment."}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {networkPolicy.approved && onRevokeNetworkPermission ? (
                          <button
                            type="button"
                            onClick={onRevokeNetworkPermission}
                            className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-300 hover:bg-red-500/20 transition cursor-pointer"
                          >
                            Revoke Permission
                          </button>
                        ) : networkPolicy.source === "dedicated-revoked" && onRestoreDedicatedNetwork ? (
                          <button
                            type="button"
                            onClick={onRestoreDedicatedNetwork}
                            className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 transition cursor-pointer"
                          >
                            Restore Deployment Permission
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <label htmlFor="site-settings-net-mode" className="text-slate-400 w-24 shrink-0">Mode</label>
                        <select
                          id="site-settings-net-mode"
                          aria-label="Outbound Network Mode"
                          value={editNetMode}
                          onChange={(e) => {
                            setEditNetMode(e.target.value as NetworkingMode);
                            setNetOriginError(null);
                          }}
                          className="flex-1 rounded-md border border-white/10 bg-[#0f1117] px-2.5 py-1 text-xs text-white outline-none"
                        >
                          <option value="disabled">Disabled (No external requests)</option>
                          <option value="public">Public (Supported public internet)</option>
                          <option value="restricted">Restricted (Approved origins only)</option>
                        </select>
                      </div>

                      {editNetMode === "restricted" ? (
                        <div>
                          <label htmlFor="site-settings-net-origins" className="block text-[11px] text-slate-400 mb-1">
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
                            className="w-full rounded-md border border-white/10 bg-[#0f1117] px-2.5 py-1 font-mono text-[11px] text-white outline-none"
                          />
                        </div>
                      ) : null}

                      {editNetMode !== "disabled" ? (
                        <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editWriteApproved}
                            onChange={(e) => setEditWriteApproved(e.target.checked)}
                            className="rounded border-white/20"
                          />
                          <span>Allow external write operations (POST, PUT, PATCH, DELETE)</span>
                        </label>
                      ) : null}

                      {netOriginError ? (
                        <p className="text-[11px] text-red-400">{netOriginError}</p>
                      ) : null}

                      <div className="flex items-center gap-2 pt-1">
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
                          className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-500 transition cursor-pointer"
                        >
                          Apply Network Settings
                        </button>
                        {networkPolicy.approved && onRevokeNetworkPermission ? (
                          <button
                            type="button"
                            onClick={onRevokeNetworkPermission}
                            className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-300 hover:bg-red-500/20 transition cursor-pointer"
                          >
                            Revoke Permission
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )}

                  {networkLogs.length > 0 ? (
                    <div className="border-t border-white/10 pt-2.5 space-y-1">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                        Recent Outbound Requests
                      </div>
                      <div className="max-h-24 overflow-y-auto space-y-1 font-mono text-[10px]">
                        {networkLogs.slice(-5).reverse().map((log) => (
                          <div key={log.id} className="flex items-center justify-between gap-2 text-slate-300 truncate">
                            <span className="truncate">{log.method} {log.url}</span>
                            <span className={log.blocked ? "text-red-400 shrink-0" : "text-emerald-400 shrink-0"}>
                              {log.blocked ? (log.reason || "blocked") : String(log.status ?? "ok")}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Danger Zone */}
              <div className="rounded-lg border border-red-500/20 bg-red-500/5 p-4 text-xs space-y-3">
                <div className="font-semibold text-red-400">Danger Zone</div>
                {onReset ? (
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-slate-200 font-medium">Reset Playground</div>
                      <div className="text-slate-400 text-[11px]">Reverts filesystem and database to initial state.</div>
                    </div>
                    <button
                      className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 transition"
                      onClick={() => {
                        onClose();
                        onReset();
                      }}
                    >
                      Reset
                    </button>
                  </div>
                ) : null}
                <div className={`flex items-center justify-between ${onReset ? "border-t border-red-500/10 pt-3" : ""}`}>
                  <div>
                    <div className="text-slate-200 font-medium">Clear All Stored Data</div>
                    <div className="text-slate-400 text-[11px]">Deletes IndexedDB persistence and unregisters Service Worker.</div>
                  </div>
                  <button
                    className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 transition"
                    onClick={() => {
                      onClose();
                      onClearData();
                    }}
                  >
                    Clear Data
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="rounded-lg border border-white/10 bg-[#16181f] p-4 space-y-2">
                <div className="font-semibold text-white text-xs mb-1">Service Worker Controller</div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Controller Active:</span>
                  <span className={swControlled ? "text-emerald-400 font-medium" : "text-amber-400 font-medium"}>
                    {swControlled ? "Active" : "Not controlling page (reload needed)"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">SW Version:</span>
                  <span className="text-slate-200 font-mono">{swStale ? "Stale" : "Up to date"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Active by Ping:</span>
                  <span className={swActiveByPing ? "text-emerald-400" : "text-slate-400"}>
                    {swActiveByPing ? "Yes" : "Waiting for ping response"}
                  </span>
                </div>
              </div>

              <div className="rounded-lg border border-white/10 bg-[#16181f] p-4">
                <div className="font-semibold text-white text-xs mb-2">Loaded PHP Extensions</div>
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
                    "hash"
                  ]).map((ext) => (
                    <span
                      key={ext}
                      className="rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] text-slate-300"
                    >
                      {ext}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end border-t border-white/10 bg-[#191b22] px-5 py-3">
          <button
            className="rounded-lg border border-white/10 bg-white/5 px-4 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white transition"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
