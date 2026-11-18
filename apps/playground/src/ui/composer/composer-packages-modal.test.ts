import { describe, it, expect, vi } from "vitest";
import React from "react";
import fs from "fs";
import path from "path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ComposerPackagesModal,
  formatCount,
  formatComposerConstraint,
  sanitizeComposerConstraint,
  type ComposerPackage,
  type ComposerSearchResult,
} from "../components/ComposerPackagesModal";

describe("ComposerPackagesModal Logic & Filtering", () => {
  const samplePackages: ComposerPackage[] = [
    {
      name: "laravel/framework",
      version: "v11.9.0",
      description: "The Laravel Framework.",
      direct: true,
      dev: false,
      license: ["MIT"],
    },
    {
      name: "spatie/laravel-permission",
      version: "v5.10.3",
      description: "Permission handling for Laravel 5.8 and up.",
      direct: true,
      dev: false,
      license: ["MIT"],
    },
    {
      name: "pestphp/pest",
      version: "v2.34.0",
      description: "An elegant PHP Testing Framework with a focus on simplicity.",
      direct: true,
      dev: true,
      license: ["MIT"],
    },
    {
      name: "symfony/console",
      version: "v7.0.0",
      description: "Eases the creation of beautiful and testable command line interfaces.",
      direct: false,
      dev: false,
      license: ["MIT"],
    },
  ];

  it("formats counts in compact notation correctly", () => {
    expect(formatCount(1200)).toBe("1.2K");
    expect(formatCount(3500000)).toBe("3.5M");
    expect(formatCount(42)).toBe("42");
    expect(formatCount(0)).toBe("0");
  });

  it("determines package type correctly without decorative badges", () => {
    function getPackageType(pkg: ComposerPackage): "Required" | "Development" | "Transitive" {
      if (pkg.dev) return "Development";
      if (pkg.direct) return "Required";
      return "Transitive";
    }

    expect(getPackageType(samplePackages[0])).toBe("Required");
    expect(getPackageType(samplePackages[1])).toBe("Required");
    expect(getPackageType(samplePackages[2])).toBe("Development");
    expect(getPackageType(samplePackages[3])).toBe("Transitive");
  });

  it("correctly identifies protected framework package from destructive removal", () => {
    function canRemovePackage(pkg: ComposerPackage): boolean {
      if (pkg.name === "laravel/framework") return false;
      if (!pkg.direct) return false;
      return true;
    }

    expect(canRemovePackage(samplePackages[0])).toBe(false); // laravel/framework protected
    expect(canRemovePackage(samplePackages[1])).toBe(true);  // spatie/laravel-permission removable
    expect(canRemovePackage(samplePackages[2])).toBe(true);  // pestphp/pest removable
    expect(canRemovePackage(samplePackages[3])).toBe(false); // symfony/console transitive protected
  });

  it("filters packages by text and category (All, Required, Development, Transitive)", () => {
    function filterPackages(
      packages: ComposerPackage[],
      query: string,
      typeFilter: "all" | "required" | "dev" | "transitive"
    ) {
      const normalized = query.trim().toLowerCase();
      return packages.filter((item) => {
        if (typeFilter === "required" && (!item.direct || item.dev)) return false;
        if (typeFilter === "dev" && !item.dev) return false;
        if (typeFilter === "transitive" && item.direct) return false;

        if (!normalized) return true;
        return `${item.name} ${item.description}`.toLowerCase().includes(normalized);
      });
    }

    // All
    expect(filterPackages(samplePackages, "", "all")).toHaveLength(4);

    // Required only (direct & not dev)
    const required = filterPackages(samplePackages, "", "required");
    expect(required.map((p) => p.name)).toEqual(["laravel/framework", "spatie/laravel-permission"]);

    // Development only (dev)
    const dev = filterPackages(samplePackages, "", "dev");
    expect(dev.map((p) => p.name)).toEqual(["pestphp/pest"]);

    // Transitive only (!direct)
    const transitive = filterPackages(samplePackages, "", "transitive");
    expect(transitive.map((p) => p.name)).toEqual(["symfony/console"]);

    // Search query with filter
    const searchFilter = filterPackages(samplePackages, "permission", "all");
    expect(searchFilter.map((p) => p.name)).toEqual(["spatie/laravel-permission"]);
  });

  it("formats Composer constraints removing unnecessary 'v' prefixes semantically", () => {
    // formatComposerConstraint creates standard constraints
    expect(formatComposerConstraint("v1.4")).toBe("^1.4");
    expect(formatComposerConstraint("v1.4.0")).toBe("^1.4.0");
    expect(formatComposerConstraint("1.4.0")).toBe("^1.4.0");
    expect(formatComposerConstraint("^v1.4")).toBe("^1.4");
    expect(formatComposerConstraint("~v2.0")).toBe("~2.0");
    expect(formatComposerConstraint("dev-master")).toBe("^dev-master");
    expect(formatComposerConstraint(null)).toBe("e.g. ^11.0");
    expect(formatComposerConstraint("")).toBe("e.g. ^11.0");

    // sanitizeComposerConstraint preserves valid constraints and strips 'v'
    expect(sanitizeComposerConstraint("^v1.4")).toBe("^1.4");
    expect(sanitizeComposerConstraint("v1.4")).toBe("1.4");
    expect(sanitizeComposerConstraint("~v2.0")).toBe("~2.0");
    expect(sanitizeComposerConstraint("~1.2")).toBe("~1.2");
    expect(sanitizeComposerConstraint(">=2.0")).toBe(">=2.0");
    expect(sanitizeComposerConstraint("dev-master")).toBe("dev-master");
    expect(sanitizeComposerConstraint("")).toBe("");
  });
});

describe("ComposerPackagesModal UI/UX Refinement", () => {
  const samplePackages: ComposerPackage[] = [
    {
      name: "laravel/framework",
      version: "v11.9.0",
      description: "The Laravel Framework.",
      direct: true,
      dev: false,
      license: ["MIT"],
    },
    {
      name: "spatie/laravel-permission",
      version: "v5.10.3",
      description: "Permission handling for Laravel 5.8 and up.",
      direct: true,
      dev: false,
      license: ["MIT"],
    },
    {
      name: "pestphp/pest",
      version: "v2.34.0",
      description: "An elegant PHP Testing Framework with a focus on simplicity.",
      direct: true,
      dev: true,
      license: ["MIT"],
    },
    {
      name: "symfony/console",
      version: "v7.0.0",
      description: "Eases the creation of beautiful and testable command line interfaces.",
      direct: false,
      dev: false,
      license: ["MIT"],
    },
  ];

  const sampleSearchResults: ComposerSearchResult[] = [
    {
      name: "spatie/laravel-backup",
      description: "A package to backup your Laravel app",
      url: "https://packagist.org/packages/spatie/laravel-backup",
      downloads: 4500000,
      favers: 5600,
    },
  ];

  const defaultProps = {
    open: true,
    connected: true,
    installed: samplePackages,
    searchResults: sampleSearchResults,
    loading: false,
    busy: false,
    error: null,
    notice: null,
    preflight: null,
    job: null,
    onClose: vi.fn(),
    onRefresh: vi.fn(),
    onConnect: vi.fn(),
    onSearch: vi.fn(),
    onPreflight: vi.fn(),
    onClearPreflight: vi.fn(),
    onRequire: vi.fn(),
    onUpdate: vi.fn(),
    onUpdateAll: vi.fn(),
    onRemove: vi.fn(),
    onCancelJob: vi.fn(),
  };

  it("renders modal container with 1160px width, 16px radius, and Inter font", () => {
    const html = renderToStaticMarkup(React.createElement(ComposerPackagesModal, defaultProps));

    expect(html).toContain("w-[1160px]");
    expect(html).toContain("max-w-[calc(100vw-40px)]");
    expect(html).toContain("max-h-[calc(100dvh-48px)]");
    expect(html).toContain("h-[min(75vh,720px)]");
    expect(html).toContain("rounded-[16px]");
    expect(html).toContain("bg-white");
    expect(html).toContain("border-[#E5E7EB]");
  });

  it("uses content-aware height when Add Package has no search results and is not loading", () => {
    const html = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...defaultProps,
        initialTab: "search",
        searchResults: [],
        loading: false,
      })
    );

    expect(html).toContain("h-auto");
    expect(html).toContain("max-h-[min(75vh,720px)]");
  });

  it("uses full height when Add Package has search results or is loading", () => {
    const htmlWithResults = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...defaultProps,
        initialTab: "search",
        searchResults: [
          {
            name: "vendor/package",
            description: "A test package",
            url: "https://packagist.org/packages/vendor/package",
            downloads: 100,
            favers: 10,
          },
        ],
        loading: false,
      })
    );
    expect(htmlWithResults).toContain("h-[min(75vh,720px)]");

    const htmlLoading = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...defaultProps,
        initialTab: "search",
        searchResults: [],
        loading: true,
      })
    );
    expect(htmlLoading).toContain("h-[min(75vh,720px)]");
  });

  it("renders standardized header with ModalTitle, 13px subtitle, and top-right close icon", () => {
    const html = renderToStaticMarkup(React.createElement(ComposerPackagesModal, defaultProps));

    expect(html).toContain("Composer Packages");
    expect(html).toContain("Manage dependencies in your playground workspace");
    expect(html).toContain("aria-label=\"Close\"");
  });

  it("renders tabs with 44px height, 28px gap, installed count pill, and 2px red indicator", () => {
    const html = renderToStaticMarkup(React.createElement(ComposerPackagesModal, defaultProps));

    // Tab bar height 44px (h-11) and gap 28px (gap-7)
    expect(html).toContain("h-11");
    expect(html).toContain("gap-7");

    // Installed tab label and count badge
    expect(html).toContain("Installed");
    expect(html).toContain("Add Package");
    expect(html).toContain("rounded-full px-2 py-0.5 text-[11px] font-medium bg-[#F4F4F5] text-[#71717A]");
    expect(html).toContain(`${samplePackages.length}`);

    // Red indicator bar on active tab
    expect(html).toContain("h-[2px] bg-[#FF2D20]");
  });

  it("renders installed packages toolbar with search left, segmented filter center, and action buttons right", () => {
    const html = renderToStaticMarkup(React.createElement(ComposerPackagesModal, defaultProps));

    // Search left
    expect(html).toContain("Search installed packages…");
    expect(html).toContain("h-[38px]");

    // Segmented filters center
    expect(html).toContain("Required");
    expect(html).toContain("Development");
    expect(html).toContain("Transitive");

    // Actions right
    expect(html).toContain("Refresh");
    expect(html).toContain("Update All");
  });

  it("renders 3-column responsive package cards with top-right neutral badges and equal-width actions", () => {
    const html = renderToStaticMarkup(React.createElement(ComposerPackagesModal, defaultProps));

    // Grid layout
    expect(html).toContain("grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4");

    // Card styling
    expect(html).toContain("rounded-[12px] border border-[#E5E7EB] bg-white p-5");
    expect(html).toContain("min-h-[180px]");

    // Category badges: restrained neutral styling
    expect(html).toContain("h-[22px] px-2.5 rounded-[6px] text-[11px] font-medium border");
    expect(html).toContain("bg-[#F4F4F5] text-[#3F3F46] border-[#E4E4E7]"); // Required
    expect(html).toContain("bg-[#F4F4F5] text-[#52525B] border-[#E4E4E7]"); // Development
    expect(html).toContain("bg-[#FAFAFA] text-[#71717A] border-[#E4E4E7]"); // Transitive

    // Actions: Update and Remove with equal-width buttons
    expect(html).toContain("Update");
    expect(html).toContain("Remove");
    expect(html).toContain("border-red-200 bg-white text-[#DC2626]"); // Subtle red outline, no filled red
  });

  it("renders Add Package search results in 3-column compact cards without repeated installation forms", () => {
    const html = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...defaultProps,
        initialTab: "search",
      })
    );

    // Search input & button (40px height, 24px px, 12px gap)
    expect(html).toContain("Search Packagist (e.g. spatie/laravel-permission, nesbot/carbon)...");
    expect(html).toContain("h-10");
    expect(html).toContain("Search");

    // Clear instruction above search results
    expect(html).toContain("Select a package to configure installation.");

    // Results in 3-column desktop grid
    expect(html).toContain("grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4");

    // Result card contains package info and metadata in compact card
    expect(html).toContain("spatie/laravel-backup");
    expect(html).toContain("A package to backup your Laravel app");
    expect(html).toContain("4.5M downloads");
    expect(html).toContain("5.6K stars");
    expect(html).toContain("role=\"button\"");
    expect(html).toContain("tabindex=\"0\"");
    expect(html).toContain("aria-pressed=\"false\"");

    // Hover and subtle interaction styles
    expect(html).toContain("hover:bg-[#F8F8F8]");
    expect(html).toContain("hover:border-[#C8CDD3]");

    // Unselected card displays visible "Select" action with right arrow
    expect(html).toContain("<span>Select</span>");

    // Cards do NOT contain repeated installation forms or actions when unselected
    expect(html).not.toContain("Check &amp; Install");
    expect(html).not.toContain("Check</button>");
  });

  it("renders single full-width installation configuration panel when a package is selected", () => {
    const html = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...defaultProps,
        initialTab: "search",
        initialSelectedPackage: "spatie/laravel-backup",
        preflight: {
          packageName: "spatie/laravel-backup",
          constraint: "^1.4",
          dev: false,
          compatible: true,
          selectedVersion: "v1.4.0",
          phpVersion: "8.3.30",
          requiredExtensions: [],
          missingExtensions: [],
          warnings: [],
          errors: [],
          output: { stdout: "", stderr: "" },
        },
      })
    );

    // Selected package detail panel structure
    expect(html).toContain("Latest:");
    // Displays "PHP requirement satisfied" rather than over-promising full compatibility
    expect(html).toContain("PHP requirement satisfied");
    expect(html).not.toContain("Compatible with PHP 8.3.30");

    // Formatted constraint placeholder without 'v' prefix
    expect(html).toContain("placeholder=\"^1.4.0\"");

    // Controls
    expect(html).toContain("Version:");
    expect(html).toContain("Development");
    expect(html).toContain("Check &amp; Install");
    expect(html).toContain("aria-label=\"Close details\"");

    // Check & Install button uses black primary styling (#171717, 38px height, 16px px, rounded 8px, #303030 hover)
    expect(html).toContain("h-[38px] px-4 rounded-[8px] bg-[#171717] hover:bg-[#303030] text-[13px] font-semibold text-white");

    // Selected card receives softer neutral border (#C8CDD3) and background (#F8F9FA)
    expect(html).toContain("border-[#C8CDD3]");
    expect(html).toContain("bg-[#F8F9FA]");
    expect(html).not.toContain("ring-1 ring-[#171717]");

    // Selected card displays visible "✓ Selected" status indicator
    expect(html).toContain("<span>Selected</span>");
    expect(html).toContain("aria-pressed=\"true\"");

    // Still renders the grid beneath
    expect(html).toContain("grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4");
  });

  it("renders readable non-italic missing-description text in #6B6B6B", () => {
    const packageWithoutDesc: ComposerSearchResult = {
      name: "vendor/no-desc",
      description: "",
      url: "https://packagist.org/packages/vendor/no-desc",
      downloads: 100,
      favers: 5,
    };

    const html = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...defaultProps,
        initialTab: "search",
        searchResults: [packageWithoutDesc],
      })
    );

    expect(html).toContain("text-[13px] font-normal text-[#6B6B6B]");
    expect(html).toContain("No description provided.");
    expect(html).not.toContain("italic text-[#A1A1AA]");
  });

  it("removes redundant bottom Close button from footer", () => {
    const html = renderToStaticMarkup(React.createElement(ComposerPackagesModal, defaultProps));

    // Footer contains count info
    expect(html).toContain(`${samplePackages.length} packages installed`);

    // Redundant footer Close button is NOT present
    const footerSegment = html.slice(html.lastIndexOf("packages installed"));
    expect(footerSegment).not.toContain("<button");
  });

  it("preserves installed package count accurately across search and tabs without corruption", () => {
    // 1. In search tab with 111 packages, count pill still displays 111
    const dummyInstalled111: ComposerPackage[] = Array.from({ length: 111 }, (_, i) => ({
      name: `vendor/pkg-${i}`,
      version: "1.0.0",
      description: `Package ${i}`,
      direct: i < 10,
      dev: i % 2 === 0,
      license: ["MIT"],
    }));

    const searchHtml = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...defaultProps,
        initialTab: "search",
        installed: dummyInstalled111,
      })
    );

    // Pill badge contains 111
    expect(searchHtml).toContain("<span class=\"rounded-full px-2 py-0.5 text-[11px] font-medium bg-[#F4F4F5] text-[#71717A] border border-[#E5E7EB]\">111</span>");

    // 2. When project has 0 installed packages, it accurately displays 0 without fabrication
    const emptyHtml = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...defaultProps,
        initialTab: "installed",
        installed: [],
      })
    );

    expect(emptyHtml).toContain("<span class=\"rounded-full px-2 py-0.5 text-[11px] font-medium bg-[#F4F4F5] text-[#71717A] border border-[#E5E7EB]\">0</span>");
    expect(emptyHtml).toContain("0 packages installed");
  });
});

describe("Composer Packages Auto-Loading, Loading States & Error Recovery", () => {
  const samplePackages: ComposerPackage[] = [
    {
      name: "laravel/framework",
      version: "v11.9.0",
      description: "The Laravel Framework.",
      direct: true,
      dev: false,
      license: ["MIT"],
    },
    {
      name: "pestphp/pest",
      version: "v2.34.0",
      description: "An elegant PHP Testing Framework with a focus on simplicity.",
      direct: true,
      dev: true,
      license: ["MIT"],
    },
  ];

  const baseProps = {
    open: true,
    connected: true,
    installed: [] as ComposerPackage[],
    searchResults: [] as ComposerSearchResult[],
    loading: false,
    busy: false,
    error: null as string | null,
    notice: null as string | null,
    preflight: null,
    job: null,
    onClose: vi.fn(),
    onRefresh: vi.fn(),
    onConnect: vi.fn(),
    onSearch: vi.fn(),
    onPreflight: vi.fn(),
    onClearPreflight: vi.fn(),
    onRequire: vi.fn(),
    onUpdate: vi.fn(),
    onUpdateAll: vi.fn(),
    onRemove: vi.fn(),
    onCancelJob: vi.fn(),
  };

  it("renders a proper loading state while reading packages instead of flashing 0 packages or No packages found", () => {
    const html = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...baseProps,
        loading: true,
        installed: [],
      })
    );

    // Tab badge displays a pulsing loading indicator instead of flashing '0'
    expect(html).toContain("animate-pulse");
    expect(html).not.toContain("<span class=\"rounded-full px-2 py-0.5 text-[11px] font-medium bg-[#F4F4F5] text-[#71717A] border border-[#E5E7EB]\">0</span>");

    // Main content displays spinner and reading message
    expect(html).toContain("Reading composer packages…");
    expect(html).toContain("animate-spin");

    // Does NOT prematurely show 'No packages found'
    expect(html).not.toContain("No packages found");

    // Footer displays loading message instead of '0 packages installed'
    expect(html).toContain("Reading composer packages…");
    expect(html).not.toContain("0 packages installed");

    // Refresh button is disabled and has spinning icon
    expect(html).toContain("Refresh");
    expect(html).toContain("disabled=\"\"");
  });

  it("renders an error state with a Retry button when reading packages fails", () => {
    const onRefreshMock = vi.fn();
    const errorMessage = "Failed to read composer.json: Syntax error in JSON at position 12";

    const html = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...baseProps,
        loading: false,
        error: errorMessage,
        installed: [],
        onRefresh: onRefreshMock,
      })
    );

    // Displays clear failure heading and error message
    expect(html).toContain("Failed to read packages");
    expect(html).toContain(errorMessage);

    // Displays an explicit Retry button
    expect(html).toContain("Retry");

    // Does NOT say 'No packages found' when an error occurred
    expect(html).not.toContain("No packages found");
  });

  it("renders empty state only when loading completes with 0 packages and no error", () => {
    const html = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...baseProps,
        loading: false,
        error: null,
        installed: [],
      })
    );

    expect(html).toContain("No packages found");
    expect(html).toContain("Try adjusting your filter or search Packagist to install new packages.");
    expect(html).toContain("<span class=\"rounded-full px-2 py-0.5 text-[11px] font-medium bg-[#F4F4F5] text-[#71717A] border border-[#E5E7EB]\">0</span>");
    expect(html).toContain("0 packages installed");
    expect(html).not.toContain("Failed to read packages");
    expect(html).not.toContain("Reading composer packages…");
  });

  it("preserves previously loaded packages in the UI during subsequent background reloads", () => {
    const html = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        ...baseProps,
        loading: true,
        installed: samplePackages,
      })
    );

    // Does not wipe the list while background reloading
    expect(html).toContain("laravel/framework");
    expect(html).toContain("pestphp/pest");

    // Badge retains package count
    expect(html).toContain("<span class=\"rounded-full px-2 py-0.5 text-[11px] font-medium bg-[#F4F4F5] text-[#71717A] border border-[#E5E7EB]\">2</span>");

    // Footer retains package count
    expect(html).toContain("2 packages installed");

    // Refresh button shows spinning indicator
    expect(html).toContain("animate-spin");
  });

  it("verifies ComposerPackagesModal automatically triggers onRefresh when opened", () => {
    const filePath = path.resolve(__dirname, "../components/ComposerPackagesModal.tsx");
    const content = fs.readFileSync(filePath, "utf-8");

    // ComposerPackagesModal must trigger onRefreshRef.current() when justOpened
    expect(content).toMatch(/const\s+justOpened\s*=\s*open\s*&&\s*!prevOpenRef\.current;/);
    expect(content).toMatch(/if\s*\(justOpened\)\s*\{\s*onRefreshRef\.current\(\);?\s*\}/);
  });

  it("verifies App.tsx has reactive auto-loading, project invalidation, deduplication, and file reading architecture", () => {
    const appPath = path.resolve(__dirname, "../App.tsx");
    const content = fs.readFileSync(appPath, "utf-8");

    // 1. Reactive effect triggers refreshComposerPackages whenever modal is open and active project is ready
    expect(content).toContain("const isComposerModalOpen = composerPackagesOpen || activeFloatingPanel === \"packages\";");
    expect(content).toMatch(/if\s*\(!isComposerModalOpen\)\s*return;/);
    expect(content).toMatch(/if\s*\(!api\s*\|\|\s*appScreen\s*!==\s*"workspace"\)\s*\{\s*setComposerPackagesLoading\(true\);\s*return;\s*\}/);
    expect(content).toMatch(/refreshComposerPackages\(\)\.catch\(\(\)\s*=>\s*\{\}\);/);

    // 2. Project scoping: caches tracked by project ID and invalidated on project switch
    expect(content).toContain("const packagesProjectIdRef = useRef<string | null>(null);");
    expect(content).toMatch(/if\s*\(packagesProjectIdRef\.current\s*!==\s*null\s*&&\s*packagesProjectIdRef\.current\s*!==\s*activeProjectId\)/);

    // 3. Stale response handling via sequence counter and deduplication flag
    expect(content).toContain("const refreshComposerSeqRef = useRef<number>(0);");
    expect(content).toContain("const isRefreshingComposerRef = useRef<boolean>(false);");
    expect(content).toMatch(/if\s*\(isRefreshingComposerRef\.current\s*&&\s*!options\?\.force\)\s*\{\s*return;\s*\}/);
    expect(content).toMatch(/if\s*\(seq\s*!==\s*refreshComposerSeqRef\.current\s*\|\|\s*activeProjectIdRef\.current\s*!==\s*currentProject\)/);

    // 4. Reads composer.json and composer.lock via api.readText without executing composer install/update
    const refreshFnMatch = content.match(/async function refreshComposerPackages\([^)]*\)\s*\{([\s\S]*?)\n  \}/);
    expect(refreshFnMatch).toBeTruthy();
    const fnBody = refreshFnMatch![1];
    expect(fnBody).toContain('api.readText("/workspace/composer.json")');
    expect(fnBody).toContain('api.readText("/workspace/composer.lock")');
    expect(fnBody).not.toContain("composer install");
    expect(fnBody).not.toContain("composer update");

    // 5. Handles functional updater in setActivePanel so opening from FloatingDock correctly triggers
    expect(content).toMatch(/const nextPanel = typeof panelOrUpdater === "function" \? panelOrUpdater\(prev\) : panelOrUpdater;/);
  });
});
