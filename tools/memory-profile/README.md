# Local browser memory profiling

Run from the repository root on macOS with Node 22, Chrome, Clang and installed workspace dependencies. The harness starts Vite preview on loopback and creates a new temporary Chrome profile for each repetition. A Gymie repetition imports the pinned real repository, waits for an interactive dashboard, records idle, reloads the same profile, and waits for the cached interactive dashboard and another idle window. The welcome workload uses a separate standard build.

## Build the two workloads

From `apps/playground`:

```sh
NODE_ENV=production VITE_PLAYGROUND_MODE=standard VITE_PLAYGROUND_PROFILE_PHP=true \
  node ./node_modules/vite/bin/vite.js build --outDir dist-profile-standard

NODE_ENV=production VITE_PLAYGROUND_MODE=dedicated \
  VITE_PLAYGROUND_REPOSITORY=lubusIN/gymie \
  VITE_PLAYGROUND_REF=41901d0aa47dc9fb66558a131e612ff86b0ce177 \
  VITE_PLAYGROUND_TRUSTED_LOCAL_PREVIEW=true VITE_PLAYGROUND_PROFILE_PHP=true \
  VITE_PLAYGROUND_NETWORK_MODE=restricted VITE_PLAYGROUND_NETWORK_APPROVED=true \
  VITE_PLAYGROUND_NETWORK_ALLOW_WRITES=false \
  VITE_PLAYGROUND_NETWORK_ALLOWED_ORIGINS=https://ui-avatars.com,https://fonts.bunny.net \
  node ./node_modules/vite/bin/vite.js build --outDir dist-profile-dedicated
```

The trusted fixture runs reviewed code on a loopback listener. Use these artifacts only for local diagnostics. The instrumentation flag does not alter the trust policy.

## Record and summarize

From the repository root, use separate output directories for each comparison side:

```sh
node tools/memory-profile/profile.mjs --scenario welcome --runs 3 \
  --dist dist-profile-standard --output /tmp/lp-before-welcome

node tools/memory-profile/profile.mjs --scenario gymie --runs 3 \
  --dist dist-profile-dedicated --output /tmp/lp-before-gymie

node tools/memory-profile/summarize.mjs /tmp/lp-before-welcome /tmp/lp-before-gymie
```

Build the candidate with the same values and use new directories for its three matched runs. `--app-dir` can point at a separate build checkout. `--port` defaults to 43933 and `--idle-seconds` defaults to 30. Pick the same timings, Chrome build and workload on both sides. Avoid concurrent installs or other Chrome profiling jobs. The harness refuses to overwrite an existing capture. Raw JSONL, profiles and build artifacts belong outside Git.

For a separate cached comparison from the same saved workspace, complete a real Gymie import in a disposable Chrome profile and close that browser. Use the same port as the original import. Run each build in turn against the same saved directory. The harness copies it before launching Chrome and reports these runs under `gymie-cached`.

```sh
node tools/memory-profile/profile.mjs --scenario gymie --runs 1 \
  --dist dist-profile-dedicated --cached-profile /tmp/lp-saved-gymie \
  --port 43933 --output /tmp/lp-cached-before-1
```

Repeat in alternating build order with a different output directory for each repetition. Use the cold-and-reload command for the primary comparison.

For a PHP-only comparison, use `--php-baseline` with the real saved Gymie profile. This records a blank-browser window, then samples 30, 60 and 120 seconds after the authenticated dashboard has initialized Livewire. The harness checks that Node is inactive at preview readiness and after the final idle sample. Run A1, B1, A2, B2, A3 and B3 consecutively with fresh Chrome processes and identical copies of the saved profile. Use distinct directories and the same original origin for every run.

```sh
node tools/memory-profile/profile.mjs --scenario gymie --runs 1 --php-baseline \
  --dist /absolute/path/to/build --cached-profile /tmp/lp-saved-gymie \
  --port 43933 --output /tmp/lp-phase3-A1
node tools/memory-profile/summarize.mjs /tmp/lp-phase3-A1
```

Run a separate repetition with `--php-details` for a PHP worker heap snapshot and a read-only filesystem inventory. These diagnostics run after the final timing window. Heap snapshots can affect garbage collection and belong outside the primary comparison. Keep raw snapshots local because they can contain application data.

## Node and file discovery experiments

Add `--builds 2 --node-probe` to the regular Gymie command. The harness records both warm builds and their SHA-256 asset digests, waits for the steady state, checks that an owner-scoped workspace checkpoint was persisted, tears down Node, and measures the next successful build. This is a diagnostic action in a disposable browser profile. It does not happen during ordinary application use. The `node` records contain command durations, discovery paths and artifact sync times.

Add `--node-clean-first` to observe the existing `/project` cleanup before full teardown. This separates the effect of dropping the project files from the effect of releasing the SDK workers and kernel-managed caches.

For an end-to-end comparison of automatic dedicated release, use `--builds 2 --tooling-recovery` on each artifact. This records the launcher’s Node status at preview readiness, the real Terminal `npm --version` command after idle, and the first and second frontend builds. The release occurs through the application’s dedicated setup path.

To isolate the setup Node footprint from cross-run variation, use `--node-probe --hold-setup-node` on the dedicated artifact. This browser-only control holds the first automatic teardown so the harness can sample the same authenticated workspace before and after it explicitly releases Node. Use it separately from the automatic-release comparison.

To sample path-walk allocations independently, save the recorded discovery calls as a JSON array of `{ "method": "allFiles", "root": "/workspace" }` or `{ "method": "listVendorFrontendFiles", "root": "/workspace/vendor" }` entries. Use a copy of the same real cached workspace for every comparison. The allocator samples only the PHP worker while the recorded traversal calls run.

```sh
node tools/memory-profile/profile.mjs --scenario gymie --runs 1 \
  --dist dist-profile-dedicated --cached-profile /tmp/lp-saved-gymie \
  --walk-plan /tmp/lp-walk-plan.json --idle-seconds 8 \
  --port 43933 --output /tmp/lp-walk-before-1
```

## Fresh Composer and PHP setup comparison

Build the baseline and candidate with PHP diagnostics enabled and use the same dedicated configuration for both. Alternate artifacts in fresh Chrome processes. This mode records the real import, Composer setup, the first authenticated preview, and idle at 30, 60 and 120 seconds. It checks that dedicated setup has released Node before sampling idle. The Composer stream records command names without retaining PHP snippets, request output or environment values.

```sh
node tools/memory-profile/profile.mjs --scenario gymie --runs 1 --fresh-setup \
  --dist /absolute/path/to/build --idle-seconds 8 --port 43936 --output /tmp/lp-phase4-A1
node tools/memory-profile/summarize.mjs /tmp/lp-phase4-A1
```

The setup timeline includes Composer commands, individual child processes, archive writes, and explicit PHP rotations. Very short phases can fall between OS samples. The observed capacity includes weak references to detached WASM memories that were still visible at a sampling point.

## Reading the traces

- `process` records list the Chrome process group and physical footprint and RSS in bytes per PID. The sampler calls macOS `proc_pid_rusage` for the CDP `SystemInfo` PIDs. Readings where a PID disappeared are excluded from the summary. Summing Chrome process footprint is OS accounting. It includes Chrome overhead, shares, compression and memory outside V8.
- `workers` records split V8 JavaScript heap from backing storage. PHP instrumentation also reports the capacities of WASM memory buffers. These are different measures and must not be added to the process footprint. A capacity sample can see an already detached module before collection. It estimates reachability at a sample, while lifecycle events show observed initialization and exit. Missing fields mean the target was unavailable or did not expose the measurement.
- `runtime` records identify worker scope, workspace, session, runtime ID, reason, version where established, event duration, and whether an explicit exit detached the instance. The CDP worker trace can be aligned by time. It cannot attribute isolate backing storage to an individual PHP runtime inside that worker.
- The summary reports the peak before first preview, the peak through idle, and the median over the last ten seconds of the idle window. Navigation to first interactive preview includes launcher and browser work. It does not isolate PHP or database time. Runtime events record PHP initialization duration separately. A peak is the highest sampled point.
