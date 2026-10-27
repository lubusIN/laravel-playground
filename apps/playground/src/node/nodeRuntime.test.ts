import { describe, it, expect, vi, beforeEach } from "vitest";
import { NodeRuntimeManager } from "./nodeRuntime";

describe("NodeRuntimeManager", () => {
  let manager: NodeRuntimeManager;

  beforeEach(() => {
    manager = new NodeRuntimeManager();
  });

  it("initializes with idle status", () => {
    expect(manager.getStatus()).toBe("idle");
    expect(manager.isReady()).toBe(false);
  });

  it("throws clear error when crossOriginIsolated is false", async () => {
    // In node/vitest environment, window.crossOriginIsolated is typically falsy or undefined
    if (typeof window !== "undefined") {
      (window as any).crossOriginIsolated = false;
    }
    await expect(manager.ensureBooted()).rejects.toThrow(
      "Cross-Origin Isolation is not enabled. Vivari requires COOP ('same-origin') and COEP ('require-corp') headers."
    );
    expect(manager.getStatus()).toBe("error");
  });

  it("handles cancelCurrentCommand gracefully when no command is running", () => {
    expect(() => manager.cancelCurrentCommand()).not.toThrow();
  });

  it("transitions to disposed status on dispose()", async () => {
    await manager.dispose();
    expect(manager.getStatus()).toBe("disposed");
  });
});
