import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ResetDemoModal } from "./ResetDemoModal";

describe("ResetDemoModal", () => {
  it("renders confirmation dialog, progress state, and error recovery state", () => {
    const closedHtml = renderToStaticMarkup(
      React.createElement(ResetDemoModal, {
        open: false,
        phase: "confirm",
        stepMessage: "",
        progressPercent: null,
        errorMessage: null,
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      })
    );
    expect(closedHtml).toBe("");

    const confirmHtml = renderToStaticMarkup(
      React.createElement(ResetDemoModal, {
        open: true,
        phase: "confirm",
        stepMessage: "",
        progressPercent: null,
        errorMessage: null,
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      })
    );
    expect(confirmHtml).toContain("Reset demo?");
    expect(confirmHtml).toContain("Toolbar preferences and Playground settings will be preserved.");
    expect(confirmHtml).toContain(">Cancel<");
    expect(confirmHtml).toContain(">Reset demo<");

    const resettingHtml = renderToStaticMarkup(
      React.createElement(ResetDemoModal, {
        open: true,
        phase: "resetting",
        stepMessage: "Downloading release (42%)",
        progressPercent: 42,
        errorMessage: null,
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      })
    );
    expect(resettingHtml).toContain("Resetting demo…");
    expect(resettingHtml).toContain("Downloading release (42%)");
    expect(resettingHtml).toContain("width:42%");

    const errorHtml = renderToStaticMarkup(
      React.createElement(ResetDemoModal, {
        open: true,
        phase: "error",
        stepMessage: "",
        progressPercent: null,
        errorMessage: "Network unreachable. Your existing workspace was preserved.",
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      })
    );
    expect(errorHtml).toContain("Could not reset demo");
    expect(errorHtml).toContain("Network unreachable. Your existing workspace was preserved.");
    expect(errorHtml).toContain(">Close<");
    expect(errorHtml).toContain(">Retry<");

    const projectConfirmHtml = renderToStaticMarkup(
      React.createElement(ResetDemoModal, {
        open: true,
        phase: "confirm",
        stepMessage: "",
        progressPercent: null,
        errorMessage: null,
        resetLabel: "Reset project",
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      })
    );
    expect(projectConfirmHtml).toContain("Reset project?");
    expect(projectConfirmHtml).toContain("restore the project workspace");
    expect(projectConfirmHtml).toContain(">Reset project<");
  });
});

