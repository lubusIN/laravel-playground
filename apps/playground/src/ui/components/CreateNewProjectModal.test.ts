import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CreateNewProjectModal } from "./CreateNewProjectModal";

describe("CreateNewProjectModal", () => {
  it("renders null when closed", () => {
    const html = renderToStaticMarkup(
      React.createElement(CreateNewProjectModal, {
        open: false,
        onClose: vi.fn(),
        onCreate: vi.fn()
      })
    );
    expect(html).toBe("");
  });

  it("renders modal with standardized typography, inputs, and environment badges when open", () => {
    const html = renderToStaticMarkup(
      React.createElement(CreateNewProjectModal, {
        open: true,
        onClose: vi.fn(),
        onCreate: vi.fn()
      })
    );

    // Title and Typography
    expect(html).toContain("Create New Project");
    expect(html).toContain("text-[16px]");
    expect(html).toContain("font-semibold");

    // Inputs & Defaults
    expect(html).toContain("Project name");
    expect(html).toContain("placeholder=\"My Laravel Project\"");

    // Environment indicators & Version dropdowns
    expect(html).toContain("Laravel 12.x");
    expect(html).toContain("Laravel 13.x");
    expect(html).toContain("PHP 8.3");
    expect(html).toContain("PHP 8.4");
    expect(html).toContain("SQLite");
    expect(html).toContain("Automatic");
    expect(html).toContain("Database setup is handled automatically.");

    // Buttons
    expect(html).toContain("Cancel");
    expect(html).toContain("Create Project");
    expect(html).toContain("bg-[#EF3028]");
  });
});

