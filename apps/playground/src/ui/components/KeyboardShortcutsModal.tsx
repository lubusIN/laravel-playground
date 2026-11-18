import React, { useEffect } from "react";
import { ModalTitle } from "./ModalTitle";

export type KeyboardShortcutsModalProps = {
  open: boolean;
  onClose: () => void;
};

type ShortcutItem = {
  description: string;
  macKeys: string[];
  winKeys: string[];
};

type ShortcutCategory = {
  name: string;
  items: ShortcutItem[];
};

export function KeyboardShortcutsModal({ open, onClose }: KeyboardShortcutsModalProps) {
  const isMac = typeof navigator !== "undefined" && /Mac|iPod|iPhone|iPad/.test(navigator.platform);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const categories: ShortcutCategory[] = [
    {
      name: "Navigation & Search",
      items: [
        {
          description: "Quick file search",
          macKeys: ["⌘", "K"],
          winKeys: ["Ctrl", "K"]
        },
        {
          description: "Alternate file search",
          macKeys: ["⌘", "P"],
          winKeys: ["Ctrl", "P"]
        },
        {
          description: "Search code across project",
          macKeys: ["⌘", "⇧", "F"],
          winKeys: ["Ctrl", "Shift", "F"]
        },
        {
          description: "Search & Replace across project",
          macKeys: ["⌘", "⇧", "H"],
          winKeys: ["Ctrl", "Shift", "H"]
        },
        {
          description: "Toggle files sidebar",
          macKeys: ["⌘", "B"],
          winKeys: ["Ctrl", "B"]
        }
      ]
    },
    {
      name: "Editor",
      items: [
        {
          description: "Save file",
          macKeys: ["⌘", "S"],
          winKeys: ["Ctrl", "S"]
        },
        {
          description: "Find in file",
          macKeys: ["⌘", "F"],
          winKeys: ["Ctrl", "F"]
        },
        {
          description: "Replace in file",
          macKeys: ["⌥", "⌘", "F"],
          winKeys: ["Ctrl", "H"]
        }
      ]
    },
    {
      name: "File Explorer",
      items: [
        {
          description: "Navigate files & folders",
          macKeys: ["↑", "↓"],
          winKeys: ["↑", "↓"]
        },
        {
          description: "Expand or collapse folder",
          macKeys: ["→", "←"],
          winKeys: ["→", "←"]
        },
        {
          description: "Open file or toggle folder",
          macKeys: ["Enter"],
          winKeys: ["Enter"]
        },
        {
          description: "Rename selected item",
          macKeys: ["F2"],
          winKeys: ["F2"]
        },
        {
          description: "Delete selected item",
          macKeys: ["Delete"],
          winKeys: ["Delete"]
        }
      ]
    },
    {
      name: "Workspace",
      items: [
        {
          description: "Toggle terminal",
          macKeys: ["⌘", "`"],
          winKeys: ["Ctrl", "`"]
        },
        {
          description: "Close active overlay or panel",
          macKeys: ["Esc"],
          winKeys: ["Esc"]
        }
      ]
    }
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs animate-in fade-in duration-150 select-none"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="keyboard-shortcuts-title"
        className="flex w-full max-w-[480px] max-h-[85vh] flex-col overflow-hidden rounded-2xl bg-white text-[#171B24] shadow-2xl border border-[#DADDE2] animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#DADDE2] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#F5F6F8] text-[#171B24]">
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="2" y="4" width="20" height="16" rx="2" strokeLinecap="round" strokeLinejoin="round" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 8h.001M10 8h.001M14 8h.001M18 8h.001M6 12h.001M10 12h.001M14 12h.001M18 12h.001M8 16h8" />
              </svg>
            </div>
            <ModalTitle as="h3" id="keyboard-shortcuts-title">
              Keyboard Shortcuts
            </ModalTitle>
          </div>
          <button
            type="button"
            className="rounded-full p-1 text-[#667085] hover:bg-[#F5F6F8] hover:text-[#171B24] transition"
            onClick={onClose}
            aria-label="Close"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {categories.map((cat) => (
            <div key={cat.name} className="space-y-2">
              <div className="text-[11px] font-semibold text-[#667085] uppercase tracking-wider">
                {cat.name}
              </div>
              <div className="divide-y divide-[#DADDE2]/60 rounded-xl border border-[#DADDE2] bg-[#F5F6F8]/30">
                {cat.items.map((item) => {
                  const keys = isMac ? item.macKeys : item.winKeys;
                  return (
                    <div
                      key={item.description}
                      className="flex items-center justify-between px-3.5 py-2 text-[#171B24]"
                    >
                      <span className="font-medium text-[#171B24]">{item.description}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {keys.map((k, idx) => (
                          <kbd
                            key={idx}
                            className="inline-flex min-w-[20px] items-center justify-center rounded border border-[#DADDE2] bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#171B24] shadow-2xs"
                          >
                            {k}
                          </kbd>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#DADDE2] bg-[#F5F6F8] px-5 py-2.5 text-[11px] text-[#667085]">
          <span>Press <kbd className="rounded border border-[#DADDE2] bg-white px-1 py-0.2 text-[10px] text-[#171B24]">Esc</kbd> to close</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#DADDE2] bg-white px-3 py-1 text-xs font-medium text-[#171B24] hover:bg-slate-50 transition shadow-2xs"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

