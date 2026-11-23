import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PlaygroundLogo, Logo, PlaygroundBrand } from "./Brand";

describe("Playground for Laravel Logo — Runway / Slide (#01) Specification", () => {
  it("renders Runway / Slide PlaygroundLogo with 48x48 viewBox, Bézier ascending curve, separate lower stroke, and 5.5 stroke width", () => {
    const rendered = PlaygroundLogo({ className: "h-6 w-6 text-white" });
    expect(rendered.props.viewBox).toBe("0 0 48 48");
    expect(rendered.props.className).toContain("text-white");
    expect(rendered.props.strokeWidth).toBe(5.5);
    expect(rendered.props.strokeLinecap).toBe("round");
    expect(rendered.props.strokeLinejoin).toBe("round");

    const html = renderToStaticMarkup(rendered);
    // Contains Runway / Slide Bézier curve and lower horizontal stroke
    expect(html).toContain("M 9 33 H 16 C 23.5 33, 24.5 15, 32 15 H 39");
    expect(html).toContain("M 27 33 H 39");
    // Does NOT contain old >_ or Laravel marks
    expect(html).not.toContain("M4.5 7l6 5-6 5");
    expect(html).not.toContain("M17.2 5.633");
  });

  it("renders Large variant with 44px container, #0052FF background, 8px border radius, and ~30px white icon", () => {
    const el = React.createElement(Logo, { size: "large" });
    const html = renderToStaticMarkup(el);

    // 44px container box with #0052FF background and 8px border-radius
    expect(html).toContain("w-[44px] h-[44px]");
    expect(html).toContain("bg-[#0052FF]");
    expect(html).toContain("border-radius:8px");

    // ~30px white Runway icon with 5.5 stroke width
    expect(html).toContain("w-[30px] h-[30px]");
    expect(html).toContain("text-white");
    expect(html).toContain('stroke-width="5.5"');

    // Gap between container and wordmark is 12px (gap-3)
    expect(html).toContain("gap-3");

    // Two-line wordmark: Playground (18px, weight 600) and for Laravel (14px, weight 500, #52525B)
    expect(html).toContain("text-[18px] leading-[22px]");
    expect(html).toContain("font-semibold text-black");
    expect(html).toContain("tracking-[-0.02em]");
    expect(html).toContain("Playground");

    expect(html).toContain("gap-[3px]");
    expect(html).toContain("text-[14px] leading-[18px]");
    expect(html).toContain("font-medium text-[#52525B]");
    expect(html).toContain("tracking-normal");
    expect(html).toContain("for Laravel");
  });

  it("renders Default and Small variants with matching proportional dimensions", () => {
    // Default variant: 36px box, 24px icon, 16px text
    const defaultHtml = renderToStaticMarkup(React.createElement(Logo, { size: "default" }));
    expect(defaultHtml).toContain("w-[36px] h-[36px]");
    expect(defaultHtml).toContain("w-[24px] h-[24px]");
    expect(defaultHtml).toContain("text-[16px] leading-[20px]");
    expect(defaultHtml).toContain("text-[13px] leading-[16px]");
    expect(defaultHtml).toContain("bg-[#0052FF]");
    expect(defaultHtml).toContain("border-radius:8px");
    expect(defaultHtml).toContain("text-[#52525B]");

    // Small variant: 28px box, 18px icon, 14px text
    const smallHtml = renderToStaticMarkup(React.createElement(Logo, { size: "small" }));
    expect(smallHtml).toContain("w-[28px] h-[28px]");
    expect(smallHtml).toContain("w-[18px] h-[18px]");
    expect(smallHtml).toContain("text-[14px] leading-[17px]");
    expect(smallHtml).toContain("text-[11px] leading-[14px]");
    expect(smallHtml).toContain("bg-[#0052FF]");
    expect(smallHtml).toContain("border-radius:6px");
    expect(smallHtml).toContain("text-[#52525B]");
  });

  it("supports icon-only mode for compact navigation and favicon-related use", () => {
    const iconOnlyEl = React.createElement(Logo, { iconOnly: true, size: "default" });
    const html = renderToStaticMarkup(iconOnlyEl);

    // Contains the blue container and SVG icon
    expect(html).toContain("w-[36px] h-[36px]");
    expect(html).toContain("bg-[#0052FF]");
    expect(html).toContain("w-[24px] h-[24px]");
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

  it("keeps Playground text black in both light and dark mode and preserves #52525B secondary hierarchy", () => {
    const html = renderToStaticMarkup(React.createElement(Logo, { size: "large" }));
    expect(html).toContain("text-black dark:text-black");
    expect(html).toContain("text-[#52525B]");
  });
});
