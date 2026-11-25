import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  GitHubLauncherView,
  formatReadableProjectName,
  formatElapsedTimer,
  getDedicatedStageLabel,
  getDedicatedStepSubtext,
  type GitHubLauncherStage,
  type GitHubLauncherViewProps,
} from "./GitHubLauncherView";
import { BrandingProvider } from "../branding/BrandingContext";
import { DEFAULT_PLAYGROUND_BRANDING, type ResolvedBranding } from "../../setup/brandingService";

describe("GitHubLauncherView Refinements", () => {
  const default6Stages: GitHubLauncherStage[] = [
    { id: "download", label: "Download project", status: "completed", detail: "5.4 MB" },
    { id: "import_files", label: "Import files", status: "completed" },
    { id: "dependencies", label: "Install dependencies", status: "running" },
    { id: "configure", label: "Configure application", status: "pending" },
    { id: "assets", label: "Build assets", status: "pending" },
    { id: "preview", label: "Start preview", status: "pending" },
  ];

  describe("formatReadableProjectName", () => {
    it("formats raw repo or slug into clean readable project name", () => {
      expect(formatReadableProjectName(undefined, "gymie")).toBe("Gymie");
      expect(formatReadableProjectName("Gymie", "gymie")).toBe("Gymie");
      expect(formatReadableProjectName(undefined, "laravel-starter")).toBe("Laravel Starter");
      expect(formatReadableProjectName(undefined, "my_custom_project")).toBe("My Custom Project");
      expect(formatReadableProjectName(undefined, "lubusIN/gymie")).toBe("Gymie");
    });
  });

  describe("formatElapsedTimer", () => {
    it("formats timer strictly as 'Elapsed MM:SS'", () => {
      expect(formatElapsedTimer(0)).toBe("Elapsed 00:00");
      expect(formatElapsedTimer(11)).toBe("Elapsed 00:11");
      expect(formatElapsedTimer(65)).toBe("Elapsed 01:05");
      expect(formatElapsedTimer(600)).toBe("Elapsed 10:00");
    });
  });

  describe("First-Time Setup Layout (Unified Progress Checklist)", () => {
    it("renders left-aligned header and removes large gray information box", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        projectName: "gymie",
        refName: "3.x",
        commitSha: "95066e80eba6cb022013e9c23720d71b7e6c353e",
        targetPath: "/login",
        isReturningVisit: false,
        stages: default6Stages,
        currentStepMessage: "Installing Composer packages...",
        progressPct: null,
        logs: ["Composer: Installing dependencies..."],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      // Compact card (580-620px wide) with text-left
      expect(html).toContain("max-w-[580px]");
      expect(html).toContain("text-left");

      // Left-aligned header items
      expect(html).toContain("Getting Gymie ready");
      expect(html).toContain("lubusIN/gymie");
      expect(html).toContain("3.x");

      // Short explanation text (without the large gray box)
      expect(html).toContain("The first setup may take a few minutes. Your project will be saved in this browser.");
      expect(html).not.toContain("rounded-lg bg-zinc-50 border border-zinc-100 px-4 py-2.5 text-center");
    });

    it("unifies progress into a single checklist without separate duplicate progress headers", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        projectName: "gymie",
        isReturningVisit: false,
        stages: default6Stages,
        currentStepMessage: "Installing Composer packages...",
        progressPct: null,
        logs: [],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      // Single checklist containing all 6 stages
      expect(html).toContain("Download project");
      expect(html).toContain("Import files");
      expect(html).toContain("Install dependencies");
      expect(html).toContain("Configure application");
      expect(html).toContain("Build assets");
      expect(html).toContain("Start preview");

      // Active running stage contains highlighted background, stage name, operation underneath, timer, and indicator
      expect(html).toContain("rounded-lg bg-zinc-50 border border-zinc-200/80 p-3");
      expect(html).toContain("Installing Composer packages...");
      expect(html).toContain("Elapsed 00:00");
      expect(html).toContain("animate-spin");
      expect(html).toContain("animate-pulse");

      // No separate duplicate progress row above checklist
      expect(html).not.toContain("Preparing workspace...");
    });

    it("renders green checkmarks for completed stages and subtle neutral styling for pending stages", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: false,
        stages: default6Stages,
        logs: [],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      // Green checkmarks for completed steps
      expect(html).toContain("text-emerald-600");
      // Subtle neutral bullet for pending steps
      expect(html).toContain("bg-zinc-300");
      // Detail for completed step
      expect(html).toContain("5.4 MB");
    });

    it("fixes inconsistent statuses: completed steps do not show 'Analyzing...'", () => {
      const stagesWithStaleDetail: GitHubLauncherStage[] = [
        { id: "download", label: "Download project", status: "completed", detail: "5.4 MB" },
        { id: "import_files", label: "Import files", status: "completed", detail: "Analyzing..." },
        { id: "dependencies", label: "Install dependencies", status: "running" },
        { id: "configure", label: "Configure application", status: "pending" },
        { id: "assets", label: "Build assets", status: "pending" },
        { id: "preview", label: "Start preview", status: "pending" },
      ];

      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: false,
        stages: stagesWithStaleDetail,
        logs: [],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      // Stale "Analyzing..." detail must NOT be rendered on completed step
      expect(html).not.toContain("Analyzing...");
      // Legitimate detail like "5.4 MB" on completed download remains visible
      expect(html).toContain("5.4 MB");
    });

    it("never shows a fake progress percentage when progress is indeterminate", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: false,
        stages: default6Stages,
        currentStepMessage: "Running database migrations...",
        progressPct: null,
        logs: [],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      // No percentage strings like 45% or 0%
      expect(html).not.toMatch(/\b\d+%\b/);
      // Indeterminate pulse line is used inside the running stage
      expect(html).toContain("animate-pulse");
    });

    it("displays actual measurable percentage inside the active stage when progress is available", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: false,
        stages: default6Stages,
        currentStepMessage: "Downloading repository archive...",
        progressPct: 73,
        logs: [],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));
      expect(html).toContain("73%");
      expect(html).toContain('style="width:73%"');
    });

    it("handles setup errors with short understandable message and action buttons", () => {
      const props: GitHubLauncherViewProps = {
        owner: "unknown",
        repo: "non-existent",
        isReturningVisit: false,
        stages: [{ id: "download", label: "Download project", status: "failed" }],
        error: 'Repository "unknown/non-existent" was not found or is private.',
        logs: ["404 Not Found"],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      expect(html).toContain("Setup failed");
      expect(html).toContain('Repository &quot;unknown/non-existent&quot; was not found or is private.');
      expect(html).toContain("Retry Setup");
      expect(html).toContain("Open Playground");
    });

    it("keeps technical details collapsed by default at the bottom", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: false,
        stages: default6Stages,
        logs: ["composer install --no-interaction"],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      expect(html).toContain("Technical details");
      expect(html).toContain('aria-expanded="false"');
      // Collapsed: log contents not rendered initially
      expect(html).not.toContain("composer install --no-interaction");
    });
  });

  describe("Cached Project Restoration Layout (Untouched)", () => {
    it("renders separate compact layout without checklist or duplicate timers", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        projectName: "gymie",
        refName: "3.x",
        commitSha: "95066e80eba6cb022013e9c23720d71b7e6c353e",
        targetPath: "/login",
        isReturningVisit: true,
        stages: default6Stages,
        currentStepMessage: "Restoring your saved project...",
        progressPct: null,
        logs: ["Snapshot restored successfully."],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      // Heading: "Opening Gymie"
      expect(html).toContain("Opening Gymie");
      expect(html).not.toContain("Getting Gymie ready");

      // Centered branding with 40px spacing (mb-10) and responsive large/default variants
      expect(html).toContain("mb-10");
      expect(html).toContain("flex justify-center");
      expect(html).toContain("bg-[#0052FF]");
      expect(html).toContain("w-[44px] h-[44px]");
      expect(html).toContain("Playground");
      expect(html).toContain("for Laravel");

      // Repository and branch below heading
      expect(html).toContain("lubusIN/gymie");
      expect(html).toContain("3.x");

      // Compact card sizing: max-w-[460px] p-6 sm:p-7
      expect(html).toContain("max-w-[460px]");
      expect(html).toContain("p-6 sm:p-7");

      // One status message
      expect(html).toContain("Restoring your saved project...");

      // One elapsed timer
      expect(html).toContain("Elapsed 00:00");

      // One progress indicator
      expect(html).toContain("animate-pulse");

      // Collapsible technical details present
      expect(html).toContain("Technical details");

      // NO checklist!
      expect(html).not.toContain('<ol class="space-y-');
      expect(html).not.toContain("Download project");
      expect(html).not.toContain("Install dependencies");
      expect(html).not.toContain("Restore project");
      expect(html).not.toContain("Start preview");
    });

    it("displays measurable progress on cached restoration when progressPct is provided", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: true,
        stages: default6Stages,
        progressPct: 85,
        logs: [],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));
      expect(html).toContain('style="width:85%"');
    });

    it("handles cached restoration errors gracefully", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: true,
        stages: default6Stages,
        error: "Snapshot storage corrupted or expired.",
        logs: ["Error: IndexedDB transaction failed."],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));
      expect(html).toContain("Restoration issue");
      expect(html).toContain("Snapshot storage corrupted or expired.");
      expect(html).toContain("Retry");
      expect(html).toContain("Open Playground");
    });
  });

  describe("Dedicated Mode Approachable Product Demo UX", () => {
    const customProductBranding: ResolvedBranding = {
      ...DEFAULT_PLAYGROUND_BRANDING,
      source: "dedicated",
      appName: "Acme CRM",
      documentTitle: "Acme CRM",
      primaryColor: "#0f766e",
      primaryForeground: "#ffffff",
      website: "https://acme-crm.example",
      assets: {
        logo: "data:image/svg+xml;base64,PHN2Zy8+",
        favicon: "data:image/svg+xml;base64,PHN2Zy8+",
      },
      faviconHref: "data:image/svg+xml;base64,PHN2Zy8+",
      isCustomShellBranded: true,
      showPoweredBy: true,
      sourceFile: "_playground/config.json",
    };

    it("renders approachable first-time setup with centered branding, non-technical checklist, and 520px card", () => {
      const html = renderToStaticMarkup(
        React.createElement(BrandingProvider, {
          branding: customProductBranding,
          children: React.createElement(GitHubLauncherView, {
            owner: "acme",
            repo: "crm-demo",
            projectName: "crm-demo",
            refName: "demo-branch",
            commitSha: "abcdef1234567890",
            targetPath: "/dashboard",
            dedicatedMode: true,
            isReturningVisit: false,
            stages: [
              { id: "download", label: "Download project", status: "completed", detail: "5.4 MB" },
              { id: "import_files", label: "Import files", status: "completed", detail: "Analyzing..." },
              { id: "dependencies", label: "Install dependencies", status: "running" },
              { id: "configure", label: "Configure application", status: "pending" },
              { id: "assets", label: "Build assets", status: "skipped" },
              { id: "preview", label: "Start preview", status: "pending" },
            ],
            currentStepMessage: "Install Composer dependencies",
            logs: [
              "Installing Composer packages (laravel/framework)...",
              "Running php artisan migrate --seed",
            ],
            onRetry: vi.fn(),
            onBackToPlayground: vi.fn(),
          }),
        })
      );

      // Card width within 500-540px range
      expect(html).toContain("max-w-[520px]");

      // Centered logo WITHOUT duplicate product name span beside it
      expect(html).toContain("flex justify-center");
      expect(html).toContain('<img src="data:image/svg+xml;base64,PHN2Zy8+" alt="Acme CRM"');
      expect(html).not.toContain(">Acme CRM</span>");

      // Centered heading and approachable first-time copy without browser-storage sentence
      expect(html).toContain("text-center");
      expect(html).toContain("Getting your demo ready");
      expect(html).toContain("This may take a few minutes on your first visit.");
      expect(html).not.toContain("Your project will be saved in this browser.");
      expect(html).not.toContain("Getting Acme CRM ready");

      // Left-aligned checklist with non-technical labels using resolved app name
      expect(html).toContain("text-left");
      expect(html).toContain("Download application");
      expect(html).toContain("Prepare application files");
      expect(html).toContain("Set up application");
      expect(html).toContain("Prepare demo data");
      expect(html).toContain("Finalize setup");
      expect(html).toContain("Launch Acme CRM");

      // Friendly active subtext instead of raw Composer message
      expect(html).toContain("Installing core components…");
      expect(html).not.toContain("Install Composer dependencies");

      // Developer info & file sizes & log counts removed from primary UI (Technical details collapsed)
      expect(html).not.toContain("acme/crm-demo");
      expect(html).not.toContain("demo-branch");
      expect(html).not.toContain("abcdef1234567890");
      expect(html).not.toContain("5.4 MB");
      expect(html).not.toContain("Analyzing...");
      expect(html).not.toContain("2 logs");
      expect(html).not.toContain(">Skipped</span>");
      expect(html).toContain("Technical details");
      expect(html).toContain('aria-expanded="false"');

      // Subtle attribution outside card
      expect(html).toContain("Powered by Playground for Laravel");
    });

    it("renders approachable returning-visitor restoration card in dedicated mode", () => {
      const html = renderToStaticMarkup(
        React.createElement(BrandingProvider, {
          branding: customProductBranding,
          children: React.createElement(GitHubLauncherView, {
            owner: "acme",
            repo: "crm-demo",
            projectName: "crm-demo",
            refName: "demo-branch",
            commitSha: "abcdef1234567890",
            targetPath: "/dashboard",
            dedicatedMode: true,
            isReturningVisit: true,
            stages: [
              { id: "restore_project", label: "Restore project", status: "running", detail: "Snapshot" },
              { id: "preview", label: "Start preview", status: "pending" },
            ],
            currentStepMessage: "Restoring saved project...",
            logs: ["Snapshot restored"],
            onRetry: vi.fn(),
            onBackToPlayground: vi.fn(),
          }),
        })
      );

      expect(html).toContain("max-w-[520px]");
      expect(html).toContain("Getting your demo ready");
      expect(html).toContain("Getting things ready for you…");
      expect(html).toContain("Restoring your session…");
      expect(html).toContain('<img src="data:image/svg+xml;base64,PHN2Zy8+" alt="Acme CRM"');
      expect(html).not.toContain(">Acme CRM</span>");

      expect(html).not.toContain("Opening Acme CRM");
      expect(html).not.toContain("acme/crm-demo");
      expect(html).not.toContain("demo-branch");
      expect(html).not.toContain("Restoring saved project...");
      expect(html).not.toContain("Snapshot");
      expect(html).not.toContain("1 log");
      expect(html).toContain("Powered by Playground for Laravel");
    });

    it("maps dedicated stage labels and non-technical sub-status messages cleanly", () => {
      expect(getDedicatedStageLabel({ id: "download", label: "Download project", status: "pending" }, "Shop")).toBe(
        "Download application"
      );
      expect(getDedicatedStageLabel({ id: "import_files", label: "Import files", status: "pending" }, "Shop")).toBe(
        "Prepare application files"
      );
      expect(getDedicatedStageLabel({ id: "dependencies", label: "Install dependencies", status: "pending" }, "Shop")).toBe(
        "Set up application"
      );
      expect(getDedicatedStageLabel({ id: "configure", label: "Configure application", status: "pending" }, "Shop")).toBe(
        "Prepare demo data"
      );
      expect(getDedicatedStageLabel({ id: "assets", label: "Build assets", status: "pending" }, "Shop")).toBe(
        "Finalize setup"
      );
      expect(getDedicatedStageLabel({ id: "preview", label: "Start preview", status: "pending" }, "Shop")).toBe(
        "Launch Shop"
      );

      expect(getDedicatedStepSubtext("download", "Downloading repository archive... (12.4 MB)", "Shop", false)).toBe(
        "Downloading application files…"
      );
      expect(getDedicatedStepSubtext("dependencies", "Configure environment", "Shop", false)).toBe(
        "Configuring application settings…"
      );
      expect(getDedicatedStepSubtext("configure", "Run composer setup-demo", "Shop", false)).toBe(
        "Setting up sample demo data…"
      );
      expect(getDedicatedStepSubtext("assets", "Build frontend assets", "Shop", false)).toBe(
        "Building user interface…"
      );
      expect(getDedicatedStepSubtext("preview", "Prepare Laravel preview", "Shop", false)).toBe(
        "Starting Shop…"
      );
    });
  });
});
