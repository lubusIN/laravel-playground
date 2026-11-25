import React, { useState, useEffect } from "react";
import type { PhpPlatform, PlaygroundStatus } from "../../../php/client";
import { ModalTitle } from "../ModalTitle";
import { useBranding } from "../../branding/BrandingContext";
import { PoweredByPlayground } from "../Brand";
import {
  SUPPORTED_LARAVEL_VERSIONS,
  SUPPORTED_PHP_RUNTIMES,
  getCompatiblePhpVersions
} from "../../projects/versionCompatibility";
import {
  type EffectiveNetworkPolicy,
  type NetworkingMode,
} from "../../../networking/networkPolicy";

export interface SiteSettingsApplyParams {
  phpVersion: string;
  laravelVersion: string;
  autoRefresh: boolean;
  autoBuild: boolean;
  allowNetwork: boolean;
  networkMode?: NetworkingMode;
  networkAllowedOrigins?: string[];
  networkWriteApproved?: boolean;
}

export function FloatingSiteSettingsCard({
  projectName,
  onRenameProject,
  status,
  phpPlatform,
  currentLaravelVersion = "12.x",
  currentPhpVersion = "8.3",
  autoRefresh = true,
  onToggleAutoRefresh,
  autoBuild = false,
  onToggleAutoBuild,
  networkPolicy,
  isDedicatedMode = false,
  onRevokeNetworkPermission,
  onOpenNetworkSettings,
  onClose,
  onApply,
  onUpgradeFramework,
  onReset,
  onClearData,
  onOpenComposer,
  onOpenCompanion
}: {
  projectName?: string;
  onRenameProject?: () => void;
  status?: PlaygroundStatus | null;
  phpPlatform?: PhpPlatform | null;
  currentLaravelVersion?: string;
  currentPhpVersion?: string;
  autoRefresh?: boolean;
  onToggleAutoRefresh?: (enabled: boolean) => void;
  autoBuild?: boolean;
  onToggleAutoBuild?: (enabled: boolean) => void;
  networkPolicy?: EffectiveNetworkPolicy;
  isDedicatedMode?: boolean;
  onRevokeNetworkPermission?: () => void;
  onOpenNetworkSettings?: () => void;
  onClose: () => void;
  onApply: (params: SiteSettingsApplyParams) => void | Promise<void>;
  onUpgradeFramework?: (newLaravelVersion: string, newPhpVersion: string) => void | Promise<void>;
  onReset?: () => void;
  onClearData?: () => void;
  onOpenComposer?: () => void;
  onOpenCompanion?: () => void;
}) {
  const { branding } = useBranding();
  const [selectedLaravelVersion, setSelectedLaravelVersion] = useState(currentLaravelVersion);
  const [selectedPhpVersion, setSelectedPhpVersion] = useState(currentPhpVersion);
  const [allowNetwork, setAllowNetwork] = useState(
    networkPolicy ? networkPolicy.approved && networkPolicy.effectiveMode !== "disabled" : false
  );
  const [savedNotice, setSavedNotice] = useState(false);
  const [showUpgradeConfirm, setShowUpgradeConfirm] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedLaravelVersion(currentLaravelVersion);
  }, [currentLaravelVersion]);

  useEffect(() => {
    setSelectedPhpVersion(currentPhpVersion);
  }, [currentPhpVersion]);

  useEffect(() => {
    if (networkPolicy) {
      setAllowNetwork(networkPolicy.approved && networkPolicy.effectiveMode !== "disabled");
    }
  }, [networkPolicy]);

  async function handleSaveClick() {
    if (isApplying) return;
    if (selectedLaravelVersion !== currentLaravelVersion) {
      setShowUpgradeConfirm(true);
      return;
    }

    setIsApplying(true);
    setApplyError(null);
    try {
      await onApply({
        phpVersion: selectedPhpVersion,
        laravelVersion: selectedLaravelVersion,
        autoRefresh: !!autoRefresh,
        autoBuild: !!autoBuild,
        allowNetwork,
      });
      setSavedNotice(true);
      setTimeout(() => {
        setSavedNotice(false);
        onClose();
      }, 300);
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsApplying(false);
    }
  }

  async function handleConfirmUpgrade() {
    if (isApplying) return;
    setIsApplying(true);
    setApplyError(null);
    try {
      setShowUpgradeConfirm(false);
      setSavedNotice(true);
      if (onUpgradeFramework) {
        await onUpgradeFramework(selectedLaravelVersion, selectedPhpVersion);
      } else {
        await onApply({
          phpVersion: selectedPhpVersion,
          laravelVersion: selectedLaravelVersion,
          autoRefresh: !!autoRefresh,
          autoBuild: !!autoBuild,
          allowNetwork,
        });
      }
      setTimeout(() => {
        setSavedNotice(false);
        onClose();
      }, 400);
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsApplying(false);
    }
  }

  return (
    <div
      className="fixed bottom-[156px] left-1/2 -translate-x-1/2 z-40 w-[420px] max-w-[94vw] max-h-[calc(100vh-190px)] bg-white text-slate-900 rounded-2xl shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 overflow-visible flex flex-col animate-in fade-in zoom-in-95 duration-150 p-6 select-auto font-sans"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Header matching Config title */}
      <div className="flex items-start justify-between">
        <div>
          <ModalTitle>Config</ModalTitle>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5">
            <span className="font-medium text-slate-700">{projectName || "Confident Old State"}</span>
            {onRenameProject ? (
              <button
                type="button"
                onClick={onRenameProject}
                className="text-slate-400 hover:text-slate-700 transition cursor-pointer"
                title="Edit environment name"
                aria-label="Edit environment name"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                </svg>
              </button>
            ) : null}
          </div>
        </div>

        {onClose ? (
          <button
            type="button"
            className="rounded-lg p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            onClick={onClose}
            title="Close Config"
            aria-label="Close Config"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        ) : null}
      </div>

      {/* 2-column Form Grid */}
      <div className="mt-5 space-y-3.5 text-xs">
        {/* Laravel Version Dropdown */}
        <div className="grid grid-cols-[135px_1fr] items-center gap-3">
          <label className="font-normal text-slate-700">Laravel Version</label>
          <div>
            <select
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 shadow-2xs cursor-pointer"
              value={selectedLaravelVersion}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedLaravelVersion(next);
                if (next === "13.x") {
                  setSelectedPhpVersion("8.4");
                }
              }}
            >
              {SUPPORTED_LARAVEL_VERSIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.id}
                </option>
              ))}
            </select>
            {selectedLaravelVersion !== currentLaravelVersion && (
              <p className="mt-1 text-[11px] text-amber-700 font-medium">
                Major upgrade ({currentLaravelVersion} → {selectedLaravelVersion})
              </p>
            )}
          </div>
        </div>

        {/* PHP Version Dropdown */}
        <div className="grid grid-cols-[135px_1fr] items-center gap-3">
          <label className="font-normal text-slate-700">PHP Version</label>
          <select
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 shadow-2xs cursor-pointer"
            value={selectedPhpVersion}
            onChange={(e) => setSelectedPhpVersion(e.target.value)}
          >
            {getCompatiblePhpVersions(selectedLaravelVersion).map((php) => {
              const isActive = phpPlatform?.version
                ? phpPlatform.version.startsWith(php.id)
                : php.id === currentPhpVersion;
              return (
                <option key={php.id} value={php.id}>
                  {isActive && phpPlatform?.version
                    ? `${php.label} (Active: ${phpPlatform.version})`
                    : php.label}
                </option>
              );
            })}
          </select>
        </div>

        {/* Automation */}
        <div className="grid grid-cols-[135px_1fr] items-start gap-3 pt-1">
          <label className="font-normal text-slate-700 pt-0.5">Automation</label>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                className="rounded border-slate-300 text-red-600 accent-[#ff2d20]"
                checked={autoRefresh}
                onChange={(e) => onToggleAutoRefresh?.(e.target.checked)}
              />
              <span className="font-medium text-slate-800">Auto Refresh on file save</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                className="rounded border-slate-300 text-red-600 accent-[#ff2d20]"
                checked={autoBuild}
                onChange={(e) => onToggleAutoBuild?.(e.target.checked)}
              />
              <span className="font-medium text-slate-800">Auto Build frontend assets</span>
            </label>
          </div>
        </div>

        {/* Network Access */}
        <div className="grid grid-cols-[135px_1fr] items-start gap-3 pt-1">
          <label className="font-normal text-slate-700 pt-0.5">Network Access</label>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                className="rounded border-slate-300 text-red-600 accent-[#ff2d20]"
                checked={networkPolicy ? networkPolicy.approved && networkPolicy.effectiveMode !== "disabled" : allowNetwork}
                onChange={(e) => {
                  const next = e.target.checked;
                  setAllowNetwork(next);
                  if (!next) {
                    onRevokeNetworkPermission?.();
                  } else {
                    onApply({
                      phpVersion: selectedPhpVersion,
                      laravelVersion: selectedLaravelVersion,
                      autoRefresh,
                      autoBuild,
                      allowNetwork: true,
                      networkMode: "public",
                    });
                  }
                }}
              />
              <span className="font-medium text-slate-800">
                {networkPolicy
                  ? networkPolicy.effectiveMode === "restricted" && networkPolicy.approved
                    ? "Restricted outbound access"
                    : networkPolicy.effectiveMode === "public" && networkPolicy.approved
                      ? "Public outbound access"
                      : "Disabled (no outbound requests)"
                  : "Allow network access"}
              </span>
            </label>
            <div className="flex flex-wrap items-center gap-3">
              {networkPolicy?.approved && onRevokeNetworkPermission ? (
                <button
                  type="button"
                  onClick={onRevokeNetworkPermission}
                  className="text-[11px] text-red-600 hover:underline font-medium cursor-pointer"
                >
                  Revoke network permission
                </button>
              ) : null}
              {onOpenNetworkSettings ? (
                <button
                  type="button"
                  onClick={onOpenNetworkSettings}
                  className="text-[11px] text-slate-600 hover:text-slate-900 hover:underline font-medium cursor-pointer"
                >
                  Manage rules &amp; logs…
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {/* Upgrade Confirmation Dialog */}
      {showUpgradeConfirm ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs animate-in fade-in duration-150 font-sans"
          onMouseDown={(e) => {
            e.stopPropagation();
            setShowUpgradeConfirm(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="upgrade-laravel-title"
            className="flex w-full max-w-[420px] flex-col overflow-hidden rounded-2xl bg-white text-[#171B24] shadow-2xl border border-[#DADDE2] animate-in zoom-in-95 duration-150"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="p-6">
              <div className="flex items-center gap-3 pb-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
                  </svg>
                </div>
                <div>
                  <ModalTitle as="h3" id="upgrade-laravel-title">
                    Upgrade to Laravel {selectedLaravelVersion}?
                  </ModalTitle>
                  <p className="text-xs text-[#667085]">
                    Framework major version upgrade operation.
                  </p>
                </div>
              </div>

              <div className="space-y-3 pt-2 text-xs">
                <div className="rounded-xl border border-amber-200/70 bg-amber-50/40 p-3 space-y-1.5">
                  <div className="font-semibold text-amber-900 text-[11px] uppercase tracking-wider">
                    Upgrade details
                  </div>
                  <ul className="list-disc list-inside space-y-1 text-slate-700 text-[11px] leading-relaxed">
                    <li><strong className="font-medium text-slate-900">Framework requirement:</strong> Updates <code>composer.json</code> to require <code>laravel/framework: ^{selectedLaravelVersion.replace('.x', '.0')}</code>.</li>
                    <li><strong className="font-medium text-slate-900">PHP runtime:</strong> Pinned to PHP {selectedPhpVersion} (Laravel 13 requires PHP 8.3+).</li>
                    <li><strong className="font-medium text-slate-900">Safety snapshot:</strong> An automatic backup snapshot will be saved before upgrading so you can revert anytime.</li>
                  </ul>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  className="rounded-lg border border-[#DADDE2] bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition shadow-2xs cursor-pointer"
                  onClick={() => setShowUpgradeConfirm(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="rounded-lg bg-[#EF3028] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#d9261f] transition shadow-xs cursor-pointer"
                  onClick={handleConfirmUpgrade}
                >
                  Upgrade Project
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {applyError ? (
        <div className="mt-3.5 rounded-lg border border-red-200 bg-red-50/70 p-3 text-xs text-red-700">
          <p className="font-medium">Failed to apply configuration</p>
          <p className="mt-0.5 text-[11px] text-red-600 leading-normal">{applyError}</p>
        </div>
      ) : null}

      {/* Primary Action Button */}
      <div className="mt-6">
        <button
          type="button"
          disabled={isApplying}
          className="w-full rounded-lg bg-[var(--brand-primary)] px-4 py-2 text-xs font-semibold text-[var(--brand-primary-foreground)] shadow-sm hover:opacity-90 active:opacity-85 transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          onClick={handleSaveClick}
        >
          {isApplying ? (
            <>
              <svg className="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
              <span>{selectedPhpVersion !== currentPhpVersion ? `Switching to PHP ${selectedPhpVersion}…` : "Applying changes…"}</span>
            </>
          ) : savedNotice ? (
            "Applied!"
          ) : (
            "Apply to this Playground"
          )}
        </button>
      </div>
      {(branding.website || branding.showPoweredBy) ? (
        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
          {branding.website ? (
            <a
              href={branding.website}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-slate-600 hover:text-slate-900 underline-offset-2 hover:underline truncate"
            >
              {branding.website.replace(/^https?:\/\//, "")}
            </a>
          ) : (
            <span />
          )}
          {branding.showPoweredBy ? <PoweredByPlayground /> : null}
        </div>
      ) : null}
    </div>
  );
}
