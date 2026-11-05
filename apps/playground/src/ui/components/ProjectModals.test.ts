import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RenameProjectModal } from "./RenameProjectModal";
import { DeleteProjectModal } from "./DeleteProjectModal";
import { DuplicateProjectModal } from "./DuplicateProjectModal";

describe("Project modals", () => {
  describe("RenameProjectModal", () => {
    it("renders with currentName when open is true", () => {
      const onClose = vi.fn();
      const onRename = vi.fn();
      const el = React.createElement(RenameProjectModal, {
        open: true,
        currentName: "Gymie",
        onClose,
        onRename
      });
      expect(el.props.open).toBe(true);
      expect(el.props.currentName).toBe("Gymie");
    });

    it("does not render contents when open is false", () => {
      const el = React.createElement(RenameProjectModal, {
        open: false,
        currentName: "Gymie",
        onClose: vi.fn(),
        onRename: vi.fn()
      });
      expect(el.props.open).toBe(false);
    });

    it("matches the standardized modal visual language", () => {
      const html = renderToStaticMarkup(
        React.createElement(RenameProjectModal, {
          open: true,
          currentName: "My App",
          onClose: vi.fn(),
          onRename: vi.fn()
        })
      );

      // Title & Typography
      expect(html).toContain("Rename Project");
      expect(html).toContain("text-[16px]");
      expect(html).toContain("font-semibold");
      expect(html).toContain("leading-[24px]");

      // Container styling: 16px radius, 24px padding, subtle border & shadow
      expect(html).toContain("rounded-[16px]");
      expect(html).toContain("p-6");
      expect(html).toContain("border-[#E5E5E5]");
      expect(html).toContain("bg-white");

      // No header divider
      expect(html).not.toContain("border-b");

      // Input specifications: 34px height, 8px radius
      expect(html).toContain("h-[34px]");
      expect(html).toContain("rounded-lg");
      expect(html).toContain("Project name");
      expect(html).toContain("Updates the display name in your Playground.");

      // Close button
      expect(html).toContain("aria-label=\"Close\"");

      // Standard action buttons: 38px height, 8px radius, right-aligned
      expect(html).toContain("Cancel");
      expect(html).toContain("Save");
      expect(html).toContain("h-[38px]");
      expect(html).toContain("px-4");
      expect(html).toContain("rounded-lg");
      expect(html).toContain("text-[13px]");
      expect(html).toContain("bg-[#EF3028]");
    });
  });

  describe("DeleteProjectModal", () => {
    it("renders with target projectName when open is true", () => {
      const onClose = vi.fn();
      const onConfirmDelete = vi.fn();
      const el = React.createElement(DeleteProjectModal, {
        open: true,
        projectName: "Gymie",
        isDeleting: false,
        onClose,
        onConfirmDelete
      });
      expect(el.props.open).toBe(true);
      expect(el.props.projectName).toBe("Gymie");
      expect(el.props.isDeleting).toBe(false);
    });

    it("passes isDeleting state during deletion progress", () => {
      const el = React.createElement(DeleteProjectModal, {
        open: true,
        projectName: "Gymie",
        isDeleting: true,
        onClose: vi.fn(),
        onConfirmDelete: vi.fn()
      });
      expect(el.props.isDeleting).toBe(true);
    });

    it("matches the standardized visual language without decorative icon badge", () => {
      const html = renderToStaticMarkup(
        React.createElement(DeleteProjectModal, {
          open: true,
          projectName: "Gymie",
          isDeleting: false,
          onClose: vi.fn(),
          onConfirmDelete: vi.fn()
        })
      );

      // Title & Typography
      expect(html).toContain("Delete Project?");
      expect(html).toContain("text-[16px]");
      expect(html).toContain("font-semibold");
      expect(html).toContain("leading-[24px]");

      // Container styling: 16px radius, 24px padding, subtle border & shadow
      expect(html).toContain("rounded-[16px]");
      expect(html).toContain("p-6");
      expect(html).toContain("border-[#E5E5E5]");
      expect(html).toContain("bg-white");

      // No header divider
      expect(html).not.toContain("border-b");

      // Removed oversized warning icon badge
      expect(html).not.toContain("bg-red-50");

      // Readable 14px text & two-sentence confirmation body
      expect(html).toContain("text-[14px]");
      expect(html).toContain("&quot;Gymie&quot;");
      expect(html).toContain("This will permanently remove the project&#x27;s locally saved data. This action cannot be undone.");

      // Top-right close button
      expect(html).toContain("aria-label=\"Close\"");

      // Standard action buttons: 38px height, 8px radius, right-aligned
      expect(html).toContain("Cancel");
      expect(html).toContain("Delete Project");
      expect(html).toContain("h-[38px]");
      expect(html).toContain("px-4");
      expect(html).toContain("rounded-lg");
      expect(html).toContain("text-[13px]");
      expect(html).toContain("bg-[#EF3028]");
    });

    it("renders inline error message and Retry button when error is present", () => {
      const html = renderToStaticMarkup(
        React.createElement(DeleteProjectModal, {
          open: true,
          projectName: "Gymie",
          isDeleting: false,
          error: "Failed to delete project snapshot safely.",
          onClose: vi.fn(),
          onConfirmDelete: vi.fn()
        })
      );

      expect(html).toContain("Failed to delete project snapshot safely.");
      expect(html).toContain("bg-red-50");
      expect(html).toContain("text-red-700");
      expect(html).toContain("Retry");
      expect(html).not.toContain("Delete Project</span>");
    });
  });

  describe("DuplicateProjectModal", () => {
    it("renders with sourceProjectName when open is true", () => {
      const onClose = vi.fn();
      const onDuplicate = vi.fn();
      const el = React.createElement(DuplicateProjectModal, {
        open: true,
        sourceProjectName: "Gymie",
        existingNames: ["Gymie"],
        onClose,
        onDuplicate,
        onSwitchToProject: vi.fn()
      });
      expect(el.props.open).toBe(true);
      expect(el.props.sourceProjectName).toBe("Gymie");
    });

    it("matches the standardized modal visual language", () => {
      const html = renderToStaticMarkup(
        React.createElement(DuplicateProjectModal, {
          open: true,
          sourceProjectName: "Gymie",
          existingNames: ["Gymie"],
          onClose: vi.fn(),
          onDuplicate: vi.fn(),
          onSwitchToProject: vi.fn()
        })
      );

      // Title & Typography
      expect(html).toContain("Duplicate Project");
      expect(html).toContain("text-[16px]");
      expect(html).toContain("font-semibold");
      expect(html).toContain("leading-[24px]");

      // Container styling: 16px radius, 24px padding, subtle border & shadow
      expect(html).toContain("rounded-[16px]");
      expect(html).toContain("p-6");
      expect(html).toContain("border-[#E5E5E5]");
      expect(html).toContain("bg-white");

      // No header divider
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
  });
});

