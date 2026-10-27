export type NodeRuntimeStatus = "idle" | "booting" | "ready" | "error" | "disposed";

export type NodeSpawnOptions = {
  cwd?: string;
  env?: Record<string, string>;
  signal?: AbortSignal;
  onOutput?: (chunk: string) => void;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
};

export type NodeExecutionResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
  output: string;
};

export type NodeRuntimeInfo = {
  nodeVersion: string;
  npmVersion: string;
  crossOriginIsolated: boolean;
};
