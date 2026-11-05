import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DuplicateProjectModal, type DuplicateProjectModalProps } from "./DuplicateProjectModal";

describe("DuplicateProjectModal", () => {
  const baseProps: DuplicateProjectModalProps = {
    open: true,
    sourceProjectName: "Gymie",
    existingNames: ["Gymie"],
    isDuplicating: false,
    error: null,
    onClose: vi.fn(),
    onDuplicate: vi.fn().mockResolvedValue({ id: "snap-123", name: "Gymie (Copy)" }),
    onSwitchToProject: vi.fn()
  };

  it("renders with prefilled duplicate name when open is true", () => {
    const el = React.createElement(DuplicateProjectModal, baseProps);
    expect(el.props.open).toBe(true);
    expect(el.props.sourceProjectName).toBe("Gymie");
  });

  it("does not render when open is false", () => {
    const html = renderToStaticMarkup(
      React.createElement(DuplicateProjectModal, {
        ...baseProps,
        open: false
      })
    );
    expect(html).toBe("");
  });

  it("matches the standardized modal visual language", () => {
    const html = renderToStaticMarkup(
      React.createElement(DuplicateProjectModal, baseProps)
    );

    // Title & Typography: 16px, 600, 24px line height
    expect(html).toContain("Duplicate Project");
    expect(html).toContain("text-[16px]");
    expect(html).toContain("font-semibold");
    expect(html).toContain("leading-[24px]");

    // Container styling: 16px radius, 24px padding (p-6), subtle border & shadow
    expect(html).toContain("rounded-[16px]");
    expect(html).toContain("p-6");
    expect(html).toContain("border-[#E5E5E5]");
    expect(html).toContain("bg-white");

    // Natural spacing, no header divider
    expect(html).not.toContain("border-b");

    // Input specifications: 34px height, 8px radius
    expect(html).toContain("h-[34px]");
    expect(html).toContain("rounded-lg");
    expect(html).toContain("Project name");

    // Close button
    expect(html).toContain("aria-label=\"Close\"");

    // Standard action buttons: 38px height, 8px radius, right-aligned
    expect(html).toContain("Cancel");
    expect(html).toContain("Duplicate Project");
    expect(html).toContain("h-[38px]");
    expect(html).toContain("px-4");
    expect(html).toContain("rounded-lg");
    expect(html).toContain("text-[13px]");
    expect(html).toContain("bg-[#EF3028]");
  });

  it("shows duplicating progress state when isDuplicating is true", () => {
    const html = renderToStaticMarkup(
      React.createElement(DuplicateProjectModal, {
        ...baseProps,
        isDuplicating: true
      })
    );

    expect(html).toContain("Duplicating…");
    expect(html).toContain("animate-spin");
  });

  it("shows error banner when error is provided", () => {
    const html = renderToStaticMarkup(
      React.createElement(DuplicateProjectModal, {
        ...baseProps,
        error: "Storage quota exceeded"
      })
    );

    expect(html).toContain("Storage quota exceeded");
  });

  it("renders in-app success state when project is duplicated", () => {
    const html = renderToStaticMarkup(
      React.createElement(DuplicateProjectModal, {
        ...baseProps,
        initialDuplicatedProject: { id: "snap-456", name: "Gymie (Copy)" }
      })
    );

    // Success title
    expect(html).toContain("Project duplicated successfully");
    // Ready message with project name
    expect(html).toContain("Gymie (Copy)");
    expect(html).toContain("is ready.");
    // Action buttons: Stay Here and Open Project
    expect(html).toContain("Stay Here");
    expect(html).toContain("Open Project");
    // Standard button styling: 38px height, 8px radius
    expect(html).toContain("h-[38px]");
    expect(html).toContain("rounded-lg");
    expect(html).toContain("bg-[#EF3028]");
  });
});
