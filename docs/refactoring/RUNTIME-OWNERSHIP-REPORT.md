# Runtime ownership and lifecycle stabilization

## Original findings

| Finding | Status at review | Current protection and remaining defect |
| --- | --- | --- |
| F03. Node work can outlive its PHP workspace | Partially resolved | Vivari already reserved project switching across a full build, install, or terminal operation. Node-to-PHP artifact writes already used the captured project and session. Old preview URLs still reached the active PHP workspace. PHP commands also lacked the busy check used by Node, and several editor and explorer results could outlive their session. |
| F04. Project transition lacks one commit or rollback | Partially resolved | Snapshot integrity already established durable writers, kept manual snapshots independent, and verified the named target checkpoint before releasing autosave. The UI still published selection before its final worker check. Recovery could attempt to checkpoint the project displayed in the shell after the worker had changed owner. ZIP preparation also treated an absent result as permission to continue setup. |
| F05. Retry can inherit rejected initialization or an unsuccessful version | Partially resolved | PHP-WASM already cleared rejected initialization and verified version on returning-project activation. The browser client still cached a failed worker startup and PHP initialization accepted a failed early platform health check. Two setup callers ignored a structured version failure. The Vivari boot promise could retain a synchronous failure. |

## Changes

- Each project session gets a new scope within the existing preview route. The Service Worker retires the old connection, the client rejects stale requests and suppresses stale UI results, and the worker checks the scope again before issuing a response. An in-place PHP restart keeps the current scope.
- PHP command admission now covers public Composer, Artisan, shell PHP, tests, and SQLite calls through their complete worker operations. The existing transition guards refuse replacement during active commands. Internal Composer scripts and recovery can still call the PHP helpers they already use. The existing Node reservation is reused. Node mirror cleanup now waits for completion and refuses active Node work.
- Project switches verify the target worker identity before publishing selection. The recovery screen retains the previous project as a recovery choice. ZIP setup requires an owned project and preserves the previous workspace on preparation failure. File Explorer, editor, build completion, and terminal preview refresh callbacks use their originating session.
- Browser worker construction and module failures release the rejected API promise so a retry can create a worker. Failed PHP platform checks stop bootstrap. Version changes update the Composer platform metadata after verification. Vivari clears its boot attempt after either rejection or success.
- A displaced tab now warns when the durable writer changes. The warning uses an ownership notification and checks the existing IndexedDB writer. It keeps drafts in the editor and provides **Copy unsaved edits** and **Reopen saved workspace**. Opening or replacing a workspace through the existing lifecycle controls requires resolving those drafts first. Reopening requires confirmation when drafts would be discarded. The notification carries no file content and creates no edit synchronization.

The runtime and request guards live in `php/worker-thread.ts`, `php/client.ts`, `sw.ts`, and `node/nodeRuntime.ts`. Transition, clipboard, and editor changes live in `ui/App.tsx`, `ui/components/ImportZipModal.tsx`, `ui/components/FileExplorer.tsx`, and `ui/components/Terminal.tsx`. The ownership notification uses the writer lease in `php/checkpointStore.ts`.

## Reproduction and browser evidence

The test host was Chrome 158.0.8127.37. The harness used the real `lubusIN/gymie` repository pinned to `41901d0aa47dc9fb66558a131e612ff86b0ce177` for both a fresh GitHub import and a saved workspace. The second workspace was a Laravel 12 project created through the standard UI, with its own identity and checkpoint. The harness copied a closed browser test profile and added distinct source markers and an SQLite probe in the disposable copy.

```sh
VITE_PLAYGROUND_TRUSTED_LOCAL_PREVIEW=true npm run dev
PLAYGROUND_CACHED_PROFILE=/path/to/closed/chrome/test/profile node tools/runtime-ownership/verify.mjs
```

The Vite server used `http://localhost:5173` and the existing explicit localhost preview policy. The full harness accepts `PLAYGROUND_ORIGIN` for a local build. Run `fresh-github` without a supplied profile to verify import from GitHub. The `tab-only` argument runs the displacement and startup retry scenarios. `startup-only` runs the worker startup faults without a saved profile. Use `auto-build` with the closed two-workspace profile printed by the full run for the build overlap check. Set `PLAYGROUND_IMPORT_ZIP` to a real archive of the pinned revision and use `cancel-zip` for the import recovery check.

| Scenario | Result |
| --- | --- |
| Old preview URL after changing project | Before the fix, the Gymie and Laravel URLs shared a scope and both returned HTTP 200 with the Laravel workspace marker. After the fix, the old Gymie URL returned 503 and the independent Laravel URL returned 200 with its own marker. Returning to Gymie recovered its original marker and SQLite row. |
| Switch during Composer and npm | Held Composer before its archive fetch and npm before its process launch, then attempted the normal menu action. Each switch was blocked with the matching runtime message. Composer and npm completed after the barriers were released. |
| Switch during Auto Build | Edited Gymie's Filament stylesheet in Monaco and held the real Node build operation. The switch was blocked. After release, Vite synchronized CSS containing the new Tailwind utility. A subsequent switch recovered the independent project's unchanged source marker. An earlier harness run timed out on the final switch. The passing run waited for the build completion event before attempting it. |
| PHP version and preview during restart | The independent workspace verified PHP 8.4 and 8.3 in both directions. A preview request overlapping restart returned 200 with the same workspace marker and the same session scope. |
| Failed source checkpoint before switching | Injected an IndexedDB `QuotaExceededError` before rebinding PHP. The switch aborted, and the independent Laravel workspace remained open with its source marker. |
| Failed project restoration | Injected a read failure for Gymie's named checkpoint after preparing the target. The independent Laravel project's selection remained published. **Return to previous project** recovered its source. |
| Pending checkpoint and rapid switches | Held IndexedDB's open completion for an active save. PHP still owned the independent Laravel workspace while the save was pending. After releasing it and switching twice, both projects retained their own files. |
| Fresh GitHub import | Started from an empty Chrome profile, imported the pinned revision, and reached the rendered Gymie dashboard with Filament styling and Livewire. PHP 8.4.17 reported Intl available and SQLite contained 200 seeded members. |
| ZIP cancellation | Started importing the real pinned Gymie source ZIP and cancelled setup. The application reopened the previous Gymie workspace, recovered its source marker, and kept the original project list. |
| Two-tab write transfer | The older Gymie tab displayed the warning before a save. Copy preserved the Monaco draft. Attempting to create a project was blocked with the draft intact. Declining reopen kept the draft available. After explicit confirmation, reopening loaded the newer tab's durable marker. |
| Worker retry | Injected a PHP Worker construction failure, an HTTP 503 on the PHP Intl asset for both 8.3 and 8.4, and a Vivari Worker boot failure. PHP reported the Intl load error and successfully retried with Intl available. A subsequent real Node command returned v24.18.0. |
| Unit and type checks | The repository test run passed 1,155 Playground unit tests alongside the companion, shared runtime, and browser-runtime suites. TypeScript and `git diff --check` passed. |

## Production-shaped verification

- All six selected Playwright checks passed on the production standard build served at `http://localhost:43980`. They exercised the standard sandbox, toolbar navigation, in-place session recovery, PHP 8.3 and 8.4 checkpoints, combined GitHub checkpoint restoration, and project switching. Some earlier parallel runs timed out on initial preview visibility and reload assertions.
- The production dedicated build at `http://localhost:43979` used the reviewed Gymie revision, restricted networking, and the existing explicit loopback flags. The prepared bundle run injected failures within the archive transaction and after the durable write. The first failure left zero partial keys and records. The second left a complete durable checkpoint that the normal launcher recovered and retained.
- A separate dedicated Gymie run verified PHP 8.4.17 with Intl and SQLite while Node was idle, navigated to Members, received a Livewire 200 and a 419 for the invalid CSRF control, completed Artisan and Composer require, update, and remove, ran npm and Vite, and passed restart and ZIP export. Its Auto Build menu lookup and experimental-page revisit failed. The focused prepared bundle run independently verified existing checkpoint precedence.

## Remaining limitations and readiness

The two-tab flow preserves in-memory drafts for manual copying. Failure injection used disposable profiles and left existing developer browser storage intact. Browser checks used Chromium. One standalone `tab-only` run timed out waiting for the initial Gymie dashboard. The full harness exercised the two-tab scenario successfully. WASM binary corruption and delayed responses from every editor and explorer operation were outside this run’s coverage. The older Artisan E2E case still assumes a PHP runtime before project activation and hardcodes port 5173. Gymie’s real Artisan check passed in the dedicated build.

The prepared bundle can use the verified ownership and durable commit path. Automatic activation still needs its own review of activation, cancellation, and fallback before production integration. GitHub Actions bundle generation was outside this phase.
