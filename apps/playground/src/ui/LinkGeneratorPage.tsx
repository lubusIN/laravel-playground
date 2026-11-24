import React, { useState, useMemo, useEffect, useCallback } from "react";
import { PlaygroundBrand } from "./components/Brand";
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
  const [activeTab, setActiveTab] = useState<"markdown" | "html" | "url">("markdown");

  const [isVerifying, setIsVerifying] = useState(false);
  const [verificationResult, setVerificationResult] = useState<VerificationResult | null>(null);
  const [showConfigDetails, setShowConfigDetails] = useState(false);

  const [copied, setCopied] = useState(false);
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

  // Initial verification on mount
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
  }, []);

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

  // Current active snippet based on selected tab
  const activeContent = useMemo(() => {
    if (activeTab === "markdown") return markdownSnippet;
    if (activeTab === "html") return htmlSnippet;
    return generatedLink;
  }, [activeTab, markdownSnippet, htmlSnippet, generatedLink]);

  // Copy to clipboard helper
  const handleCopy = useCallback(
    async (text: string) => {
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        if (copyFeedbackTimeout) clearTimeout(copyFeedbackTimeout);
        setCopied(true);
        const t = setTimeout(() => {
          setCopied(false);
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
    <div className="min-h-screen bg-white text-[#09090B] flex flex-col antialiased selection:bg-[#0052FF] selection:text-white">
      {/* Top Navigation Bar */}
      <header className="border-b border-[#E4E4E7] bg-white px-4 py-3 sm:px-8">
        <div className="max-w-[1000px] mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <a href="/" className="transition-opacity hover:opacity-90 focus:outline-none">
              <PlaygroundBrand size="small" />
            </a>
          </div>
          <div>
            <a
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#71717A] hover:text-[#09090B] transition"
            >
              <span>Open Playground</span>
              <span aria-hidden="true">→</span>
            </a>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1000px] mx-auto px-4 py-8 sm:px-6 sm:py-12">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-[#09090B]">
            Create a Playground link
          </h1>
          <p className="mt-1 text-sm text-[#71717A]">
            Let anyone try your Laravel project in their browser.
          </p>
        </div>

        {/* Two-Column Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          {/* Left Column: Settings */}
          <div className="lg:col-span-7 space-y-6">
            {/* GitHub repository input */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="repo-input" className="text-xs font-medium text-[#09090B]">
                  GitHub repository
                </label>
                {/* Compact inline verification status */}
                <div className="flex items-center gap-1 text-[11px]">
                  {isVerifying ? (
                    <span className="text-[#71717A] flex items-center gap-1">
                      <svg className="h-3 w-3 animate-spin" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                      </svg>
                      <span>Checking...</span>
                    </span>
                  ) : verificationResult?.status === "success" ? (
                    <span className="text-[#16A34A] flex items-center gap-1 font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />
                      <span>Verified</span>
                      {verificationResult.resolution?.commitSha && (
                        <span className="font-mono text-[#71717A] font-normal">
                          ({verificationResult.resolution.commitSha.slice(0, 7)})
                        </span>
                      )}
                    </span>
                  ) : verificationResult?.status === "rate_limited" ? (
                    <span className="text-[#D97706] flex items-center gap-1" title={verificationResult.message}>
                      <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
                      <span>Rate-limited (unverified)</span>
                    </span>
                  ) : verificationResult?.status === "not_found" ? (
                    <span className="text-[#DC2626] flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626]" />
                      <span>Not found</span>
                    </span>
                  ) : verificationResult?.status === "error" ? (
                    <span className="text-[#DC2626] flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626]" />
                      <span>Check failed</span>
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="flex gap-2">
                <input
                  id="repo-input"
                  type="text"
                  value={repoInput}
                  onChange={(e) => {
                    setRepoInput(e.target.value);
                    setVerificationResult(null);
                  }}
                  placeholder="owner/repository or URL"
                  className="w-full rounded-md border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs text-[#09090B] placeholder-[#A1A1AA] focus:border-[#0052FF] focus:outline-none focus:ring-1 focus:ring-[#0052FF]"
                />
                <button
                  type="button"
                  onClick={handleVerify}
                  disabled={!parsedRepo.valid || isVerifying}
                  className="shrink-0 rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5] disabled:opacity-50 transition"
                >
                  Verify
                </button>
              </div>
              {!parsedRepo.valid && parsedRepo.error && (
                <p className="mt-1 text-[11px] text-[#DC2626]">{parsedRepo.error}</p>
              )}
            </div>

            {/* Branch, tag or commit */}
            <div>
              <label htmlFor="ref-input" className="block text-xs font-medium text-[#09090B] mb-1.5">
                Branch, tag or commit <span className="text-[#71717A] font-normal">(optional)</span>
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
                className="w-full rounded-md border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs text-[#09090B] placeholder-[#A1A1AA] focus:border-[#0052FF] focus:outline-none focus:ring-1 focus:ring-[#0052FF]"
              />
            </div>

            {/* Starting route */}
            <div>
              <label htmlFor="route-input" className="block text-xs font-medium text-[#09090B] mb-1.5">
                Starting route
              </label>
              <input
                id="route-input"
                type="text"
                value={previewPathInput}
                onChange={(e) => setPreviewPathInput(e.target.value)}
                placeholder={configDefaultPath || "/"}
                className="w-full rounded-md border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs text-[#09090B] placeholder-[#A1A1AA] focus:border-[#0052FF] focus:outline-none focus:ring-1 focus:ring-[#0052FF]"
              />
            </div>

            {/* Workspace view selection */}
            <div>
              <label className="block text-xs font-medium text-[#09090B] mb-1.5">
                Workspace view
              </label>
              <div className="inline-flex p-0.5 bg-[#F4F4F5] rounded-md border border-[#E4E4E7]/60">
                {(["preview", "editor", "split"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setViewModeInput(mode)}
                    className={`px-3 py-1 text-xs font-medium rounded capitalize transition ${
                      viewModeInput === mode
                        ? "bg-white text-[#09090B] shadow-2xs font-semibold"
                        : "text-[#71717A] hover:text-[#09090B]"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            {/* Repository configuration summary & expandable details */}
            {verificationResult?.configDetection?.found && verificationResult.configDetection.config && (
              <div className="pt-2 border-t border-[#F4F4F5]">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-[#09090B]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />
                    <span>playground.json detected</span>
                    <span className="text-[#71717A] font-normal">
                      (PHP {verificationResult.configDetection.config.runtime?.php || "8.4"})
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowConfigDetails(!showConfigDetails)}
                    className="text-xs text-[#0052FF] hover:underline"
                  >
                    {showConfigDetails ? "Hide details" : "Show details"}
                  </button>
                </div>

                {showConfigDetails && (
                  <div className="mt-2.5 rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-[#71717A]">PHP version</span>
                      <span className="font-mono text-[#09090B]">
                        PHP {verificationResult.configDetection.config.runtime?.php || "8.4"}
                      </span>
                    </div>
                    {verificationResult.configDetection.config.runtime?.extensions && (
                      <div className="flex justify-between">
                        <span className="text-[#71717A]">Extensions</span>
                        <span className="font-mono text-[#09090B]">
                          {verificationResult.configDetection.config.runtime.extensions.join(", ")}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-[#71717A]">Database</span>
                      <span className="text-[#09090B]">SQLite</span>
                    </div>
                    {verificationResult.configDetection.config.login?.enabled && (
                      <div className="flex justify-between">
                        <span className="text-[#71717A]">Auto-login</span>
                        <span className="text-[#09090B]">
                          {verificationResult.configDetection.config.login.strategy === "session"
                            ? `Session (${verificationResult.configDetection.config.login.user?.email || "User"})`
                            : `Route (${(verificationResult.configDetection.config.login as any).path})`}
                        </span>
                      </div>
                    )}
                    {verificationResult.configDetection.config.preview?.path && (
                      <div className="flex justify-between">
                        <span className="text-[#71717A]">Default route</span>
                        <span className="font-mono text-[#09090B]">
                          {verificationResult.configDetection.config.preview.path}
                        </span>
                      </div>
                    )}
                    {verificationResult.configDetection.config.preview?.view && (
                      <div className="flex justify-between">
                        <span className="text-[#71717A]">Default view</span>
                        <span className="capitalize text-[#09090B]">
                          {verificationResult.configDetection.config.preview.view}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Column: Generated Output */}
          <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-8">
            {/* Badge Preview */}
            <div className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-6 flex items-center justify-center min-h-[96px]">
              <img
                src={getBadgeAssetPath(badgeStyle)}
                alt="Playground badge preview"
                className="h-8 w-auto select-none"
              />
            </div>

            {/* Badge Style Swatches & Download SVG */}
            <div className="flex items-center justify-between text-xs pt-1">
              <div className="flex items-center gap-2">
                <span className="text-[#71717A] mr-1">Style:</span>
                <button
                  type="button"
                  onClick={() => setBadgeStyle("brand")}
                  className={`h-5 w-5 rounded-full bg-[#0052FF] transition ${
                    badgeStyle === "brand"
                      ? "ring-2 ring-offset-2 ring-[#0052FF]"
                      : "opacity-75 hover:opacity-100"
                  }`}
                  title="Brand Blue"
                  aria-label="Brand Blue badge"
                />
                <button
                  type="button"
                  onClick={() => setBadgeStyle("dark")}
                  className={`h-5 w-5 rounded-full bg-[#18181B] transition ${
                    badgeStyle === "dark"
                      ? "ring-2 ring-offset-2 ring-[#18181B]"
                      : "opacity-75 hover:opacity-100"
                  }`}
                  title="Dark"
                  aria-label="Dark badge"
                />
                <button
                  type="button"
                  onClick={() => setBadgeStyle("light")}
                  className={`h-5 w-5 rounded-full bg-white border border-[#D4D4D8] transition ${
                    badgeStyle === "light"
                      ? "ring-2 ring-offset-2 ring-[#0052FF]"
                      : "opacity-75 hover:opacity-100"
                  }`}
                  title="Light"
                  aria-label="Light badge"
                />
              </div>

              <button
                type="button"
                onClick={handleDownloadSvg}
                className="text-xs text-[#71717A] hover:text-[#09090B] flex items-center gap-1 transition"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
                  <path d="M10.75 2.75a.75.75 0 00-1.5 0v8.614L6.295 8.235a.75.75 0 10-1.09 1.03l4.25 4.5a.75.75 0 001.09 0l4.25-4.5a.75.75 0 00-1.09-1.03l-2.955 3.129V2.75z" />
                  <path d="M3.5 12.75a.75.75 0 00-1.5 0v2.5A2.75 2.75 0 004.75 18h10.5A2.75 2.75 0 0018 15.25v-2.5a.75.75 0 00-1.5 0v2.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-2.5z" />
                </svg>
                <span>Download SVG</span>
              </button>
            </div>

            {/* Snippet Output Section */}
            <div className="pt-3 border-t border-[#F4F4F5] space-y-3">
              {/* Output Tabs */}
              <div className="flex items-center gap-1 border-b border-[#E4E4E7] pb-1">
                {(["markdown", "html", "url"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    className={`px-2.5 py-1 text-xs font-medium rounded capitalize transition ${
                      activeTab === tab
                        ? "bg-[#F4F4F5] text-[#09090B]"
                        : "text-[#71717A] hover:text-[#09090B]"
                    }`}
                  >
                    {tab === "markdown" ? "Markdown" : tab === "html" ? "HTML" : "URL"}
                  </button>
                ))}
              </div>

              {/* Single Output Code Block */}
              <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3">
                <pre className="font-mono text-xs text-[#09090B] whitespace-pre-wrap break-all select-all overflow-x-auto leading-relaxed">
                  {activeContent || "# Provide a valid repository"}
                </pre>
              </div>

              {/* Actions: Contextual Copy & Test Playground link */}
              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => handleCopy(activeContent)}
                  disabled={!activeContent}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0052FF] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0047E0] disabled:opacity-50 transition"
                >
                  {copied ? (
                    <>
                      <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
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
                      <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
                        <path d="M7 3.5A1.5 1.5 0 018.5 2h3.879a1.5 1.5 0 011.06.44l3.122 3.12a1.5 1.5 0 01.439 1.061V16.5A1.5 1.5 0 0115.5 18h-7A1.5 1.5 0 017 16.5v-13z" />
                        <path d="M5.5 5A1.5 1.5 0 004 6.5v11A1.5 1.5 0 005.5 19h7a1.5 1.5 0 001.5-1.5v-1h-7a.5.5 0 01-.5-.5V5h-1z" />
                      </svg>
                      <span>
                        {activeTab === "markdown"
                          ? "Copy Markdown"
                          : activeTab === "html"
                          ? "Copy HTML"
                          : "Copy URL"}
                      </span>
                    </>
                  )}
                </button>

                {generatedLink && (
                  <a
                    href={generatedLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-[#71717A] hover:text-[#09090B] transition"
                  >
                    <span>Test link</span>
                    <span aria-hidden="true">↗</span>
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-[#E4E4E7] bg-white py-6 px-4 sm:px-8 text-xs text-[#71717A]">
        <div className="max-w-[1000px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <PlaygroundBrand size="small" iconOnly />
            <span>Playground for Laravel</span>
          </div>
          <div className="flex items-center gap-6">
            <a href="/" className="hover:text-[#09090B] transition">Playground</a>
            <a
              href="https://github.com/punitverma"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[#09090B] transition"
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
