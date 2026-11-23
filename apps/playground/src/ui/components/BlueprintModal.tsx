import React, { useMemo, useState } from "react";
import type { PlaygroundApi, PlaygroundStatus } from "../../php/client";
import { ModalTitle } from "./ModalTitle";

export function BlueprintModal({
  open,
  api,
  status,
  onClose,
  onRunArtisan
}: {
  open: boolean;
  api: PlaygroundApi | null;
  status: PlaygroundStatus | null;
  onClose: () => void;
  onRunArtisan?: (cmd: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<string | null>(null);

  const blueprintData = useMemo(() => {
    return {
      name: "Playground for Laravel Blueprint",
      version: "1.0",
      landingPage: "/",
      preferredVersions: {
        php: "8.3",
        laravel: status?.mode === "laravel" ? "12.x" : "stub"
      },
      phpExtensions: [
        "pdo_sqlite",
        "mbstring",
        "openssl",
        "tokenizer",
        "xml",
        "ctype",
        "json",
        "filter",
        "hash"
      ],
      environment: {
        APP_NAME: "Playground for Laravel",
        APP_ENV: "local",
        APP_DEBUG: "true",
        APP_KEY: "base64:...",
        DB_CONNECTION: "sqlite",
        DB_DATABASE: "/workspace/database/database.sqlite",
        MAIL_MAILER: "log",
        CACHE_STORE: "array",
        SESSION_DRIVER: "cookie"
      },
      steps: [
        {
          step: "setLandingPage",
          url: "/"
        },
        {
          step: "runArtisan",
          command: "migrate --force",
          description: "Run default database migrations"
        },
        {
          step: "runArtisan",
          command: "route:list",
          description: "List registered application routes"
        }
      ]
    };
  }, [status]);

  const jsonString = useMemo(() => JSON.stringify(blueprintData, null, 2), [blueprintData]);

  if (!open) return null;

  async function copyJson() {
    try {
      await navigator.clipboard.writeText(jsonString);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }

  function downloadJson() {
    const blob = new Blob([jsonString], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "laravel-playground-blueprint.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function executeSteps() {
    if (!api) return;
    setRunning(true);
    setRunResult(null);
    const outputs: string[] = [];
    try {
      for (const step of blueprintData.steps) {
        if (step.step === "runArtisan" && step.command) {
          outputs.push(`$ php artisan ${step.command}`);
          const parts = step.command.split(" ");
          const res = await api.runArtisan(parts);
          if (res.stdout) outputs.push(res.stdout);
          if (res.stderr) outputs.push(res.stderr);
        }
      }
      setRunResult(outputs.join("\n") || "All steps completed successfully.");
    } catch (e) {
      setRunResult(outputs.join("\n") + "\nError: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        className="mt-10 flex max-h-[85vh] w-full max-w-[780px] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#1e2028] text-slate-100 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-500/20 text-red-400">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M4 7c0-1.1.9-2 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7z" />
                <path d="M9 11l-2 2 2 2" />
                <path d="M15 11l2 2-2 2" />
              </svg>
            </div>
            <div>
              <ModalTitle className="text-white">Playground Blueprint</ModalTitle>
              <p className="text-xs text-slate-400">Declarative configuration defining the playground runtime & boot steps</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white transition"
              onClick={copyJson}
            >
              {copied ? "Copied!" : "Copy JSON"}
            </button>
            <button
              className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white transition"
              onClick={downloadJson}
            >
              Download
            </button>
            <button
              className="rounded-lg border border-transparent p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition"
              onClick={onClose}
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-5 space-y-4">
          <div className="rounded-lg border border-white/10 bg-[#16181f] p-4">
            <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
              <span className="font-mono text-[11px] text-red-400">blueprint.json</span>
              <span>JSON Schema v1.0</span>
            </div>
            <pre className="font-mono text-xs leading-5 text-slate-300 overflow-auto max-h-[300px]">
              {jsonString}
            </pre>
          </div>

          {runResult ? (
            <div className="rounded-lg border border-white/10 bg-[#16181f] p-4">
              <div className="mb-1 text-xs font-medium text-slate-300">Step Execution Output:</div>
              <pre className="font-mono text-xs text-slate-400 whitespace-pre-wrap max-h-[160px] overflow-auto">
                {runResult}
              </pre>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between border-t border-white/10 bg-[#191b22] px-5 py-3 text-xs">
          <span className="text-slate-400">Execute steps to run migrations and test boot commands.</span>
          <div className="flex items-center gap-2">
            <button
              className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition"
              onClick={onClose}
            >
              Close
            </button>
            <button
              className="rounded-lg bg-[#ff2d20] px-3 py-1.5 font-medium text-white hover:bg-[#e02619] disabled:opacity-50 transition"
              disabled={!api || running}
              onClick={executeSteps}
            >
              {running ? "Executing Steps…" : "Run Blueprint Steps"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
