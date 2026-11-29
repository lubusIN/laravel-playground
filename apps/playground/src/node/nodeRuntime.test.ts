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

  it("refuses teardown and switching until the complete project operation finishes", async () => {
    let finish!: () => void;
    const pending = manager.runProjectOperation(() => new Promise<void>(resolve => { finish = resolve; }));
    expect(manager.reserveProjectSwitch()).toBeNull();
    expect(await manager.dispose()).toBe(false);
    finish();
    await pending;
    const release = manager.reserveProjectSwitch();
    expect(release).not.toBeNull();
    await expect(manager.runProjectOperation(async () => {})).rejects.toThrow("Node is busy");
    release?.();
    expect(await manager.dispose()).toBe(true);
  });

  it("blocks teardown after process exit until its output stream drains", async () => {
    let startReading!: () => void;
    const reading = new Promise<void>(resolve => { startReading = resolve; });
    let finishReading!: () => void;
    const drained = new Promise<void>(resolve => { finishReading = resolve; });
    const output = (async function* () {
      startReading();
      await drained;
      yield "tail output";
    })();
    vi.spyOn(manager, "ensureBooted").mockResolvedValue({
      spawn: async () => ({ exit: Promise.resolve(0), output, stdout: [], stderr: [] }),
    } as unknown as Awaited<ReturnType<typeof manager.ensureBooted>>);

    const command = manager.spawn("node", ["--version"]);
    await reading;
    expect(manager.reserveProjectSwitch()).toBeNull();
    expect(await manager.dispose()).toBe(false);

    finishReading();
    await expect(command).resolves.toMatchObject({ exitCode: 0, output: "tail output" });
    expect(await manager.dispose()).toBe(true);
  });
});
