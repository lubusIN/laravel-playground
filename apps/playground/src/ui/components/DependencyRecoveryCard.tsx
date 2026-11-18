import React, { useState } from "react";
import type { PlaygroundStatus } from "../../php/client";

export interface DependencyRecoveryCardProps {
  status: PlaygroundStatus | null;
  missingPackages?: string[];
  isScenarioA?: boolean;
  hasLocalSnapshot?: boolean;
  onRestoreDependencies?: () => Promise<{ ok: boolean; error?: string }>;
  onInstallDependencies?: () => void;
  onSwitchPhpVersion?: (version: "8.3" | "8.4") => void | Promise<void>;
  onBackToEditor?: () => void;
}

export function DependencyRecoveryCard({
  status,
  missingPackages = [],
  isScenarioA = false,
  hasLocalSnapshot = false,
  onRestoreDependencies,
  onInstallDependencies,
  onSwitchPhpVersion,
  onBackToEditor
}: DependencyRecoveryCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isRecovering, setIsRecovering] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const handleSwitchPhp = async (version: "8.3" | "8.4") => {
    if (isRecovering || !onSwitchPhpVersion) return;
    setIsRecovering(true);
    setRecoveryError(null);
    try {
      await onSwitchPhpVersion(version);
    } catch (err) {
      setRecoveryError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRecovering(false);
    }
  };

  const packages = missingPackages.length > 0
    ? missingPackages
    : status?.missingPackages || [];

  const missingCount = packages.length;

  const handleCopy = async () => {
    try {
      const text = [
        `Missing Composer Packages (${missingCount}):`,
        ...packages.map((pkg) => `- ${pkg}`)
      ].join("\n");
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleRestore = async () => {
    if (isRecovering) return;
    if (!onRestoreDependencies) {
      onInstallDependencies?.();
      return;
    }

    setIsRecovering(true);
    setRecoveryError(null);
    try {
      const res = await onRestoreDependencies();
      if (!res.ok) {
        setRecoveryError(res.error || "Failed to restore dependencies from local backup.");
      }
    } catch (err) {
      setRecoveryError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRecovering(false);
    }
  };

  // Scenario A: Fresh import without installed dependencies
  // Scenario B: Previously installed dependencies unavailable after refresh
  const phpIncompat = status?.phpIncompatibility;
  const isPhpIncompatible = Boolean(status?.phpCompatible === false || phpIncompat);

  const isSetupRequired = isScenarioA || !status?.dependenciesInstalledOnce;
  const canLocalRestore = !isPhpIncompatible && !isSetupRequired && hasLocalSnapshot && !recoveryError;

  const title = isPhpIncompatible
    ? "PHP version incompatibility"
    : isSetupRequired
    ? "Project setup required"
    : "Project dependencies unavailable";

  const description = isPhpIncompatible
    ? (phpIncompat?.summary || "Project dependencies require a different PHP version than the active runtime.")
    : isSetupRequired
    ? "This imported project requires Composer packages that have not yet been installed."
    : "Some Composer packages required by this project could not be restored.";

  return (
    <div className="w-[500px] max-w-[90vw] rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)] text-left font-sans">
      <h2 className="text-[18px] font-semibold text-[#171717] tracking-tight leading-snug">
        {title}
      </h2>

      <p className="mt-2 text-[14px] font-normal text-[#6B6B6B] leading-relaxed">
        {description}
      </p>

      {isPhpIncompatible && phpIncompat?.incompatiblePackages && phpIncompat.incompatiblePackages.length > 0 ? (
        <div className="mt-4 rounded-lg border border-amber-200/80 bg-amber-50/60 p-3 text-[12px] text-amber-900">
          <p className="font-semibold text-amber-950 mb-1.5">Incompatible packages ({phpIncompat.incompatiblePackages.length}):</p>
          <ul className="space-y-1 font-mono">
            {phpIncompat.incompatiblePackages.map((pkg) => (
              <li key={pkg.name} className="font-['JetBrains_Mono',monospace]">
                <strong>{pkg.name}</strong> {pkg.version ? `(${pkg.version})` : ""}: requires PHP {pkg.requiredPhp}
              </li>
            ))}
          </ul>
          {phpIncompat.rootRequiresNewerPhp ? (
            <p className="mt-2 text-[11.5px] text-amber-800">
              Root <code className="font-mono">composer.json</code> requires PHP {phpIncompat.rootPhpRequirement}. The playground runtime ({phpIncompat.runtimeVersion}) cannot execute this project. Project constraints were not modified.
            </p>
          ) : phpIncompat.canInstallCompatible ? (
            <p className="mt-2 text-[11.5px] text-amber-800">
              Root <code className="font-mono">composer.json</code> allows PHP {phpIncompat.runtimeVersion}. Compatible package versions can be resolved and installed.
            </p>
          ) : null}
        </div>
      ) : null}

      {missingCount > 0 ? (
        <div className="mt-4">
          <p className="text-[13px] font-medium text-[#171717]">
            {missingCount} {missingCount === 1 ? "package" : "packages"} missing
          </p>

          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            className="mt-1.5 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#6B6B6B] hover:text-[#171717] transition-colors cursor-pointer select-none"
            aria-expanded={detailsOpen}
          >
            <svg
              className={`h-3.5 w-3.5 transition-transform duration-150 ${detailsOpen ? "rotate-90" : ""}`}
              viewBox="0 0 20 20"
              fill="currentColor"
            >
              <path
                fillRule="evenodd"
                d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
                clipRule="evenodd"
              />
            </svg>
            <span>{detailsOpen ? "Hide missing packages" : "View missing packages"}</span>
          </button>

          {detailsOpen ? (
            <div className="mt-2.5 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-[12px]">
              <div className="flex items-center justify-between pb-2 border-b border-[#E5E7EB]/60">
                <span className="font-medium text-[#4B5563]">Required packages</span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-2 py-0.5 text-[11px] font-medium text-[#4B5563] hover:text-[#171717] hover:bg-slate-50 transition-colors shadow-2xs"
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <ul className="mt-2 max-h-48 overflow-y-auto space-y-1 font-mono text-[#374151] pr-1">
                {packages.map((pkg) => (
                  <li key={pkg} className="break-all select-text font-['JetBrains_Mono',monospace]">
                    {pkg}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {recoveryError ? (
        <div className="mt-3.5 rounded-lg border border-red-200 bg-red-50/70 p-3 text-[13px] text-red-700">
          <p className="font-medium">Restoration failed</p>
          <p className="mt-0.5 text-[12px] text-red-600 leading-normal">{recoveryError}</p>
        </div>
      ) : null}

      <div className="mt-6 flex items-center gap-3">
        {isPhpIncompatible ? (
          phpIncompat?.canSwitchRuntime ? (
            <button
              type="button"
              disabled={isRecovering}
              onClick={() => handleSwitchPhp(phpIncompat.recommendedRuntime || "8.4")}
              className="inline-flex items-center justify-center rounded-lg bg-[#FF2D20] px-4 py-2 text-[13px] font-semibold text-white shadow-2xs hover:bg-[#E02619] transition active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isRecovering ? (
                <>
                  <svg
                    className="mr-2 h-3.5 w-3.5 animate-spin"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    />
                  </svg>
                  <span>Switching to PHP {phpIncompat.recommendedRuntime || "8.4"}…</span>
                </>
              ) : (
                `Switch to PHP ${phpIncompat.recommendedRuntime || "8.4"}`
              )}
            </button>
          ) : phpIncompat?.canInstallCompatible ? (
            <button
              type="button"
              disabled={isRecovering}
              onClick={() => onInstallDependencies?.()}
              className="inline-flex items-center justify-center rounded-lg bg-[#FF2D20] px-4 py-2 text-[13px] font-semibold text-white shadow-2xs hover:bg-[#E02619] transition active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Install Compatible Dependencies
            </button>
          ) : null
        ) : canLocalRestore ? (
          <button
            type="button"
            disabled={isRecovering}
            onClick={handleRestore}
            className="inline-flex items-center justify-center rounded-lg bg-[#FF2D20] px-4 py-2 text-[13px] font-semibold text-white shadow-2xs hover:bg-[#E02619] transition active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isRecovering ? (
              <>
                <svg
                  className="mr-2 h-3.5 w-3.5 animate-spin"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  />
                </svg>
                <span>Restoring Dependencies…</span>
              </>
            ) : (
              "Restore Dependencies"
            )}
          </button>
        ) : (
          <button
            type="button"
            disabled={isRecovering}
            onClick={() => onInstallDependencies?.()}
            className="inline-flex items-center justify-center rounded-lg bg-[#FF2D20] px-4 py-2 text-[13px] font-semibold text-white shadow-2xs hover:bg-[#E02619] transition active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSetupRequired ? "Install Dependencies" : "Repair with Composer"}
          </button>
        )}

        <button
          type="button"
          onClick={() => onBackToEditor?.()}
          className="inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 py-2 text-[13px] font-semibold text-[#171717] hover:bg-[#F9FAFB] transition"
        >
          Back to Editor
        </button>
      </div>
    </div>
  );
}

