import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, BUTTON_RADIUS_CLASS, BUTTON_RADIUS_TOKEN } from "./Button";

describe("Shared Button component & Design Token", () => {
  it("exports standardized 8px button token references", () => {
    expect(BUTTON_RADIUS_CLASS).toBe("rounded-button");
    expect(BUTTON_RADIUS_TOKEN).toContain("var(--button-radius, 8px)");
  });

  it("renders with rounded-button class by default", () => {
    const html = renderToStaticMarkup(
      React.createElement(Button, { className: "px-4 py-2" }, "Click me")
    );
    expect(html).toContain("rounded-button");
    expect(html).toContain("Click me");
  });

  it("merges custom classes cleanly while preserving rounded-button", () => {
    const html = renderToStaticMarkup(
      React.createElement(Button, { className: "bg-[#EF3028] text-white" }, "Create Project")
    );
    expect(html).toContain("rounded-button");
    expect(html).toContain("bg-[#EF3028]");
  });
});

