# Prebuilt workspace tools

## One-click workflow (recommended)

1. Configure `_playground/config.json` in your application repository with `setup.steps` (`composer-install`, `npm-install`, `npm-build`, plus any database/asset steps) and optional `prebuilt.sanitizeSql` (see [Laravel example](examples/laravel/_playground/config.json) and [Gymie example](examples/gymie/_playground/config.fragment.json)).
2. Enable **Immutable releases** in the application repository settings. For a public/internal repository, set the repository variable `PLAYGROUND_PUBLIC_DISTRIBUTION_APPROVED=true` once after reviewing dependency and licensing terms.
3. Copy [playground-prebuilt.yml](examples/laravel/playground-prebuilt.yml) into your application's `.github/workflows/`, pin it to the reviewed Playground full commit SHA, and run **Publish Playground workspace** from the default branch.
   - `prepare` (`contents: read`) reuses an existing valid immutable prerelease if `(app commit, tooling commit)` already matches, or builds, sanitizes, verifies in Chromium (`--prepared-smoke`), and passes an internal temporary artifact (`retention-days: 1`).
   - `publish` (`contents: write, actions: read, id-token: write, attestations: write`) generates a Sigstore build provenance attestation (`workspace.zip.sigstore.json`) via `actions/attest-build-provenance`, publishes the versioned immutable prerelease `playground-<app commit>-<run ID>`, and updates `latest.json` on an orphan `playground-releases` metadata branch (automatically created on first publish).
   - `cleanup` is **opt-in** (`cleanup: true` input or `PLAYGROUND_RELEASE_CLEANUP_ENABLED=true`) and retains the latest 3 releases while protecting active and rollback versions from `latest.json` and `PLAYGROUND_DEPLOYMENT_ORIGINS`.
4. On an approved dedicated Cloudflare Pages deployment (`VITE_PLAYGROUND_MODE=dedicated`, `VITE_PLAYGROUND_REPOSITORY`, `VITE_PLAYGROUND_REF=<40-char SHA>`, `VITE_PLAYGROUND_PREBUILT_ACTIVATION=true`, `VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN`), `/__prebuilt_release__` delivers public releases **without GitHub REST API calls** by reading `https://raw.githubusercontent.com/<owner>/<repo>/playground-releases/latest.json`, verifying the `workspace.zip.sigstore.json` Sigstore provenance attestation offline in Cloudflare Workers, and streaming `workspace.zip` directly from GitHub's release download CDN (or uses `PLAYGROUND_PREBUILT_RELEASES` / `PLAYGROUND_RELEASE_READ_TOKEN` for explicit overrides or private repositories). Saved visitor workspaces always take precedence.
   - To track the latest valid immutable release automatically without updating `VITE_PLAYGROUND_REF` or redeploying Cloudflare for new application commits, set `VITE_PLAYGROUND_RELEASE_TRACKING=latest` on the dedicated build (the default remains `pinned`). Explicit rollback remains supported via `PLAYGROUND_PREBUILT_RELEASES` or pinning `VITE_PLAYGROUND_REF` in `pinned` mode.

## Call from an application repository (manual approval workflow)

Copy the [Laravel caller workflow](examples/laravel/playground.yml) into your application's `.github/workflows/`. Its preparation and release jobs call the [shared build](../../.github/workflows/prebuilt-workspace.yml) and [release workflow](../../.github/workflows/prebuilt-release.yml) at the same reviewed full commit SHA. Use the **application's default branch** to dispatch either operation. The build uses the application commit selected by the dispatch. GitHub stores the `playground-workspace` artifact, releases and environment approvals in the application repository. The release tag is `playground-<app commit>-<preparation run ID>` and points to that application commit. Prepare again after updating the Playground pin.

GitHub must allow the caller to access the reusable workflows. Gymie is public and the current Playground repository is private, so Gymie and independent public apps need a reviewed, publicly accessible Playground tooling revision. The checkout and browser smoke require the Playground build source at that revision. Eligible private callers can use GitHub's private workflow sharing and explicitly forward an optional `PLAYGROUND_TOOLING_READ_TOKEN` with Contents read access to the tooling repository only. Forward the named secret under each applicable caller job's `secrets`. [GitHub workflow access rules](https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations#access-to-reusable-workflows)

In Gymie, merge the [setup fragment](examples/gymie/_playground/config.fragment.json) into the existing `_playground/config.json` and add its [sanitizer](examples/gymie/_playground/sanitize.sql). The [minimal Gymie caller](examples/gymie/playground.yml) prepares a bundle. Use the full Laravel caller workflow in Gymie to also enable publication and retention. Other applications can start with the [Laravel setup example](examples/laravel/_playground/config.json).

The preparation container runs the application's `setup.steps` in order, using locked Composer installation and `npm ci`. Setup is fail-closed, including any step marked `continueOnError` for browser setup. The app supplies a synthetic SQLite seed, committed Composer and npm lockfiles and a Vite manifest under `public/build`. An optional `prebuilt.sanitizeSql` names a committed SQL file relative to `_playground/`. It runs on a copy of the seeded database. The current Linux image targets PHP 8.4 and checks the application's declared extensions. The browser smoke verifies the approved bundle in PHP-WASM before upload. The artifact includes the descriptor, ZIP, file inventory and lockfile audits for review.

The preparation job checks out source and tooling with credentials disabled after checkout. It exports the application without Git metadata and executes setup in a container with read-only source and tools and no GitHub credentials. Use dependencies the container can download without release credentials. Keep `PLAYGROUND_PUBLIC_DISTRIBUTION_APPROVED` unset while approval is pending. The gate covers Actions artifacts and release assets in non-private repositories because GitHub users with repository read access can download artifacts. [GitHub artifact access](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts)

## Prepare the same bundle locally

From the Playground root, use Linux and Docker (ARM64 matches CI). Set `app_checkout` to your reviewed application checkout and `app_repository` to its GitHub `owner/repo`. The commands export the selected commit and ignore local changes.

```sh
source_dir="$(mktemp -d)"
bundle_dir="$(mktemp -d)"
app_sha="$(git -C "$app_checkout" rev-parse HEAD)"
git -C "$app_checkout" archive "$app_sha" | tar -xf - -C "$source_dir"
docker build -t playground-prebuilt tools/prebuilt-workspace
docker run --rm --user "$(id -u):$(id -g)" \
  --mount "type=bind,src=$PWD/tools/prebuilt-workspace,dst=/tools,readonly" \
  --mount "type=bind,src=$source_dir,dst=/source,readonly" \
  --mount "type=bind,src=$bundle_dir,dst=/output" \
  playground-prebuilt bash /tools/build-linux.sh /source /output "$app_repository" "$app_sha"
```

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

Run the caller configuration, Function and retention checks with Python 3.11 and Node 22.

```sh
python3 tools/prebuilt-workspace/prepare_application_test.py
node --test tools/prebuilt-workspace/sigstore-verify.test.mjs tools/prebuilt-workspace/release-delivery.test.mjs tools/prebuilt-workspace/release-lifecycle.test.mjs
```

## Enable approved releases

1. In the **application repository**, enable immutable releases and protect the `playground-release` environment with required reviewers and default-branch access. Add the environment secret `PLAYGROUND_IMMUTABILITY_READ_TOKEN` with Administration read permission for the application repository. For a non-private application, set the repository variable `PLAYGROUND_PUBLIC_DISTRIBUTION_APPROVED=true` only after clearing dependency, licensing and redistribution review.
2. Dispatch `operation=prepare` from the default branch. Review the exact artifact and its audit results, then set the environment variable `PLAYGROUND_APPROVED_ARCHIVE_SHA256` to that ZIP digest. When approved, dispatch `operation=publish` with the preparation run ID, the reviewed digest and `dry_run=false`. Use the printed release entry to configure delivery. Its `releaseRepository` is the application repository.
3. In the dedicated Pages build set `VITE_PLAYGROUND_PREBUILT_ACTIVATION=true` alongside `VITE_PLAYGROUND_MODE=dedicated`, `VITE_PLAYGROUND_REPOSITORY`, the full `VITE_PLAYGROUND_REF` and the exact HTTPS `VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN`. Preserve the existing networking policy. Set the separate Pages Function binding `PLAYGROUND_PREBUILT_RELEASES` to `{"version":1,"active":"<new key>","previous":null,"releases":[<printed release entry>]}`. Use the `enable_request_signal` compatibility flag and, for an access-controlled private release, the server-only `PLAYGROUND_RELEASE_READ_TOKEN` with Contents read permission. Keep the build flag and binding unset on the standard public Playground.
4. Verify a fresh hosted launch and a saved reload on the intended origin. To roll back, promote the previous approved key to `active`, set `previous` to another known-working key or `null`, and retain supported entries. If the rollback targets a different commit, deploy the matching `VITE_PLAYGROUND_REF` as well. A saved workspace keeps priority.
5. Keep `PLAYGROUND_RELEASE_CLEANUP_ENABLED` unset until every deployment reference is verified. In the application repository, set `PLAYGROUND_DEPLOYMENT_ORIGINS` and `PLAYGROUND_PROTECTED_RELEASES` to complete JSON arrays, then dispatch `operation=retention` in dry-run mode with the verified active key. The default target is three releases, with all active, rollback and supported versions protected. Use `retain=0` to disable cleanup.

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
