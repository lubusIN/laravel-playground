# Browser Linux runtime spike

This is an isolated, **experimentally verified** browser build prototype. It does
not replace the working PHP-WASM Playground or provide general npm/Composer
installation in the editor workspace.

The first gate is real `npm run build` under Linux emulated in desktop Chromium,
using Vite 7, the Laravel Vite plugin, Tailwind 4 and native dependencies.
Dependencies are installed **once during image preparation**. There is no
`public/build` in that image: the browser must generate it. The fixture refuses
to run if prebuilt output exists.

## Current evidence

- All 26 profiling/download/compression/protocol/static-server/callback-patch unit tests
  pass (requires Python 3).
- Chromium UI smoke test passes: isolation headers and missing-image handling.
- Native Linux control passes with networking disabled: Vite generates the
  manifest, CSS and JS from the fixture (about 0.8 seconds including npm startup
  on the development machine). This is **not** a browser performance result.
- On September 15, 2026, desktop Chromium 151 on the development Mac successfully
  ran real Linux/arm64 Node 22.14.0 and `npm run build` inside QEMU/WASM. Vite 7.0.7,
  the Laravel Vite plugin 2.0.0 and Tailwind 4.1.12 produced three files totaling
  39,970 bytes. The test executed the compiled JS and verified Tailwind styles
  in an isolated iframe, with no external HTTP/WebSocket requests.
- A separate fresh-context Laravel integration check also passes: the exported
  `public/build` ZIP is imported into the existing PHP-WASM workspace, an actual
  Laravel route renders a Blade view using `@vite`, and the compiled JavaScript
  executes with the expected Tailwind styles. The app tab stays open to retain
  its PHP worker and Service Worker request bridge.
- The measured browser wall-clock time from starting the VM to successful output
  was **509.6 seconds (8.5 minutes)**. The guest-reported build time was 468.4
  seconds; this is not a separate host wall-clock measurement. The static runtime
  assets totaled **523,994,299 bytes (about 500 MiB)**. Browser tests use locally
  served assets, not an internet download benchmark.
- Original boot failures required targeted GLib callback adapters and an ARM
  comparator API correction. Global function-pointer emulation was tested and
  rejected because it breaks libffi. These patches are experimental.
- The separate package-install probe **passes in Chromium 151**: it downloads a pinned, dependency-free npm
  tarball in the browser and passes it through a read-only virtual filesystem
  mount. Real npm runs with an empty cache, `--offline` and `--ignore-scripts` in
  a fresh temporary project, then Node executes the installed package. This is
  not guest network access or general package/dependency resolution.
- The package probe downloaded `is-number@7.0.0` (3,730 bytes), verified SHA-512
  in browser and guest, installed it with real npm and executed it successfully.
  Host wall-clock install time was **216.4 seconds**; the full download/VM boot/
  install/execution run took **255.5 seconds (4.3 minutes)**. The only external
  HTTP request was the pinned tarball; no remote build service was used.
- The transitive package probe also passes in Chromium 151. The browser parsed a
  package-lock v3 fixture, downloaded and independently verified `is-odd@3.0.1`
  and `is-number@6.0.0` (6,248 bytes total), mounted only those archives into the
  network-disabled guest, rewrote their locked sources to local read-only files,
  and ran `npm ci --offline --ignore-scripts`. Both packages and lock entries were
  verified, and the installed `is-odd` API executed successfully. Installation
  took 202.04 seconds; the full run took 252.9 seconds.
- Precompressing the WASM/data assets reduces their transfer payload from
  523,660,403 bytes (499.4 MiB) to 134,978,652 bytes (128.7 MiB). Other loader files
  add a small overhead. Decoded memory and CPU requirements are unchanged.
- Chromium successfully booted from both gzip assets. Runtime response lengths,
  including repeated loader requests, totaled 136,370,502 bytes (130.1 MiB).
  Build CPU latency has not been rebenchmarked after adding gzip.
- General package installation, Composer and `npm run dev`/HMR remain unresolved.

The browser build gate passes, but the measured size and latency are not suitable
for an ordinary hosted Playground startup. The main Playground now exposes this
as an explicitly experimental, opt-in Workspace action. It sends a filtered
frontend-source ZIP to this runtime and imports validated `public/build` files;
it does not install arbitrary dependencies, run Composer, or provide HMR.
Performance, peak memory, live installation and supported browsers still require
validation before production use. Reserved memory is not a peak-memory measurement.

## Maintainer preparation

Visitors would not need Docker. Maintainers currently need Docker and a pinned
`c2w` executable to produce the static JS/WASM/data assets. Conversion compiles
Linux/QEMU and can download substantial dependencies and take a long time.

```sh
corepack pnpm install
corepack pnpm -C tools/browser-runtime-spike image
```

Check out container2wasm v0.8.4 (commit
`6ed3d98882a2b22eafc1334f574c364a5b2b8c47`) outside tracked source, for example
under `/tmp/laravel-browser-runtime-spike/container2wasm`:

```sh
git clone --depth 1 --branch v0.8.4 https://github.com/container2wasm/container2wasm.git /tmp/laravel-browser-runtime-spike/container2wasm
```

Linux maintainers can use the pinned upstream release binary. On an Apple
Silicon Mac, build a native converter using the pinned checkout:

```sh
docker run --rm --platform linux/arm64 \
  --mount type=bind,source=/tmp/laravel-browser-runtime-spike/container2wasm,target=/src,readonly \
  --mount type=bind,source=/tmp/laravel-browser-runtime-spike,target=/out \
  -w /src -e GOOS=darwin -e GOARCH=arm64 golang:1.26.1-bookworm \
  go build -ldflags '-X github.com/ktock/container2wasm/version.Version=v0.8.4' -o /out/c2w ./cmd/c2w
```

Then convert:

```sh
C2W=/tmp/laravel-browser-runtime-spike/c2w \
C2W_SOURCE=/tmp/laravel-browser-runtime-spike/container2wasm \
corepack pnpm -C tools/browser-runtime-spike convert
```

Generated assets and version/checksum metadata live in `.cache/runtime/`, not
in the Playground public folder. Node and direct build dependencies are pinned;
transitive npm dependencies are not yet reproducibly locked across fresh image
builds. The frozen resulting image ID is recorded in runtime metadata.

The Node image/dependency versions are test fixtures, not a maintained secure
production distribution.

The current compatibility-prerequisite report passes Chromium 151 on the ARM64
development Mac. Firefox and Playwright WebKit are recorded as not installed;
Safari and Intel remain untested. This is intentionally not presented as a
cross-browser compatibility result.

After each conversion, optionally generate gzip variants for static serving:

```sh
corepack pnpm -C tools/browser-runtime-spike compress
```

This checks source checksums and retains the original assets. The spike server
negotiates gzip for WASM/data requests with the original MIME type and isolation
headers. A static production host would need equivalent content-encoding
configuration. Gzip improves transfer size, not VM memory or build performance.

The converter adds local, checksum-recorded GLib list comparator/destructor
adapters to the pinned recipe, then relinks QEMU. The observed GLib comparator
calls a two-argument callback through a three-argument function type. The patch
bridges these types explicitly rather than enabling global function-pointer
emulation, which was tested and found incompatible with QEMU's libffi bridge.
An ARM CPU-register comparator has three arguments but was called through the
two-argument `g_list_sort` API; the local QEMU patch uses `g_list_sort_with_data`.
The adapters are experimental and have not been validated for general workloads.
Emscripten recommends typed adapters for this class of issue. See
[function pointer issues](https://emscripten.org/docs/porting/guidelines/function_pointer_issues.html).

## Run

```sh
corepack pnpm browser-runtime
```

Open `http://127.0.0.1:5499`. The server serves static files only and provides
COOP/COEP headers. It does not expose Docker, run commands for browser requests,
or provide a package proxy. The page starts a VM only when its Run button is
clicked. Refresh destroys the current VM and starts clean on the next run.
The visible **Stop and clear runtime** action performs that hard teardown while a
run is active or failed; this is intentionally a reload rather than pretending
that a JavaScript promise cancellation can reliably stop QEMU/WASM.
Workspace builds report VM heartbeats and best-effort guest CPU activity once a
minute. A heartbeat only proves the VM is responding; it does not prove Vite is
making progress. Guest CPU counters may be unavailable. The initial 15-minute
safety limit extends to 30 minutes only if recent CPU progress can be verified;
otherwise it stops at 15 minutes. A timeout means no
`public/build` files were imported. This does not make arbitrary Laravel
frontend builds compatible with the experimental runtime.
Use `http://127.0.0.1:5499/?task=install` for the separate package-install probe.

The initial upstream QEMU loader reserves **2,300 MiB of WASM memory**, in addition
to downloaded assets and other browser overhead. Guest RAM is configured at
512 MiB. No minimum machine specification has been validated.

## Verification

```sh
corepack pnpm -C tools/browser-runtime-spike test
corepack pnpm -C tools/browser-runtime-spike test:ui
corepack pnpm -C tools/browser-runtime-spike test:browser
LARAVEL_URL=http://127.0.0.1:5173 corepack pnpm -C tools/browser-runtime-spike test:workspace
corepack pnpm -C tools/browser-runtime-spike test:install
corepack pnpm -C tools/browser-runtime-spike test:transitive
corepack pnpm -C tools/browser-runtime-spike test:persistence
corepack pnpm -C tools/browser-runtime-spike test:compatibility
```

The browser test uses the existing Playground Playwright dependency. Install its
Chromium browser first, or set `CHROMIUM_EXECUTABLE` to a compatible local binary.
`test:ui` checks the missing-image error state without starting a VM; it is not
evidence that browser builds work.
`test:compatibility` checks cross-origin isolation and `SharedArrayBuffer` in each
installed Playwright engine, records skipped engines and the host architecture in
`.cache/compatibility.json`, and does not boot Linux. Set `REQUIRE_ALL_BROWSERS=1`
in CI to reject missing engines. Playwright WebKit is not Safari, so Safari still
requires a real-browser run. Likewise, an ARM host result does not validate Intel.
The test boots the VM, checks generated manifest/files, executes the compiled JS
in a sandboxed iframe, verifies Tailwind padding/background, and checks that no
external HTTP service was requested. Results and an importable
`public/build` ZIP are written to `.cache/results.json` and
`.cache/build-artifact.zip` **only after success**.

`test:workspace` proves the complete workspace bridge against a running Playground:
the PHP-WASM worker exports the current Laravel project without `vendor` or
`node_modules`; the browser validates the ZIP structure, paths, local headers,
file count and expansion bounds; Linux replaces its fixture workspace while
preserving bundled packages; real `npm run build` generates `public/build`; and
the browser imports only validated build artifacts back into the originating
workspace. The test then renders the Blade page through PHP-WASM and verifies its
compiled CSS and JavaScript. The passing reference exported 62 files, returned
three build files, and completed in 458.3 seconds. Its report is stored in
`.cache/workspace-results.json`.

This bridge intentionally runs the workspace's `build` script as untrusted code
inside the disposable, network-disabled Linux VM. Input is capped at 64 MiB/5,000
files/128 MiB expanded and output remains capped at 8 MiB/100 files. It currently
uses packages bundled in the runtime image and reports missing direct dependencies;
it does not yet install a workspace's arbitrary lockfile.
For the exact `vite build` script, the harness passes Vite's native config-loader
option to avoid an unstable esbuild config-bundling path under emulated ARM. Other
build scripts run unchanged. TypeScript Vite configs are not validated by this v1
bridge.

`test:install` fetches only `is-number@7.0.0` from its pinned npm registry tarball
URL. Browser and guest both verify the recorded SHA-512 checksum. The browser
download omits credentials, rejects redirects, is bounded to 256 KiB and times
out after 30 seconds. The VM has no network adapter and npm lifecycle scripts
are disabled. The test asserts a clean project/cache, checks the generated
lockfile and executes the newly installed package. Successful results, timing
and runtime HTTP transfer headers are saved separately to
`.cache/install-results.json`; existing build results are not overwritten.
Tarball installation is supported by [npm install](https://docs.npmjs.com/cli/v10/commands/npm-install/).
This narrow probe does not install into the Playground's `/workspace` or sync
`node_modules` back to its editor.

`test:transitive` runs the fixed package-lock v3 dependency-tree proof. It stores
its successful report separately in `.cache/install-transitive-results.json`.
The guest has no network adapter: all registry downloads, bounds and integrity
checks happen in the browser before npm starts.

`test:persistence` installs that same dependency tree, archives the isolated npm
project and cache, transfers the archive in bounded chunks, verifies SHA-256 and
stores it in OPFS. The test reloads the page, boots a fresh VM, restores the
snapshot and executes both packages without registry requests or another npm
install. `?task=install&fixture=transitive&persist=1` exposes this flow manually,
including a **Clear persisted packages** action. State is capped at 256 MiB and
uses fixed OPFS filenames. The verified fixture produced a 13,031-byte snapshot;
its npm stage measured 204.75 seconds initially and 0.03 seconds after restore.
The complete restored run still took 51.8 seconds because the Linux VM must boot.
The automated report is `.cache/install-persistence-results.json`.

The iframe is an asset verification fixture, not a static substitute for a
Laravel response. To additionally verify actual Laravel rendering, start the
Playground Vite dev server and set `LARAVEL_URL=http://localhost:5173` when running
the test. That optional test imports the generated ZIP and renders a Blade view
through the existing PHP-WASM runtime in a fresh browser context, without
changing your normal browser's workspace.

To verify Laravel against the previously generated artifact without repeating the
slow VM build:

```sh
LARAVEL_URL=http://localhost:5173 corepack pnpm -C tools/browser-runtime-spike test:laravel
```

This requires a successful `test:browser` artifact, the Vite dev server and an
available Laravel base image. It tests artifact integration, not a new VM build.

## Profiling

```sh
corepack pnpm -C tools/browser-runtime-spike test:profile
```

This runs baseline and experimental `--jitless` Node sequentially in fresh
Chromium contexts and VMs. Each uses the same runtime image, tarball, clean
project and empty install cache. Successful runs save `.cache/profile-baseline.json`,
`.cache/profile-jitless.json` and `.cache/profile-comparison.json`.
Failures stop the comparison; earlier cached results are not treated as success.

The browser records wall-clock durations separately from guest timer values:

- `package-download`: browser tarball download and checksum verification.
- `runtime-load`: loaders, WASM initialization and preloaded filesystem setup,
  ending at Emscripten's `onRuntimeInitialized` callback rather than `preRun`.
- `vm-boot`: emulator startup through Linux/container boot to a shell marker.
- `node-entry`: shell marker through initial Node probe imports and startup.
- `node-startup`: a separate Node child printing its version and exiting.
- `npm-cli-startup`: npm printing its version and exiting, not the entire
  installation-specific module bootstrap. Do not subtract this from installation
  time to claim an exact internal npm breakdown.
- `filesystem-shared-read` / `filesystem-local-read`: 100 reads and byte checks
  from the read-only browser-shared mount versus a guest-local temporary file.
  This is a diagnostic microbenchmark, not a measure of all npm filesystem work.
- `npm-install` and `installed-verification`: installation and lockfile/package
  execution checks, measured independently.

Profiling adds diagnostic commands before installation, warming some guest code
and filesystem pages. Compare the two profiled variants with each other, not
their total time against the earlier unprofiled 4.3-minute test. The comparison
currently records one run per engine; repeated runs and other machines are needed
before making performance guarantees. It does not measure peak memory usage.

The first profiling pair used the earlier `preRun` boundary: its `runtime-load`
measures early loader setup and its `vm-boot` also includes remaining asynchronous
initialization. Only their combined value is a valid startup measure for those
older reports. New results identify the corrected boundary as
`runtime-initialized-v2`; do not compare the individual startup stages across
these schemas. The npm/Node child and filesystem stages are unaffected.
The fully initialized boundary follows the
[Emscripten Module lifecycle](https://emscripten.org/docs/api_reference/module.html#Module.onRuntimeInitialized).

Manual profiling URLs are `/?task=install&profile=1&engine=baseline` and
`/?task=install&profile=1&engine=jitless`. Omitting `profile=1` skips the extra
diagnostic commands. Unknown engines/options are rejected. The default remains
baseline and the working Playground is unchanged.

[`--jitless` is experimental](https://nodejs.org/download/release/v22.14.0/docs/api/cli.html#--jitless)
and disables V8 executable-memory allocation; it is not a general-purpose
performance recommendation. Keep it opt-in until measured compatibility and
performance justify changing a particular workload's configuration.

### First paired result

On the development Mac in Chromium 151, both profiled variants installed and
executed the pinned package successfully. The single-run wall-clock comparison
was:

| Stage | Baseline | Jitless |
| --- | ---: | ---: |
| Node child startup | 4.15 s | 6.47 s |
| npm version command | 30.97 s | 31.45 s |
| Shared mount: 100 reads + byte checks | 6.75 s | 6.94 s |
| Local file: 100 reads + byte checks | 3.55 s | 4.27 s |
| npm install | 220.74 s | 247.17 s |
| Full profiled run | 306.43 s | 340.71 s |

Jitless was about 12% slower in the installation stage in this trial. Its guest
Node also warned that WebAssembly exposure was disabled by conflicting flags.
It is therefore **not adopted as an optimization**; the default remains baseline.
This says nothing about browser-host WebAssembly, which still runs the VM.
The npm stage dominates elapsed time, but these stage timers do not identify all
internal npm CPU/IO costs. No installation speedup or memory reduction is claimed.

This first pair used the legacy startup boundary described above. A separate
normal-engine install test verifies the corrected runtime lifecycle callback;
the additional CLI/filesystem diagnostics are omitted for that test.
That test passed with `runtime-initialized-v2`: runtime loading took 1.30 seconds,
VM boot 17.40 seconds, initial Node probe startup 19.85 seconds and npm installation
215.98 seconds. Total wall-clock time was 256.75 seconds (4.3 minutes), including
download, preparation and verification. This corroborates the earlier unprofiled
result; it is not a speed improvement. Its results are in `.cache/install-results.json`.

### npm internals diagnostic

```sh
corepack pnpm -C tools/browser-runtime-spike test:trace
```

This runs the same fixed offline install in a fresh browser/VM, with a trusted
CommonJS preload applied only to the npm child and npm's own `--timing` flag.
Results are saved separately in `.cache/trace-baseline.json`; earlier baseline
and engine-comparison reports are not overwritten. The equivalent experiment
URL is `/?task=install&trace=1`. Tracing is off by default.

The preload collects bounded aggregate counts and durations for CommonJS
loading, CommonJS compilation **and execution**, selected synchronous filesystem
operations and selected promise filesystem operations. Paths and source contents
are not included in its report. It preserves errors, return values and the
`realpathSync.native` property, and synchronizes patched builtin ESM exports.
The observer uses private Node module APIs solely in this pinned diagnostic;
it is not a language runtime implementation or production instrumentation.

Interpret these numbers carefully:

- `module-load` self time excludes nested module loads in the same family.
  `module-compile-and-execute` includes module initialization, not just parsing
  or V8 compilation. It cannot prove the benefit of a bytecode cache by itself.
- Module and filesystem families overlap. Inclusive module timers also overlap
  their children; promise operations can run concurrently and include time waiting
  for a busy JavaScript event loop. They do not measure pure disk latency. Do not
  sum them to partition total install time or infer CPU percentages.
- Callback-based filesystem APIs, internal Node bindings, preserved native
  realpath calls, FileHandle methods and the initial Node/preload bootstrap are
  not covered. Small observed filesystem totals do not prove IO is negligible.
- npm timers are nested application timers. In pinned npm 10.9.2 the overall
  `npm` timer starts in its `Timers` constructor, after some CLI imports. It is
  not equivalent to the full child-process wall-clock stage. Only sanitized
  timer names/durations are returned, not npm log metadata.
- CPU and maximum RSS come from the **guest** process. They are not browser-host
  CPU utilization or the full emulator/browser memory footprint. Host unit-test
  resource values are not measurements of the guest runtime.
- Instrumentation adds overhead. This diagnostic is not a like-for-like speed
  comparison with an untraced run, and does not claim an optimization.

The npm timing format follows the [npm logging documentation](https://docs.npmjs.com/cli/v10/using-npm/logging/#timing-information).
The pinned CLI already attempts to enable Node's
[module compile cache](https://nodejs.org/download/release/v22.14.0/docs/api/module.html#module-compile-cache).
Setting that option again is not automatically a speed improvement; reuse across
fresh VM boots would require a separately verified cache preparation/import path.

#### First trace result

The automated Chromium 151 run passed the same clean-project, empty npm cache,
SHA-512, offline, disabled-script and installed-code checks. The main Playground
was not involved. The result uses the corrected runtime timing boundary:

| Measurement | Observed value |
| --- | ---: |
| Full browser run | 283.76 s |
| npm child stage, browser wall clock | 242.72 s |
| CommonJS compile-and-execute calls in the image | 599 |
| Compile-and-execute self time, guest timer | 146.19 s |
| Image `readFileSync` calls / aggregate time | 607 / 8.32 s |
| Image `realpathSync` calls / aggregate time | 920 / 5.88 s |
| npm `command:install` timer | 48.68 s |
| npm `reify` timer | 47.56 s |
| npm `reify:unpack` timer | 2.62 s |

These are overlapping diagnostics, not additive components of total time.
In particular, the 146.19 seconds include module execution and related loading
work, not exclusively compilation. Promise `readdir` calls accumulated 132.01
seconds across six calls; that includes event-loop waiting and is **not** evidence
that six directory reads consumed 132 seconds of disk service time.

In the [pinned npm source](https://github.com/npm/cli/blob/v10.9.2/lib/npm.js),
the command class is required and constructed before `command:install` starts.
That timer therefore excludes its module bootstrap, explaining why it is much
shorter than the npm child stage. Together, these observations make cold CLI
module loading/initialization a better next investigation than compressing this
3.7 KB tarball. They do not establish that a compile cache will remove all of
that work, or that filesystem costs are fully accounted for.

Tracing is diagnostic only; the slower traced run is not adopted as a speed
optimization. The next bounded experiment used fresh package projects and npm
download caches so an already-installed package could not be mistaken for a
faster installation. The fixture supplied 610 trusted compile-cache files
(1,490,480 bytes as seen by the guest). With that cache enabled, npm installation
took 232.14 seconds and the full run took 285.2 seconds. In a fresh browser/VM
with the same image but Node's compile cache disabled, installation took 204.34
seconds and the full run took 257.2 seconds. The prepared cache was about 14%
slower for the install stage in this paired trial, so package-install probes now
disable it by default. `?task=install&cache=prepared` remains diagnostic only.
The cache stays in the fixture because its separate effect on the Vite build has
not yet been benchmarked; no build optimization is claimed.
The default result is `.cache/install-results.json`; the opt-in prepared-cache
variant is `.cache/install-cache-prepared-results.json`.

## Guardrails and unresolved work

- Only the bundled build fixture and fixed, checksum-pinned package probe run.
  This is not an arbitrary-code sandbox or a security audit.
- Guest networking is disabled. The browser downloads one pinned public tarball;
  no general `npm install` or Composer capability is claimed.
- A reusable package-lock v2/v3 planner now deduplicates and downloads up to 256
  SHA-512-pinned tarballs from `registry.npmjs.org`, with no credentials, at most
  three concurrent requests, 20 MiB per package and 128 MiB total. Its unit tests
  cover integrity and source rejection. It is wired to npm for the fixed two-package
  fixture by rewriting copied lock entries to read-only local archives. Arbitrary
  workspace locks, npm-cache population, lifecycle-script permissions and broad
  peer/optional dependency behavior remain unvalidated.
- Linux emulation does not bypass browser CORS. General installation needs a
  dependency/download bridge; support for arbitrary public/private packages is not
  guaranteed by this experiment.
- Output is bounded and artifact paths/manifests are checked before previewing.
- A failed/timed-out run requires reloading the page to tear down the VM; the
  timer is not a hard CPU or memory limit. Browser tests close their context.
- OPFS persistence is proven only for the fixed two-package fixture. The real
  Laravel workspace bridge is proven in the isolated harness, but main-UI wiring,
  dependency-aware `node_modules`, scalable binary transfer, interactive terminal,
  HMR, cross-browser support and package authentication remain separate gates.
- Installing PHP packages would not automatically resolve compatibility with
  extensions/process features in the existing PHP-WASM preview.
- Distribution must preserve upstream/component licenses and meet corresponding
  source requirements; generated Linux/QEMU assets are not simply Apache-licensed.

Upstream: [container2wasm](https://github.com/container2wasm/container2wasm),
[browser example](https://github.com/container2wasm/container2wasm/tree/v0.8.4/examples/emscripten-simple),
[QEMU WASM](https://github.com/ktock/qemu-wasm),
[browser network restrictions](https://github.com/container2wasm/container2wasm/tree/v0.8.4/examples/networking/fetch).
