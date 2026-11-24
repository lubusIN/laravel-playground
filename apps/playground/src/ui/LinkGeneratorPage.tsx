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

  // Track explicit user overrides vs repository defaults
  const [userOverrodePath, setUserOverrodePath] = useState(false);
  const [userOverrodeView, setUserOverrodeView] = useState(false);

  const [copied, setCopied] = useState(false);
  const [copyFeedbackTimeout, setCopyFeedbackTimeout] = useState<any>(null);

  // Compute Base URL dynamically (supports VITE_PUBLIC_URL for production deployment)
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

  // When verification succeeds and discovers playground.json, apply defaults unless user explicitly overridden
  useEffect(() => {
    if (verificationResult?.configDetection?.found && verificationResult.configDetection.config) {
      const cfg = verificationResult.configDetection.config;
      if (cfg.preview?.path && !userOverrodePath) {
        setPreviewPathInput(cfg.preview.path);
      }
      if (cfg.preview?.view && !userOverrodeView) {
        setViewModeInput(cfg.preview.view);
      }
    }
  }, [verificationResult, userOverrodePath, userOverrodeView]);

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
      <header className="border-b border-[#E4E4E7] bg-white px-4 py-3 sm:px-6">
        <div className="max-w-[1040px] mx-auto flex items-center justify-between">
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
      <main className="flex-1 w-full max-w-[1040px] mx-auto px-4 py-8 sm:px-6 sm:py-10">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-[#09090B]">
            Create a Playground link
          </h1>
          <p className="mt-1 text-sm text-[#71717A]">
            Let anyone try your Laravel project in their browser.
          </p>
        </div>

        {/* Two-Column Layout (approx 45:55 desktop ratio) */}
        <div className="flex flex-col lg:flex-row gap-10 lg:gap-12 items-start">
          {/* Left Column: Settings (~45%) */}
          <div className="w-full lg:w-[45%] shrink-0 space-y-7">
            {/* Group 1: Repository */}
            <div className="space-y-4">
              <h2 className="text-sm font-semibold text-[#09090B] pb-1 border-b border-[#F4F4F5]">
                Repository
              </h2>

              {/* GitHub repository input */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="repo-input" className="text-xs font-medium text-[#09090B]">
                    GitHub repository
                  </label>
                  {/* Subtle inline repository verification status */}
                  <div className="flex items-center gap-1 text-[11px]">
                    {isVerifying ? (
                      <span className="text-[#71717A] flex items-center gap-1">
                        <svg className="h-3 w-3 animate-spin text-[#71717A]" viewBox="0 0 24 24" fill="none">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                        </svg>
                        <span>Checking...</span>
                      </span>
                    ) : verificationResult?.status === "success" ? (
                      <span className="text-[#16A34A] flex items-center gap-1 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />
                        <span>Verified</span>
                      </span>
                    ) : verificationResult?.status === "rate_limited" ? (
                      <span className="text-[#D97706] flex items-center gap-1.5" title={verificationResult.message}>
                        <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
                        <span>Rate-limited</span>
                        <button
                          type="button"
                          onClick={handleVerify}
                          className="underline text-[11px] text-[#71717A] hover:text-[#09090B]"
                        >
                          Retry
                        </button>
                      </span>
                    ) : verificationResult?.status === "not_found" ? (
                      <span className="text-[#DC2626] flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626]" />
                        <span>Not found</span>
                        <button
                          type="button"
                          onClick={handleVerify}
                          className="underline text-[11px] text-[#71717A] hover:text-[#09090B]"
                        >
                          Retry
                        </button>
                      </span>
                    ) : verificationResult?.status === "error" ? (
                      <span className="text-[#DC2626] flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626]" />
                        <span>Check failed</span>
                        <button
                          type="button"
                          onClick={handleVerify}
                          className="underline text-[11px] text-[#71717A] hover:text-[#09090B]"
                        >
                          Retry
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={handleVerify}
                        disabled={!parsedRepo.valid || isVerifying}
                        className="text-[11px] text-[#0052FF] hover:underline disabled:opacity-40"
                      >
                        Verify
                      </button>
                    )}
                  </div>
                </div>

                <div className="relative">
                  {/* GitHub Icon inside input */}
                  <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
                    <svg className="h-4 w-4 text-[#71717A]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path
                        fillRule="evenodd"
                        clipRule="evenodd"
                        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                      />
                    </svg>
                  </span>
                  <input
                    id="repo-input"
                    type="text"
                    value={repoInput}
                    onChange={(e) => {
                      setRepoInput(e.target.value);
                      setVerificationResult(null);
                    }}
                    placeholder="owner/repository or URL"
                    className="w-full rounded-md border border-[#E4E4E7] bg-white pl-9 pr-3 py-1.5 text-xs text-[#09090B] placeholder-[#A1A1AA] focus:border-[#0052FF] focus:outline-none focus:ring-1 focus:ring-[#0052FF]"
                  />
                </div>
                {!parsedRepo.valid && parsedRepo.error && (
                  <p className="mt-1 text-[11px] text-[#DC2626]">{parsedRepo.error}</p>
                )}
                {defaultBranch && (
                  <p className="mt-1 text-[11px] text-[#71717A]">
                    Default branch: <span className="font-medium text-[#09090B]">{defaultBranch}</span>
                  </p>
                )}
              </div>

              {/* Branch, tag or commit selection */}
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
                  placeholder={defaultBranch ? `default: ${defaultBranch}` : "e.g. main, 11.x, v1.0.0"}
                  className="w-full rounded-md border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs text-[#09090B] placeholder-[#A1A1AA] focus:border-[#0052FF] focus:outline-none focus:ring-1 focus:ring-[#0052FF]"
                />
              </div>
            </div>

            {/* Group 2: Launch settings */}
            <div className="space-y-4">
              <h2 className="text-sm font-semibold text-[#09090B] pb-1 border-b border-[#F4F4F5]">
                Launch settings
              </h2>

              {/* Starting route */}
              <div>
                <label htmlFor="route-input" className="block text-xs font-medium text-[#09090B] mb-1.5">
                  Starting route
                </label>
                <input
                  id="route-input"
                  type="text"
                  value={previewPathInput}
                  onChange={(e) => {
                    setUserOverrodePath(true);
                    setPreviewPathInput(e.target.value);
                  }}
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
                      onClick={() => {
                        setUserOverrodeView(true);
                        setViewModeInput(mode);
                      }}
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
              <div className="pt-1">
                {verificationResult?.configDetection?.found && verificationResult.configDetection.config ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 font-medium text-[#09090B]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />
                        <span>playground.json detected</span>
                        <span className="text-[#71717A] font-normal">
                          (PHP {verificationResult.configDetection.config.runtime?.php || "8.4"}, SQLite)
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
                      <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs space-y-1.5">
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
                ) : verificationResult?.status === "success" && !verificationResult.configDetection?.found ? (
                  <p className="text-xs text-[#71717A]">
                    Standard Laravel project (auto-detected)
                  </p>
                ) : null}
              </div>
            </div>
          </div>

          {/* Right Column: Badge & Output (~55%) */}
          <div className="w-full lg:w-[55%] space-y-4 lg:sticky lg:top-8">
            {/* Subtle bordered container wrapping complete badge and output section */}
            <div className="rounded-xl border border-[#E4E4E7] p-5 sm:p-6 bg-white space-y-5">
              {/* Heading & SVG download action */}
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#09090B]">Your badge</h2>
                <button
                  type="button"
                  onClick={handleDownloadSvg}
                  className="inline-flex items-center gap-1.5 text-xs text-[#71717A] hover:text-[#09090B] transition"
                  title="Download SVG badge file"
                >
                  <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
                    <path d="M10.75 2.75a.75.75 0 00-1.5 0v8.614L6.295 8.235a.75.75 0 10-1.09 1.03l4.25 4.5a.75.75 0 001.09 0l4.25-4.5a.75.75 0 00-1.09-1.03l-2.955 3.129V2.75z" />
                    <path d="M3.5 12.75a.75.75 0 00-1.5 0v2.5A2.75 2.75 0 004.75 18h10.5A2.75 2.75 0 0018 15.25v-2.5a.75.75 0 00-1.5 0v2.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-2.5z" />
                  </svg>
                  <span>Download SVG</span>
                </button>
              </div>

              {/* Badge Preview on neutral background */}
              <div className="rounded-lg border border-[#E4E4E7]/70 bg-[#F4F4F5]/60 py-6 px-4 flex items-center justify-center">
                <img
                  src={getBadgeAssetPath(badgeStyle)}
                  alt="Playground badge preview"
                  className="h-8 w-auto select-none"
                />
              </div>

              {/* Compact Blue, Dark and Light selection controls */}
              <div className="flex items-center gap-2">
                <span className="text-xs text-[#71717A]">Style</span>
                <div className="inline-flex p-0.5 bg-[#F4F4F5] rounded-md border border-[#E4E4E7]/60">
                  {[
                    { id: "brand", label: "Blue" },
                    { id: "dark", label: "Dark" },
                    { id: "light", label: "Light" },
                  ].map((style) => (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => setBadgeStyle(style.id as BadgeStyle)}
                      className={`px-3 py-1 text-xs font-medium rounded transition ${
                        badgeStyle === style.id
                          ? "bg-white text-[#09090B] shadow-2xs font-semibold"
                          : "text-[#71717A] hover:text-[#09090B]"
                      }`}
                    >
                      {style.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Output Tabs */}
              <div className="space-y-3 pt-1">
                <div className="flex items-center gap-1 border-b border-[#E4E4E7]">
                  {[
                    { id: "markdown", label: "Markdown" },
                    { id: "html", label: "HTML" },
                    { id: "url", label: "URL" },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id as "markdown" | "html" | "url")}
                      className={`px-3 py-1.5 text-xs font-medium border-b-2 -mb-px transition ${
                        activeTab === tab.id
                          ? "border-[#0052FF] text-[#09090B] font-semibold"
                          : "border-transparent text-[#71717A] hover:text-[#09090B]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Output code block with natural word wrapping (no mid-word breaking) */}
                <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3 overflow-x-auto">
                  <pre className="font-mono text-xs text-[#09090B] whitespace-pre-wrap break-words leading-relaxed select-all">
                    {activeContent || "# Provide a valid repository"}
                  </pre>
                </div>

                {/* Full-width primary copy button */}
                <button
                  type="button"
                  onClick={() => handleCopy(activeContent)}
                  disabled={!activeContent}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#0052FF] px-4 py-2 text-xs font-medium text-white hover:bg-[#0047E0] disabled:opacity-50 transition"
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

                {/* Open in Playground below copy button */}
                {generatedLink && (
                  <div className="text-center pt-1">
                    <a
                      href={generatedLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-[#71717A] hover:text-[#09090B] transition"
                    >
                      <span>Open in Playground</span>
                      <span aria-hidden="true">↗</span>
                    </a>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-[#E4E4E7] bg-white py-6 px-4 sm:px-6 text-xs text-[#71717A]">
        <div className="max-w-[1040px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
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
