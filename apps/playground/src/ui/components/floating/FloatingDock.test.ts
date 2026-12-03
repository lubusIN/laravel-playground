import { describe, it, expect, vi } from "vitest";
import React from "react";
import fs from "fs";
import path from "path";
import { renderToStaticMarkup } from "react-dom/server";
import { FloatingDock } from "./FloatingDock";

describe("FloatingDock component", () => {
  const baseProps = {
    previewPath: "/",
    onNavigate: vi.fn(),
    onReload: vi.fn(),
    autoSaveStatus: "saved" as const,
    dirty: false,
    onSave: vi.fn(),
    view: "preview" as const,
    onToggleLayout: vi.fn(),
    activePanel: null,
    setActivePanel: vi.fn(),
    onReset: vi.fn(),
    onDuplicate: vi.fn(),
    onOpenImport: vi.fn(),
    onNewProject: vi.fn()
  };

  it("renders the main New button with proper label and aria attributes", () => {
    const html = renderToStaticMarkup(React.createElement(FloatingDock, baseProps));

    // The New button must exist with label "New" and menu attributes
    expect(html).toContain(">New</span>");
    expect(html).toContain('title="New project options"');
    expect(html).toContain('aria-haspopup="menu"');
  });

  it("passes onNewProject prop to the component", () => {
    const onNewProjectMock = vi.fn();
    const el = React.createElement(FloatingDock, {
      ...baseProps,
      onNewProject: onNewProjectMock
    });

    expect(el.props.onNewProject).toBe(onNewProjectMock);
    expect(el.props.onDuplicate).toBe(baseProps.onDuplicate);
    expect(el.props.onOpenImport).toBe(baseProps.onOpenImport);
  });

  it("renders toolbar actions in the exact required arrangement: New → (Preview/Editor) → Database → Terminal → Logs → Tools", () => {
    // When in preview mode, displays context-aware destination action: Editor (never Preview)
    const previewHtml = renderToStaticMarkup(React.createElement(FloatingDock, { ...baseProps, view: "preview" }));
    const pNewIdx = previewHtml.indexOf(">New</span>");
    const pEditorIdx = previewHtml.indexOf(">Editor</span>");
    const pDatabaseIdx = previewHtml.indexOf(">Database</span>");
    const pTerminalIdx = previewHtml.indexOf(">Terminal</span>");
    const pLogsIdx = previewHtml.indexOf(">Logs</span>");
    const pToolsIdx = previewHtml.indexOf(">Tools</span>");

    expect(previewHtml).not.toContain(">Preview</span>");
    expect(pNewIdx).toBeGreaterThan(-1);
    expect(pEditorIdx).toBeGreaterThan(pNewIdx);
    expect(pDatabaseIdx).toBeGreaterThan(pEditorIdx);
    expect(pTerminalIdx).toBeGreaterThan(pDatabaseIdx);
    expect(pLogsIdx).toBeGreaterThan(pTerminalIdx);
    expect(pToolsIdx).toBeGreaterThan(pLogsIdx);

    // When in editor / split mode, displays context-aware destination action: Preview (never Editor)
    for (const editorView of ["code", "split"] as const) {
      const editorHtml = renderToStaticMarkup(React.createElement(FloatingDock, { ...baseProps, view: editorView }));
      const eNewIdx = editorHtml.indexOf(">New</span>");
      const ePreviewIdx = editorHtml.indexOf(">Preview</span>");
      const eDatabaseIdx = editorHtml.indexOf(">Database</span>");
      const eTerminalIdx = editorHtml.indexOf(">Terminal</span>");
      const eLogsIdx = editorHtml.indexOf(">Logs</span>");
      const eToolsIdx = editorHtml.indexOf(">Tools</span>");

      expect(editorHtml).not.toContain(">Editor</span>");
      expect(eNewIdx).toBeGreaterThan(-1);
      expect(ePreviewIdx).toBeGreaterThan(eNewIdx);
      expect(eDatabaseIdx).toBeGreaterThan(ePreviewIdx);
      expect(eTerminalIdx).toBeGreaterThan(eDatabaseIdx);
      expect(eLogsIdx).toBeGreaterThan(eTerminalIdx);
      expect(eToolsIdx).toBeGreaterThan(eLogsIdx);
    }
  });

  it("ensures Tools appears after Logs with a single divider, and has no separator between New and Preview/Editor toggle", () => {
    const html = renderToStaticMarkup(React.createElement(FloatingDock, baseProps));

    // In preview view, toggle shows Editor; between New and Editor, there should be no divider
    const betweenNewAndToggle = html.substring(
      html.indexOf(">New</span>"),
      html.indexOf(">Editor</span>")
    );
    expect(betweenNewAndToggle).not.toContain("h-7 w-px");

    // In code view, toggle shows Preview; between New and Preview, there should be no divider
    const codeHtml = renderToStaticMarkup(React.createElement(FloatingDock, { ...baseProps, view: "code" }));
    const betweenNewAndPreview = codeHtml.substring(
      codeHtml.indexOf(">New</span>"),
      codeHtml.indexOf(">Preview</span>")
    );
    expect(betweenNewAndPreview).not.toContain("h-7 w-px");

    // Only one divider exists in Row 2, placed between Logs and Tools
    const dividerMatches = html.match(/h-7 w-px bg-white\/10 mx-1 shrink-0 self-center/g);
    expect(dividerMatches?.length).toBe(1);

    const dividerIdx = html.indexOf("h-7 w-px bg-white/10 mx-1 shrink-0 self-center");
    const logsIdx = html.indexOf(">Logs</span>");
    const toolsIdx = html.indexOf(">Tools</span>");

    // Divider appears after Logs and before Tools
    expect(dividerIdx).toBeGreaterThan(logsIdx);
    expect(toolsIdx).toBeGreaterThan(dividerIdx);

    // No separator between Tools and expanded options
    const betweenToolsAndOptions = html.substring(
      html.indexOf(">Tools</span>"),
      html.indexOf(">Snapshots</span>")
    );
    expect(betweenToolsAndOptions).not.toContain("h-7 w-px");
  });

  it("ensures expanded options (Snapshots, Config, Packages, API Tester, Export) appear immediately after Tools", () => {
    const html = renderToStaticMarkup(React.createElement(FloatingDock, baseProps));

    const toolsIdx = html.indexOf(">Tools</span>");
    const snapshotsIdx = html.indexOf(">Snapshots</span>");
    const configIdx = html.indexOf(">Config</span>");
    const packagesIdx = html.indexOf(">Packages</span>");
    const apiTesterIdx = html.indexOf(">API Tester</span>");
    const exportIdx = html.indexOf(">Export</span>");

    // Tools appears before its expanded options, and options appear in exact order immediately after Tools
    expect(snapshotsIdx).toBeGreaterThan(toolsIdx);
    expect(configIdx).toBeGreaterThan(snapshotsIdx);
    expect(packagesIdx).toBeGreaterThan(configIdx);
    expect(apiTesterIdx).toBeGreaterThan(packagesIdx);
    expect(exportIdx).toBeGreaterThan(apiTesterIdx);
  });

  it("renders toolbar with w-max to ensure width adapts to visible content without fixed 800px gap", () => {
    const html = renderToStaticMarkup(React.createElement(FloatingDock, baseProps));

    expect(html).toContain("w-max");
    expect(html).not.toContain("w-[800px]");
    expect(html).toContain("left-1/2 -translate-x-1/2");
  });

  it("ensures Tools button uses neutral styling and not red", () => {
    const html = renderToStaticMarkup(React.createElement(FloatingDock, baseProps));

    const toolsButtonSlice = html.substring(
      html.lastIndexOf("<button", html.indexOf(">Tools</span>")),
      html.indexOf(">Tools</span>")
    );

    expect(toolsButtonSlice).not.toContain("bg-[#ff2d20]");
    expect(toolsButtonSlice).not.toContain("bg-red-500");
    expect(toolsButtonSlice).toContain("text-slate-300");
  });

  it("ensures Tools does not automatically collapse on selecting actions, switching views, or clicking outside", () => {
    const filePath = path.resolve(__dirname, "./FloatingDock.tsx");
    const content = fs.readFileSync(filePath, "utf-8");

    // Must NOT have outside-click listener collapsing toolsExpanded
    expect(content).not.toMatch(/contains\(e\.target\).*setToolsExpanded\(false\)/s);

    // Must NOT have effect hook resetting toolsExpanded on view or activePanel changes
    expect(content).not.toMatch(/useEffect\(\(\)\s*=>\s*\{?\s*setToolsExpanded\(false\);?\s*\}?,\s*\[view,\s*activePanel\]\)/);

    // Ensure none of the individual action buttons call setToolsExpanded(false)
    const actions = ["Snapshots", "Config", "Packages", "Export", "Preview", "Editor", "Database", "Terminal", "Logs"];
    for (const action of actions) {
      const actionIndex = content.indexOf(`>${action}</span>`);
      expect(actionIndex).toBeGreaterThan(-1);

      // Check within the surrounding button definition
      const surroundingSnippet = content.substring(Math.max(0, actionIndex - 350), actionIndex + 150);
      expect(surroundingSnippet).not.toContain("setToolsExpanded(false)");
    }

    // Only 2 setToolsExpanded occurrences exist:
    // 1) Escape key handler when focus is within toolsGroupRef
    // 2) The Tools button toggle setToolsExpanded((v) => !v)
    const setToolsMatches = content.match(/setToolsExpanded\(/g);
    expect(setToolsMatches?.length).toBe(2);
  });

  it("groups Tools button and secondary actions together with toolsGroupRef for keyboard escape containment", () => {
    const filePath = path.resolve(__dirname, "./FloatingDock.tsx");
    const content = fs.readFileSync(filePath, "utf-8");

    expect(content).toContain("ref={toolsGroupRef}");
    expect(content).toContain("toolsGroupRef.current.contains(activeEl)");
  });

  it("does not render Autosaved badge or status indicator in the floating toolbar", () => {
    // Render with different save states
    for (const status of ["saved", "saving", "unsaved"] as const) {
      const html = renderToStaticMarkup(
        React.createElement(FloatingDock, {
          ...baseProps,
          autoSaveStatus: status,
          dirty: status === "unsaved"
        })
      );

      // Must not contain Autosaved, Saving…, or Unsaved status badges
      expect(html).not.toContain("Autosaved");
      expect(html).not.toContain("Saving…");
      expect(html).not.toContain("Unsaved changes");
      expect(html).not.toContain("All changes autosaved");
    }

    // Check source code to ensure no badge markup exists in FloatingDock
    const filePath = path.resolve(__dirname, "./FloatingDock.tsx");
    const content = fs.readFileSync(filePath, "utf-8");
    expect(content).not.toContain("Autosaved");
    expect(content).not.toContain("All changes autosaved");
  });

  it("renders Row 1 utility controls with reload, address pill, layout toggle, and minimize toggle", () => {
    const html = renderToStaticMarkup(React.createElement(FloatingDock, baseProps));

    expect(html).toContain('title="Reload preview"');
    expect(html).toContain('placeholder="/hello-from-playground/"');
    expect(html).toContain('title="Open Code Editor"');
    expect(html).toContain('title="Minimize toolbar actions"');

    const reloadIdx = html.indexOf('title="Reload preview"');
    const inputIdx = html.indexOf('placeholder="/hello-from-playground/"');
    const layoutIdx = html.indexOf('title="Open Code Editor"');
    const minimizeIdx = html.indexOf('title="Minimize toolbar actions"');

    // Controls must appear in this order: reload -> address input -> layout toggle -> minimize
    expect(inputIdx).toBeGreaterThan(reloadIdx);
    expect(layoutIdx).toBeGreaterThan(inputIdx);
    expect(minimizeIdx).toBeGreaterThan(layoutIdx);
  });

  it("ensures the New button popup menu is positioned at the left end of the floating bar without clipping", () => {
    const filePath = path.resolve(__dirname, "./FloatingDock.tsx");
    const content = fs.readFileSync(filePath, "utf-8");

    // Must NOT have overflow-x-auto on the toolbar row (which computes overflow-y: auto and clips popups)
    expect(content).not.toMatch(/px-3\.5 py-2.*overflow-x-auto/);

    // Row 2 toolbar must use overflow-visible
    expect(content).toContain("overflow-visible relative transition-all");

    // The New project popup modal must be positioned at the left end of the floating bar with min-content width
    expect(content).toContain("absolute bottom-full left-0 mb-3");
    expect(content).toContain("w-min");

    // The New button and menu structure
    expect(content).toContain('ref={newMenuRef}');
    expect(content).toContain('ref={newButtonRef}');
    expect(content).toContain('aria-haspopup="menu"');
    expect(content).toContain('aria-controls="new-project-menu"');
    expect(content).toContain('id="new-project-menu"');
    expect(content).toContain('role="menu"');
    expect(content).toContain("New Project");
    expect(content).toContain("Duplicate Current");
    expect(content).toContain("Import ZIP");
  });

  it("ensures URL field fills all available horizontal space without max-w-xl restrictions or ml-auto gap", () => {
    const filePath = path.resolve(__dirname, "./FloatingDock.tsx");
    const content = fs.readFileSync(filePath, "utf-8");
    const html = renderToStaticMarkup(React.createElement(FloatingDock, baseProps));

    // Address Pill wrapper must use flex-1 and min-w-0 without max-w-xl restriction
    expect(content).toContain("flex flex-1 min-w-0 items-center rounded-lg border border-white/10");
    expect(content).not.toContain("max-w-xl");
    expect(html).not.toContain("max-w-xl");

    // Right-side controls container must not have ml-auto pushing it away and leaving dead space
    expect(content).not.toMatch(/gap-1\.5\s+ml-auto\s+shrink-0/);
    expect(html).not.toMatch(/gap-1\.5\s+ml-auto\s+shrink-0/);

    // Input must have w-full and min-w-0 so long URLs don't push controls outside toolbar
    expect(content).toContain("w-full min-w-0 bg-transparent text-[13px]");
    expect(html).toContain("w-full min-w-0 bg-transparent text-[13px]");
  });

  it("supports single-container drag-to-dock corner collapsing with mutually exclusive states, persistence, and keyboard support", () => {
    const filePath = path.resolve(__dirname, "./FloatingDock.tsx");
    const content = fs.readFileSync(filePath, "utf-8");
    const centerHtml = renderToStaticMarkup(React.createElement(FloatingDock, baseProps));

    expect(centerHtml).not.toContain('title="Minimize toolbar"');
    expect(centerHtml).not.toContain('title="Restore Playground toolbar"');
    expect(centerHtml).toContain('id="playground-floating-toolbar"');
    expect(centerHtml).toContain('data-dock-position="center"');
    expect(centerHtml).toContain("safe-area-inset-bottom");

    // Verify docked state renders ONLY the compact icon (no expanded toolbar)
    const origLocalStorage = (globalThis as any).localStorage;
    (globalThis as any).localStorage = { getItem: (k: string) => (k === "lp:dock:position" ? "left" : null) };
    try {
      const dockedHtml = renderToStaticMarkup(React.createElement(FloatingDock, baseProps));
      expect(dockedHtml).toContain('title="Restore Playground toolbar"');
      expect(dockedHtml).toContain('data-dock-position="left"');
      expect(dockedHtml).not.toContain('title="Reload preview"');
    } finally {
      (globalThis as any).localStorage = origLocalStorage;
    }

    expect(content).toContain("PlaygroundLogo");
    expect(content).toContain("lp:dock:position");
    expect(content).toContain("handleDockPointerDown");
    expect(content).toContain("handleDockKeyDown");
    expect(content).toContain("suppressClickRef");
  });

  it("renders Reset demo / Reset project action in the toolbar menu only when onResetDemo is provided", () => {
    const standardHtml = renderToStaticMarkup(React.createElement(FloatingDock, baseProps));
    expect(standardHtml).not.toContain('aria-label="Reset demo"');
    expect(standardHtml).not.toContain('aria-label="Reset project"');
    expect(standardHtml).not.toContain(">Reset demo<");
    expect(standardHtml).not.toContain(">Reset project<");

    const dedicatedHtml = renderToStaticMarkup(
      React.createElement(FloatingDock, {
        ...baseProps,
        onResetDemo: () => {},
        resetDemoLabel: "Reset demo",
      })
    );
    expect(dedicatedHtml).toContain('aria-label="Reset demo"');
    expect(dedicatedHtml).toContain(">Reset demo<");

    const standardRestorableHtml = renderToStaticMarkup(
      React.createElement(FloatingDock, {
        ...baseProps,
        onResetDemo: () => {},
        resetDemoLabel: "Reset project",
      })
    );
    expect(standardRestorableHtml).toContain('aria-label="Reset project"');
    expect(standardRestorableHtml).toContain(">Reset project<");

    const resettingHtml = renderToStaticMarkup(
      React.createElement(FloatingDock, {
        ...baseProps,
        onResetDemo: () => {},
        resetDemoInProgress: true,
      })
    );
    expect(resettingHtml).toContain("Resetting…");
    expect(resettingHtml).toContain("disabled");
  });
});

