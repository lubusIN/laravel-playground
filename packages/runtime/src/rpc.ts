export type RpcRequest =
  | { id: string; type: "runtime/status" }
  | { id: string; type: "fs/list"; path: string }
  | { id: string; type: "fs/readText"; path: string }
  | { id: string; type: "fs/writeText"; path: string; text: string }
  | { id: string; type: "artisan/run"; args: string[] }
  | { id: string; type: "workspace/reset" }
  | { id: string; type: "workspace/exportZip" };

export type RpcOk<T> = { id: string; ok: true; result: T };
export type RpcErr = { id: string; ok: false; error: string };
export type RpcResponse<T> = RpcOk<T> | RpcErr;

export type FsEntry = { name: string; path: string; type: "file" | "dir" };

export type StatusResult = {
  ready: boolean;
  hasRootfsZip: boolean;
  mode: "laravel" | "stub";
};

export type ArtisanResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};
