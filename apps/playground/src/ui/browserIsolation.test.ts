import { describe, expect, it } from "vitest";
import { browserIsolationMessage } from "./browserIsolation";

const isolatedResponse = {
  secureContext: true,
  sharedArrayBuffer: true,
  openerPolicy: "same-origin",
  embedderPolicy: "require-corp"
};

describe("browser isolation diagnostics", () => {
  it("identifies an insecure origin", () => {
    expect(browserIsolationMessage({ ...isolatedResponse, secureContext: false })).toContain("HTTPS or localhost");
  });

  it("identifies missing response headers", () => {
    expect(browserIsolationMessage({ ...isolatedResponse, openerPolicy: null })).toContain("Cross-Origin-Opener-Policy");
    expect(browserIsolationMessage({ ...isolatedResponse, embedderPolicy: null })).toContain("Cross-Origin-Embedder-Policy");
  });

  it("distinguishes unavailable browser support from a stale tab", () => {
    expect(browserIsolationMessage({ ...isolatedResponse, sharedArrayBuffer: false })).toContain("SharedArrayBuffer");
    expect(browserIsolationMessage(isolatedResponse)).toContain("Hard reload");
  });
});
