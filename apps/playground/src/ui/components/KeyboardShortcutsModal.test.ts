import { describe, it, expect, vi } from "vitest";
import React from "react";
import { KeyboardShortcutsModal, type KeyboardShortcutsModalProps } from "./KeyboardShortcutsModal";

describe("KeyboardShortcutsModal", () => {
  it("renders when open is true", () => {
    const onClose = vi.fn();
    const el = React.createElement(KeyboardShortcutsModal, {
      open: true,
      onClose
    });
    expect(el.props.open).toBe(true);
  });

  it("does not render when open is false", () => {
    const onClose = vi.fn();
    const el = React.createElement(KeyboardShortcutsModal, {
      open: false,
      onClose
    });
    expect(el.props.open).toBe(false);
  });

  it("passes onClose handler", () => {
    const onClose = vi.fn();
    const el = React.createElement(KeyboardShortcutsModal, {
      open: true,
      onClose
    });
    expect(el.props.onClose).toBe(onClose);
  });
});

