import React, { useEffect, useState } from "react";
import type { NetworkingMode } from "../../networking/networkPolicy";

export interface NetworkPermissionPromptState {
  kind: "access" | "write";
  projectId: string;
  projectName: string;
  requestedMode: NetworkingMode;
  requestedOrigins: string[];
  method?: string;
  sampleUrl?: string;
}

export interface NetworkPermissionModalProps {
  prompt: NetworkPermissionPromptState | null;
  onAllowAccess: (options: {
    mode: NetworkingMode;
    allowedOrigins: string[];
    remember: boolean;
  }) => void;
  onDenyAccess: (remember: boolean) => void;
  onAllowWrite: (remember: boolean) => void;
  onDenyWrite: () => void;
}

export function NetworkPermissionModal({
  prompt,
  onAllowAccess,
  onDenyAccess,
  onAllowWrite,
  onDenyWrite,
}: NetworkPermissionModalProps) {
  const [remember, setRemember] = useState(true);

  useEffect(() => {
    setRemember(true);
  }, [prompt?.projectId, prompt?.kind]);

  if (!prompt) return null;

  const effectiveMode: NetworkingMode =
    prompt.requestedMode === "restricted" && prompt.requestedOrigins.length > 0
      ? "restricted"
      : "public";

  if (prompt.kind === "write") {
    let targetOrigin = prompt.sampleUrl || "external server";
    try {
      if (prompt.sampleUrl) targetOrigin = new URL(prompt.sampleUrl).origin;
    } catch { }

    return (
      <div
        data-testid="network-permission-modal"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      >
        <div className="w-full max-w-[440px] rounded-xl border border-zinc-200 bg-white p-5 shadow-xl text-zinc-900">
          <h2 className="text-sm font-semibold text-zinc-900">
            Allow external write request?
          </h2>
          <p className="mt-1.5 text-xs text-zinc-600 leading-relaxed">
            <span className="font-medium text-zinc-900">{prompt.projectName}</span> attempted an outbound{" "}
            <span className="font-mono font-semibold text-zinc-900">{prompt.method || "POST"}</span> request to{" "}
            <span className="font-mono text-zinc-800">{targetOrigin}</span>. Read access does not automatically permit external write operations.
          </p>

          <label className="mt-4 flex items-center gap-2 text-xs text-zinc-600 select-none cursor-pointer">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="rounded border-zinc-300 text-[var(--brand-primary)] focus:ring-[var(--brand-primary)]"
            />
            <span>Remember write permission for this project</span>
          </label>

          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onDenyWrite}
              className="rounded-lg border border-zinc-200 bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition cursor-pointer"
            >
              Keep Blocked
            </button>
            <button
              type="button"
              onClick={() => onAllowWrite(remember)}
              className="rounded-lg bg-[var(--brand-primary)] px-3.5 py-1.5 text-xs font-medium text-[var(--brand-primary-foreground)] hover:opacity-90 transition cursor-pointer"
            >
              Allow External Writes
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="network-permission-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-[460px] rounded-xl border border-zinc-200 bg-white p-5 shadow-xl text-zinc-900">
        <h2 className="text-sm font-semibold text-zinc-900">
          Allow outbound networking?
        </h2>
        <p className="mt-1.5 text-xs text-zinc-600 leading-relaxed">
          <span className="font-medium text-zinc-900">{prompt.projectName}</span> is requesting outbound internet access
          {effectiveMode === "restricted"
            ? " to the following approved origins:"
            : " to load public web resources and APIs (private networks and localhost remain blocked)."}
        </p>

        {effectiveMode === "restricted" && prompt.requestedOrigins.length > 0 ? (
          <ul className="mt-2.5 max-h-28 overflow-y-auto rounded-lg border border-zinc-200 bg-zinc-50 p-2.5 text-[11px] font-mono text-zinc-700 space-y-1">
            {prompt.requestedOrigins.map((origin) => (
              <li key={origin}>{origin}</li>
            ))}
          </ul>
        ) : null}

        {prompt.sampleUrl ? (
          <div className="mt-2.5 rounded-md bg-zinc-50 border border-zinc-200 px-2.5 py-1.5 text-[11px] text-zinc-500 font-mono truncate" title={prompt.sampleUrl}>
            Requested: {prompt.sampleUrl}
          </div>
        ) : null}

        <label className="mt-4 flex items-center gap-2 text-xs text-zinc-600 select-none cursor-pointer">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="rounded border-zinc-300 text-[var(--brand-primary)] focus:ring-[var(--brand-primary)]"
          />
          <span>Remember this preference for this project</span>
        </label>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => onDenyAccess(remember)}
            className="rounded-lg border border-zinc-200 bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition cursor-pointer"
          >
            Keep Disabled
          </button>
          <button
            type="button"
            onClick={() =>
              onAllowAccess({
                mode: effectiveMode,
                allowedOrigins: prompt.requestedOrigins,
                remember,
              })
            }
            className="rounded-lg bg-[var(--brand-primary)] px-3.5 py-1.5 text-xs font-medium text-[var(--brand-primary-foreground)] hover:opacity-90 transition cursor-pointer"
          >
            Allow Networking
          </button>
        </div>
      </div>
    </div>
  );
}

