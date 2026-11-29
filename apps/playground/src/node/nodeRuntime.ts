import { Vivari } from "@vivari/core";
import type { NodeRuntimeStatus, NodeSpawnOptions, NodeExecutionResult, NodeRuntimeInfo } from "./types";

const profiling = import.meta.env.VITE_PLAYGROUND_PROFILE_PHP === "true";

export function profileNode(event: string, data: Record<string, unknown>) {
  if (profiling) window.dispatchEvent(new CustomEvent("lp:node-profile", { detail: { event, ...data } }));
}

export class NodeRuntimeManager {
  private vivari: Vivari | null = null;
  private status: NodeRuntimeStatus = "idle";
  private bootPromise: Promise<Vivari> | null = null;
  private currentProcess: { kill: () => void } | null = null;
  private activeSpawns = 0;
  private projectOperation = false;
  private switchingProject = false;

  getStatus(): NodeRuntimeStatus {
    return this.status;
  }

  isReady(): boolean {
    return this.status === "ready" && this.vivari !== null;
  }

  isBusy(): boolean {
    return this.projectOperation || this.switchingProject || this.activeSpawns > 0 || this.bootPromise !== null;
  }

  async runProjectOperation<T>(operation: () => Promise<T>): Promise<T> {
    if (this.projectOperation || this.switchingProject) {
      throw new Error("Node is busy with another workspace operation. Try again when it finishes.");
    }
    this.projectOperation = true;
    try {
      return await operation();
    } finally {
      this.projectOperation = false;
    }
  }

  reserveProjectSwitch(): (() => void) | null {
    if (this.isBusy()) return null;
    this.switchingProject = true;
    return () => { this.switchingProject = false; };
  }

  async ensureBooted(): Promise<Vivari> {
    if (this.vivari && this.status === "ready") {
      return this.vivari;
    }
    if (this.bootPromise) {
      return this.bootPromise;
    }

    const isIsolated =
      typeof window !== "undefined"
        ? Boolean(window.crossOriginIsolated)
        : typeof self !== "undefined"
        ? Boolean((self as any).crossOriginIsolated)
        : false;

    if (!isIsolated) {
      this.status = "error";
      throw new Error(
        "Cross-Origin Isolation is not enabled. Vivari requires COOP ('same-origin') and COEP ('require-corp') headers."
      );
    }

    this.status = "booting";
    const started = performance.now();
    this.bootPromise = (async () => {
      try {
        console.log("[NodeRuntime] Booting Vivari (serviceWorkerUrl: false)...");
        const instance = await Vivari.boot({
          serviceWorkerUrl: false,
          timeout: 60000,
        });
        this.vivari = instance;
        this.status = "ready";
        profileNode("boot", { durationMs: performance.now() - started });
        console.log("[NodeRuntime] Vivari booted successfully!");
        return instance;
      } catch (err) {
        this.status = "error";
        this.vivari = null;
        console.error("[NodeRuntime] Boot failed:", err);
        throw err;
      }
    })().finally(() => {
      this.bootPromise = null;
    });

    return this.bootPromise;
  }

  async spawn(
    command: string,
    args: string[] = [],
    options: NodeSpawnOptions = {}
  ): Promise<NodeExecutionResult> {
    if (this.switchingProject) throw new Error("Wait for the project switch to finish before running Node commands.");
    this.activeSpawns++;
    try {
      return await this.spawnAndDrain(command, args, options);
    } finally {
      this.activeSpawns--;
    }
  }

  private async spawnAndDrain(command: string, args: string[], options: NodeSpawnOptions): Promise<NodeExecutionResult> {
    options.signal?.throwIfAborted();
    const vivari = await this.ensureBooted();
    options.signal?.throwIfAborted();
    const started = performance.now();
    const action = [command, ...args.slice(0, 2)].join(" ");
    profileNode("command-start", { action });

    let stdout = "";
    let stderr = "";
    let output = "";

    const proc = await vivari.spawn(command, args, {
      cwd: options.cwd || "/project",
      env: options.env,
      signal: options.signal,
    });

    this.currentProcess = proc;

    // Stream output concurrently
    const readOutput = async () => {
      try {
        for await (const chunk of proc.output) {
          output += chunk;
          options.onOutput?.(chunk);
        }
      } catch {
        // Stream ended or cancelled
      }
    };

    const readStdout = async () => {
      try {
        for await (const chunk of proc.stdout) {
          stdout += chunk;
          options.onStdout?.(chunk);
        }
      } catch {}
    };

    const readStderr = async () => {
      try {
        for await (const chunk of proc.stderr) {
          stderr += chunk;
          options.onStderr?.(chunk);
        }
      } catch {}
    };

    const streamPromise = Promise.all([readOutput(), readStdout(), readStderr()]);

    try {
      const exitCode = await proc.exit.finally(() => streamPromise);
      profileNode("command-end", { action, exitCode, durationMs: performance.now() - started });
      return {
        exitCode: exitCode ?? 0,
        stdout,
        stderr,
        output,
      };
    } finally {
      if (this.currentProcess === proc) {
        this.currentProcess = null;
      }
    }
  }

  cancelCurrentCommand(): void {
    if (this.currentProcess) {
      console.log("[NodeRuntime] Cancelling active process...");
      try {
        this.currentProcess.kill();
      } catch (e) {
        console.warn("[NodeRuntime] Kill error:", e);
      }
    }
  }

  getFs() {
    if (!this.vivari) {
      throw new Error("Node runtime is not booted. Call ensureBooted() first.");
    }
    return this.vivari.fs;
  }

  async getInfo(): Promise<NodeRuntimeInfo> {
    await this.ensureBooted();
    const nodeRes = await this.spawn("node", ["--version"], { cwd: "/" });
    const npmRes = await this.spawn("npm", ["--version"], { cwd: "/" });
    return {
      nodeVersion: nodeRes.stdout.trim(),
      npmVersion: npmRes.stdout.trim(),
      crossOriginIsolated: typeof window !== "undefined" ? window.crossOriginIsolated : false,
    };
  }

  async cleanProject(): Promise<void> {
    if (this.projectOperation || this.activeSpawns || this.bootPromise) {
      throw new Error("Wait for active Node work before clearing the project.");
    }
    if (!this.vivari) return;
    this.projectOperation = true;
    try {
      if (await this.vivari.fs.exists("/project")) {
        await this.vivari.fs.rm("/project", { recursive: true });
        console.log("[NodeRuntime] Cleaned /project filesystem");
      }
    } catch (e) {
      console.warn("[NodeRuntime] cleanProject error:", e);
      throw e;
    } finally {
      this.projectOperation = false;
    }
  }

  async reboot(): Promise<Vivari> {
    if (this.activeSpawns || this.bootPromise || this.switchingProject) {
      throw new Error("Wait for active Node commands to finish before restarting the runtime.");
    }
    if (this.vivari) {
      try {
        this.vivari.teardown();
      } catch (e) {
        console.warn("[NodeRuntime] Teardown error:", e);
      }
      this.vivari = null;
    }
    this.status = "idle";
    return this.ensureBooted();
  }

  async dispose(): Promise<boolean> {
    if (this.activeSpawns || this.bootPromise || this.projectOperation || this.switchingProject) return false;
    const hadRuntime = this.vivari !== null;
    if (this.vivari) {
      try {
        this.vivari.teardown();
      } catch (e) {
        console.warn("[NodeRuntime] Teardown error:", e);
        return false;
      }
      this.vivari = null;
    }
    this.status = "disposed";
    profileNode("dispose", { hadRuntime });
    return true;
  }
}

export const nodeRuntime = new NodeRuntimeManager();
