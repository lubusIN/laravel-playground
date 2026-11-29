# High-severity dependency review

Reviewed the 57 open Dependabot high-severity alerts on main on November 29, 2026. The table records the installed versions and the updated resolutions. No alerts were dismissed.

| Dependabot alerts | Dependency | Installed → patched | Exposure in Playground |
| --- | --- | --- | --- |
| 31 | Babel SystemJS transform | 7.29.0 → 7.29.4 | Workbox build tooling. The normal build compiles the reviewed Playground checkout. |
| 95, 97, 103, 105, 108, 109, 116–121 | Axios | 1.11.0 → 1.20.0 | Experimental browser-Linux fixture. Its entry point exposes Axios to the fixture page. The fixture audit found additional high-severity issues at the initial 1.16.0 candidate. The Playground launcher and Pages Functions use Fetch. |
| 85 | body-parser | 1.20.4 → 1.20.9 | Express dependency of PHP-WASM's Node support. The browser bundle and Pages Functions have no Express request parser. |
| 41, 42, 48–51, 69–72 | brace-expansion | 2.0.2 → 2.1.6, 5.0.2 → 5.0.11 | Lockfile copies support build and archive file matching. See the separate Vivari asset findings below. |
| 59, 60 | Browserslist | 4.28.1 → 4.28.7 | Build-time browser targets from the Playground checkout. Pages accepts no browser target queries or custom Browserslist stats. |
| 44, 45, 53, 55, 56, 64, 65, 68 | fast-uri | 3.1.0 → 3.1.7 | AJV dependency in build tooling. The public outbound proxy uses URL and its own network policy. |
| 28 | Lodash | 4.17.23 → 4.18.1 | Workbox and optional local companion archive tooling. The first patched release, 4.18.0, was deprecated upstream. See the separate Vivari asset findings below. |
| 12, 15–18 | Minimatch | 5.1.6 → 5.1.8, 10.2.2 → 10.2.3 | Build and archive globs. The workspace's 9.0.9 copy already clears these advisories. Vivari ships additional copies. |
| 54, 57, 61 | Nano ID | 3.3.11 → 3.3.18 | PostCSS build dependency. The affected generators are absent from the production browser bundles. |
| 27 | path-to-regexp | 0.1.12 → 0.1.13 | Express's Node-side route matcher. Pages Functions use their own routes. |
| 21, 22 | Picomatch | 2.3.1 → 2.3.2, 4.0.3 → 4.0.4 | Build and test globs. Vivari's pnpm bundle includes a separate copy. |
| 46, 47 | PostCSS | 8.5.6 → 8.5.18 | Vite and Tailwind process the Playground checkout on the host. Imported application builds run in the browser Node runtime or the explicitly invoked sandboxed setup. Pages accepts no CSS compilation requests. |
| 13, 14 | Rollup | 2.79.2 → 2.80.0, 4.58.0 → 4.59.0 | Vite and Workbox output generation. The workflow sets the trusted tooling build's output directory. |
| 19 | serialize-javascript | 6.0.2 → 7.0.3 | Workbox's Terser plugin serializes build options. Its declared 6.x range excludes the first patch, so the override is scoped to that plugin. |
| 79 | source-map-js | 1.2.1 → 1.2.2 | PostCSS source-map processing during builds. Pages accepts no source maps for processing. |
| 6, 81, 98, 133 | Vite | 5.4.21 → 6.4.4, fixture 7.0.7 → 7.3.7 | Host development server and build tool. The editor advisory affects Windows dev servers and has no Vite 5 patch. The fixture also needed the dev WebSocket fix. PWA 0.21.2 supplies Vite 6 peer support. |
| 37 | ws | 8.18.3 → 8.21.0 | PHP-WASM's Node-side WebSocket dependency. Upstream pins the affected version, so the override targets that version. The Pages Functions and browser preview are not Node WebSocket servers. |

The Pages Functions import their own policy and delivery modules. Source maps for the standard and dedicated production builds list none of the lockfile packages in the table. The reusable preparation job installs the frozen lockfile and builds the pinned Playground checkout before uploading an artifact. The protected publishing and cleanup jobs run the release script without installing the workspace dependencies. The alerts identified no vulnerable GitHub Action.

## Browser package-manager archives

The committed Vivari assets are distributed separately from the workspace lockfile. The worker fetches them on first use of the corresponding package manager. Existing Vivari filesystems can also restore installed tools from browser storage.

- npm 10.9.2 ships brace-expansion 2.0.1 and Minimatch 9.0.5. pnpm 9.15.9 has the same external copies.
- pnpm also inlines brace-expansion 1.1.11 and 2.0.1, Minimatch 3.1.2 and 5.1.6, Picomatch 2.3.1, and Lodash 4.17.21 in its generated CLI.
- Imported workspace patterns can reach the affected globbing code when a user runs npm or pnpm, creating a browser-worker availability risk. The bundle inventory confirms Lodash is present. This review did not establish a path from imported data to its affected templating operation.
- These assets are outside Dependabot's lockfile coverage. A vetted refresh needs to cover both package-manager archives and verify what returning sessions restore. The browser-tooling risk remains open and is a blocker for the public-release recommendation.

## Verification

A frozen install and registry audit completed with zero high or critical findings in the workspace lockfile. The experimental fixture installed its pinned versions, emitted its Vite manifest and assets, and had zero high or critical findings in a separate npm audit. Standard and dedicated production builds passed on Node 20 and 22. The 131 targeted Playground tests, 19 release delivery and lifecycle checks, and the fixture Dockerfile check passed. Chromium verified Gymie activation, Livewire HTTP 200, and saved workspace precedence. A separate Vite development smoke confirmed the live browser runtime fetches both npm and pnpm archives.
