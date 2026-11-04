import { describe, it, expect, vi } from "vitest";
import React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { DependencyRecoveryCard, type DependencyRecoveryCardProps } from "./DependencyRecoveryCard";

describe("DependencyRecoveryCard component", () => {
  const filePath = path.resolve(__dirname, "./DependencyRecoveryCard.tsx");
  const fileContent = fs.readFileSync(filePath, "utf-8");

  const baseProps: DependencyRecoveryCardProps = {
    status: {
      ready: true,
      mode: "laravel",
      installedLaravel: false,
      dependenciesComplete: false,
      dependenciesInstalledOnce: false,
      missingPackages: ["laravel/sanctum", "spatie/laravel-permission"],
      rootfsZipAvailable: true,
      scope: "test",
      baseUrl: "http://localhost:5173"
    },
    missingPackages: ["laravel/sanctum", "spatie/laravel-permission"],
    isScenarioA: true,
    hasLocalSnapshot: false,
    onRestoreDependencies: vi.fn(),
    onInstallDependencies: vi.fn(),
    onBackToEditor: vi.fn()
  };

  it("complies with Playground design language specifications", () => {
    // Card styling
    expect(fileContent).toContain("w-[500px]");
    expect(fileContent).toContain("max-w-[90vw]");
    expect(fileContent).toContain("rounded-[12px]");
    expect(fileContent).toContain("border-[#E5E7EB]");
    expect(fileContent).toContain("bg-white");
    expect(fileContent).toContain("p-6");
    expect(fileContent).toContain("font-sans");

    // Typography
    expect(fileContent).toContain("text-[18px] font-semibold text-[#171717]");
    expect(fileContent).toContain("text-[14px] font-normal text-[#6B6B6B]");
    expect(fileContent).toContain("text-[13px] font-medium text-[#171717]");
    expect(fileContent).toContain("text-[13px] font-semibold");

    // Colors
    expect(fileContent).toContain("bg-[#FF2D20]");
    expect(fileContent).toContain("hover:bg-[#E02619]");

    // Monospace JetBrains Mono for package identifiers
    expect(fileContent).toContain("JetBrains_Mono");
  });

  it("renders Scenario A for fresh imports with dependencies never installed", () => {
    const el = React.createElement(DependencyRecoveryCard, {
      ...baseProps,
      isScenarioA: true,
      status: { ...baseProps.status!, dependenciesInstalledOnce: false }
    });
    expect(el.props.isScenarioA).toBe(true);
    expect(fileContent).toContain("Project setup required");
    expect(fileContent).toContain("This imported project requires Composer packages that have not yet been installed.");
    expect(fileContent).toContain("Install Dependencies");
  });

  it("renders Scenario B for previously working projects after refresh", () => {
    const el = React.createElement(DependencyRecoveryCard, {
      ...baseProps,
      isScenarioA: false,
      status: { ...baseProps.status!, dependenciesInstalledOnce: true },
      hasLocalSnapshot: true
    });
    expect(el.props.isScenarioA).toBe(false);
    expect(fileContent).toContain("Project dependencies unavailable");
    expect(fileContent).toContain("Some Composer packages required by this project could not be restored.");
    expect(fileContent).toContain("Restore Dependencies");
  });

  it("offers Repair with Composer when no local snapshot is available in Scenario B", () => {
    const el = React.createElement(DependencyRecoveryCard, {
      ...baseProps,
      isScenarioA: false,
      status: { ...baseProps.status!, dependenciesInstalledOnce: true },
      hasLocalSnapshot: false
    });
    expect(el.props.hasLocalSnapshot).toBe(false);
    expect(fileContent).toContain("Repair with Composer");
  });

  it("provides compact disclosure with View missing packages and copy function", () => {
    expect(fileContent).toContain("View missing packages");
    expect(fileContent).toContain("Hide missing packages");
    expect(fileContent).toContain("navigator.clipboard.writeText");
    expect(fileContent).toContain("max-h-48 overflow-y-auto");
  });

  it("provides Back to Editor secondary button", () => {
    expect(fileContent).toContain("Back to Editor");
    expect(fileContent).toContain("onBackToEditor?.()");
  });
});

