import { Vivari } from "@vivari/core";
import type { NodeRuntimeStatus, NodeSpawnOptions, NodeExecutionResult, NodeRuntimeInfo } from "./types";

export class NodeRuntimeManager {
  private vivari: Vivari | null = null;
  private status: NodeRuntimeStatus = "idle";
  private bootPromise: Promise<Vivari> | null = null;
  private currentProcess: { kill: () => void } | null = null;

  getStatus(): NodeRuntimeStatus {
    return this.status;
  }

  isReady(): boolean {
    return this.status === "ready" && this.vivari !== null;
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
    this.bootPromise = (async () => {
      try {
        console.log("[NodeRuntime] Booting Vivari (serviceWorkerUrl: false)...");
        const instance = await Vivari.boot({
          serviceWorkerUrl: false,
          timeout: 60000,
        });
        this.vivari = instance;
        this.status = "ready";
        console.log("[NodeRuntime] Vivari booted successfully!");
        return instance;
      } catch (err) {
        this.status = "error";
        this.vivari = null;
        console.error("[NodeRuntime] Boot failed:", err);
        throw err;
      } finally {
        this.bootPromise = null;
      }
    })();

    return this.bootPromise;
  }

  async spawn(
    command: string,
    args: string[] = [],
    options: NodeSpawnOptions = {}
  ): Promise<NodeExecutionResult> {
    const vivari = await this.ensureBooted();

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
      const exitCode = await proc.exit;
      await streamPromise;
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
      this.currentProcess = null;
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
    const nodeRes = await this.spawn("node", ["--version"]);
    const npmRes = await this.spawn("npm", ["--version"]);
    return {
      nodeVersion: nodeRes.stdout.trim(),
      npmVersion: npmRes.stdout.trim(),
      crossOriginIsolated: typeof window !== "undefined" ? window.crossOriginIsolated : false,
    };
  }

  async cleanProject(): Promise<void> {
    if (!this.vivari) return;
    try {
      if (await this.vivari.fs.exists("/project")) {
        await this.vivari.fs.rm("/project", { recursive: true });
        console.log("[NodeRuntime] Cleaned /project filesystem");
      }
    } catch (e) {
      console.warn("[NodeRuntime] cleanProject error:", e);
    }
  }

  async reboot(): Promise<Vivari> {
    this.cancelCurrentCommand();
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

  async dispose(): Promise<void> {
    this.cancelCurrentCommand();
    if (this.vivari) {
      try {
        this.vivari.teardown();
      } catch (e) {
        console.warn("[NodeRuntime] Teardown error:", e);
      }
      this.vivari = null;
    }
    this.status = "disposed";
  }
}

export const nodeRuntime = new NodeRuntimeManager();
