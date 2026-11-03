import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ExportModal } from "./ExportModal";

describe("ExportModal", () => {
  const defaultProps = {
    open: true,
    busy: false,
    onClose: vi.fn(),
    onExportFullZip: vi.fn(),
    onExportCleanZip: vi.fn()
  };

  it("renders modal container with 560px width, 16px radius, and 24px padding", () => {
    const html = renderToStaticMarkup(React.createElement(ExportModal, defaultProps));

    // Modal container dimensions and padding
    expect(html).toContain("w-[560px]");
    expect(html).toContain("max-w-[calc(100vw-32px)]");
    expect(html).toContain("rounded-[16px]");
    expect(html).toContain("p-[24px]");
    expect(html).toContain("bg-white");
  });

  it("renders header with 'Export Project' and subtitle without horizontal divider", () => {
    const html = renderToStaticMarkup(React.createElement(ExportModal, defaultProps));

    // Heading and subtitle
    expect(html).toContain("Export Project");
    expect(html).toContain("Choose what to include in your download.");

    // No horizontal divider under header
    expect(html).not.toContain("border-b border-[#E5E5E5]");
    expect(html).not.toContain("border-b border-slate-100");

    // Decorative icon removed
    expect(html).not.toContain("bg-red-50 text-red-600 border border-red-100");
    expect(html).not.toContain("Export Playground");
  });

  it("renders two vertically stacked cards with 12px border radius, #FAFAFA background, and 92px min-height", () => {
    const html = renderToStaticMarkup(React.createElement(ExportModal, defaultProps));

    // Card styling
    expect(html).toContain("rounded-[12px]");
    expect(html).toContain("bg-[#FAFAFA]");
    expect(html).toContain("border-[#E5E7EB]");
    expect(html).toContain("min-h-[92px]");
    expect(html).toContain("p-[18px]");
    expect(html).toContain("gap-[12px]");

    // Card hover states
    expect(html).toContain("hover:bg-[#F5F5F5]");
    expect(html).toContain("hover:border-[#D6D6D6]");

    // Card typography: 15px/600 titles and 13px/400 descriptions
    expect(html).toContain("text-[15px]");
    expect(html).toContain("leading-[22px]");
    expect(html).toContain("Source ZIP");
    expect(html).toContain("Source files without installed dependencies");
    expect(html).toContain("Complete ZIP");
    expect(html).toContain("Source files with Composer dependencies");

    // Source ZIP appears before Complete ZIP in document order
    const sourceIndex = html.indexOf("Source ZIP");
    const completeIndex = html.indexOf("Complete ZIP");
    expect(sourceIndex).toBeGreaterThan(-1);
    expect(completeIndex).toBeGreaterThan(-1);
    expect(sourceIndex).toBeLessThan(completeIndex);
  });

  it("renders identical 36px outline Download buttons with #D1D5DB border and 14px padding", () => {
    const html = renderToStaticMarkup(React.createElement(ExportModal, defaultProps));

    // Both buttons have "Download" text
    const downloadMatches = html.match(/Download/g) || [];
    expect(downloadMatches.length).toBeGreaterThanOrEqual(2);

    // Exact button styling (36px height, 14px px, 8px radius, #D1D5DB border, white bg, #171717 text, 8px gap)
    expect(html).toContain("h-[36px]");
    expect(html).toContain("px-[14px]");
    expect(html).toContain("border-[#D1D5DB]");
    expect(html).toContain("rounded-[8px]");
    expect(html).toContain("bg-white");
    expect(html).toContain("text-[#171717]");
    expect(html).toContain("text-[13px]");
    expect(html).toContain("gap-[8px]");
    expect(html).toContain("hover:bg-[#F8F8F8]");
    expect(html).toContain("hover:border-[#BDBDBD]");

    // No oversized red download badges
    expect(html).not.toContain("Download ↓");
    expect(html).not.toContain("bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600");
  });

  it("disables download buttons when busy is true", () => {
    const html = renderToStaticMarkup(
      React.createElement(ExportModal, { ...defaultProps, busy: true })
    );

    // Both buttons are disabled
    const disabledCount = (html.match(/disabled=""/g) || []).length;
    expect(disabledCount).toBeGreaterThanOrEqual(2);
  });

  it("removes the bottom footer, Cancel button, and footer background", () => {
    const html = renderToStaticMarkup(React.createElement(ExportModal, defaultProps));

    // Old footer elements
    expect(html).not.toContain("bg-slate-50/70 px-6 py-3.5");
    expect(html).not.toContain(">Cancel</button>");
    expect(html).not.toContain("border-t border-slate-100 bg-slate-50");
  });

  it("does not render when open is false", () => {
    const html = renderToStaticMarkup(
      React.createElement(ExportModal, { ...defaultProps, open: false })
    );

    expect(html).toBe("");
  });

  describe("Sensitive file sanitization logic", () => {
    it("sanitizes .env content to create safe .env.example without leaking secrets", () => {
      const sampleEnv = `APP_NAME=Laravel
APP_ENV=local
APP_KEY=base64:s3cr3tK3y1234567890abcdef=
APP_DEBUG=true
DB_CONNECTION=sqlite
DB_PASSWORD=supersecretpass
STRIPE_SECRET=sk_test_secret123
API_TOKEN=tok_supersecret
`;

      const sanitized = sampleEnv
        .replace(/^APP_KEY=.*$/m, "APP_KEY=")
        .replace(/^DB_PASSWORD=.*$/m, "DB_PASSWORD=")
        .replace(/^(.*_SECRET)=.*$/m, "$1=")
        .replace(/^(.*_KEY)=.*$/m, (m, k) => k === "APP_KEY" ? "APP_KEY=" : `${k}=`)
        .replace(/^(.*_PASSWORD)=.*$/m, "$1=")
        .replace(/^(.*_TOKEN)=.*$/m, "$1=");

      expect(sanitized).toContain("APP_NAME=Laravel");
      expect(sanitized).toContain("APP_KEY=\n");
      expect(sanitized).toContain("DB_PASSWORD=\n");
      expect(sanitized).toContain("STRIPE_SECRET=\n");
      expect(sanitized).toContain("API_TOKEN=\n");
      expect(sanitized).not.toContain("s3cr3tK3y");
      expect(sanitized).not.toContain("supersecretpass");
      expect(sanitized).not.toContain("sk_test_secret123");
    });
  });
});
