import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FloatingSiteSettingsCard } from "./FloatingSiteSettingsCard";
import { BrandingProvider } from "../../branding/BrandingContext";
import { DEFAULT_PLAYGROUND_BRANDING } from "../../../setup/brandingService";

describe("FloatingSiteSettingsCard (Config Modal)", () => {
  const defaultProps = {
    onClose: vi.fn(),
    onApply: vi.fn(),
    onReset: vi.fn(),
    autoRefresh: true,
    autoBuild: false
  };

  it("preserves the two-column layout with 135px labels on the left and controls on the right", () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingSiteSettingsCard, defaultProps)
    );

    // Two-column layout grid class
    expect(html).toContain("grid-cols-[135px_1fr]");

    // Setting labels in left column
    expect(html).toContain("Laravel Version");
    expect(html).toContain("PHP Version");
    expect(html).toContain("Automation");
    expect(html).toContain("Network Access");
    expect(html).not.toContain("Reset Playground");
  });

  it("renders the header with ModalTitle 'Config' and project name", () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingSiteSettingsCard, {
        ...defaultProps,
        projectName: "My Laravel App"
      })
    );

    expect(html).toContain("Config");
    expect(html).toContain("My Laravel App");
  });

  it("falls back to 'Confident Old State' when no project name is provided", () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingSiteSettingsCard, defaultProps)
    );

    expect(html).toContain("Confident Old State");
  });

  it("preserves the Laravel Version dropdown with 12.x and 13.x options without Laravel prefix", () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingSiteSettingsCard, {
        ...defaultProps,
        currentLaravelVersion: "12.x"
      })
    );

    expect(html).toContain("<select");
    expect(html).toContain(">12.x<");
    expect(html).toContain(">13.x<");
    expect(html).not.toContain(">Laravel 12.x<");
    expect(html).not.toContain(">Laravel 13.x<");
  });

  it("preserves the PHP Version dropdown with supported PHP runtimes", () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingSiteSettingsCard, {
        ...defaultProps,
        phpPlatform: { version: "8.3.30", extensions: [] },
        currentPhpVersion: "8.3"
      })
    );

    expect(html).toContain("PHP 8.3");
    expect(html).toContain("PHP 8.4");
  });

  it("does not render a Language selector", () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingSiteSettingsCard, defaultProps)
    );

    expect(html).not.toContain("Language");
    expect(html).not.toContain("English (United States)");
    expect(html).not.toContain("Español");
  });

  it("renders Automation with Auto Refresh and Auto Build checkboxes, and no multisite option", () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingSiteSettingsCard, defaultProps)
    );

    expect(html).toContain("Auto Refresh on file save");
    expect(html).toContain("Auto Build frontend assets");
    expect(html).not.toContain("multisite");
  });

  it("renders Network Access with label on the left and checkbox on the right", () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingSiteSettingsCard, defaultProps)
    );

    expect(html).toContain("Network Access");
    expect(html).toContain("Allow network access");
  });

  it("does not render Advanced section or Reset Playground", () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingSiteSettingsCard, defaultProps)
    );

    expect(html).not.toContain("Advanced");
    expect(html).not.toContain("Reset Playground");
    expect(html).not.toContain(">Reset</button>");
  });

  it("renders a single Apply to this Playground button with red styling and no split menu dropdown", () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingSiteSettingsCard, defaultProps)
    );

    expect(html).toContain("Apply to this Playground");
    expect(html).toContain("bg-[var(--brand-primary)]");
    expect(html).not.toContain("Save Changes");
    expect(html).not.toContain("Apply &amp; Reload");
    expect(html).not.toContain("Composer Packages ↗");
    expect(html).not.toContain("Local Companion ↗");
    expect(html).not.toContain("Clear All Stored Data");
  });

  it("omits application website link, Powered by text, and footer separator in dedicated branded deployments", () => {
    const html = renderToStaticMarkup(
      React.createElement(BrandingProvider, {
        branding: {
          ...DEFAULT_PLAYGROUND_BRANDING,
          appName: "Demo App",
          website: "https://example.com",
          showPoweredBy: true,
          isCustomShellBranded: true,
        },
        children: React.createElement(FloatingSiteSettingsCard, defaultProps),
      })
    );

    expect(html).toContain("Apply to this Playground");
    expect(html).toContain("p-6 select-auto font-sans");
    expect(html).not.toContain("https://example.com");
    expect(html).not.toContain("example.com");
    expect(html).not.toContain("Powered by Playground for Laravel");
    expect(html).not.toContain("border-t border-slate-100");
  });

  it("renders Manage rules & logs and Runtime Info links when handlers are provided", () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingSiteSettingsCard, {
        ...defaultProps,
        onOpenNetworkSettings: vi.fn(),
        onOpenRuntimeInfo: vi.fn(),
      })
    );
    expect(html).toContain("Manage rules &amp; logs…");
    expect(html).toContain("Runtime Info…");
  });
});
