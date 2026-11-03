import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Playground Typography Configuration", () => {
  const rootDir = path.resolve(__dirname, "../../");
  const stylesPath = path.resolve(__dirname, "styles.css");
  const htmlPath = path.resolve(rootDir, "index.html");
  const tailwindPath = path.resolve(rootDir, "tailwind.config.ts");
  const headersPath = path.resolve(rootDir, "public/_headers");
  const fontsDir = path.resolve(rootDir, "public/fonts");

  it("does not include external CDN or Google Fonts links in HTML or CSS", () => {
    const html = fs.readFileSync(htmlPath, "utf-8");
    const css = fs.readFileSync(stylesPath, "utf-8");

    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).not.toContain("fonts.gstatic.com");
    expect(css).not.toContain("fonts.googleapis.com");
    expect(css).not.toContain("fonts.gstatic.com");
  });

  it("preloads critical WOFF2 font assets in index.html", () => {
    const html = fs.readFileSync(htmlPath, "utf-8");

    expect(html).toContain('<link rel="preload" href="/fonts/Inter-Regular.woff2" as="font" type="font/woff2" crossorigin');
    expect(html).toContain('<link rel="preload" href="/fonts/JetBrainsMono-Regular.woff2" as="font" type="font/woff2" crossorigin');
  });

  it("declares local WOFF2 font faces with font-display: swap for Inter and JetBrains Mono", () => {
    const css = fs.readFileSync(stylesPath, "utf-8");

    // Inter weights
    expect(css).toContain('font-family: "Inter"');
    expect(css).toContain('src: url("/fonts/Inter-Regular.woff2") format("woff2")');
    expect(css).toContain('src: url("/fonts/Inter-Medium.woff2") format("woff2")');
    expect(css).toContain('src: url("/fonts/Inter-SemiBold.woff2") format("woff2")');
    expect(css).toContain('src: url("/fonts/Inter-Bold.woff2") format("woff2")');

    // JetBrains Mono weights
    expect(css).toContain('font-family: "JetBrains Mono"');
    expect(css).toContain('src: url("/fonts/JetBrainsMono-Regular.woff2") format("woff2")');
    expect(css).toContain('src: url("/fonts/JetBrainsMono-Medium.woff2") format("woff2")');
    expect(css).toContain('src: url("/fonts/JetBrainsMono-SemiBold.woff2") format("woff2")');

    // font-display: swap
    const swapMatches = (css.match(/font-display:\s*swap;/g) || []).length;
    expect(swapMatches).toBeGreaterThanOrEqual(7);
  });

  it("defines centralized CSS custom properties --font-ui and --font-code", () => {
    const css = fs.readFileSync(stylesPath, "utf-8");

    expect(css).toContain('--font-ui: "Inter"');
    expect(css).toContain('--font-code: "JetBrains Mono"');
  });

  it("configures Tailwind to map sans to --font-ui and mono to --font-code", () => {
    const tailwindConfig = fs.readFileSync(tailwindPath, "utf-8");

    expect(tailwindConfig).toContain('"var(--font-ui)"');
    expect(tailwindConfig).toContain('"var(--font-code)"');
  });

  it("contains all 7 required local WOFF2 font files in public/fonts", () => {
    const requiredFiles = [
      "Inter-Regular.woff2",
      "Inter-Medium.woff2",
      "Inter-SemiBold.woff2",
      "Inter-Bold.woff2",
      "JetBrainsMono-Regular.woff2",
      "JetBrainsMono-Medium.woff2",
      "JetBrainsMono-SemiBold.woff2"
    ];

    for (const file of requiredFiles) {
      const filePath = path.join(fontsDir, file);
      expect(fs.existsSync(filePath), `Font file ${file} should exist in public/fonts`).toBe(true);
      const stat = fs.statSync(filePath);
      expect(stat.size).toBeGreaterThan(10000); // Valid WOFF2 binary
    }
  });

  it("configures public/_headers with CORS and immutable caching for /fonts/*", () => {
    const headers = fs.readFileSync(headersPath, "utf-8");

    expect(headers).toContain("/fonts/*");
    expect(headers).toContain("Cross-Origin-Resource-Policy: cross-origin");
    expect(headers).toContain("Access-Control-Allow-Origin: *");
    expect(headers).toContain("Cache-Control: public, max-age=31536000, immutable");
  });
});

