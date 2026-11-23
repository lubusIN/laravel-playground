import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PlaygroundLogo, Logo, PlaygroundBrand } from "./Brand";

describe("Playground for Laravel Logo Specification", () => {
  it("renders Pure Prompt PlaygroundLogo with 24x24 viewBox, outline strokes, 2.5px stroke width, and no Laravel official mark", () => {
    const rendered = PlaygroundLogo({ className: "h-6 w-6 text-white" });
    expect(rendered.props.viewBox).toBe("0 0 24 24");
    expect(rendered.props.className).toContain("text-white");
    expect(rendered.props.strokeWidth).toBe(2.5);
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

  it("renders Large variant with 44px container, #0052FF background, 8px border radius, and 26px white icon", () => {
    const el = React.createElement(Logo, { size: "large" });
    const html = renderToStaticMarkup(el);

    // 44px container box with #0052FF background and 8px border-radius
    expect(html).toContain("w-[44px] h-[44px]");
    expect(html).toContain("bg-[#0052FF]");
    expect(html).toContain("rounded-[8px]");
    expect(html).toContain("border-radius:8px");

    // 26px white terminal icon with 2.5px stroke width
    expect(html).toContain("w-[26px] h-[26px]");
    expect(html).toContain("text-white");
    expect(html).toContain('stroke-width="2.5"');

    // Gap between container and wordmark is 12px (gap-3)
    expect(html).toContain("gap-3");

    // Two-line wordmark with breathing room: Playground (18px, 600) and for Laravel (13px, darker #6B7280)
    expect(html).toContain("text-[18px] leading-[22px]");
    expect(html).toContain("font-semibold text-black");
    expect(html).toContain("tracking-[-0.02em]");
    expect(html).toContain("Playground");

    expect(html).toContain("gap-[3px]");
    expect(html).toContain("text-[13px] leading-[17px]");
    expect(html).toContain("font-normal text-[#71717A]");
    expect(html).toContain("tracking-normal");
    expect(html).toContain("for Laravel");
  });

  it("renders Default and Small variants with matching proportional dimensions", () => {
    // Default variant: 36px box, 22px icon, 16px text
    const defaultHtml = renderToStaticMarkup(React.createElement(Logo, { size: "default" }));
    expect(defaultHtml).toContain("w-[36px] h-[36px]");
    expect(defaultHtml).toContain("w-[22px] h-[22px]");
    expect(defaultHtml).toContain("text-[16px] leading-[19px]");
    expect(defaultHtml).toContain("text-[12px] leading-[14px]");
    expect(defaultHtml).toContain("bg-[#0052FF]");
    expect(defaultHtml).toContain("rounded-[8px]");
    expect(defaultHtml).toContain("text-[#71717A]");

    // Small variant: 28px box, 17px icon, 14px text
    const smallHtml = renderToStaticMarkup(React.createElement(Logo, { size: "small" }));
    expect(smallHtml).toContain("w-[28px] h-[28px]");
    expect(smallHtml).toContain("w-[17px] h-[17px]");
    expect(smallHtml).toContain("text-[14px] leading-[17px]");
    expect(smallHtml).toContain("text-[11px] leading-[13px]");
    expect(smallHtml).toContain("bg-[#0052FF]");
    expect(smallHtml).toContain("rounded-[8px]");
    expect(smallHtml).toContain("text-[#71717A]");
  });

  it("supports icon-only mode for compact navigation and favicon-related use", () => {
    const iconOnlyEl = React.createElement(Logo, { iconOnly: true, size: "default" });
    const html = renderToStaticMarkup(iconOnlyEl);

    // Contains the blue container and SVG icon
    expect(html).toContain("w-[36px] h-[36px]");
    expect(html).toContain("bg-[#0052FF]");
    expect(html).toContain("w-[22px] h-[22px]");
    expect(html).toContain("text-white");

    // Does NOT render wordmark text in icon-only mode
    expect(html).not.toContain("Playground");
    expect(html).not.toContain("for Laravel");
  });

  it("maintains backwards compatibility with PlaygroundBrand alias and legacy variants", () => {
    const brandFull = renderToStaticMarkup(React.createElement(PlaygroundBrand, { variant: "full" }));
    expect(brandFull).toContain("w-[44px] h-[44px]");
    expect(brandFull).toContain("Playground");
    expect(brandFull).toContain("for Laravel");

    const brandCompact = renderToStaticMarkup(React.createElement(PlaygroundBrand, { variant: "compact" }));
    expect(brandCompact).toContain("w-[36px] h-[36px]");
    expect(brandCompact).toContain("Playground");

    const brandIcon = renderToStaticMarkup(React.createElement(PlaygroundBrand, { variant: "icon" }));
    expect(brandIcon).toContain("bg-[#0052FF]");
    expect(brandIcon).not.toContain("for Laravel");
  });

  it("keeps Playground text black and for Laravel text #71717A in both light and dark mode", () => {
    const html = renderToStaticMarkup(React.createElement(Logo, { size: "large" }));
    expect(html).toContain("text-black dark:text-black");
    expect(html).toContain("text-[#71717A] dark:text-[#71717A]");
  });
});
