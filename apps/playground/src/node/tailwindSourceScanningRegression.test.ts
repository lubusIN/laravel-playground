import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  ProjectSyncService,
  TAILWIND_OXIDE_JS_SCANNER,
  ensureTailwindOxideShim,
  extractFrontendReferences,
  resolveReferencePath,
} from "./projectSyncService";
import type { PlaygroundApi } from "../php/client";
import type { NodeRuntimeManager } from "./nodeRuntime";

describe("Tailwind v4 Source Scanning & Build Regression", () => {
  let mockApi: Partial<PlaygroundApi>;
  let mockRuntime: Partial<NodeRuntimeManager>;
  let mockVfs: Map<string, any>;
  let mockPhpFs: Map<string, any>;

  beforeEach(() => {
    mockVfs = new Map();
    mockPhpFs = new Map();

    mockPhpFs.set("/workspace/package.json", JSON.stringify({ name: "laravel-gymie" }));
    mockPhpFs.set("/workspace/vite.config.js", "export default {}");
    mockPhpFs.set(
      "/workspace/resources/css/filament/admin/theme.css",
      `@import "tailwindcss";\n@source '../../../../app/Filament/**/*';\n@source '../../../../app/Support/Filament/**/*';\n@source '../../../../resources/views/filament/**/*';`
    );

    mockApi = {
      readText: vi.fn(async (path: string) => {
        if (!mockPhpFs.has(path)) throw new Error(`File not found: ${path}`);
        return mockPhpFs.get(path);
      }),
      readBinary: vi.fn(async (path: string) => {
        if (!mockPhpFs.has(path)) return null;
        return new TextEncoder().encode(mockPhpFs.get(path));
      }),
      writeText: vi.fn(async (path: string, text: string) => {
        mockPhpFs.set(path, text);
      }),
      writeBinary: vi.fn(async (path: string, bytes: Uint8Array) => {
        mockPhpFs.set(path, new TextDecoder().decode(bytes));
      }),
      allFiles: vi.fn(async () =>
        Array.from(mockPhpFs.keys()).filter((k) => !k.startsWith("/workspace/vendor"))
      ),
      mkdir: vi.fn(async () => { }),
      deletePath: vi.fn(async (path: string) => {
        mockPhpFs.delete(path);
      }),
    };

    const fs = {
      mkdir: vi.fn(async () => { }),
      writeFile: vi.fn(async (path: string, content: any) => {
        mockVfs.set(path, content);
      }),
      readFile: vi.fn(async (path: string) => {
        if (!mockVfs.has(path)) throw new Error(`VFS not found: ${path}`);
        return mockVfs.get(path);
      }),
      exists: vi.fn(async (path: string) => {
        if (mockVfs.has(path)) return true;
        const prefix = path.endsWith("/") ? path : path + "/";
        return Array.from(mockVfs.keys()).some((k) => k.startsWith(prefix));
      }),
      readdir: vi.fn(async (path: string) => {
        const prefix = path.endsWith("/") ? path : path + "/";
        const keys = Array.from(mockVfs.keys())
          .filter((k) => k.startsWith(prefix))
          .map((k) => k.slice(prefix.length).split("/")[0]);
        return Array.from(new Set(keys));
      }),
      rm: vi.fn(async (path: string, options?: any) => {
        mockVfs.delete(path);
        if (options?.recursive !== false) {
          const prefix = path.endsWith("/") ? path : path + "/";
          for (const key of Array.from(mockVfs.keys())) {
            if (key.startsWith(prefix)) {
              mockVfs.delete(key);
            }
          }
        }
      }),
      unlink: vi.fn(async (path: string) => {
        mockVfs.delete(path);
      }),
    };

    mockRuntime = {
      ensureBooted: vi.fn(async () => ({ fs } as any)),
      getFs: vi.fn(() => fs as any),
      spawn: vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "", output: "" })),
      reboot: vi.fn(async () => ({ fs } as any)),
    };
  });

  describe("TAILWIND_OXIDE_JS_SCANNER Architecture & Token Extraction", () => {
    it("evaluates without SyntaxError (no regex character range errors)", () => {
      const scannerModule = { exports: {} as any };
      expect(() => {
        const fn = new Function("require", "module", "exports", TAILWIND_OXIDE_JS_SCANNER);
        fn(require, scannerModule, scannerModule.exports);
      }).not.toThrow();

      const { Scanner } = scannerModule.exports;
      expect(Scanner).toBeDefined();
      expect(typeof Scanner).toBe("function");
    });

    it("extracts arbitrary values, bracket expressions, fractions, and negative values accurately", () => {
      const scannerModule = { exports: {} as any };
      const fn = new Function("require", "module", "exports", TAILWIND_OXIDE_JS_SCANNER);
      fn(require, scannerModule, scannerModule.exports);
      const { Scanner } = scannerModule.exports;

      const scanner = new Scanner();
      const content = `
        <div class="grid-cols-[repeat(auto-fit,minmax(0,1fr))] text-[14px] -bottom-6 w-1/2 dark:text-gray-400 !flex"></div>
      `;
      const candidates = scanner.scanFiles([{ content, extension: "html" }]);

      expect(candidates).toContain("grid-cols-[repeat(auto-fit,minmax(0,1fr))]");
      expect(candidates).toContain("text-[14px]");
      expect(candidates).toContain("-bottom-6");
      expect(candidates).toContain("dark:text-gray-400");
      expect(candidates).toContain("!flex");
    });

    it("extracts classes from PHP Heredoc / HTML strings (e.g. MetricTrend.php pattern)", () => {
      const scannerModule = { exports: {} as any };
      const fn = new Function("require", "module", "exports", TAILWIND_OXIDE_JS_SCANNER);
      fn(require, scannerModule, scannerModule.exports);
      const { Scanner } = scannerModule.exports;

      const scanner = new Scanner();
      const phpContent = `<?php
namespace App\\Support\\Filament;
class MetricTrend {
    public function toHtml() {
        return new HtmlString(<<<HTML
<div class="my-1 flex items-baseline gap-2">
    <span>{$value}</span>
    <span class="inline-flex items-center gap-1 text-sm font-semibold {$trendClass}">{$trendLabel}{$trendIcon}</span>
</div>
HTML);
    }
}`;

      const candidates = scanner.scanFiles([{ content: phpContent, extension: "php" }]);

      expect(candidates).toContain("inline-flex");
      expect(candidates).toContain("items-center");
      expect(candidates).toContain("gap-1");
      expect(candidates).toContain("text-sm");
      expect(candidates).toContain("font-semibold");
    });

    it("correctly identifies scannable files (.php, .blade.php, .html, .js, .ts, .vue) without regex escaping failure", () => {
      const scannerModule = { exports: {} as any };
      const fn = new Function("require", "module", "exports", TAILWIND_OXIDE_JS_SCANNER);
      fn(require, scannerModule, scannerModule.exports);
      const { Scanner } = scannerModule.exports;

      const scanner = new Scanner();

      // PHP & Blade templates (e.g. Gymie's Filament classes)
      expect(scanner._isScannable("MetricTrend.php")).toBe(true);
      expect(scanner._isScannable("/project/app/Support/Filament/MetricTrend.php")).toBe(true);
      expect(scanner._isScannable("Dashboard.php")).toBe(true);
      expect(scanner._isScannable("login.blade.php")).toBe(true);
      expect(scanner._isScannable("/project/resources/views/filament/admin/login.blade.php")).toBe(true);

      // Web assets & scripts
      expect(scanner._isScannable("app.js")).toBe(true);
      expect(scanner._isScannable("component.ts")).toBe(true);
      expect(scanner._isScannable("widget.vue")).toBe(true);
      expect(scanner._isScannable("template.html")).toBe(true);
      expect(scanner._isScannable("theme.css")).toBe(true);

      // Non-scannable binaries and archives
      expect(scanner._isScannable("logo.png")).toBe(false);
      expect(scanner._isScannable("font.woff2")).toBe(false);
      expect(scanner._isScannable("archive.zip")).toBe(false);
      expect(scanner._isScannable("sqlite.db")).toBe(false);
    });

    it("scans automatic and explicit sources without recycling generated output", () => {
      const scannerModule = { exports: {} as any };
      const fn = new Function("require", "module", "exports", TAILWIND_OXIDE_JS_SCANNER);
      const fs = require("node:fs");
      const path = require("node:path");
      const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "tailwind-sources-"));
      const write = (file: string, text: string) => {
        const target = path.join(root, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, text);
      };
      try {
        // Simulate the subprocess cwd without changing the test runner's working directory.
        const virtualPath = { ...path, resolve: (...parts: string[]) => path.resolve(root, ...parts) };
        fn((id: string) => id === "node:path" ? virtualPath : require(id), scannerModule, scannerModule.exports);
        const { Scanner } = scannerModule.exports;
        write(".gitignore", "/public/build/\n/vendor/\n*.ignored.blade.php\n");
        write("resources/views/.gitignore", "!/included.ignored.blade.php\n");
        write("resources/views/authored.blade.php", "bg-red-500");
        write("resources/views/included.ignored.blade.php", "bg-green-500");
        write("resources/views/skipped.ignored.blade.php", "bg-orange-500");
        write("resources/views/negated.blade.php", "bg-purple-500");
        write("resources/styles.css", "bg-yellow-500");
        write("vendor/panel/views/component.blade.php", "bg-cyan-500");
        write("public/build/app.js", "bg-pink-500");
        write("public/custom/assets/app.js", "bg-teal-500");
        write("public/custom/manifest.json", '{"resources/js/app.js":{"file":"assets/app.js","isEntry":true}}');

        const sources = [
          { base: root, pattern: "**/*" },
          { base: root, pattern: "vendor/panel/views" },
          { base: root, pattern: "resources/views/negated.{blade.php,html}", negated: true },
        ];
        const scan = () => new Set(new Scanner({ sources }).scan());
        const first = scan();
        expect(first).toEqual(new Set(["bg-red-500", "bg-green-500", "bg-cyan-500"]));
        expect(scan()).toEqual(first);
        fs.unlinkSync(path.join(root, "resources/views/authored.blade.php"));
        expect(scan()).toEqual(new Set(["bg-green-500", "bg-cyan-500"]));
        expect(new Scanner({ sources: [] }).scan()).toEqual([]);
        expect(new Scanner({ sources: [{ base: root, pattern: "resources/views/skipped.*.php" }] }).scan()).toEqual(["bg-orange-500"]);
        expect(new Scanner({ sources: [{ base: root, pattern: "public/custom/assets/*.js" }] }).scan()).toEqual(["bg-teal-500"]);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  });

  describe("Filesystem Sync & Discovery (ProjectSyncService)", () => {
    it("automatically synchronizes app/ and routes/ PHP files into Vivari /project without requiring wildcards", async () => {
      mockPhpFs.set(
        "/workspace/app/Filament/Widgets/ExampleWidget.php",
        `<?php class ExampleWidget { protected string $view = 'widget'; }`
      );
      mockPhpFs.set(
        "/workspace/resources/views/filament/widgets/example.blade.php",
        `<div class="bg-amber-500 font-bold p-4">Widget</div>`
      );
      mockPhpFs.set(
        "/workspace/resources/views/example.blade.php",
        `<div class="bg-emerald-600 rounded-lg">Example</div>`
      );
      mockPhpFs.set(
        "/workspace/routes/web.php",
        `<?php Route::get('/', fn() => view('welcome'));`
      );
      mockPhpFs.set("/workspace/.gitignore", "/public/build\n");
      mockPhpFs.set("/workspace/resources/views/.gitignore", "*.generated.blade.php\n");

      const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
      await service.syncToNode();

      expect(mockVfs.has("/project/app/Filament/Widgets/ExampleWidget.php")).toBe(true);
      expect(mockVfs.has("/project/resources/views/filament/widgets/example.blade.php")).toBe(true);
      expect(mockVfs.has("/project/resources/views/example.blade.php")).toBe(true);
      expect(mockVfs.has("/project/routes/web.php")).toBe(true);
      expect(mockVfs.get("/project/.gitignore")).toBe("/public/build\n");
      expect(mockVfs.get("/project/resources/views/.gitignore")).toBe("*.generated.blade.php\n");
    });

    it("synchronizes directory-based @source directives without wildcards (e.g. @source '../views')", async () => {
      mockPhpFs.set(
        "/workspace/resources/css/app.css",
        `@import "tailwindcss";\n@source '../../../../app/Filament';\n@source '../views';`
      );
      mockPhpFs.set("/workspace/app/Filament/Resources/PlanResource.php", "<?php class PlanResource {}");
      mockPhpFs.set("/workspace/resources/views/plans/index.blade.php", "<div class='p-4'>Plans</div>");

      const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
      await service.syncToNode();

      expect(mockVfs.has("/project/app/Filament/Resources/PlanResource.php")).toBe(true);
      expect(mockVfs.has("/project/resources/views/plans/index.blade.php")).toBe(true);
    });
  });

  describe("Scanner Source Path & Relative Glob Resolution", () => {
    it("resolves relative @source directories from stylesheet location and scans PHP & Blade files", () => {
      const scannerModule = { exports: {} as any };
      const fn = new Function("require", "module", "exports", TAILWIND_OXIDE_JS_SCANNER);
      fn(require, scannerModule, scannerModule.exports);
      const { Scanner } = scannerModule.exports;

      const fsNode = require("node:fs");
      const pathNode = require("node:path");
      const tmpDir = pathNode.join("/tmp", `tw-test-${Date.now()}`);
      fsNode.mkdirSync(tmpDir, { recursive: true });

      try {
        const themeDir = pathNode.join(tmpDir, "resources/css/filament/admin");
        const appFilamentDir = pathNode.join(tmpDir, "app/Filament/Widgets");
        const viewsFilamentDir = pathNode.join(tmpDir, "resources/views/filament/widgets");
        const viewsDir = pathNode.join(tmpDir, "resources/views");

        fsNode.mkdirSync(themeDir, { recursive: true });
        fsNode.mkdirSync(appFilamentDir, { recursive: true });
        fsNode.mkdirSync(viewsFilamentDir, { recursive: true });

        // 1. Blade view
        fsNode.writeFileSync(
          pathNode.join(viewsDir, "example.blade.php"),
          `<div class="bg-blue-600 font-extrabold m-2">Blade Root</div>`
        );

        // 2. Filament Widget Blade view
        fsNode.writeFileSync(
          pathNode.join(viewsFilamentDir, "example.blade.php"),
          `<div class="grid-cols-[repeat(auto-fit,minmax(0,1fr))] text-[14px]">Filament Widget</div>`
        );

        // 3. Filament Widget PHP class
        fsNode.writeFileSync(
          pathNode.join(appFilamentDir, "ExampleWidget.php"),
          `<?php class ExampleWidget { public function getClasses() { return "inline-flex items-center gap-1 text-sm font-semibold -bottom-6"; } }`
        );

        // 4. File beside theme.css
        fsNode.writeFileSync(
          pathNode.join(themeDir, "temp-test.html"),
          `<div class="bg-fuchsia-500 font-medium">Beside Theme</div>`
        );

        const sources = [
          { base: themeDir, pattern: "../../../../app/Filament/**/*", negated: false },
          { base: themeDir, pattern: "../../../../resources/views/filament/**/*", negated: false },
          { base: themeDir, pattern: "./temp-test.html", negated: false },
          { base: tmpDir, pattern: "resources/views/example.blade.php", negated: false },
        ];

        const scanner = new Scanner({ sources });
        const candidates = scanner.scan();

        // Verify classes from all 4 locations were discovered
        expect(candidates).toContain("bg-blue-600");
        expect(candidates).toContain("font-extrabold");
        expect(candidates).toContain("grid-cols-[repeat(auto-fit,minmax(0,1fr))]");
        expect(candidates).toContain("text-[14px]");
        expect(candidates).toContain("inline-flex");
        expect(candidates).toContain("items-center");
        expect(candidates).toContain("gap-1");
        expect(candidates).toContain("text-sm");
        expect(candidates).toContain("font-semibold");
        expect(candidates).toContain("-bottom-6");
        expect(candidates).toContain("bg-fuchsia-500");
        expect(candidates).toContain("font-medium");
      } finally {
        fsNode.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it("verifies class modification & rebuild reflects newly added classes", () => {
      const scannerModule = { exports: {} as any };
      const fn = new Function("require", "module", "exports", TAILWIND_OXIDE_JS_SCANNER);
      fn(require, scannerModule, scannerModule.exports);
      const { Scanner } = scannerModule.exports;

      const fsNode = require("node:fs");
      const pathNode = require("node:path");
      const tmpDir = pathNode.join("/tmp", `tw-rebuild-${Date.now()}`);
      fsNode.mkdirSync(tmpDir, { recursive: true });

      try {
        const testFile = pathNode.join(tmpDir, "example.blade.php");
        fsNode.writeFileSync(testFile, `<div class="bg-emerald-500">Initial</div>`);

        const scanner1 = new Scanner({ sources: [{ base: tmpDir, pattern: "**/*" }] });
        const initialCandidates = scanner1.scan();
        expect(initialCandidates).toContain("bg-emerald-500");
        expect(initialCandidates).not.toContain("bg-violet-700");

        // Simulate user editing the file in editor
        fsNode.writeFileSync(testFile, `<div class="bg-emerald-500 bg-violet-700 font-black p-8">Updated</div>`);

        // Rebuild / rescan
        const scanner2 = new Scanner({ sources: [{ base: tmpDir, pattern: "**/*" }] });
        const updatedCandidates = scanner2.scan();
        expect(updatedCandidates).toContain("bg-emerald-500");
        expect(updatedCandidates).toContain("bg-violet-700");
        expect(updatedCandidates).toContain("font-black");
        expect(updatedCandidates).toContain("p-8");
      } finally {
        fsNode.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it("verifies project switching produces isolated candidates without cross-project bleed", () => {
      const scannerModule = { exports: {} as any };
      const fn = new Function("require", "module", "exports", TAILWIND_OXIDE_JS_SCANNER);
      fn(require, scannerModule, scannerModule.exports);
      const { Scanner } = scannerModule.exports;

      const fsNode = require("node:fs");
      const pathNode = require("node:path");
      const baseDir = pathNode.join("/tmp", `tw-projects-${Date.now()}`);
      const projectADir = pathNode.join(baseDir, "project-a");
      const projectBDir = pathNode.join(baseDir, "project-b");

      fsNode.mkdirSync(projectADir, { recursive: true });
      fsNode.mkdirSync(projectBDir, { recursive: true });

      try {
        fsNode.writeFileSync(pathNode.join(projectADir, "test.blade.php"), `<div class="bg-rose-500 text-rose-100">Project A</div>`);
        fsNode.writeFileSync(pathNode.join(projectBDir, "test.blade.php"), `<div class="bg-teal-500 text-teal-100">Project B</div>`);

        const scannerA = new Scanner({ sources: [{ base: projectADir, pattern: "**/*" }] });
        const candidatesA = scannerA.scan();
        expect(candidatesA).toContain("bg-rose-500");
        expect(candidatesA).not.toContain("bg-teal-500");

        const scannerB = new Scanner({ sources: [{ base: projectBDir, pattern: "**/*" }] });
        const candidatesB = scannerB.scan();
        expect(candidatesB).toContain("bg-teal-500");
        expect(candidatesB).not.toContain("bg-rose-500");
      } finally {
        fsNode.rmSync(baseDir, { recursive: true, force: true });
      }
    });
  });
});

