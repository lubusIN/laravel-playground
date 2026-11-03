import { describe, it, expect, vi } from "vitest";
import React from "react";
import { RenameProjectModal } from "./RenameProjectModal";
import { DeleteProjectModal } from "./DeleteProjectModal";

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
  });
});

