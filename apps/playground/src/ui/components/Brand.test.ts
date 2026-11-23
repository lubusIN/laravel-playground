import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PlaygroundLogo, PlaygroundBrand } from "./Brand";

describe("Playground Brand & Standardized Branding", () => {
  it("renders Pure Prompt PlaygroundLogo with 24x24 viewBox, outline strokes, and no Laravel official mark", () => {
    const rendered = PlaygroundLogo({ className: "h-6 w-6 text-[#171717]" });
    expect(rendered.props.viewBox).toBe("0 0 24 24");
    expect(rendered.props.className).toContain("text-[#171717]");
    expect(rendered.props.strokeWidth).toBe(2);
    expect(rendered.props.strokeLinecap).toBe("round");
    expect(rendered.props.strokeLinejoin).toBe("round");

    const html = renderToStaticMarkup(rendered);
    // Contains chevron and cursor path coordinates
    expect(html).toContain("M4.5 7l6 5-6 5");
    expect(html).toContain("M13.5 17h6");
    // Does NOT contain official Laravel isometric cube coordinates
    expect(html).not.toContain("M17.2 5.633");
    expect(html).not.toContain("#EF3028");
  });

  it("renders PlaygroundBrand full variant with 'Playground for Laravel' two-tone wordmark", () => {
    const el = React.createElement(PlaygroundBrand, { variant: "full" });
    const html = renderToStaticMarkup(el);

    expect(html).toContain("Playground");
    expect(html).toContain("for Laravel");
    expect(html).toContain("font-semibold text-[#171717]");
    expect(html).toContain("font-normal text-[#71717A]");
  });

  it("renders PlaygroundBrand compact and icon variants", () => {
    const compactEl = React.createElement(PlaygroundBrand, { variant: "compact" });
    const compactHtml = renderToStaticMarkup(compactEl);
    expect(compactHtml).toContain("Playground");
    expect(compactHtml).toContain("for Laravel");
    expect(compactHtml).toContain("text-[14px]");

    const iconEl = React.createElement(PlaygroundBrand, { variant: "icon" });
    const iconHtml = renderToStaticMarkup(iconEl);
    expect(iconHtml).toContain("viewBox=\"0 0 24 24\"");
    expect(iconHtml).not.toContain("for Laravel");
  });

  it("scales cleanly and supports light and dark themes using monochrome currentColor", () => {
    const rendered16 = renderToStaticMarkup(React.createElement(PlaygroundLogo, { className: "h-4 w-4 text-current" }));
    expect(rendered16).toContain("h-4 w-4");
    expect(rendered16).toContain("stroke=\"currentColor\"");

    const rendered32 = renderToStaticMarkup(React.createElement(PlaygroundLogo, { className: "h-8 w-8 text-white" }));
    expect(rendered32).toContain("h-8 w-8");
  });
});
