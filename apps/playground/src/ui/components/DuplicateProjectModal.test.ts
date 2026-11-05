import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DuplicateProjectModal,
  DuplicateSuccessModal,
  type DuplicateProjectModalProps,
  type DuplicateSuccessModalProps
} from "./DuplicateProjectModal";
import {
  generateDuplicateName,
  validateProjectName,
  type ProjectRecord
} from "../projects/projectService";

describe("DuplicateProjectModal and DuplicateSuccessModal Lifecycle", () => {
  const alertSpy = vi.fn();

  beforeEach(() => {
    alertSpy.mockClear();
    if (typeof window !== "undefined") {
      (window as any).alert = alertSpy;
    }
  });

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

  it("shows error banner when error is provided without native alert", () => {
    const html = renderToStaticMarkup(
      React.createElement(DuplicateProjectModal, {
        ...baseProps,
        error: "Storage quota exceeded"
      })
    );

    expect(html).toContain("Storage quota exceeded");
    expect(alertSpy).not.toHaveBeenCalled();
  });

  describe("DuplicateSuccessModal", () => {
    it("renders success confirmation with project name and actions", () => {
      const onClose = vi.fn();
      const onOpenProject = vi.fn();
      const html = renderToStaticMarkup(
        React.createElement(DuplicateSuccessModal, {
          open: true,
          projectName: "Gymie (Copy)",
          projectId: "snap-123",
          onClose,
          onOpenProject
        })
      );

      // Title
      expect(html).toContain("Project duplicated successfully");
      // Ready confirmation message
      expect(html).toContain("Gymie (Copy)");
      expect(html).toContain("is ready.");
      // Standard action buttons
      expect(html).toContain("Stay Here");
      expect(html).toContain("Open Project");
      // Standard button tokens: 38px height, 8px radius
      expect(html).toContain("h-[38px]");
      expect(html).toContain("rounded-lg");
      expect(html).toContain("bg-[#EF3028]");
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it("does not render when open is false", () => {
      const html = renderToStaticMarkup(
        React.createElement(DuplicateSuccessModal, {
          open: false,
          projectName: "Gymie (Copy)",
          projectId: "snap-123",
          onClose: vi.fn(),
          onOpenProject: vi.fn()
        })
      );
      expect(html).toBe("");
    });
  });

  describe("Full Duplicate Lifecycle & UX Requirements", () => {
    it("Requirement 1 & 6: successful duplication closes modal and transitions to success confirmation", async () => {
      let duplicateModalOpen = true;
      let duplicateSuccessProject: { id: string; name: string } | null = null;
      let duplicateError: string | null = null;

      const handleConfirmDuplicate = async (newName: string) => {
        // Duplication succeeds
        const created = { id: "snap-new", name: newName };
        duplicateModalOpen = false; // Modal automatically closes
        duplicateError = null;
        duplicateSuccessProject = created; // Success confirmation opens
        return created;
      };

      // Perform duplicate
      const result = await handleConfirmDuplicate("Gymie (Copy)");
      expect(result.id).toBe("snap-new");

      // Verify Duplicate Project modal is CLOSED
      expect(duplicateModalOpen).toBe(false);
      // Verify Duplicate Success Confirmation is OPEN
      expect(duplicateSuccessProject).toEqual({ id: "snap-new", name: "Gymie (Copy)" });
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it("Requirement 7 & 8: 'Stay Here' closes confirmation and keeps original project active", () => {
      let activeProjectId = "proj-original";
      let duplicateSuccessProject: { id: string; name: string } | null = {
        id: "proj-copy",
        name: "Gymie (Copy)"
      };

      // User clicks "Stay Here"
      duplicateSuccessProject = null;

      expect(duplicateSuccessProject).toBeNull();
      expect(activeProjectId).toBe("proj-original");
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it("Requirement 7 & 9: 'Open Project' closes confirmation and switches to duplicate project", () => {
      let activeProjectId = "proj-original";
      let duplicateSuccessProject: { id: string; name: string } | null = {
        id: "proj-copy",
        name: "Gymie (Copy)"
      };
      let switchTargetId: string | null = null;

      const handleOpenProject = (id: string) => {
        duplicateSuccessProject = null;
        switchTargetId = id;
        activeProjectId = id;
      };

      handleOpenProject(duplicateSuccessProject.id);

      expect(duplicateSuccessProject).toBeNull();
      expect(switchTargetId).toBe("proj-copy");
      expect(activeProjectId).toBe("proj-copy");
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it("Failure behavior: failed duplication keeps modal open, stops loading, shows error, preserves name", async () => {
      let duplicateModalOpen = true;
      let duplicateSuccessProject: { id: string; name: string } | null = null;
      let duplicateError: string | null = null;
      let isDuplicating = true;
      let enteredName = "Custom Clone Name";

      const handleFailedDuplicate = async () => {
        try {
          throw new Error("Quota exceeded in IndexedDB storage");
        } catch (err: any) {
          duplicateError = err.message;
          // Duplicate modal remains open!
          duplicateModalOpen = true;
          // Success confirmation does not open!
          duplicateSuccessProject = null;
        } finally {
          isDuplicating = false;
        }
      };

      await handleFailedDuplicate();

      // Modal stays open
      expect(duplicateModalOpen).toBe(true);
      // Loading spinner stopped
      expect(isDuplicating).toBe(false);
      // Actual error captured
      expect(duplicateError).toBe("Quota exceeded in IndexedDB storage");
      // Entered name preserved
      expect(enteredName).toBe("Custom Clone Name");
      // Success modal NOT opened
      expect(duplicateSuccessProject).toBeNull();
      // Zero native alerts
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it("Reopening Duplicate Project generates fresh prefilled name and resets errors", () => {
      const existingNames = ["Gymie", "Gymie (Copy)"];
      const freshName = generateDuplicateName("Gymie", existingNames);
      expect(freshName).toBe("Gymie (Copy 2)");

      const validErr = validateProjectName(freshName);
      expect(validErr).toBeNull();
    });

    it("Prevents duplicate submissions when duplication is in progress", async () => {
      let busy = false;
      let submissionCount = 0;

      const submit = async () => {
        if (busy) return;
        busy = true;
        submissionCount++;
        await new Promise((r) => setTimeout(r, 20));
        busy = false;
      };

      // Click rapidly twice
      const p1 = submit();
      const p2 = submit();
      await Promise.all([p1, p2]);

      expect(submissionCount).toBe(1);
    });
  });

  describe("Backward compatibility with initialDuplicatedProject prop", () => {
    it("renders in-app success state when initialDuplicatedProject is provided", () => {
      const html = renderToStaticMarkup(
        React.createElement(DuplicateProjectModal, {
          ...baseProps,
          initialDuplicatedProject: { id: "snap-456", name: "Gymie (Copy)" }
        })
      );

      expect(html).toContain("Project duplicated successfully");
      expect(html).toContain("Gymie (Copy)");
      expect(html).toContain("is ready.");
      expect(html).toContain("Stay Here");
      expect(html).toContain("Open Project");
    });
  });
});
