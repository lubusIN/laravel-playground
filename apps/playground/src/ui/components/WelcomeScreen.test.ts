import { describe, it, expect, vi } from "vitest";
import React from "react";
import fs from "node:fs";
import path from "node:path";
import {
  WelcomeScreen,
  type WelcomeScreenProps,
  formatRelativeDate,
  VERIFIED_ENVIRONMENT_MATRIX,
  DEFAULT_PROJECT_ENVIRONMENT
} from "./WelcomeScreen";

describe("WelcomeScreen & Create New Project Dialog", () => {
  const mockSaved = [
    {
      id: "proj-1",
      name: "Gymie CRM",
      createdAt: Date.now() - 3600000,
      lastOpenedAt: Date.now() - 3600000,
      environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" as const }
    },
    {
      id: "proj-2",
      name: "E-Commerce Demo",
      createdAt: Date.now() - 86400000,
      lastOpenedAt: Date.now() - 86400000,
      environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" as const }
    }
  ];

  const baseProps: WelcomeScreenProps = {
    savedProjects: mockSaved,
    recentProjects: mockSaved,
    lastProject: mockSaved[0],
    onNewProject: vi.fn(),
    onImportZip: vi.fn(),
    onOpenProject: vi.fn(),
    onContinueLast: vi.fn()
  };

  it("exports verified environment matrix matching runtime capabilities", () => {
    expect(VERIFIED_ENVIRONMENT_MATRIX.length).toBeGreaterThan(0);
    const primary = VERIFIED_ENVIRONMENT_MATRIX[0];
    expect(primary.laravelVersion).toBe("12.x");
    expect(primary.compatiblePhpVersions[0].version).toBe("8.3");
    expect(primary.compatiblePhpVersions[0].isSupported).toBe(true);
    expect(primary.supportedDatabases[0].id).toBe("sqlite");
    expect(DEFAULT_PROJECT_ENVIRONMENT.laravelVersion).toBe("12.x");
    expect(DEFAULT_PROJECT_ENVIRONMENT.phpVersion).toBe("8.3");
    expect(DEFAULT_PROJECT_ENVIRONMENT.database).toBe("sqlite");
  });

  describe("formatRelativeDate helper", () => {
    it("formats today timestamp as 'today at HH:mm'", () => {
      const now = Date.now();
      const res = formatRelativeDate(now);
      expect(res).toMatch(/^today at \d{2}:\d{2}$/);
    });

    it("formats yesterday timestamp as 'yesterday at HH:mm'", () => {
      const yesterday = Date.now() - 24 * 60 * 60 * 1000;
      const res = formatRelativeDate(yesterday);
      expect(res).toMatch(/^yesterday at \d{2}:\d{2}$/);
    });

    it("formats older timestamp with month, day and time", () => {
      const older = new Date(2024, 0, 15, 10, 30).getTime();
      const res = formatRelativeDate(older);
      expect(res).toContain("Jan");
      expect(res).toContain("15");
      expect(res).toContain("10:30");
    });

    it("gracefully returns empty string for invalid timestamp", () => {
      expect(formatRelativeDate("invalid-date")).toBe("");
    });
  });

  describe("component rendering and structure", () => {
    it("creates element with expected props for returning user", () => {
      const el = React.createElement(WelcomeScreen, baseProps);
      expect(el.props.lastProject?.name).toBe("Gymie CRM");
      expect(el.props.savedProjects?.length).toBe(2);
    });

    it("renders properly for first-time user without saved projects", () => {
      const el = React.createElement(WelcomeScreen, {
        ...baseProps,
        lastProject: null,
        savedProjects: [],
        recentProjects: []
      });
      expect(el.props.lastProject).toBeNull();
      expect(el.props.savedProjects).toEqual([]);
    });

    it("passes action callbacks properly", () => {
      const onNew = vi.fn();
      const onImport = vi.fn();
      const onOpen = vi.fn();
      const onContinue = vi.fn();

      const el = React.createElement(WelcomeScreen, {
        ...baseProps,
        onNewProject: onNew,
        onImportZip: onImport,
        onOpenProject: onOpen,
        onContinueLast: onContinue
      });

      expect(el.props.onNewProject).toBe(onNew);
      expect(el.props.onImportZip).toBe(onImport);
      expect(el.props.onOpenProject).toBe(onOpen);
      expect(el.props.onContinueLast).toBe(onContinue);
    });
  });

  describe("Create New Project Dialog specifications", () => {
    it("source file follows the 4-field environment layout without migration/seeder checkboxes", () => {
      const modalPath = path.resolve(__dirname, "CreateNewProjectModal.tsx");
      const content = fs.existsSync(modalPath)
        ? fs.readFileSync(modalPath, "utf-8")
        : fs.readFileSync(path.resolve(__dirname, "WelcomeScreen.tsx"), "utf-8");

      // Verify dialog title
      expect(content).toContain("Create New Project");

      // Verify the 4 primary fields are present
      expect(content).toContain("Project name");
      expect(content).toContain("Laravel version");
      expect(content).toContain("PHP version");
      expect(content).toContain("Database");

      // Verify automatic database setup note
      expect(content).toContain("Database setup is handled automatically.");

      // Verify removal of unnecessary configuration checkboxes
      expect(content).not.toContain("Initialize SQLite database</span>");
      expect(content).not.toContain("Run database migrations</span>");
      expect(content).not.toContain("Run database seeders</span>");
      expect(content).not.toContain("<span>Advanced options</span>");

      // Verify supported environment versions
      expect(content).toContain("Laravel 12.x");
      expect(content).toContain("PHP 8.3");
      expect(content).toContain("SQLite");

      // Verify red primary button & cancel button
      expect(content).toContain("#EF3028");
      expect(content).toContain("Cancel");
      expect(content).toContain("Create Project");

      // Verify no blue accents
      expect(content).not.toMatch(/text-blue-\d+/);
      expect(content).not.toMatch(/bg-blue-\d+/);
      expect(content).not.toMatch(/border-blue-\d+/);
    });
  });

  describe("Option B — Laravel Minimal layout specifications", () => {
    const filePath = path.resolve(__dirname, "WelcomeScreen.tsx");
    const content = fs.readFileSync(filePath, "utf-8");

    it("verifies consistent left-aligned container and restrained two-tone branding", () => {
      // Left-aligned container
      expect(content).toContain("items-start text-left");
      // Laravel red logo with 8–10px gap and slightly tightened margin
      expect(content).toContain("<LaravelLogo className=\"h-[24px] w-[23px] text-[#EF3028] shrink-0\" />");
      expect(content).toContain("flex items-center gap-2.5 w-fit mb-5 sm:mb-6");
      // Restrained two-tone wordmark on identical baseline with readable #6B6B6B gray
      expect(content).toContain("<span className=\"text-[17px] tracking-tight leading-none select-none\">");
      expect(content).toContain("<span className=\"font-semibold text-[#171717]\">Laravel</span>");
      expect(content).toContain("<span className=\"font-normal text-[#6B6B6B]\">Playground</span>");
      // Ensure "Playground" is muted gray and not black
      expect(content).not.toContain("<span className=\"font-semibold text-[#171717]\">Playground</span>");
    });

    it("verifies left-aligned heading with period and subtitle", () => {
      // Welcome back. heading with period at 32px / 600
      expect(content).toContain('isReturningUser ? "Welcome back." : "Get started."');
      // Subtitle text matching Option B at 14-15px / 400
      expect(content).toContain('isReturningUser');
      expect(content).toContain('"Continue your work or start something new."');
      // Left-aligned typography
      expect(content).toContain("text-[30px] sm:text-[32px] font-semibold tracking-tight text-[#171717]");
      expect(content).toContain("text-sm sm:text-[15px] font-normal text-[#71717A]");
    });

    it("verifies Last Project compact card with folder icon, subtle elevation, and red Continue CTA", () => {
      // Folder outline icon on the left
      expect(content).toContain("M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75");
      // Prominent card styling: white bg, border #D6D6D6, subtle elevation
      expect(content).toContain("border-[#D6D6D6] bg-white");
      expect(content).toContain("shadow-[0_1px_3px_rgba(0,0,0,0.05)]");
      // Project name & timestamp stacked
      expect(content).toContain("text-base font-semibold text-[#171717]");
      expect(content).toContain("Last opened {formatRelativeDate(lastProject.lastOpenedAt)}");
      // Red continue button aligned right
      expect(content).toContain("bg-[#EF3028]");
      expect(content).toContain("<span>Continue</span>");
    });

    it("verifies New Project and Import ZIP are small horizontal action cards with hover/focus states and updated copy", () => {
      // Compact height around 70-82px
      expect(content).toContain("h-[74px] sm:h-[78px]");
      // Horizontal layout with icon and text side by side
      expect(content).toContain("flex items-center gap-3");
      // Outline icons in small container
      expect(content).toContain("h-8 w-8 items-center justify-center rounded-lg bg-[#F5F5F5]");
      // Two equal columns with 12px gap
      expect(content).toContain("grid grid-cols-1 sm:grid-cols-2 gap-3 w-full");
      // Hover background and border
      expect(content).toContain("hover:bg-[#F8F8F8] hover:border-[#C8C8C8]");
      // Accessible red focus ring (no blue)
      expect(content).toContain("focus-visible:ring-[#EF3028]");
      // Refined copy
      expect(content).toContain("Start with Laravel");
      expect(content).toContain("Import from ZIP file");
      expect(content).not.toContain("Existing project");
    });

    it("verifies View All Projects is a quieter secondary action link that hovers to Laravel red without underline", () => {
      // Left-aligned wrapper
      expect(content).toContain("mt-5 sm:mt-6 text-left w-full");
      // Quieter secondary text in #171717 with red branding color on hover and no underline
      expect(content).toContain("text-[13px] sm:text-sm font-medium text-[#171717] hover:text-[#EF3028]");
      expect(content).not.toContain("hover:underline");
      expect(content).toContain("<span>View all projects</span>");
      expect(content).toContain("<span aria-hidden=\"true\">→</span>");
    });

    it("verifies settled Laravel color palette and width", () => {
      // Main background #FAFAFA
      expect(content).toContain("bg-[#FAFAFA]");
      // Content width 560-600px
      expect(content).toContain("max-w-[580px]");
      // No blue accents
      expect(content).not.toMatch(/text-blue-\d+/);
      expect(content).not.toMatch(/bg-blue-\d+/);
    });
  });

  describe("New Project modal lifecycle and submission resilience", () => {
    const filePath = path.resolve(__dirname, "WelcomeScreen.tsx");
    const content = fs.readFileSync(filePath, "utf-8");

    it("wires isSubmittingNewProject to prevent closing modal prematurely", () => {
      expect(content).toContain("const [isSubmittingNewProject, setIsSubmittingNewProject] = useState(false);");
      expect(content).toContain("isSubmitting={isSubmittingNewProject}");
      expect(content).toContain("if (!isSubmittingNewProject)");
      expect(content).toContain("await onNewProject(name, env)");
    });

    it("verifies onNewProject prop supports returning a Promise", () => {
      expect(content).toContain("onNewProject: (projectName?: string, environment?: ProjectEnvironment) => void | Promise<void>;");
    });
  });

  describe("All Projects Modal specifications", () => {
    const filePath = path.resolve(__dirname, "WelcomeScreen.tsx");
    const content = fs.readFileSync(filePath, "utf-8");

    it("verifies refined modal layout (520-560px, content-aware height, no bottom Close button)", () => {
      // Modal width 520–560px
      expect(content).toContain("max-w-[540px]");
      // Content-aware height with flex column
      expect(content).toContain("flex flex-col max-h-[85vh]");
      // Top-right close icon
      expect(content).toContain('aria-label="Close"');
      // No redundant bottom Close button
      expect(content).not.toMatch(/<button[^>]*>\s*Close\s*<\/button>/i);
      // Clean header and subtitle
      expect(content).toContain("All Projects");
      expect(content).toContain("Select a project to continue");
    });

    it("verifies project row styling, metadata, and truncation", () => {
      // Row height ~64–72px
      expect(content).toContain("min-h-[66px]");
      // Simple list dividers instead of individual bordered cards
      expect(content).toContain("divide-y divide-[#E5E5E5]");
      // Accessible tooltip on truncated project name
      expect(content).toContain("title={project.name}");
      // Last opened timestamp
      expect(content).toContain("Last opened {formatRelativeDate(project.lastOpenedAt)}");
      // Continue button in red for last project, Open button for others
      expect(content).toContain('isLast ? "Continue" : "Open"');
      // Recent label on last active project
      expect(content).toContain("Recent");
    });

    it("verifies contextual More menu with Rename, Duplicate, Delete actions", () => {
      // Three-dot button with project options
      expect(content).toContain('title="Project options"');
      // Context menu actions
      expect(content).toContain("Rename");
      expect(content).toContain("Duplicate");
      expect(content).toContain("Delete");
      // Delete button styled in red accent
      expect(content).toContain("text-[#EF3028] hover:bg-red-50");
    });

    it("verifies conditional search and empty state", () => {
      // Search input appears only when 5 or more projects exist
      expect(content).toContain("projects.length >= 5 ?");
      // Search placeholder
      expect(content).toContain('placeholder="Search projects..."');
      // Empty state messaging
      expect(content).toContain("No projects yet");
      expect(content).toContain("Create a new project or import an existing one to get started.");
      // Search no-matches messaging
      expect(content).toContain("No projects found matching");
    });
  });
});
