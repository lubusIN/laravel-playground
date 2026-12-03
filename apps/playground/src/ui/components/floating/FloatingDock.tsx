import React, { useEffect, useRef, useState } from "react";
import {
  STANDARD_DEPLOYMENT_FEATURES,
  type DeploymentFeatures,
} from "../../../setup/deploymentConfig";
import { PlaygroundLogo } from "../Brand";

export type FloatingPanelKind =
  | "terminal"
  | "site-settings"
  | "config"
  | "packages"
  | "logs"
  | "database"
  | "blueprint"
  | "email"
  | "playgrounds"
  | "export"
  | "api-tester"
  | null;

export function FloatingDock({
  previewPath,
  onNavigate,
  onReload,
  autoSaveStatus,
  dirty,
  onSave,
  view,
  onToggleLayout,
  onSetPreview,
  onSetEditor,
  activePanel,
  setActivePanel,
  onReset,
  onDuplicate,
  onOpenImport,
  onNewProject,
  onOpenLocalFolder,
  filesOpen,
  onToggleFiles,
  activeComposerOp,
  features = STANDARD_DEPLOYMENT_FEATURES,
}: {
  previewPath: string;
  onNavigate: (path: string) => void;
  onReload: () => void;
  autoSaveStatus: "saved" | "saving" | "unsaved" | "failed";
  dirty: boolean;
  onSave: () => void;
  view: "preview" | "code" | "split";
  onToggleLayout: () => void;
  onSetPreview?: () => void;
  onSetEditor?: () => void;
  activePanel: FloatingPanelKind;
  setActivePanel: React.Dispatch<React.SetStateAction<FloatingPanelKind>>;
  onReset: () => void;
  onDuplicate: () => void;
  onOpenImport: () => void;
  onNewProject?: () => void;
  onOpenLocalFolder?: () => void;
  filesOpen?: boolean;
  onToggleFiles?: () => void;
  activeComposerOp?: import("../../composer/composer-output-parser").ComposerOperationState | null;
  features?: DeploymentFeatures;
}) {
  const canShowNewMenu =
    features.createProject ||
    features.duplicateProject ||
    features.importProject ||
    (features.localFolderSync && Boolean(onOpenLocalFolder));
  const canShowToolsGroup =
    features.snapshots ||
    features.configSettings ||
    features.packages ||
    features.apiTester ||
    features.exportProject;
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [addressDraft, setAddressDraft] = useState<string | null>(null);
  const newMenuRef = useRef<HTMLDivElement | null>(null);
  const newButtonRef = useRef<HTMLButtonElement | null>(null);
  const dockRef = useRef<HTMLElement | null>(null);
  const toolsGroupRef = useRef<HTMLDivElement | null>(null);
  const restoreButtonRef = useRef<HTMLButtonElement | null>(null);
  const morphIconRef = useRef<HTMLDivElement | null>(null);
  const suppressClickRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [dockPosition, setDockPosition] = useState<"center" | "left" | "right">(() => {
    try {
      const saved = localStorage.getItem("lp:dock:position");
      return saved === "left" || saved === "right" ? saved : "center";
    } catch {
      return "center";
    }
  });
  const isDocked = dockPosition === "left" || dockPosition === "right";
  const [minimized, setMinimized] = useState(() => {
    try {
      return localStorage.getItem("lp:dock:minimized") === "true";
    } catch {
      return false;
    }
  });

  function resetDragStyles() {
    const nav = dockRef.current;
    const icon = restoreButtonRef.current;
    const morph = morphIconRef.current;
    if (nav) {
      nav.style.transition = "";
      nav.style.transform = "";
      nav.style.opacity = "";
    }
    if (icon) {
      icon.style.transition = "";
      icon.style.transform = "";
      icon.style.opacity = "";
    }
    if (morph) {
      morph.style.transition = "";
      morph.style.transform = "";
      morph.style.opacity = "";
    }
  }

  function updateDockPosition(next: "center" | "left" | "right", moveFocus = false) {
    setNewMenuOpen(false);
    if (next !== "center") {
      setActivePanel(null);
    }
    resetDragStyles();
    setDockPosition(next);
    try {
      localStorage.setItem("lp:dock:position", next);
    } catch {}
    if (moveFocus) {
      requestAnimationFrame(() => {
        if (next === "center") {
          dockRef.current?.focus();
        } else {
          restoreButtonRef.current?.focus();
        }
      });
    }
  }

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  function handleDockPointerDown(e: React.PointerEvent<HTMLElement>) {
    if (isDocked) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target && ["INPUT", "TEXTAREA", "SELECT", "OPTION"].includes(target.tagName)) return;

    const captureTarget = e.currentTarget;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const nav = dockRef.current;
    const morph = morphIconRef.current;
    if (!nav) return;

    const dockRect = nav.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const dockDistance = Math.min(220, Math.max(90, viewportWidth * 0.2));
    const maxOffset = Math.max(80, (viewportWidth - dockRect.width) / 2 + dockRect.width * 0.35);

    let dragging = false;
    let rafId = 0;
    let latestDx = 0;
    let snapTarget: "center" | "left" | "right" = "center";

    const updateSnapTarget = (dx: number) => {
      const clampedX = Math.max(-maxOffset, Math.min(maxOffset, dx));
      const absX = Math.abs(clampedX);
      const progress = Math.min(1, Math.max(0, (absX - 18) / Math.max(1, dockDistance - 18)));
      // Hysteresis prevents flickering when hovering near the docking threshold.
      if (snapTarget === "center") {
        if (progress >= 0.68) snapTarget = clampedX < 0 ? "left" : "right";
      } else if (progress <= 0.45) {
        snapTarget = "center";
      } else {
        snapTarget = clampedX < 0 ? "left" : "right";
      }
      return { clampedX, progress };
    };

    const applyFrame = () => {
      rafId = 0;
      const { clampedX, progress } = updateSnapTarget(latestDx);
      const scale = 1 - progress * 0.45;
      nav.style.transition = "none";
      nav.style.transform = `translate3d(calc(-50% + ${clampedX}px), 0, 0) scale(${scale})`;
      nav.style.opacity = String(Math.max(0.15, 1 - progress * 0.85));

      if (morph) {
        morph.style.transition = "none";
        morph.style.transform = `translate3d(calc(-50% + ${clampedX}px), 0, 0) scale(${0.75 + progress * 0.25})`;
        morph.style.opacity = String(Math.max(0, (progress - 0.15) / 0.85));
      }
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      latestDx = moveEvent.clientX - startX;
      if (!dragging && Math.abs(latestDx) < 6) return;
      if (!dragging) {
        dragging = true;
        suppressClickRef.current = true;
        setNewMenuOpen(false);
        try {
          captureTarget.setPointerCapture(pointerId);
        } catch {}
      }
      updateSnapTarget(latestDx);
      if (!rafId) {
        rafId = requestAnimationFrame(applyFrame);
      }
    };

    const finishDrag = (cancelled: boolean) => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      dragCleanupRef.current = null;
      try {
        if (captureTarget.hasPointerCapture(pointerId)) {
          captureTarget.releasePointerCapture(pointerId);
        }
      } catch {}

      if (!dragging) return;
      if (!cancelled && snapTarget !== "center") {
        updateDockPosition(snapTarget);
      } else {
        nav.style.transition = "transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out";
        nav.style.transform = "translate3d(-50%, 0, 0) scale(1)";
        nav.style.opacity = "1";
        if (morph) {
          morph.style.transition = "transform 200ms ease-out, opacity 160ms ease-out";
          morph.style.transform = "translate3d(-50%, 0, 0) scale(0.75)";
          morph.style.opacity = "0";
        }
        window.setTimeout(resetDragStyles, 250);
      }
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    };

    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      finishDrag(false);
    };
    const onCancel = () => finishDrag(true);

    dragCleanupRef.current = () => finishDrag(true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  function handleDockedIconPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (!isDocked) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;

    const captureTarget = e.currentTarget;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const icon = restoreButtonRef.current;
    if (!icon) return;

    const dir = dockPosition === "left" ? 1 : -1;
    const maxPull = Math.min(220, Math.max(90, window.innerWidth * 0.25));
    let dragging = false;
    let rafId = 0;
    let latestDx = 0;
    let shouldRestore = false;

    const updateRestoreTarget = (dx: number) => {
      const towardsCenter = Math.max(0, Math.min(maxPull, dx * dir));
      const tx = towardsCenter * dir;
      const progress = Math.min(1, towardsCenter / Math.max(64, maxPull * 0.55));
      if (!shouldRestore && progress >= 0.65) shouldRestore = true;
      else if (shouldRestore && progress <= 0.4) shouldRestore = false;
      return { tx, progress };
    };

    const applyFrame = () => {
      rafId = 0;
      const { tx, progress } = updateRestoreTarget(latestDx);
      icon.style.transition = "none";
      icon.style.transform = `translate3d(${tx}px, 0, 0) scale(${1 + progress * 0.15})`;
      icon.style.opacity = String(1 - progress * 0.25);
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      latestDx = moveEvent.clientX - startX;
      if (!dragging && Math.abs(latestDx) < 6) return;
      if (!dragging) {
        dragging = true;
        suppressClickRef.current = true;
        try {
          captureTarget.setPointerCapture(pointerId);
        } catch {}
      }
      updateRestoreTarget(latestDx);
      if (!rafId) {
        rafId = requestAnimationFrame(applyFrame);
      }
    };

    const finishDrag = (cancelled: boolean) => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      dragCleanupRef.current = null;
      try {
        if (captureTarget.hasPointerCapture(pointerId)) {
          captureTarget.releasePointerCapture(pointerId);
        }
      } catch {}

      if (!dragging) return;
      if (!cancelled && shouldRestore) {
        updateDockPosition("center");
      } else {
        icon.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out";
        icon.style.transform = "translate3d(0, 0, 0) scale(1)";
        icon.style.opacity = "1";
        window.setTimeout(resetDragStyles, 230);
      }
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    };

    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      finishDrag(false);
    };
    const onCancel = () => finishDrag(true);

    dragCleanupRef.current = () => finishDrag(true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  function handleDockKeyDown(e: React.KeyboardEvent<HTMLElement>) {
    const target = e.target as HTMLElement | null;
    if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
    if (e.altKey && e.key === "ArrowLeft") {
      e.preventDefault();
      updateDockPosition("left", true);
    } else if (e.altKey && e.key === "ArrowRight") {
      e.preventDefault();
      updateDockPosition("right", true);
    }
  }

  const [transitioning, setTransitioning] = useState(false);
  const transitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function toggleMinimized() {
    setNewMenuOpen(false);
    setTransitioning(true);
    if (transitionTimerRef.current) {
      clearTimeout(transitionTimerRef.current);
    }
    setMinimized((curr) => {
      const next = !curr;
      try {
        localStorage.setItem("lp:dock:minimized", String(next));
      } catch {}
      if (next) {
        setActivePanel(null);
      }
      return next;
    });
    transitionTimerRef.current = setTimeout(() => {
      setTransitioning(false);
    }, 350);
  }

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current) {
        clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!newMenuOpen) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        newMenuRef.current &&
        !newMenuRef.current.contains(target) &&
        newButtonRef.current &&
        !newButtonRef.current.contains(target)
      ) {
        setNewMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setNewMenuOpen(false);
        newButtonRef.current?.focus();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("touchstart", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("touchstart", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [newMenuOpen]);

  useEffect(() => {
    if (!toolsExpanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const activeEl = document.activeElement;
        if (toolsGroupRef.current && activeEl && toolsGroupRef.current.contains(activeEl)) {
          setToolsExpanded(false);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [toolsExpanded]);

  function togglePanel(panel: NonNullable<FloatingPanelKind>) {
    setNewMenuOpen(false);
    setActivePanel((curr) => (curr === panel ? null : panel));
  }

  const cornerPositionClass =
    dockPosition === "left"
      ? "left-[max(0.875rem,env(safe-area-inset-left))]"
      : "right-[max(0.875rem,env(safe-area-inset-right))]";

  return (
    <>
      <div
        ref={morphIconRef}
        aria-hidden="true"
        style={{ transform: "translate3d(-50%, 0, 0) scale(0.75)", opacity: 0 }}
        className="fixed bottom-[max(0.875rem,env(safe-area-inset-bottom))] left-1/2 z-40 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#121212]/95 backdrop-blur-md text-slate-100 border border-white/15 shadow-[0_20px_60px_rgba(0,0,0,0.65)] pointer-events-none select-none will-change-transform"
      >
        <PlaygroundLogo className="h-5 w-5 text-white" strokeWidth={5.5} />
      </div>

      <button
        ref={restoreButtonRef}
        type="button"
        aria-label="Restore Playground toolbar"
        title="Restore Playground toolbar"
        aria-expanded={!isDocked}
        aria-controls="playground-floating-toolbar"
        data-dock-position={dockPosition}
        onPointerDown={handleDockedIconPointerDown}
        onClick={() => {
          if (suppressClickRef.current) return;
          updateDockPosition("center", true);
        }}
        style={{ touchAction: "pan-y" }}
        className={`fixed bottom-[max(0.875rem,env(safe-area-inset-bottom))] ${cornerPositionClass} z-40 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#121212]/95 backdrop-blur-md text-slate-100 border border-white/10 shadow-[0_20px_60px_rgba(0,0,0,0.65)] hover:bg-[#1b1b1b] hover:border-white/25 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] transition-all duration-250 ease-out select-none will-change-transform ${
          isDocked
            ? "opacity-100 scale-100 translate-y-0 visible cursor-grab active:cursor-grabbing"
            : "opacity-0 scale-90 translate-y-2 pointer-events-none invisible"
        }`}
      >
        <PlaygroundLogo className="h-5 w-5 text-white" strokeWidth={5.5} />
      </button>

      <nav
        id="playground-floating-toolbar"
        ref={dockRef}
        tabIndex={-1}
        aria-label="Playground Toolbar (drag horizontally to dock, or press Alt+Left or Alt+Right)"
        aria-hidden={isDocked}
        onPointerDown={handleDockPointerDown}
        onKeyDown={handleDockKeyDown}
        onClickCapture={(e) => {
          if (suppressClickRef.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        style={{
          touchAction: "pan-y",
        }}
        className={`fixed bottom-[max(0.875rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-40 w-max max-w-[calc(100vw-1.5rem-env(safe-area-inset-left)-env(safe-area-inset-right))] bg-[#121212]/95 backdrop-blur-md text-slate-100 rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.65)] border border-white/10 flex flex-col select-none origin-bottom cursor-grab active:cursor-grabbing will-change-transform transition-all duration-250 ease-out ${
          isDocked
            ? "opacity-0 scale-75 translate-y-2 pointer-events-none invisible"
            : "opacity-100 scale-100 translate-y-0 visible"
        }`}
      >
        {/* New Project Floating Menu Modal */}
        {canShowNewMenu && newMenuOpen ? (
          <div
            ref={newMenuRef}
            id="new-project-menu"
            className="absolute bottom-full left-0 mb-3 z-50 w-min max-w-[94vw] overflow-hidden rounded-2xl border border-slate-200 bg-white p-2 text-slate-800 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 text-xs animate-in fade-in zoom-in-95 duration-150 select-none font-sans"
            role="menu"
            aria-label="New project options"
            onMouseDown={(e) => e.stopPropagation()}
          >
            {features.createProject ? (
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-slate-800 hover:bg-slate-50 transition group"
                role="menuitem"
                onClick={() => {
                  setNewMenuOpen(false);
                  if (onNewProject) {
                    onNewProject();
                  } else {
                    onReset();
                  }
                }}
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-50 text-[#ff2d20] group-hover:bg-red-100/70 transition shrink-0">
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                  </svg>
                </div>
                <div className="min-w-0 whitespace-nowrap">
                  <div className="text-xs font-semibold text-slate-900">New Project</div>
                  <div className="text-[11px] text-slate-500">Create a new Laravel project</div>
                </div>
              </button>
            ) : null}

            {features.duplicateProject ? (
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-slate-800 hover:bg-slate-50 transition group"
                role="menuitem"
                onClick={() => {
                  setNewMenuOpen(false);
                  onDuplicate();
                }}
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700 group-hover:bg-slate-200/70 transition shrink-0">
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect width="13" height="13" x="9" y="9" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                </div>
                <div className="min-w-0 whitespace-nowrap">
                  <div className="text-xs font-semibold text-slate-900">Duplicate Current</div>
                  <div className="text-[11px] text-slate-500">Clone workspace into snapshots</div>
                </div>
              </button>
            ) : null}

            {(features.createProject || features.duplicateProject) &&
            (features.importProject || (features.localFolderSync && onOpenLocalFolder)) ? (
              <div className="my-1 border-t border-slate-100" />
            ) : null}

            {features.importProject ? (
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-slate-800 hover:bg-slate-50 transition group"
                role="menuitem"
                onClick={() => {
                  setNewMenuOpen(false);
                  onOpenImport();
                }}
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700 group-hover:bg-slate-200/70 transition shrink-0">
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5" />
                  </svg>
                </div>
                <div className="min-w-0 whitespace-nowrap">
                  <div className="text-xs font-semibold text-slate-900">Import ZIP</div>
                  <div className="text-[11px] text-slate-500">Load workspace archive</div>
                </div>
              </button>
            ) : null}

            {features.localFolderSync && onOpenLocalFolder ? (
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-slate-800 hover:bg-slate-50 transition group"
                role="menuitem"
                onClick={() => {
                  setNewMenuOpen(false);
                  onOpenLocalFolder();
                }}
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600 group-hover:bg-blue-100/70 transition shrink-0">
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z" />
                  </svg>
                </div>
                <div className="min-w-0 whitespace-nowrap">
                  <div className="text-xs font-semibold text-slate-900">Open Local Folder</div>
                  <div className="text-[11px] text-slate-500">Live two-way local sync</div>
                </div>
              </button>
            ) : null}
          </div>
        ) : null}

      {/* Row 1: Address Bar & Status */}
      <div className="flex items-center gap-2 px-3.5 py-2 w-full">
        {/* Reload Preview Button */}
        <button
          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white transition shrink-0"
          title="Reload preview"
          onClick={onReload}
        >
          <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
          </svg>
        </button>

        {/* Address Pill */}
        <div className="flex flex-1 min-w-0 items-center rounded-lg border border-white/10 bg-[#2e333d] px-3.5 py-1.5 focus-within:border-[var(--brand-primary)] focus-within:ring-1 focus-within:ring-[var(--brand-primary-ring)] transition shadow-inner">
          <input
            className="w-full min-w-0 bg-transparent text-[13px] text-slate-100 placeholder-slate-400 outline-none"
            value={addressDraft ?? previewPath}
            onChange={(e) => setAddressDraft(e.target.value)}
            onBlur={() => setAddressDraft(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onNavigate(e.currentTarget.value);
                setAddressDraft(null);
              }
            }}
            placeholder="/hello-from-playground/"
            title="Preview path (Press Enter to navigate)"
          />
        </div>

        {/* Right side items */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Layout Toggle Button */}
          {features.splitView || features.codeEditor ? (
            <button
              className={`flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 transition ${
                view === "split"
                  ? "bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]"
                  : "bg-[#2e333d] text-slate-300 hover:bg-white/10 hover:text-white"
              }`}
              title={
                view === "preview"
                  ? "Open Code Editor"
                  : view === "split"
                    ? "Toggle Preview Pane (Maximize Code Editor)"
                    : "Toggle Preview Pane (Split View)"
              }
              onClick={onToggleLayout}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect width="18" height="14" x="3" y="5" rx="2" />
                <path d="M12 5v14" />
              </svg>
            </button>
          ) : null}

          {/* Minimize / Expand Row 2 Toggle Button */}
          <button
            className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-all duration-200 ${
              minimized
                ? "border-red-500/40 bg-red-500/10 text-red-400 hover:bg-red-500/20 hover:text-red-300"
                : "border-white/10 bg-[#2e333d] text-slate-300 hover:bg-white/10 hover:text-white"
            }`}
            title={minimized ? "Expand toolbar actions" : "Minimize toolbar actions"}
            aria-label={minimized ? "Expand toolbar actions" : "Minimize toolbar actions"}
            aria-expanded={!minimized}
            onClick={() => {
              setNewMenuOpen(false);
              toggleMinimized();
            }}
          >
            <svg
              className={`h-4 w-4 transform transition-transform duration-300 ease-in-out ${
                minimized ? "rotate-180" : "rotate-0"
              }`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
            </svg>
          </button>
        </div>
      </div>

      {/* Row 2: Playground Toolbar Icons Collapsible Drawer */}
      <div
        style={{
          display: "grid",
          gridTemplateRows: minimized ? "0fr" : "1fr",
          transition: "grid-template-rows 300ms cubic-bezier(0.4, 0, 0.2, 1)",
        }}
      >
        <div
          className={`min-h-0 ${minimized || transitioning ? "overflow-hidden" : "overflow-visible"}`}
          onTransitionEnd={(e) => {
            if (e.target === e.currentTarget || e.propertyName === "grid-template-rows") {
              setTransitioning(false);
            }
          }}
        >
          <div
            className={`border-t border-white/10 flex items-center gap-1.5 sm:gap-2 px-3.5 py-2 overflow-visible relative transition-all duration-300 ease-in-out ${
              minimized
                ? "opacity-0 -translate-y-2 pointer-events-none"
                : "opacity-100 translate-y-0"
            }`}
          >
            {/* + New Button */}
            {canShowNewMenu ? (
              <div className="relative shrink-0">
                <button
                  ref={newButtonRef}
                  type="button"
                  className={`flex flex-col items-center justify-center rounded-xl px-3.5 py-1.5 text-white shadow-sm transition shrink-0 group min-w-[54px] ${
                    newMenuOpen ? "bg-[#e02619] ring-2 ring-white/20" : "bg-[#ff2d20] hover:bg-[#e02619]"
                  }`}
                  title="New project options"
                  aria-haspopup="menu"
                  aria-expanded={newMenuOpen}
                  aria-controls="new-project-menu"
                  onClick={() => {
                    setNewMenuOpen((v) => {
                      const next = !v;
                      if (next && activePanel) {
                        setActivePanel(null);
                      }
                      return next;
                    });
                  }}
                >
                  <svg className="h-[18px] w-[18px] group-hover:scale-110 transition-transform" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                  </svg>
                  <span className="text-[11px] font-bold tracking-tight mt-1">New</span>
                </button>
              </div>
            ) : null}

              {/* Context-aware Preview / Editor Toggle */}
              {features.codeEditor ? (
                view === "preview" ? (
                  <button
                    className="flex flex-col items-center justify-center rounded-xl px-2.5 py-1.5 text-xs transition shrink-0 min-w-[56px] text-slate-300 hover:bg-white/10 hover:text-white"
                    title="Switch to Editor"
                    onClick={() => {
                      if (onSetEditor) onSetEditor();
                      else onToggleLayout();
                    }}
                  >
                    <svg className="h-[19px] w-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M17.25 6.75 22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3-4.5 16.5" />
                    </svg>
                    <span className="text-[11px] font-medium tracking-tight mt-1">Editor</span>
                  </button>
                ) : (
                  <button
                    className="flex flex-col items-center justify-center rounded-xl px-2.5 py-1.5 text-xs transition shrink-0 min-w-[56px] text-slate-300 hover:bg-white/10 hover:text-white"
                    title="Switch to Preview"
                    onClick={() => {
                      if (onSetPreview) onSetPreview();
                      else onToggleLayout();
                    }}
                  >
                    <svg className="h-[19px] w-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <rect width="20" height="14" x="2" y="3" rx="2" />
                      <line x1="8" x2="16" y1="21" y2="21" />
                      <line x1="12" x2="12" y1="17" y2="21" />
                    </svg>
                    <span className="text-[11px] font-medium tracking-tight mt-1">Preview</span>
                  </button>
                )
              ) : null}

              {/* Database */}
              {features.database ? (
                <button
                  className={`flex flex-col items-center justify-center rounded-xl px-2.5 py-1.5 text-xs transition shrink-0 min-w-[56px] ${
                    activePanel === "database"
                      ? "bg-white/20 text-white ring-1 ring-white/15"
                      : "text-slate-300 hover:bg-white/10 hover:text-white"
                  }`}
                  title="SQLite Database Viewer"
                  onClick={() => {
                    togglePanel("database");
                  }}
                >
                  <svg className="h-[19px] w-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <ellipse cx="12" cy="5" rx="9" ry="3" />
                    <path d="M3 5V19A9 3 0 0 0 21 19V5" />
                    <path d="M3 12A9 3 0 0 0 21 12" />
                  </svg>
                  <span className="text-[11px] font-medium tracking-tight mt-1">Database</span>
                </button>
              ) : null}

              {/* Terminal */}
              {features.terminal ? (
                <button
                  className={`flex flex-col items-center justify-center rounded-xl px-2.5 py-1.5 text-xs transition shrink-0 min-w-[56px] ${
                    activePanel === "terminal"
                      ? "bg-white/20 text-white ring-1 ring-white/15 font-semibold"
                      : "text-slate-300 hover:bg-white/10 hover:text-white"
                  }`}
                  title="Artisan & PHP Terminal"
                  onClick={() => {
                    togglePanel("terminal");
                  }}
                >
                  <svg className="h-[19px] w-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <polyline points="4 17 10 11 4 5" />
                    <line x1="12" x2="20" y1="19" y2="19" />
                  </svg>
                  <span className="text-[11px] font-medium tracking-tight mt-1">Terminal</span>
                </button>
              ) : null}

              {/* Logs */}
              {features.logs ? (
                <button
                  className={`flex flex-col items-center justify-center rounded-xl px-2.5 py-1.5 text-xs transition shrink-0 min-w-[54px] ${
                    activePanel === "logs"
                      ? "bg-white/20 text-white ring-1 ring-white/15 font-semibold"
                      : "text-slate-300 hover:bg-white/10 hover:text-white"
                  }`}
                  title="PHP error log"
                  onClick={() => {
                    togglePanel("logs");
                  }}
                >
                  <svg className="h-[19px] w-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <line x1="21" x2="14" y1="4" y2="4" />
                    <line x1="10" x2="3" y1="4" y2="4" />
                    <line x1="21" x2="12" y1="12" y2="12" />
                    <line x1="8" x2="3" y1="12" y2="12" />
                    <line x1="21" x2="16" y1="20" y2="20" />
                    <line x1="12" x2="3" y1="20" y2="20" />
                    <line x1="14" x2="14" y1="2" y2="6" />
                    <line x1="8" x2="8" y1="10" y2="14" />
                    <line x1="16" x2="16" y1="18" y2="22" />
                  </svg>
                  <span className="text-[11px] font-medium tracking-tight mt-1">Logs</span>
                </button>
              ) : null}

            {/* Divider & Tools Group */}
            {canShowToolsGroup ? (
              <>
                <div className="h-7 w-px bg-white/10 mx-1 shrink-0 self-center" />
                <div ref={toolsGroupRef} className="flex items-center shrink-0">
              {/* Tools Button */}
              <button
                className={`flex flex-col items-center justify-center rounded-xl px-2.5 py-1.5 text-xs transition shrink-0 min-w-[54px] ${
                  toolsExpanded ||
                  activePanel === "playgrounds" ||
                  activePanel === "config" ||
                  activePanel === "site-settings" ||
                  activePanel === "packages" ||
                  activePanel === "api-tester" ||
                  activePanel === "export"
                    ? "bg-white/20 text-white ring-1 ring-white/15 font-semibold"
                    : "text-slate-300 hover:bg-white/10 hover:text-white"
                }`}
                title={toolsExpanded ? "Collapse Tools" : "Expand Tools"}
                aria-expanded={toolsExpanded}
                onClick={() => {
                  setNewMenuOpen(false);
                  setToolsExpanded((v) => !v);
                }}
              >
                <svg className="h-[19px] w-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M11.42 15.17 17.25 21A2.652 2.652 0 0 0 21 17.25l-5.877-5.877M11.42 15.17l2.496-3.03c.317-.384.74-.626 1.208-.766M11.42 15.17l-4.655 5.653a2.548 2.548 0 1 1-3.586-3.586l6.837-5.63m5.108-.233c.55-.164 1.163-.188 1.743-.07a4.5 4.5 0 0 0 4.486-6.32l-3.27 3.27-2.535-.27-.27-2.536 3.27-3.27a4.5 4.5 0 0 0-6.32 4.486c.118.58.094 1.193-.07 1.743" />
                </svg>
                <span className="text-[11px] font-medium tracking-tight mt-1">Tools</span>
              </button>

              {/* Expandable secondary actions: Snapshots · Config · Packages · API Tester · Export */}
              <div
                className={`flex items-center gap-1.5 sm:gap-2 overflow-hidden transition-[max-width,opacity,margin] duration-200 motion-reduce:transition-none ease-out shrink-0 ${
                  toolsExpanded
                    ? "max-w-[420px] opacity-100 ml-1.5 sm:ml-2 pointer-events-auto"
                    : "max-w-0 opacity-0 ml-0 pointer-events-none"
                }`}
              >
                {/* Snapshots */}
                {features.snapshots ? (
                  <button
                    className={`flex flex-col items-center justify-center rounded-xl px-2.5 py-1.5 text-xs transition shrink-0 min-w-[64px] ${
                      activePanel === "playgrounds"
                        ? "bg-white/20 text-white ring-1 ring-white/15 font-semibold"
                        : "text-slate-300 hover:bg-white/10 hover:text-white"
                    }`}
                    title="Snapshots"
                    onClick={() => {
                      togglePanel("playgrounds");
                    }}
                  >
                    <svg className="h-[19px] w-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <rect width="7" height="7" x="3" y="3" rx="1" />
                      <rect width="7" height="7" x="14" y="3" rx="1" />
                      <rect width="7" height="7" x="14" y="14" rx="1" />
                      <rect width="7" height="7" x="3" y="14" rx="1" />
                    </svg>
                    <span className="text-[11px] font-medium tracking-tight mt-1">Snapshots</span>
                  </button>
                ) : null}

                {/* Config */}
                {features.configSettings ? (
                  <button
                    className={`flex flex-col items-center justify-center rounded-xl px-2.5 py-1.5 text-xs transition shrink-0 min-w-[54px] ${
                      activePanel === "config" || activePanel === "site-settings"
                        ? "bg-white/20 text-white ring-1 ring-white/15 font-semibold"
                        : "text-slate-300 hover:bg-white/10 hover:text-white"
                    }`}
                    title="Playground Config"
                    onClick={() => {
                      togglePanel("config");
                    }}
                  >
                    <svg className="h-[19px] w-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 0 1 0 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 0 1 0-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281Z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
                    </svg>
                    <span className="text-[11px] font-medium tracking-tight mt-1">Config</span>
                  </button>
                ) : null}

                {/* Packages */}
                {features.packages ? (
                  <button
                    className={`relative flex flex-col items-center justify-center rounded-xl px-2.5 py-1.5 text-xs transition shrink-0 min-w-[58px] ${
                      activePanel === "packages"
                        ? "bg-white/20 text-white ring-1 ring-white/15 font-semibold"
                        : "text-slate-300 hover:bg-white/10 hover:text-white"
                    }`}
                    title={
                      activeComposerOp && activeComposerOp.status === "running"
                        ? `Composer operation in progress: ${activeComposerOp.type} ${activeComposerOp.packageName}`
                        : "Composer Packages"
                    }
                    onClick={() => {
                      togglePanel("packages");
                    }}
                  >
                    <div className="relative">
                      <svg className="h-[19px] w-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path strokeLinecap="round" strokeLinejoin="round" d="m21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" />
                      </svg>
                      {activeComposerOp && activeComposerOp.status === "running" ? (
                        <span className="absolute -top-1 -right-1 flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                        </span>
                      ) : null}
                    </div>
                    <span className="text-[11px] font-medium tracking-tight mt-1">Packages</span>
                  </button>
                ) : null}

                {/* API Tester */}
                {features.apiTester ? (
                  <button
                    className={`flex flex-col items-center justify-center rounded-xl px-2.5 py-1.5 text-xs transition shrink-0 min-w-[58px] ${
                      activePanel === "api-tester"
                        ? "bg-white/20 text-white ring-1 ring-white/15 font-semibold"
                        : "text-slate-300 hover:bg-white/10 hover:text-white"
                    }`}
                    title="API Tester"
                    onClick={() => {
                      togglePanel("api-tester");
                    }}
                  >
                    <svg className="h-[19px] w-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
                    </svg>
                    <span className="text-[11px] font-medium tracking-tight mt-1">API Tester</span>
                  </button>
                ) : null}

                {/* Export */}
                {features.exportProject ? (
                  <button
                    className={`flex flex-col items-center justify-center rounded-xl px-2.5 py-1.5 text-xs transition shrink-0 min-w-[54px] ${
                      activePanel === "export"
                        ? "bg-white/20 text-white ring-1 ring-white/15 font-semibold"
                        : "text-slate-300 hover:bg-white/10 hover:text-white"
                    }`}
                    title="Export Workspace"
                    onClick={() => {
                      togglePanel("export");
                    }}
                  >
                    <svg className="h-[19px] w-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
                    </svg>
                    <span className="text-[11px] font-medium tracking-tight mt-1">Export</span>
                  </button>
                ) : null}
              </div>
            </div>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </nav>
    </>
  );
}
