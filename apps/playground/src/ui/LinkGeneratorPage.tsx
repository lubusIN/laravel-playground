import React, { useState, useMemo, useEffect, useCallback } from "react";
import { PlaygroundBrand, PlaygroundLogo } from "./components/Brand";
import {
  parseRepositoryInput,
  verifyGitHubRepository,
  generatePlaygroundLink,
  getBadgeAssetPath,
  getBadgeUrl,
  generateBadgeMarkdown,
  generateBadgeHtml,
  type BadgeStyle,
  type VerificationResult,
} from "../setup/linkGeneratorService";

export function LinkGeneratorPage() {
  const [repoInput, setRepoInput] = useState("laravel/laravel");
  const [refInput, setRefInput] = useState("");
  const [previewPathInput, setPreviewPathInput] = useState("");
  const [viewModeInput, setViewModeInput] = useState<"preview" | "editor" | "split">("preview");
  const [badgeStyle, setBadgeStyle] = useState<BadgeStyle>("brand");

  const [isVerifying, setIsVerifying] = useState(false);
  const [verificationResult, setVerificationResult] = useState<VerificationResult | null>(null);

  const [copiedType, setCopiedType] = useState<"url" | "markdown" | "html" | null>(null);
  const [copyFeedbackTimeout, setCopyFeedbackTimeout] = useState<any>(null);

  // Compute Base URL dynamically
  const baseUrl = useMemo(() => {
    if (typeof window !== "undefined") {
      const envUrl = (import.meta as any).env?.VITE_PUBLIC_URL;
      if (envUrl && typeof envUrl === "string" && envUrl.trim()) {
        return envUrl.trim().replace(/\/+$/, "");
      }
      return window.location.origin.replace(/\/+$/, "");
    }
    return "https://playground.laravel.com";
  }, []);

  // Parse repository input in real-time
  const parsedRepo = useMemo(() => {
    return parseRepositoryInput(repoInput, refInput);
  }, [repoInput, refInput]);

  // When verification result changes and discovers playground.json, prepopulate inputs if user hasn't overridden
  useEffect(() => {
    if (verificationResult?.configDetection?.found && verificationResult.configDetection.config) {
      const cfg = verificationResult.configDetection.config;
      if (cfg.preview?.path && !previewPathInput) {
        setPreviewPathInput(cfg.preview.path);
      }
      if (cfg.preview?.view) {
        setViewModeInput(cfg.preview.view);
      }
    }
  }, [verificationResult]);

  // Perform repository verification
  const handleVerify = useCallback(async () => {
    if (!parsedRepo.valid || !parsedRepo.owner || !parsedRepo.repo) {
      return;
    }

    setIsVerifying(true);
    setVerificationResult(null);

    try {
      const res = await verifyGitHubRepository(
        parsedRepo.owner,
        parsedRepo.repo,
        parsedRepo.ref
      );
      setVerificationResult(res);
    } catch (err: any) {
      setVerificationResult({
        status: "error",
        message: err?.message || "Failed to verify repository with GitHub.",
      });
    } finally {
      setIsVerifying(false);
    }
  }, [parsedRepo]);

  // Trigger initial verification on mount for default repo (or allow manual trigger)
  useEffect(() => {
    let active = true;
    if (parsedRepo.valid && parsedRepo.owner && parsedRepo.repo && !verificationResult && !isVerifying) {
      setIsVerifying(true);
      verifyGitHubRepository(parsedRepo.owner, parsedRepo.repo, parsedRepo.ref)
        .then((res) => {
          if (active) setVerificationResult(res);
        })
        .catch((err) => {
          if (active) {
            setVerificationResult({
              status: "error",
              message: err?.message || "Verification failed.",
            });
          }
        })
        .finally(() => {
          if (active) setIsVerifying(false);
        });
    }
    return () => {
      active = false;
    };
  }, []); // Run once on mount

  // Repository defaults from config or verification
  const defaultBranch = verificationResult?.resolution?.defaultBranch;
  const discoveredConfig = verificationResult?.configDetection?.config;
  const configDefaultPath = discoveredConfig?.preview?.path;
  const configDefaultView = discoveredConfig?.preview?.view;

  // Generate the Playground launch URL with parameter minimization
  const generatedLink = useMemo(() => {
    if (!parsedRepo.valid || !parsedRepo.owner || !parsedRepo.repo) {
      return "";
    }

    return generatePlaygroundLink({
      baseUrl,
      owner: parsedRepo.owner,
      repo: parsedRepo.repo,
      ref: parsedRepo.ref,
      defaultBranch,
      path: previewPathInput.trim() || undefined,
      defaultPath: configDefaultPath,
      view: viewModeInput,
      defaultView: configDefaultView,
    });
  }, [
    baseUrl,
    parsedRepo,
    defaultBranch,
    previewPathInput,
    configDefaultPath,
    viewModeInput,
    configDefaultView,
  ]);

  const badgeUrl = useMemo(() => {
    return getBadgeUrl(badgeStyle, baseUrl);
  }, [badgeStyle, baseUrl]);

  const markdownSnippet = useMemo(() => {
    if (!generatedLink) return "";
    return generateBadgeMarkdown(generatedLink, badgeUrl);
  }, [generatedLink, badgeUrl]);

  const htmlSnippet = useMemo(() => {
    if (!generatedLink) return "";
    return generateBadgeHtml(generatedLink, badgeUrl);
  }, [generatedLink, badgeUrl]);

  // Copy to clipboard helper
  const handleCopy = useCallback(
    async (text: string, type: "url" | "markdown" | "html") => {
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        if (copyFeedbackTimeout) clearTimeout(copyFeedbackTimeout);
        setCopiedType(type);
        const t = setTimeout(() => {
          setCopiedType(null);
        }, 2000);
        setCopyFeedbackTimeout(t);
      } catch (err) {
        console.warn("Failed to copy:", err);
      }
    },
    [copyFeedbackTimeout]
  );

  // Download badge SVG
  const handleDownloadSvg = useCallback(async () => {
    const assetPath = getBadgeAssetPath(badgeStyle);
    try {
      const res = await fetch(assetPath);
      const svgText = await res.text();
      const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `try-in-playground-${badgeStyle}.svg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.warn("Failed to download badge SVG:", err);
    }
  }, [badgeStyle]);

  return (
    <div className="min-h-screen bg-[#F9FAFB] text-[#111827] flex flex-col antialiased selection:bg-[#0052FF] selection:text-white">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#E5E7EB] bg-white/90 px-4 py-3 backdrop-blur-md sm:px-8">
        <div className="flex items-center gap-3">
          <a href="/" className="transition-opacity hover:opacity-90 focus:outline-none">
            <PlaygroundBrand size="small" />
          </a>
          <span className="hidden sm:inline-block h-4 w-px bg-[#E5E7EB]" aria-hidden="true" />
          <span className="hidden sm:inline-block text-xs font-medium text-[#71717A]">
            Link &amp; Badge Generator
          </span>
        </div>
        <div className="flex items-center gap-3">
          <a
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] shadow-2xs hover:bg-[#F9FAFB] hover:text-[#111827] transition"
          >
            <span>Open Playground</span>
            <span aria-hidden="true">→</span>
          </a>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 py-8 sm:px-6 sm:py-12">
        {/* Page Hero Header */}
        <div className="mb-8 text-center sm:text-left">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50/70 px-3 py-1 text-xs font-medium text-[#0052FF] mb-3">
            <PlaygroundLogo className="h-3.5 w-3.5" strokeWidth={5.5} />
            <span>Standalone Developer Tool</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[#111827] sm:text-3xl">
            Playground Link &amp; Badge Generator
          </h1>
          <p className="mt-2 text-sm text-[#6B7280] max-w-2xl">
            Generate shareable links and official badges for GitHub READMEs, documentation, and websites.
            Run any public Laravel repository directly in the browser with zero setup.
          </p>
        </div>

        <div className="space-y-6">
          {/* Card 1: Repository Input */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white p-5 sm:p-6 shadow-2xs">
            <h2 className="text-base font-semibold text-[#111827] mb-1 flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0052FF] text-[11px] font-bold text-white">
                1
              </span>
              GitHub Repository
            </h2>
            <p className="text-xs text-[#6B7280] mb-4">
              Enter a full GitHub repository URL or shorthand <code className="font-mono text-[#111827]">owner/repository</code> format.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="repo-input" className="block text-xs font-medium text-[#374151] mb-1">
                  Repository
                </label>
                <div className="relative">
                  <input
                    id="repo-input"
                    type="text"
                    value={repoInput}
                    onChange={(e) => {
                      setRepoInput(e.target.value);
                      setVerificationResult(null);
                    }}
                    placeholder="laravel/laravel or https://github.com/..."
                    className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder-[#9CA3AF] focus:border-[#0052FF] focus:outline-none focus:ring-1 focus:ring-[#0052FF]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ref-input" className="block text-xs font-medium text-[#374151] mb-1">
                  Branch / Tag / Commit <span className="text-[#9CA3AF] font-normal">(optional)</span>
                </label>
                <input
                  id="ref-input"
                  type="text"
                  value={refInput}
                  onChange={(e) => {
                    setRefInput(e.target.value);
                    setVerificationResult(null);
                  }}
                  placeholder="e.g. main, 11.x, v1.0.0"
                  className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder-[#9CA3AF] focus:border-[#0052FF] focus:outline-none focus:ring-1 focus:ring-[#0052FF]"
                />
              </div>
            </div>

            {/* Validation & Verification Controls */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#F3F4F6]">
              <div className="flex items-center gap-2">
                {parsedRepo.valid ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-[#059669]">
                    <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                      <path
                        fillRule="evenodd"
                        d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z"
                        clipRule="evenodd"
                      />
                    </svg>
                    <span>
                      Target: <strong className="font-semibold text-[#111827]">{parsedRepo.owner}/{parsedRepo.repo}</strong>
                      {parsedRepo.ref ? ` @ ${parsedRepo.ref}` : ""}
                    </span>
                  </span>
                ) : (
                  <span className="text-xs text-[#DC2626]">{parsedRepo.error}</span>
                )}
              </div>

              <button
                type="button"
                onClick={handleVerify}
                disabled={!parsedRepo.valid || isVerifying}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#F3F4F6] px-3 py-1.5 text-xs font-medium text-[#1F2937] hover:bg-[#E5E7EB] disabled:opacity-50 disabled:cursor-not-allowed transition"
              >
                {isVerifying ? (
                  <>
                    <svg className="h-3.5 w-3.5 animate-spin text-[#6B7280]" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                    </svg>
                    <span>Verifying...</span>
                  </>
                ) : (
                  <>
                    <svg className="h-3.5 w-3.5 text-[#4B5563]" viewBox="0 0 20 20" fill="currentColor">
                      <path
                        fillRule="evenodd"
                        d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                        clipRule="evenodd"
                      />
                    </svg>
                    <span>Verify with GitHub</span>
                  </>
                )}
              </button>
            </div>

            {/* Verification Status Alerts */}
            {verificationResult && (
              <div className="mt-4">
                {verificationResult.status === "success" && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3.5 text-xs text-emerald-900">
                    <div className="flex items-center justify-between font-medium">
                      <span className="flex items-center gap-1.5">
                        <svg className="h-4 w-4 text-emerald-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                          <path
                            fillRule="evenodd"
                            d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z"
                            clipRule="evenodd"
                          />
                        </svg>
                        Public GitHub repository verified
                      </span>
                      <span className="font-mono text-[11px] text-emerald-700 bg-emerald-100/70 px-2 py-0.5 rounded">
                        commit: {verificationResult.resolution?.commitSha?.slice(0, 7)}
                      </span>
                    </div>
                    {verificationResult.resolution?.description && (
                      <p className="mt-1 text-emerald-800 line-clamp-1">
                        {verificationResult.resolution.description}
                      </p>
                    )}
                    <div className="mt-2 text-[11px] text-emerald-700 flex items-center gap-3">
                      <span>Default branch: <strong>{verificationResult.resolution?.defaultBranch}</strong></span>
                      <span>Target ref: <strong>{verificationResult.resolution?.ref}</strong></span>
                    </div>
                  </div>
                )}

                {verificationResult.status === "rate_limited" && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900">
                    <div className="font-medium flex items-center gap-1.5">
                      <svg className="h-4 w-4 text-amber-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                        <path
                          fillRule="evenodd"
                          d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z"
                          clipRule="evenodd"
                        />
                      </svg>
                      GitHub API rate limit reached (unverified)
                    </div>
                    <p className="mt-1 text-amber-800">
                      GitHub rate limits are active, but link generation is 100% operational.
                      Playground will download and resolve this repository automatically upon launch.
                    </p>
                  </div>
                )}

                {(verificationResult.status === "not_found" || verificationResult.status === "error") && (
                  <div className="rounded-lg border border-red-200 bg-red-50/70 p-3.5 text-xs text-red-900">
                    <div className="font-medium flex items-center gap-1.5">
                      <svg className="h-4 w-4 text-red-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                        <path
                          fillRule="evenodd"
                          d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.28 7.22a.75.75 0 00-1.06 1.06L8.94 10l-1.72 1.72a.75.75 0 101.06 1.06L10 11.06l1.72 1.72a.75.75 0 101.06-1.06L11.06 10l1.72-1.72a.75.75 0 00-1.06-1.06L10 8.94 8.28 7.22z"
                          clipRule="evenodd"
                        />
                      </svg>
                      Verification Notice
                    </div>
                    <p className="mt-1 text-red-800">{verificationResult.message}</p>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Card 2: Configuration Detection Summary */}
          {verificationResult?.configDetection && (
            <section className="rounded-xl border border-[#E5E7EB] bg-white p-5 sm:p-6 shadow-2xs">
              <h2 className="text-base font-semibold text-[#111827] mb-1 flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0052FF] text-[11px] font-bold text-white">
                  2
                </span>
                Repository Configuration (playground.json)
              </h2>
              <p className="text-xs text-[#6B7280] mb-4">
                Inspection results for repository launch configuration. Configuration files are optional.
              </p>

              {verificationResult.configDetection.found ? (
                <div>
                  <div className="mb-4 inline-flex items-center gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-medium text-emerald-800">
                    <svg className="h-4 w-4 text-emerald-600" viewBox="0 0 20 20" fill="currentColor">
                      <path
                        fillRule="evenodd"
                        d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z"
                        clipRule="evenodd"
                      />
                    </svg>
                    <span>Config detected: <code>{verificationResult.configDetection.sourceFile}</code></span>
                    <span className="text-emerald-600 font-normal">
                      ({verificationResult.configDetection.valid ? "Valid V1 Schema" : "Contains warnings"})
                    </span>
                  </div>

                  {verificationResult.configDetection.errors && verificationResult.configDetection.errors.length > 0 && (
                    <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      <div className="font-semibold mb-1">Configuration warnings:</div>
                      <ul className="list-disc list-inside space-y-0.5">
                        {verificationResult.configDetection.errors.map((err, i) => (
                          <li key={i}>{err}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {verificationResult.configDetection.config && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                      <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3">
                        <span className="text-[#6B7280] block mb-1">PHP Version</span>
                        <strong className="text-[#111827] font-semibold">
                          PHP {verificationResult.configDetection.config.runtime?.php || "8.4 (Default)"}
                        </strong>
                      </div>

                      <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3">
                        <span className="text-[#6B7280] block mb-1">Extensions</span>
                        <strong className="text-[#111827] font-semibold truncate block">
                          {verificationResult.configDetection.config.runtime?.extensions?.join(", ") || "Standard"}
                        </strong>
                      </div>

                      <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3">
                        <span className="text-[#6B7280] block mb-1">Database</span>
                        <strong className="text-[#111827] font-semibold">
                          SQLite (Automatic)
                        </strong>
                      </div>

                      <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3">
                        <span className="text-[#6B7280] block mb-1">Auto-Login</span>
                        <strong className="text-[#111827] font-semibold">
                          {verificationResult.configDetection.config.login?.enabled
                            ? verificationResult.configDetection.config.login.strategy === "session"
                              ? `Active (${verificationResult.configDetection.config.login.user?.email || "User"})`
                              : `Route (${(verificationResult.configDetection.config.login as any).path})`
                            : "Disabled"}
                        </strong>
                      </div>

                      <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3">
                        <span className="text-[#6B7280] block mb-1">Default Route</span>
                        <strong className="text-[#111827] font-semibold font-mono">
                          {verificationResult.configDetection.config.preview?.path || "/"}
                        </strong>
                      </div>

                      <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3">
                        <span className="text-[#6B7280] block mb-1">Default View</span>
                        <strong className="text-[#111827] font-semibold capitalize">
                          {verificationResult.configDetection.config.preview?.view || "preview"}
                        </strong>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3.5 text-xs text-[#4B5563]">
                  <div className="flex items-center gap-2 font-medium text-[#111827]">
                    <svg className="h-4 w-4 text-[#9CA3AF]" viewBox="0 0 20 20" fill="currentColor">
                      <path
                        fillRule="evenodd"
                        d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a.75.75 0 000 1.5h.253a.25.25 0 01.244.304l-.459 2.066A1.75 1.75 0 0010.747 15H11a.75.75 0 000-1.5h-.253a.25.25 0 01-.244-.304l.459-2.066A1.75 1.75 0 009.253 9H9z"
                        clipRule="evenodd"
                      />
                    </svg>
                    <span>Standard Laravel Repository (no <code>playground.json</code> found)</span>
                  </div>
                  <p className="mt-1 text-[#6B7280]">
                    Playground will automatically detect composer dependencies, migrations, and assets.
                    Configuration files are purely optional.
                  </p>
                </div>
              )}
            </section>
          )}

          {/* Card 3: Launch Configuration (Custom Overrides) */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white p-5 sm:p-6 shadow-2xs">
            <h2 className="text-base font-semibold text-[#111827] mb-1 flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0052FF] text-[11px] font-bold text-white">
                3
              </span>
              Launch Configuration &amp; Overrides
            </h2>
            <p className="text-xs text-[#6B7280] mb-4">
              Customize the landing page and workspace layout when users click your link.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="preview-path" className="block text-xs font-medium text-[#374151] mb-1">
                  Initial Preview Route
                </label>
                <input
                  id="preview-path"
                  type="text"
                  value={previewPathInput}
                  onChange={(e) => setPreviewPathInput(e.target.value)}
                  placeholder={configDefaultPath || "/"}
                  className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder-[#9CA3AF] focus:border-[#0052FF] focus:outline-none focus:ring-1 focus:ring-[#0052FF]"
                />
                <span className="text-[11px] text-[#6B7280] mt-1 block">
                  The initial route rendered inside the browser preview (e.g. <code>/dashboard</code>).
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Default Workspace View
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(["preview", "split", "editor"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setViewModeInput(mode)}
                      className={`rounded-lg border px-3 py-2 text-xs font-medium capitalize transition focus:outline-none ${
                        viewModeInput === mode
                          ? "border-[#0052FF] bg-[#0052FF]/10 text-[#0052FF] ring-1 ring-[#0052FF]"
                          : "border-[#D1D5DB] bg-white text-[#374151] hover:bg-[#F9FAFB]"
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-[#6B7280] mt-1 block">
                  {viewModeInput === "preview" && "Opens directly to full application preview."}
                  {viewModeInput === "split" && "Side-by-side code editor and application preview."}
                  {viewModeInput === "editor" && "Code editor and project file tree."}
                </span>
              </div>
            </div>
          </section>

          {/* Card 4: Badge Style Selector & Live Preview */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white p-5 sm:p-6 shadow-2xs">
            <h2 className="text-base font-semibold text-[#111827] mb-1 flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0052FF] text-[11px] font-bold text-white">
                4
              </span>
              Official README Badge
            </h2>
            <p className="text-xs text-[#6B7280] mb-4">
              Select an official badge style featuring the approved Runway / Slide mark.
            </p>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB]">
              {/* Style Selector Tabs */}
              <div className="flex items-center gap-2">
                {(
                  [
                    { id: "brand", label: "Brand Blue" },
                    { id: "dark", label: "Dark" },
                    { id: "light", label: "Light" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setBadgeStyle(tab.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      badgeStyle === tab.id
                        ? "bg-white text-[#111827] shadow-xs border border-[#E5E7EB]"
                        : "text-[#6B7280] hover:text-[#111827]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Live Badge Preview & Download */}
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-white border border-[#E5E7EB] shadow-2xs inline-flex items-center justify-center">
                  <img
                    src={getBadgeAssetPath(badgeStyle)}
                    alt="Try in Playground badge preview"
                    className="h-8 w-auto select-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleDownloadSvg}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] transition"
                  title="Download static SVG badge file"
                >
                  <svg className="h-3.5 w-3.5 text-[#6B7280]" viewBox="0 0 20 20" fill="currentColor">
                    <path d="M10.75 2.75a.75.75 0 00-1.5 0v8.614L6.295 8.235a.75.75 0 10-1.09 1.03l4.25 4.5a.75.75 0 001.09 0l4.25-4.5a.75.75 0 00-1.09-1.03l-2.955 3.129V2.75z" />
                    <path d="M3.5 12.75a.75.75 0 00-1.5 0v2.5A2.75 2.75 0 004.75 18h10.5A2.75 2.75 0 0018 15.25v-2.5a.75.75 0 00-1.5 0v2.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-2.5z" />
                  </svg>
                  <span>Download SVG</span>
                </button>
              </div>
            </div>
          </section>

          {/* Card 5: Generated Output Snippets */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white p-5 sm:p-6 shadow-2xs">
            <h2 className="text-base font-semibold text-[#111827] mb-1 flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0052FF] text-[11px] font-bold text-white">
                5
              </span>
              Generated Links &amp; Snippets
            </h2>
            <p className="text-xs text-[#6B7280] mb-4">
              Copy and paste these snippets directly into your repository README, website, or documentation.
            </p>

            <div className="space-y-4">
              {/* Output 1: Direct URL */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[#374151]">Direct Playground URL</label>
                  <div className="flex items-center gap-2">
                    {generatedLink && (
                      <a
                        href={generatedLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#0052FF] hover:underline"
                      >
                        <span>Open in Playground</span>
                        <svg className="h-3 w-3" viewBox="0 0 20 20" fill="currentColor">
                          <path
                            fillRule="evenodd"
                            d="M5.22 14.78a.75.75 0 001.06 0l7.22-7.22v5.69a.75.75 0 001.5 0v-7.5a.75.75 0 00-.75-.75h-7.5a.75.75 0 000 1.5h5.69l-7.22 7.22a.75.75 0 000 1.06z"
                            clipRule="evenodd"
                          />
                        </svg>
                      </a>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={generatedLink}
                    placeholder="Enter a valid repository to generate URL"
                    className="w-full rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] px-3.5 py-2 font-mono text-xs text-[#111827] focus:outline-none select-all"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopy(generatedLink, "url")}
                    disabled={!generatedLink}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#0052FF] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0047E0] disabled:opacity-50 transition"
                  >
                    {copiedType === "url" ? (
                      <>
                        <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                          <path
                            fillRule="evenodd"
                            d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>Copied!</span>
                      </>
                    ) : (
                      <>
                        <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                          <path d="M7 3.5A1.5 1.5 0 018.5 2h3.879a1.5 1.5 0 011.06.44l3.122 3.12a1.5 1.5 0 01.439 1.061V16.5A1.5 1.5 0 0115.5 18h-7A1.5 1.5 0 017 16.5v-13z" />
                          <path d="M5.5 5A1.5 1.5 0 004 6.5v11A1.5 1.5 0 005.5 19h7a1.5 1.5 0 001.5-1.5v-1h-7a.5.5 0 01-.5-.5V5h-1z" />
                        </svg>
                        <span>Copy URL</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Output 2: Markdown Snippet */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[#374151]">Markdown (for GitHub README.md)</label>
                  <button
                    type="button"
                    onClick={() => handleCopy(markdownSnippet, "markdown")}
                    disabled={!markdownSnippet}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#0052FF] hover:underline disabled:opacity-50"
                  >
                    {copiedType === "markdown" ? "Copied!" : "Copy Markdown"}
                  </button>
                </div>
                <div className="relative rounded-lg border border-[#E5E7EB] bg-[#18181B] p-3">
                  <pre className="font-mono text-xs text-[#FAFAFA] whitespace-pre-wrap break-all overflow-x-auto">
                    {markdownSnippet || "# Provide a repository above to generate markdown"}
                  </pre>
                </div>
              </div>

              {/* Output 3: HTML Snippet */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[#374151]">HTML (for Documentation &amp; Blogs)</label>
                  <button
                    type="button"
                    onClick={() => handleCopy(htmlSnippet, "html")}
                    disabled={!htmlSnippet}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#0052FF] hover:underline disabled:opacity-50"
                  >
                    {copiedType === "html" ? "Copied!" : "Copy HTML"}
                  </button>
                </div>
                <div className="relative rounded-lg border border-[#E5E7EB] bg-[#18181B] p-3">
                  <pre className="font-mono text-xs text-[#FAFAFA] whitespace-pre-wrap break-all overflow-x-auto">
                    {htmlSnippet || "<!-- Provide a repository above to generate HTML -->"}
                  </pre>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Footer */}
      <footer className="mt-12 border-t border-[#E5E7EB] bg-white py-6 px-4 sm:px-8 text-center text-xs text-[#6B7280]">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 max-w-4xl mx-auto">
          <div className="flex items-center gap-2">
            <PlaygroundBrand size="small" iconOnly />
            <span>Playground for Laravel</span>
          </div>
          <div className="flex items-center gap-6">
            <a href="/" className="hover:text-[#111827] transition">Launch Playground</a>
            <a
              href="https://github.com/punitverma"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[#111827] transition"
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
