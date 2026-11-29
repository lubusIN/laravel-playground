# Prebuilt workspace tools

## Prepare a Linux bundle

Use [Prepare Playground workspace](../../.github/workflows/prebuilt-workspace.yml) with a reviewed recipe. The manual run validates Gymie inside PHP-WASM and produces an Actions artifact containing `workspace.json`, `workspace.zip`, the file inventory and the exact-lockfile audit results. Use an authorized CI repository for artifacts while distribution review is pending.

Run the same preparation steps locally from the repository root with Linux and Docker. Use a new output directory for each run. ARM64 matches the Gymie CI runner.

```sh
bundle_dir="$(mktemp -d)"
docker build -t playground-prebuilt tools/prebuilt-workspace
docker run --rm --user "$(id -u):$(id -g)" \
  --mount "type=bind,src=$PWD/tools/prebuilt-workspace,dst=/tools,readonly" \
  --mount "type=bind,src=$bundle_dir,dst=/output" \
  playground-prebuilt bash /tools/build-linux.sh gymie /output
```

A recipe pins a public repository and full commit in `recipes/<name>.env`. Its reviewed shell script initializes the Laravel demo and publishes application-specific assets. An optional SQL file removes app-specific demo runtime data. The generic runner performs the locked Composer install, `npm ci`, build, platform checks and packaging. Each app needs an explicitly reviewed synthetic database seed, committed Composer and npm locks, `_playground/config.json` with its PHP target, and a Vite manifest under `public/build`.

The supplied preparation image targets PHP 8.4. A recipe targeting PHP 8.3 needs a separately pinned PHP 8.3 preparation image with its declared extensions.

Set `PLAYGROUND_LOCAL_PREBUILT_DIR` to the absolute bundle directory in the local Vite process environment. Set `VITE_PLAYGROUND_PREBUILT_EXPERIMENT=true` and the existing localhost preview trust flag. The experiment reads only `workspace.json` and `workspace.zip` through its loopback endpoints. Open `/prebuilt-workspace.html` to restore, or run the browser harness below. `--smoke` verifies the fresh key, SQLite integrity, dashboard and normal workspace handoff.

## Capture an existing browser workspace

Use Node 22, Chrome, SQLite CLI and an installed Playground checkout. Restore or import the public Gymie demo at `http://localhost:5173/` from commit `41901d0aa47dc9fb66558a131e612ff86b0ce177` in a disposable Chrome profile. Complete the normal setup and close that profile.

Capture the existing safe ZIP export and the demo database from the repository root. Use fresh output directories for each packaging attempt.

```sh
node tools/prebuilt-workspace/capture.mjs /path/to/saved-chrome-profile /tmp/gymie-capture
node tools/prebuilt-workspace/pack-gymie.mjs /tmp/gymie-capture apps/playground/scratch/prebuilt
```

Keep the capture, database and ZIP local. Only `workspace.json` and `workspace.zip` are served by the local Vite middleware.

Set `VITE_PLAYGROUND_PREBUILT_EXPERIMENT=true` in `apps/playground/.env.development.local` and run `corepack pnpm dev`. Use the existing preview trust configuration for the reviewed demo. Open `http://localhost:5173/prebuilt-workspace.html` in a fresh disposable Chrome profile. Click **Restore prepared workspace**, then use **Open normal Playground** for the full editor.

```sh
node tools/prebuilt-workspace/verify.mjs
node tools/prebuilt-workspace/probe-delivery.mjs
```

For a production-shaped local comparison, build with the dedicated loopback settings from the [memory profiling guide](../memory-profile/README.md) and set `VITE_PLAYGROUND_PREBUILT_EXPERIMENT=true` at build time. Opted-in Vite middleware serves the archive from the ignored scratch directory. The archive stays outside the build output.

Run both workloads with the same cold timing conditions and distinct output directories. Run one of each in succession per repetition. Record at least three pairs.

```sh
node tools/memory-profile/profile.mjs --scenario gymie --fresh-setup --prepared \
  --runs 1 --idle-seconds 3 --dist /path/to/build --port 43953 --output /tmp/gymie-prepared-1

node tools/memory-profile/profile.mjs --scenario gymie --fresh-setup \
  --runs 1 --idle-seconds 3 --dist /path/to/build --port 43953 --output /tmp/gymie-source-1
```

For a throttled prepared run, add `--network-kbps 20000` and a fresh output path. This uses CDP on the page target and covers the archive request. Record it as a separate transport trial.

To compare two prepared archives with the same local build, pass `--prepared-bundle /absolute/path/to/bundle` and `--prepared-handoff` for each. Alternate the bundle directory and use a fresh output directory for every run. The summary includes the download and integrity check, restore RPC, checkpoint, normal editor handoff and origin storage estimates.

## Rehearse release delivery

Run the Function and retention checks with Node 22.

```sh
node --test tools/prebuilt-workspace/release-delivery.test.mjs tools/prebuilt-workspace/release-lifecycle.test.mjs
```

## Enable approved releases

1. Run **Prepare Playground workspace** manually from the default branch. After reviewing the exact artifact and clearing dependency and redistribution concerns, enable immutable releases and protect the `playground-release` GitHub environment with required reviewers and default-branch access. In that environment set `PLAYGROUND_APPROVED_ARCHIVE_SHA256` to the reviewed digest and add `PLAYGROUND_IMMUTABILITY_READ_TOKEN` with repository Administration read permission. Leave `PLAYGROUND_PUBLIC_DISTRIBUTION_APPROVED` unset until public distribution is cleared.
2. Run **Manage Playground bundle releases** with `operation=publish`, the successful preparation run ID and artifact name, the reviewed digest and `dry_run=false` when approved. Use the release entry printed by the workflow to configure delivery.
3. In the dedicated Pages build set `VITE_PLAYGROUND_PREBUILT_ACTIVATION=true` alongside `VITE_PLAYGROUND_MODE=dedicated`, `VITE_PLAYGROUND_REPOSITORY`, the full `VITE_PLAYGROUND_REF` and the exact HTTPS `VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN`. Preserve the existing networking policy. Set the separate Pages Function binding `PLAYGROUND_PREBUILT_RELEASES` to `{"version":1,"active":"<new key>","previous":null,"releases":[<printed release entry>]}`. Use the `enable_request_signal` compatibility flag and, for an access-controlled private release, the server-only `PLAYGROUND_RELEASE_READ_TOKEN` with Contents read permission. Keep the build flag and binding unset on the standard public Playground.
4. Verify a fresh hosted launch and a saved reload on the intended origin. To roll back, promote the previous approved key to `active`, set `previous` to another known-working key or `null`, and retain supported entries. If the rollback targets a different commit, deploy the matching `VITE_PLAYGROUND_REF` as well. A saved workspace keeps priority.
5. Keep `PLAYGROUND_RELEASE_CLEANUP_ENABLED` unset until every deployment reference is verified. Set repository variables `PLAYGROUND_DEPLOYMENT_ORIGINS` and `PLAYGROUND_PROTECTED_RELEASES` to complete JSON arrays, then run retention in dry-run mode with the verified active key. The default target is three releases per app, with all active, rollback and supported versions protected. Use `retain=0` to disable cleanup.

The [delivery report](../../docs/refactoring/PREBUILT-WORKSPACE-DELIVERY-REPORT.md) records the Pages binding and protected workflow settings. For a local Wrangler rehearsal, set the binding explicitly to the approved public fixture and use `wrangler pages dev` with the built Playground assets. `measure-release.mjs` measures three transfers through a supplied Pages origin and release key with browser digest checks.

To restore an approved local ZIP before publication, start the dedicated Vite preview on loopback with `VITE_PLAYGROUND_TRUSTED_LOCAL_PREVIEW=true` and `VITE_PLAYGROUND_PREBUILT_ACTIVATION=true`, then run the bridge against its origin and the bundle directory. The bridge prints the test release key. It serves the real Function with a disk-backed simulated upstream and the existing Vite app for other paths.

```sh
node tools/prebuilt-workspace/local-release-preview.mjs http://127.0.0.1:43991 43992 /path/to/local/bundle
PLAYGROUND_ORIGIN=http://127.0.0.1:43992 node tools/prebuilt-workspace/verify.mjs --launcher
```

For the standalone experiment, build with `VITE_PLAYGROUND_PREBUILT_EXPERIMENT=true` and use the versioned release key.

```sh
release_key=playground-41901d0aa47dc9fb66558a131e612ff86b0ce177-1
PLAYGROUND_ORIGIN=http://127.0.0.1:43992 PLAYGROUND_RELEASE_KEY="$release_key" node tools/prebuilt-workspace/verify.mjs
node tools/memory-profile/profile.mjs --scenario gymie --fresh-setup --prepared --prepared-handoff \
  --existing-preview --prepared-release "$release_key" --runs 1 --port 43992 --output /tmp/gymie-release-profile
```
