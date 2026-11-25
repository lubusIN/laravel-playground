import React, { useState } from "react";
import type { PlaygroundApi, PlaygroundStatus, PhpPlatform } from "../../php/client";
import { ModalTitle } from "./ModalTitle";
import { useBranding } from "../branding/BrandingContext";
import { PoweredByPlayground, ProductLogo } from "./Brand";

export function SiteSettingsModal({
  open,
  status,
  phpPlatform,
  swControlled,
  swStale,
  swActiveByPing,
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
  onClose: () => void;
  onOpenComposer: () => void;
  onOpenCompanion: () => void;
  onReset?: () => void;
  onClearData: () => void;
}) {
  const { branding } = useBranding();
  const [tab, setTab] = useState<"general" | "runtime">("general");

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
