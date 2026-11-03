import { describe, it, expect } from "vitest";
import React from "react";
import { ModalTitle, MODAL_TITLE_CLASS } from "./ModalTitle";

describe("ModalTitle component", () => {
  it("exports standardized modal heading classes matching Inter 16px 600 weight 24px line-height", () => {
    expect(MODAL_TITLE_CLASS).toContain("font-sans");
    expect(MODAL_TITLE_CLASS).toContain("text-[16px]");
    expect(MODAL_TITLE_CLASS).toContain("font-semibold");
    expect(MODAL_TITLE_CLASS).toContain("leading-[24px]");
    expect(MODAL_TITLE_CLASS).toContain("text-[#171717]");
    expect(MODAL_TITLE_CLASS).toContain("tracking-normal");
  });

  it("renders with default h2 element and standardized classes", () => {
    const el = ModalTitle({ children: "Create New Project" });
    expect(el.type).toBe("h2");
    expect(el.props.className).toContain("font-sans");
    expect(el.props.className).toContain("text-[16px]");
    expect(el.props.className).toContain("font-semibold");
    expect(el.props.className).toContain("leading-[24px]");
    expect(el.props.className).toContain("text-[#171717]");
    expect(el.props.children).toBe("Create New Project");
  });

  it("supports polymorphic 'as' prop (h3, h1, div)", () => {
    const h3El = ModalTitle({ as: "h3", children: "Delete Project?" });
    expect(h3El.type).toBe("h3");
    expect(h3El.props.className).toContain("text-[16px]");

    const divEl = ModalTitle({ as: "div", children: "Diff" });
    expect(divEl.type).toBe("div");
  });

  it("passes through accessibility attributes such as id", () => {
    const el = ModalTitle({
      id: "delete-project-title",
      children: "Delete Project?"
    });
    expect(el.props.id).toBe("delete-project-title");
  });

  it("merges custom className additions cleanly", () => {
    const el = ModalTitle({
      className: "truncate custom-marker",
      children: "Snapshots"
    });
    expect(el.props.className).toContain("text-[16px]");
    expect(el.props.className).toContain("truncate");
    expect(el.props.className).toContain("custom-marker");
  });
});

