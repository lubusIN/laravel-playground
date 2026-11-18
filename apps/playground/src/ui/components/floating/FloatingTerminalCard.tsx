import React from "react";
import type { PlaygroundApi } from "../../../php/client";
import { Terminal } from "../Terminal";

export function FloatingTerminalCard({
  api,
  onClose,
  onReloadPreview,
  initialCommand,
  projectId,
  onOpenFile
}: {
  api: PlaygroundApi | null;
  onClose: () => void;
  onReloadPreview: () => void;
  initialCommand?: string;
  projectId?: string;
  onOpenFile?: (filePath: string, line?: number) => void;
}) {
  return (
    <div
      className="fixed bottom-[156px] left-1/2 -translate-x-1/2 z-40 w-[840px] max-w-[95vw] h-[520px] max-h-[calc(100vh-175px)] bg-white text-[#171717] rounded-2xl shadow-[0_20px_60px_-15px_rgba(0,0,0,0.3)] border border-[#E5E5E5] overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150 font-sans"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {api ? (
        <Terminal
          api={api}
          onAfterRun={onReloadPreview}
          onClose={onClose}
          initialCommand={initialCommand}
          projectId={projectId}
          onOpenFile={onOpenFile}
        />
      ) : (
        <div className="p-6 text-xs text-[#6B6B6B]">Playground API initializing...</div>
      )}
    </div>
  );
}
