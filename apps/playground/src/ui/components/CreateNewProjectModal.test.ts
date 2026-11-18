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
    expect(html).toContain("leading-[24px]");

    // Container specifications (16px radius, 24px padding, subtle shadow, white background)
    expect(html).toContain("rounded-[16px]");
    expect(html).toContain("p-6");
    expect(html).toContain("border-[#E5E5E5]");
    expect(html).toContain("bg-white");

    // Header divider removed
    expect(html).not.toContain("border-b border-[#E5E5E5]");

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

    // Shared standardized action buttons (38px height, 8px radius, 13px font)
    expect(html).toContain("Cancel");
    expect(html).toContain("Create Project");
    expect(html).toContain("h-[38px]");
    expect(html).toContain("rounded-lg");
    expect(html).toContain("text-[13px]");
    expect(html).toContain("bg-[#EF3028]");
  });

  it("renders disabled state and 'Creating Project…' button when isSubmitting is true", () => {
    const html = renderToStaticMarkup(
      React.createElement(CreateNewProjectModal, {
        open: true,
        onClose: vi.fn(),
        onCreate: vi.fn(),
        isSubmitting: true
      })
    );

    expect(html).toContain("Creating Project…");
    expect(html).not.toContain(">Create Project<");
    expect(html).toContain("disabled=\"\"");
  });
});

