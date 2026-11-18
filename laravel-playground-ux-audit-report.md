# Laravel Playground — Comprehensive UX Audit Report

**Date:** November 17, 2026  
**Audited Product:** Laravel Playground (`apps/playground`)  
**Scope:** Browser-based Laravel IDE powered by PHP WebAssembly (Vite + React + Tailwind + Monaco Editor + WebAssembly Worker)  
**Evaluation Method:** End-to-end user journey walkthroughs, headless automated browser testing, DOM inspection, design token analysis, and interaction verification.

---

## 1. Executive Assessment

### 1.1 Overview & Strengths
Laravel Playground is an ambitious, technically impressive development environment. Running a complete Laravel application runtime inside a browser tab with WebAssembly PHP, SQLite, Composer, Monaco, and local folder synchronization is a standout technical achievement.

Several user experience foundations are already well-executed:
- **Fast, Responsive Editor:** Monaco Editor is nicely configured with JetBrains Mono, custom syntax colors matching Laravel brand styling, Emmet, auto-closing tags, and Tailwind CSS intellisense.
- **Initialization Clarity:** `WorkspaceInitScreen` does a very good job communicating initialization phases with file-unpacking ratios (`cur/tot files`), staged checklists, and elapsed time diagnostics.
- **Deep Laravel Tooling:** The integration of Artisan Command Explorer (with arguments/options GUI and destructive command guardrails), SQLite database viewer, real-time log inspector, and built-in API tester gives users immense power without opening external tools.
- **Changes Tracking & Diff Viewer:** `ChangesModal` provides a Monaco DiffEditor with inline and side-by-side views, status badges, and selective revert capabilities.

### 1.2 Core Friction Points & What Feels Unfinished
Despite these strengths, the user experience suffers from several architectural and interaction friction points that make the application feel disjointed:

1. **Header Unmounting in Preview Mode (P0 Architectural Disconnect):**  
   The application defaults to `preview` view upon project creation or opening. When `view === "preview"`, the entire top `<Header>` is unmounted. Users land on a full-screen iframe of the Laravel welcome page with **no project name, no project dropdown, no folder sync indicator, no save button, and no search bar**. Project switching is completely impossible while in preview mode without first knowing to click the tiny `</> Editor` icon in the bottom dock.
2. **Control Duplication and Layout Schism (The "Two Navigations" Problem):**  
   Because the header is hidden in preview mode, the developers built a dark, heavy `FloatingDock` at the bottom of the screen to host preview controls, view switchers, and tool shortcuts. This creates a confusing duality: the top header is light, minimal, and clean (`bg-white`), while the bottom dock is dark slate (`bg-[#1e222b]`). Functions are duplicated across both (Split toggle, Terminal, Database, Logs, Packages, Snapshots, Settings, New Project).
3. **Displaced Preview Address Bar:**  
   In Split view, the screen is divided evenly: Editor on the left, Preview on the right. Yet the address bar for the preview does not sit on top of the preview pane; it sits inside the floating dock centered across both panes, hovering directly over the bottom lines and status bar of the code editor.
4. **Card Dismissal and Modal Overlay Inconsistencies:**  
   Some floating cards (`FloatingTerminalCard`, `FloatingLogsCard`) have close ('X') buttons; others (`FloatingDatabaseCard` in overview mode) do not. Floating cards hover at `bottom-[156px]` without a backdrop, allowing clicks to bleed through to editor code behind them.
5. **Native Browser `alert()` Dialogs:**  
   Project renaming failures and database empty warnings trigger synchronous, blocking native browser `alert()` popups instead of polished in-app toasts.
6. **Visual Rhythm in File Explorer:**  
   The file explorer uses alternating zebra stripe backgrounds (`bg-white` vs `bg-[#F6F6F6]`), which breaks the visual grouping and hierarchy of indented folders and nested files.

---

## 2. User Journey Findings (Journeys A through H)

```mermaid
flowchart LR
    A["Welcome Screen"] --> B["Create / Import Project"]
    B --> C["Workspace Init"]
    C --> D["Main Workspace (Preview / Split / Code)"]
    D --> E["Daily Editing & Quick Search"]
    D --> F["Project Switch & Folder Sync"]
    D --> G["Packages, Terminal, DB & Logs"]
    D --> H["Export & Settings"]
```

---

### Journey A: First-Time Experience
- **Flow:** Opening playground URL → Welcome screen → "New Project" card → Create New Project modal → Workspace initialization screen → Landing in workspace.
- **Observations:**
  - **Welcome Screen Layout:** Clean typography and branding ("Laravel Playground", "Get started."). However, the 3 action cards ("New Project", "Import ZIP", "Open Local Folder") are rendered in a 2-column grid (`sm:grid-cols-2`), leaving a blank void in the bottom-right on desktop screens.
  - **Create Modal Affordances:** The "Database" field displays an input-styled container showing `SQLite` with an `Automatic` badge. Users attempt to click it to change the database driver, only to find it is static.
  - **Version Guidance:** When "Laravel 13.x" is selected, PHP version switches to 8.4 automatically, which is good. But if a user selects "Laravel 12.x", PHP version remains on whatever was selected without an explicit compatibility badge.
  - **Init Progress Experience:** Excellent progressive disclosure. The progress bar accurately reflects file extraction (`3,124 of 6,014 files`), and the stage checklist keeps users informed.
  - **Initial Landing Friction:** Once initialization hits 100%, the user is dumped into full-screen Preview mode (`view === "preview"`). The top header disappears entirely. There is no onboarding hint or callout explaining that the editor is accessible via the dock or that pressing `Split` will reveal both code and preview.

---

### Journey B: Day-to-Day Coding
- **Flow:** Browsing files in File Explorer → Opening files in Monaco → Editing code → Saving (`Cmd+S`) → Observing auto-refresh in preview → Split view vs Code view.
- **Observations:**
  - **File Explorer Hierarchy:** The alternating zebra stripes (`bg-white` and `bg-[#F6F6F6]`) visually disrupt tree indentations. When viewing deeply nested directories (e.g. `app/Http/Controllers/Auth`), it is hard to visually trace parent folder lines.
  - **Split View Layout Asymmetry:** When entering Split view, the left editor pane has a crisp 40px tab bar with active tab indicators. The right preview pane has **no top bar at all**; its content begins immediately at the top edge. The address bar for the preview is stranded in the floating dock at the bottom of the screen.
  - **Quick Search (`Cmd+K` / `Cmd+P`):** The search modal is fast and features fuzzy highlighting. However, when switching between "files" and "code" tabs using keyboard navigation, focus occasionally escapes the modal.
  - **Dirty State Tracking:** The amber dirty dot on editor tabs and the header "Save" button work well. External file modifications correctly trigger the conflict resolution banner.

---

### Journey C: Project Switching & Persistence
- **Flow:** Opening Project Dropdown in header → Selecting another project → Workspace reboot & snapshot restoration → Returning to previous project.
- **Observations:**
  - **Header Availability Dependency:** As noted in Journey A, if the user is in `preview` view, the Project Dropdown is completely inaccessible because `<Header>` is unmounted. Users cannot switch projects until they switch to `code` or `split` view first.
  - **Dropdown Visual Hierarchy:** The `ProjectDropdown` menu is well-structured, displaying current project, recent projects, snapshots shortcut, rename, duplicate, delete, and local folder controls.
  - **Project Rename Error Handling:** If project renaming fails in `App.tsx`, it triggers `alert(err.message)`, freezing user interaction with a native browser dialog instead of an inline form error.
  - **Duplicate Project Feedback:** When duplicating a project, the button state shows a spinner, but there is no persistent progress indicator if the snapshot is large (25MB+).

---

### Journey D: Local Folder Sync
- **Flow:** Clicking "Open Local Folder" → Native directory picker → File permission grant → Sync baseline verification → Status pill ("Synced" / "Syncing" / "Error") → External edits.
- **Observations:**
  - **Permission Grant Guidance:** The compact pill in the header (`Synced`, `Syncing`, `Error`) is clear and uses appropriate status colors (emerald, blue, red).
  - **Error Recovery:** When sync enters an error or permission-needed state, clicking the pill prompts for re-permission, which works reliably.
  - **Conflict Resolution UI:** `ConflictResolutionModal` clearly outlines local vs playground file diffs with side-by-side previews and explicit "Keep Playground" vs "Keep Local" choices.

---

### Journey E: Package & Dependency Management
- **Flow:** Opening Packages modal → Searching Packagist → Inspecting package details & preflight check → Installing package via Composer → Monitoring live output.
- **Observations:**
  - **Modal Layout:** `ComposerPackagesModal` is very comprehensive. It displays installed packages, direct vs dev dependencies, licenses, and a fast Packagist search input with debounce.
  - **Preflight Compatibility Check:** Checking package constraints against the WebAssembly PHP runtime before running `composer require` prevents broken workspaces.
  - **Live Output Stream:** The terminal output drawer inside the modal effectively streams Composer stdout/stderr. However, when an operation finishes, the "Dismiss" button is somewhat low in visual hierarchy.

---

### Journey F: Terminal & Artisan Commands
- **Flow:** Opening Floating Terminal Card → Running shell commands → Opening Artisan Command Explorer → Browsing commands → Form-guided execution.
- **Observations:**
  - **Artisan Command Explorer:** Outstanding feature. Grouping commands by namespace (`make:*`, `migrate:*`, `route:*`), offering form inputs for arguments/options, and adding an explicit red confirmation step for destructive commands (`migrate:fresh`, `db:wipe`) provides strong safety.
  - **Floating Terminal Windowing:** `FloatingTerminalCard` floats at `bottom-[156px]` with fixed dimensions (`840x520px`). On 13" laptop screens (1280x800 or 1440x900), the terminal card covers nearly 80% of the viewport and partially obscures the bottom dock that opened it.
  - **Test Runner Results:** The integrated Pest / PHPUnit test results viewer in `TerminalTestResults` parses test output into structured pass/fail cards with stack traces.

---

### Journey G: Database & Logs
- **Flow:** Opening Database card → Inspecting SQLite metadata → Downloading `.sqlite` file → Viewing tables in DbPanel → Opening Logs card.
- **Observations:**
  - **Database Card Dismissal:** In Overview mode, `FloatingDatabaseCard` lacks a close ('X') button. Users must either switch to "tables" view (which has an 'X') or click outside to close it.
  - **Empty Database Warning:** If SQLite has not yet been initialized, clicking download triggers a native `alert("Database file is empty or not created yet.")`.
  - **Logs Card Utility:** `FloatingLogsCard` has excellent filter chips (All, Info, Warn, Error, Queries) and search. Unlike the Database card, it does have a top-right close button.

---

### Journey H: Project Export & Site Settings
- **Flow:** Opening Site Settings → Changing PHP/Laravel version → Toggling Auto-Refresh → Opening Export modal → Downloading ZIP.
- **Observations:**
  - **Site Settings Close Button:** `FloatingSiteSettingsCard` has an 'X' button and save actions. Changing the Laravel version properly prompts for an upgrade confirmation.
  - **Export Modal:** `ExportModal` offers clear options (Full Project ZIP vs Source Code Only excluding vendor) with estimated file sizes and a progress indicator.

---

## 3. Prioritized Issue List (P0, P1, P2)

```mermaid
pie title Issues by Severity
    "P0 Critical" : 1
    "P1 High" : 6
    "P2 Polish" : 6
```

---

### [ISSUE-01] Header Unmounted in Default Preview Mode
- **Severity:** `P0 Critical`
- **Workflow / Journey Impacted:** Journey A (First-time experience), Journey B (Day-to-day coding), Journey C (Project switching)
- **Current Behavior:** `App.tsx` sets initial state `view = "preview"`. Lines 4894-4896 condition `<Header>` on `{view !== "preview" ? <Header ... /> : null}`. When the workspace boots, `<Header>` is unmounted. The project name, project dropdown, folder sync indicator, save button, and search trigger are invisible. Users cannot switch projects without switching to editor/split view first. Switching views causes a 48px vertical content jump.
- **Expected Behavior:** The top `<Header>` must remain persistently mounted across all view modes (`preview`, `split`, `code`). Project identity, project switching, folder sync status, and search should always be visible and accessible. The default landing mode for a code playground should be `split` view.
- **Usability Impact:** Disorients first-time users who think they opened a read-only preview; completely blocks project switching and sync verification in preview mode; causes jarring layout shifts.
- **Technical Root Cause:** Conditional JSX in `apps/playground/src/ui/App.tsx:4894`:
  ```tsx
  {/* Main Full-Width Header (hidden in preview mode for a clean, distraction-free preview) */}
  {view !== "preview" ? (
    <Header ... />
  ) : null}
  ```
- **Affected Files & Components:**
  - `apps/playground/src/ui/App.tsx`
  - `apps/playground/src/ui/components/Header.tsx`
  - `apps/playground/src/ui/components/floating/FloatingDock.tsx`
- **Proposed Solution:**
  1. Remove `{view !== "preview" ? ... : null}` in `App.tsx` so `<Header>` is always rendered.
  2. Change initial view state in `App.tsx` to `"split"` (or remember user's last chosen view in `localStorage`).
  3. Ensure the main container calculates its height smoothly with `<Header>` always present.
- **Acceptance Criteria:**
  - Upon project creation or opening, `<Header>` is visible immediately.
  - In `preview`, `split`, and `code` modes, project dropdown and sync status are always accessible.
  - Toggling between view modes does not cause the header to unmount or shift the top layout.

---

### [ISSUE-02] Displaced Preview Address Bar Inside Floating Dock
- **Severity:** `P1 High`
- **Workflow / Journey Impacted:** Journey B (Day-to-day coding), Journey G (Preview inspection)
- **Current Behavior:** In Split view, the preview iframe has no header or address bar. The URL input field and reload button live in `FloatingDock.tsx`, positioned at `fixed bottom-4 left-1/2 -translate-x-1/2`. The dark dock sits directly over the code editor's bottom lines and line numbers on the left half, and over the preview content on the right half.
- **Expected Behavior:** In Split and Preview views, the preview pane should feature its own dedicated top navigation bar (matching the 40px height of the Monaco tabs bar). It should contain: Reload button, Back/Forward buttons, URL input (`/`), and an "Open in New Window" link.
- **Usability Impact:** Violates fundamental mental models of browser navigation; obscures active code editor lines; breaks visual symmetry between the left and right split panes.
- **Technical Root Cause:** Preview controls were placed into `FloatingDock.tsx` because `<Header>` was unmounted in preview mode, leaving no fixed top container for preview navigation.
- **Affected Files & Components:**
  - `apps/playground/src/ui/App.tsx`
  - `apps/playground/src/ui/components/floating/FloatingDock.tsx`
  - `apps/playground/src/ui/components/Header.tsx`
- **Proposed Solution:**
  1. Create a dedicated `<PreviewPaneHeader>` component rendered directly above the preview `<iframe>` in `App.tsx`.
  2. Give it a 40px height (`h-10 border-b border-[#E5E7EB] bg-[#F9FAFB]`) to match the editor tabs bar on the left.
  3. Relocate preview reload, path input, and external open actions into this header.
- **Acceptance Criteria:**
  - In Split view, the preview pane has a top address bar aligned vertically with the editor tabs bar.
  - The bottom floating dock no longer contains an awkward address input bar occluding editor lines.

---

### [ISSUE-03] Visual Duality and Control Duplication Between Dark Dock and Light Header
- **Severity:** `P1 High`
- **Workflow / Journey Impacted:** General UI consistency, all journeys
- **Current Behavior:** The application has two conflicting design systems running concurrently: a crisp light theme for the top Header and modals (`bg-white`, `border-[#E5E5E5]`, `text-[#171717]`), and a dark slate theme for the bottom Floating Dock (`bg-[#1e222b]`, `border-white/10`, `text-slate-300`). Actions like Layout switcher, Terminal, Database, Logs, Packages, Snapshots, Settings, and New Project are duplicated across both.
- **Expected Behavior:** A unified visual theme. Secondary developer utilities (Terminal, Logs, Database, Packages) should be cleanly organized either in the top Header's tool menus or in a unified bottom collapsible drawer/status bar that matches the light neutral theme.
- **Usability Impact:** Cognitive clutter; users wonder whether clicking "Terminal" in the header does something different than clicking "> Terminal" in the floating dock.
- **Technical Root Cause:** Floating dock was iteratively built as a standalone widget with its own dark theme and redundant copies of header actions.
- **Affected Files & Components:**
  - `apps/playground/src/ui/components/floating/FloatingDock.tsx`
  - `apps/playground/src/ui/components/Header.tsx`
  - `apps/playground/src/ui/styles.css`
- **Proposed Solution:**
  1. Harmonize colors: Make any floating or dock components match the application's clean neutral palette (`bg-white`, `border-[#E5E5E5]`, `text-[#171717]`, shadow `shadow-lg`).
  2. Eliminate duplicate action triggers: Keep view toggles and project actions in the header; keep developer tools in an accessible, consistent place.
- **Acceptance Criteria:**
  - Zero duplicate buttons with contradictory styling between header and dock.
  - All chrome elements use the shared neutral design palette.

---

### [ISSUE-04] Missing Close Buttons and Backdrops on Floating Cards
- **Severity:** `P1 High`
- **Workflow / Journey Impacted:** Journey G (Database & logs), Journey H (Site settings)
- **Current Behavior:** In `FloatingDatabaseCard.tsx`, Overview mode has no close button ('X') in the top right corner. In `FloatingSiteSettingsCard.tsx` and `FloatingDatabaseCard.tsx`, the card floats at `bottom-[156px]` without a backdrop or overlay. Clicking behind the card on the Monaco editor can inadvertently set the cursor or trigger editor focus while the card stays open.
- **Expected Behavior:** Every floating card or modal must have:
  1. A clear top-right close ('X') button.
  2. An `Escape` key listener that cleanly dismisses the card.
  3. A click-outside dismissal boundary or semi-transparent backdrop (`bg-black/20`) to prevent accidental clicks on the editor beneath.
- **Usability Impact:** Users feel trapped when opening Database Overview because there is no visible way to close it without clicking the dock icon a second time or entering tables view.
- **Technical Root Cause:** `FloatingDatabaseCard.tsx:136-144` omits a close button in `viewMode === "overview"`, only rendering it in `viewMode === "tables"`. Cards are mounted with `position: fixed` without an overlay container.
- **Affected Files & Components:**
  - `apps/playground/src/ui/components/floating/FloatingDatabaseCard.tsx`
  - `apps/playground/src/ui/components/floating/FloatingSiteSettingsCard.tsx`
  - `apps/playground/src/ui/components/floating/FloatingLogsCard.tsx`
- **Proposed Solution:**
  1. Add standard `<button aria-label="Close" onClick={onClose}><XIcon /></button>` to the header of `FloatingDatabaseCard` overview.
  2. Add an outside click handler or light backdrop overlay to all floating cards.
- **Acceptance Criteria:**
  - Both Database Overview and Tables views have visible, keyboard-accessible close buttons.
  - Pressing `Escape` or clicking outside cleanly dismisses the card.

---

### [ISSUE-05] Zebra Striping in File Explorer Distorts Tree Hierarchy
- **Severity:** `P1 High`
- **Workflow / Journey Impacted:** Journey B (Day-to-day coding)
- **Current Behavior:** In `FileExplorer.tsx:1149-1162`, alternating rows are assigned zebra background colors: odd rows `bg-white`, even rows `bg-[#F6F6F6]`. In hierarchical file trees, this breaks the visual continuity of indentation guides and folder grouping.
- **Expected Behavior:** The file tree should have a uniform clean background (`bg-white` or `bg-[#FAFAFA]`). Indented child items should rely on clear indentation spacing and subtle vertical tree guidelines. Row hover should use a subtle highlight (`hover:bg-[#F4F4F5]`), and selected items should have a solid accent.
- **Usability Impact:** High visual noise and eye fatigue when navigating deep directories like `app/Http/Controllers` or `resources/views`.
- **Technical Root Cause:** `FileExplorer.tsx:1149`:
  ```tsx
  const isEven = index % 2 === 1;
  ...
  ${isSelected ? "bg-[#171717] text-white" : (isEven ? "bg-[#F6F6F6]" : "bg-white") + " text-[#171717] hover:bg-[#EAEAEA]"}
  ```
- **Affected Files & Components:**
  - `apps/playground/src/ui/components/FileExplorer.tsx`
- **Proposed Solution:**
  - Remove `isEven` alternating row calculation.
  - Set default row background to transparent (`bg-transparent hover:bg-[#F4F4F5] text-[#171717]`).
- **Acceptance Criteria:**
  - All file rows have a consistent background without alternating gray/white stripes.
  - Nested directories scan cleanly with visible indentation.

---

### [ISSUE-06] Native Browser `alert()` Dialogs in Place of In-App Feedback
- **Severity:** `P1 High`
- **Workflow / Journey Impacted:** Journey C (Project switching & persistence), Journey G (Database)
- **Current Behavior:** Several failure cases invoke synchronous native browser `alert()` dialogs:
  - `App.tsx:4763`: `alert(err instanceof Error ? err.message : "Failed to rename project.");`
  - `FloatingDatabaseCard.tsx:93`: `alert("Database file is empty or not created yet.");`
  - `FloatingDatabaseCard.tsx:112`: `alert("Preview runtime is not ready yet.");`
- **Expected Behavior:** All user-facing error messages and warnings must use non-blocking in-app toasts or inline error messages, consistent with modern web application UX.
- **Usability Impact:** Native browser alerts block thread execution, freeze tab interactions, look unstyled, and feel like unfinished prototype code.
- **Technical Root Cause:** Direct calls to `window.alert()` in event handlers instead of a toast notification system.
- **Affected Files & Components:**
  - `apps/playground/src/ui/App.tsx`
  - `apps/playground/src/ui/components/floating/FloatingDatabaseCard.tsx`
  - `apps/playground/src/ui/components/RenameProjectModal.tsx`
- **Proposed Solution:**
  - Use an in-app toast notification pattern (e.g. a lightweight toast provider) or pass error states back to the modal/card for inline display.
- **Acceptance Criteria:**
  - Zero calls to `alert()` remain in the codebase.
  - Errors appear as styled in-app toasts or inline error alerts.

---

### [ISSUE-07] Welcome Screen Card Grid Asymmetry on Desktop
- **Severity:** `P2 Polish`
- **Workflow / Journey Impacted:** Journey A (First-time experience)
- **Current Behavior:** In `WelcomeScreen.tsx:508`, the "Start Something New" section contains 3 cards:
  1. "New Project" (row 1, col 1)
  2. "Import ZIP" (row 1, col 2)
  3. "Open Local Folder" (row 2, col 1)  
  Row 2, col 2 is completely empty, creating an unbalanced layout on all desktop displays.
- **Expected Behavior:** The 3 cards should either form a balanced 3-column row on desktop (`grid-cols-1 sm:grid-cols-3 gap-3`), or "New Project" should be a prominent full-width primary card with "Import ZIP" and "Open Local Folder" as secondary cards beneath it.
- **Usability Impact:** Creates an impression of an incomplete or missing feature on the welcome screen.
- **Technical Root Cause:** `WelcomeScreen.tsx:508`:
  ```tsx
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
  ```
- **Affected Files & Components:**
  - `apps/playground/src/ui/components/WelcomeScreen.tsx`
- **Proposed Solution:**
  - Update grid layout to `sm:grid-cols-3` or structured primary/secondary cards.
- **Acceptance Criteria:**
  - No empty grid cells visible on desktop or tablet viewports.

---

### [ISSUE-08] False Affordance on Database Field in Create Project Modal
- **Severity:** `P2 Polish`
- **Workflow / Journey Impacted:** Journey A (First-time experience)
- **Current Behavior:** In `CreateNewProjectModal.tsx:192-205`, "Database" is rendered with an input-like box (`h-[34px] rounded-lg border bg-[#FAFBFB] px-3`) containing `SQLite` and an `Automatic` badge. It visually mimics the `select` dropdowns above it (Laravel version, PHP version), leading users to click it expecting options (MySQL, PostgreSQL).
- **Expected Behavior:** Either present it as an informational bullet/feature note rather than a form input, or disable the input with an explicit helper tooltip explaining that SQLite with MySQL emulation is automatically configured.
- **Usability Impact:** Minor user confusion and wasted clicks attempting to interact with a static element.
- **Technical Root Cause:** Styled identically to interactive form inputs without an interactive role.
- **Affected Files & Components:**
  - `apps/playground/src/ui/components/CreateNewProjectModal.tsx`
- **Proposed Solution:**
  - Restyle the database container as a feature note: "Preconfigured with SQLite (MySQL emulation enabled)".
- **Acceptance Criteria:**
  - Form clearly distinguishes between interactive selectors and preconfigured system capabilities.

---

### [ISSUE-09] Floating Terminal Card Window Size on Small Screens
- **Severity:** `P2 Polish`
- **Workflow / Journey Impacted:** Journey F (Terminal & artisan commands)
- **Current Behavior:** `FloatingTerminalCard.tsx` has a fixed width of `840px` and height of `520px`. On smaller laptops (1280x800 or 1366x768), this covers nearly the entire viewport and overflows screen bounds if browser scaling is applied.
- **Expected Behavior:** The terminal should have responsive sizing (`w-[840px] max-w-[94vw] max-h-[calc(100vh-140px)]`) and ideally support a toggle between floating window mode and bottom docked panel mode.
- **Usability Impact:** Cramped experience on smaller screens where users cannot see the code or preview behind the terminal.
- **Technical Root Cause:** Fixed dimension classes in `FloatingTerminalCard.tsx:22`.
- **Affected Files & Components:**
  - `apps/playground/src/ui/components/floating/FloatingTerminalCard.tsx`
  - `apps/playground/src/ui/components/Terminal.tsx`
- **Proposed Solution:**
  - Add responsive max-height and overflow constraints; provide a maximize/dock toggle.
- **Acceptance Criteria:**
  - Terminal fits comfortably on 1280x800 screens without viewport overflow.

---

### [ISSUE-10] Quick Search Popover Focus and Tab Key Trapping
- **Severity:** `P2 Polish`
- **Workflow / Journey Impacted:** Journey B (Day-to-day coding)
- **Current Behavior:** In `QuickSearchPopover.tsx`, pressing `Tab` while in the search input can cause focus to jump to unmounted background elements or to the bottom floating dock rather than toggling between "Files" and "Code" tabs.
- **Expected Behavior:** Focus must be trapped within the popover while open. `Tab` should cycle between the search input, tab filters ("Files", "Code"), and action buttons. `Escape` should return focus to the editor.
- **Usability Impact:** Disrupts fast keyboard-driven workflows.
- **Technical Root Cause:** Lack of an explicit focus trap boundary in the modal DOM.
- **Affected Files & Components:**
  - `apps/playground/src/ui/components/QuickSearchPopover.tsx`
- **Proposed Solution:**
  - Implement a standard keyboard focus trap and restore focus to active editor tab on dismiss.
- **Acceptance Criteria:**
  - Pressing `Tab` cycles only within popover controls; focus never escapes to background elements.

---

### [ISSUE-11] Changes Modal Empty State Lacks Baseline Metadata
- **Severity:** `P2 Polish`
- **Workflow / Journey Impacted:** Journey B (Day-to-day coding)
- **Current Behavior:** When no file modifications exist, `ChangesModal.tsx` shows a generic "No changes detected" icon and label. It does not inform the user what baseline was used (e.g., initial project creation, specific snapshot, or last sync).
- **Expected Behavior:** The empty state should display helpful context: "No modifications compared to initial workspace baseline (created 24m ago). 0 files changed." with a secondary button to "Create snapshot".
- **Usability Impact:** Users are left wondering if changes tracking is active or failing.
- **Technical Root Cause:** Minimal empty state template in `ChangesModal.tsx`.
- **Affected Files & Components:**
  - `apps/playground/src/ui/components/ChangesModal.tsx`
- **Proposed Solution:**
  - Enrich empty state with baseline timestamp and snapshot creation shortcut.
- **Acceptance Criteria:**
  - Empty state displays baseline details and clear reassurance that tracking is active.

---

### [ISSUE-12] Floating Dock Minimize Button Confusion
- **Severity:** `P2 Polish`
- **Workflow / Journey Impacted:** Navigation & workspace tools
- **Current Behavior:** In `FloatingDock.tsx:319-345`, the chevron button minimizes the dock row, collapsing all tool icons into a thin address bar strip. Users who click this by accident find their tool icons gone without an obvious hint that the dock was minimized or how to bring it back.
- **Expected Behavior:** When minimized, provide a subtle indicator ("Tools hidden · Click to expand") with tooltip feedback.
- **Usability Impact:** Accidental clicks make tools disappear unexpectedly.
- **Technical Root Cause:** Subtle visual state of the minimized chevron icon with no text label.
- **Affected Files & Components:**
  - `apps/playground/src/ui/components/floating/FloatingDock.tsx`
- **Proposed Solution:**
  - Add an explicit tooltip and clear visual affordance when the toolbar is minimized.
- **Acceptance Criteria:**
  - Minimized state is clear and easily reversible with a single click.

---

### [ISSUE-13] Composer Packages Search Loading State Lag
- **Severity:** `P2 Polish`
- **Workflow / Journey Impacted:** Journey E (Package & dependency management)
- **Current Behavior:** In `ComposerPackagesModal.tsx`, when typing a search query, results from Packagist take 400-800ms. During this interval, the previous search results remain visible without a distinct skeleton or inline spinner on the search field.
- **Expected Behavior:** Show a subtle animated spinner inside the search input during active debounce/network requests so the user knows Packagist is querying.
- **Usability Impact:** Users may believe their search failed or that the input didn't register.
- **Technical Root Cause:** Debounce delay without an immediate optimistic loading indicator on the search icon.
- **Affected Files & Components:**
  - `apps/playground/src/ui/components/ComposerPackagesModal.tsx`
- **Proposed Solution:**
  - Add an inline loader inside the search input during active fetch requests.
- **Acceptance Criteria:**
  - Spinner appears immediately while Packagist search is in flight.

---

## 4. Quick Wins (High Impact, Low Effort)

These 5 improvements require minimal code modifications but will immediately elevate product quality:

| Quick Win | Effort | Impact | Target Component |
| :--- | :--- | :--- | :--- |
| **1. Always Mount Header** | 15 mins | Very High | `apps/playground/src/ui/App.tsx`<br>Remove `{view !== "preview" ? ... : null}` check so header is permanently visible. |
| **2. Remove Zebra Striping from File Explorer** | 10 mins | High | `apps/playground/src/ui/components/FileExplorer.tsx`<br>Remove `isEven` background toggle; set uniform `bg-transparent hover:bg-[#F4F4F5]`. |
| **3. Fix Welcome Screen 3-Card Grid** | 10 mins | Medium | `apps/playground/src/ui/components/WelcomeScreen.tsx`<br>Switch from `sm:grid-cols-2` to `sm:grid-cols-3` so all 3 cards align in a single row. |
| **4. Add Close ('X') to Database Overview Card** | 10 mins | High | `apps/playground/src/ui/components/floating/FloatingDatabaseCard.tsx`<br>Add close button in overview header matching tables view. |
| **5. Eliminate Native `alert()` Calls** | 20 mins | High | `App.tsx`, `FloatingDatabaseCard.tsx`<br>Replace `alert(...)` with inline banner errors or gentle toast notifications. |

---

## 5. Larger Improvements (Strategic Architectural Refinements)

### 5.1 Integrated Preview Pane Navigation Bar
- **Current Architecture:** Preview controls (Reload, Path input, Layout toggle) reside in the bottom floating dock.
- **Recommended Architecture:** Move preview navigation to the top of the preview pane itself (`PreviewHeader.tsx`).  
  - In Split mode:
    - Left column (Editor): 40px tab bar with open files.
    - Right column (Preview): 40px browser bar with `[<] [>] [↻] [ http://localhost /hello-from-playground ] [↗ New Tab]`.
  - Both columns share identical 40px vertical rhythm.
  - The bottom floating dock is no longer burdened with holding an address bar.

### 5.2 Transitioning from Floating Cards to Docked Tool Panels
- **Current Architecture:** Terminal, Database, Logs, and Settings pop up as floating cards at `bottom-[156px]`, overlapping editor lines and lacking background boundaries.
- **Recommended Architecture:** Adopt a VS Code-style collapsible bottom panel for Terminal, Database, and Logs.
  - Clicking "Terminal" slides open a crisp bottom drawer (resizable from 200px to 500px).
  - Terminal, Database, and Logs become tabs in this bottom drawer.
  - The code editor cleanly shrinks vertically above the drawer without occlusion.

---

## 6. UI Consistency & Design System Recommendations

### 6.1 Color Palette Standardization
Ensure all components adhere to the following unified neutral palette:

| Token | Hex Value | Usage |
| :--- | :--- | :--- |
| **Canvas Background** | `#FAFAFA` | Page background, workspace gutter, welcome screen |
| **Surface Background** | `#FFFFFF` | Editor canvas, modal bodies, popover containers |
| **Subtle Neutral Surface** | `#F4F4F5` / `#F5F5F5` | Tab bar background, table headers, hover states |
| **Border Neutral** | `#E5E5E5` / `#E5E7EB` | Dividers, card borders, tab borders |
| **Primary Text** | `#171717` | Headings, active tabs, primary code text |
| **Muted Text** | `#71717A` | Subtitles, file paths, unselected tabs, hotkeys |
| **Brand Accent (Laravel Red)** | `#EF3028` / `#FF2D20` | Active tab accent, primary action buttons, logo |
| **Success Emerald** | `#10B981` | Sync status pill, test passed, added files |
| **Warning Amber** | `#F59E0B` | Dirty file indicator, conflict banner, modified files |
| **Error Red** | `#EF4444` | Test failure, compile error, sync failure |

### 6.2 Typography & Spacing Scale
- **Headings:** Inter, SemiBold (`font-semibold text-[17px]` for header, `text-[24px]` for modals).
- **Body & Controls:** Inter, Medium (`text-xs` or `text-[13px]`, `leading-normal`).
- **Monospace (Code & Terminal):** `'JetBrains Mono', monospace` (`text-[13px]`, line height `20px` or `22px`).
- **Standard Control Heights:**
  - Top Header: `h-12` (48px)
  - Editor Tabs & Preview Bar: `h-10` (40px)
  - Form Inputs & Buttons: `h-[34px]` or `h-[38px]`
  - List Rows (File explorer, commands): `h-[32px]`

---

## 7. Implementation Roadmap

```mermaid
gantt
    title UX Audit Implementation Roadmap
    dateFormat  X
    axisFormat %d

    section Phase 1 (Quick Wins)
    P0 Header Permanence & Default Split View       :active, p1_1, 0, 1
    P1 File Explorer Zebra Striping Removal         :p1_2, 1, 2
    P1 Card Close Buttons & Native Alert Removal    :p1_3, 1, 2
    P2 Welcome Screen 3-Card Grid Fix               :p1_4, 2, 3

    section Phase 2 (Workspace Layout)
    P1 Preview Pane Top Address Bar Integration     :p2_1, 3, 5
    P1 Floating Dock Visual Unification             :p2_2, 4, 6
    P2 Terminal Responsive Dimensions & Auto-Scroll  :p2_3, 5, 7

    section Phase 3 (Polish & Accessibility)
    P2 Quick Search Focus Trapping                  :p3_1, 7, 9
    P2 Create Modal Database Feature Pill           :p3_2, 8, 10
    P2 Changes Modal Baseline Context               :p3_3, 9, 11
```

### Phase 1: Immediate Safety & Polish (Quick Wins)
- **Goal:** Fix critical usability disconnects and polish existing screens without architectural risk.
- **Tasks:**
  1. Make `<Header>` persistently visible across all views (`App.tsx`).
  2. Change initial view state from `"preview"` to `"split"`.
  3. Remove zebra striping in `FileExplorer.tsx`.
  4. Add close ('X') button to `FloatingDatabaseCard.tsx` overview mode.
  5. Replace native `alert()` calls with inline errors/toasts.
  6. Rebalance `WelcomeScreen.tsx` 3-card grid to `sm:grid-cols-3`.
- **Acceptance Criteria:**
  - Header is never unmounted during project sessions.
  - File tree is uniform and clean.
  - No blocking browser alerts appear.

### Phase 2: Workspace Layout & Navigation Refinement
- **Goal:** Align preview controls with industry mental models and eliminate floating occlusion.
- **Tasks:**
  1. Build `<PreviewPaneHeader>` with reload, URL bar, and open in new tab.
  2. Place `<PreviewPaneHeader>` directly above preview iframe in Split view.
  3. Remove address bar from `FloatingDock.tsx` and harmonize its styling with the light neutral design system.
  4. Ensure Terminal responsive max-height fits small displays comfortably.
- **Acceptance Criteria:**
  - Preview address bar sits at the top of the preview pane.
  - Code editor lines are not occluded by floating dark widgets.

### Phase 3: Workflow Depth & Accessibility
- **Goal:** Elevate keyboard accessibility, loading states, and metadata clarity.
- **Tasks:**
  1. Add focus trapping and keyboard navigation safeguards to `QuickSearchPopover.tsx`.
  2. Clarify database capability badge in `CreateNewProjectModal.tsx`.
  3. Enrich empty state in `ChangesModal.tsx` with baseline timestamp.
  4. Add active spinner to `ComposerPackagesModal.tsx` Packagist search input.
- **Acceptance Criteria:**
  - Full keyboard compliance without focus leakage.
  - Transparent system state communication across all modals.

---

## 8. Summary Conclusion

Laravel Playground possesses exceptional core technology. The underlying PHP WebAssembly engine, project snapshotting, and Composer integrations are world-class.

By addressing the top architectural friction points—**keeping the header permanently mounted, providing a dedicated browser bar above the preview pane, unifying the styling of floating tools, and eliminating zebra striping and native alerts**—Laravel Playground will look and feel like an elite, thoughtfully crafted developer environment.
