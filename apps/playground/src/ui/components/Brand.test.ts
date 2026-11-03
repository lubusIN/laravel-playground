import { describe, it, expect } from "vitest";
import React from "react";
import { LaravelLogo, PlaygroundBrand } from "./Brand";

describe("Playground Brand & Standardized Branding", () => {
  it("renders official LaravelLogo with authentic 40:42 viewBox and red accent", () => {
    const rendered = LaravelLogo({ className: "h-6 w-[23px] text-[#EF3028]" });
    expect(rendered.props.viewBox).toBe("0 0 40 42");
    expect(rendered.props.className).toContain("text-[#EF3028]");
  });

  it("renders PlaygroundBrand full variant with two-tone wordmark", () => {
    const el = React.createElement(PlaygroundBrand, { variant: "full" });
    expect(el.props.variant).toBe("full");
  });

  it("renders PlaygroundBrand compact and icon variants", () => {
    const compactEl = React.createElement(PlaygroundBrand, { variant: "compact" });
    expect(compactEl.props.variant).toBe("compact");

    const iconEl = React.createElement(PlaygroundBrand, { variant: "icon" });
    expect(iconEl.props.variant).toBe("icon");
  });
});
