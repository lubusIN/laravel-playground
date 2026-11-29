# Phase 6A · Automated prebuilt workspace generation

The manual workflow prepares the reviewed Gymie commit in a pinned Linux container. The Linux archive restores through the existing version 1 experiment in standard Vite development and a dedicated production-shaped build. The workflow is ready for an authorized CI rehearsal. Public distribution still requires advisory and licensing review.

## Implementation and Linux results

- [The manual workflow](../../.github/workflows/prebuilt-workspace.yml) targets GitHub-hosted Ubuntu 24.04 ARM64. It checks out Playground with read-only contents permission and ephemeral checkout credentials, builds the preparation image, runs the reviewed recipe as a non-root user, and rehearses the restore in Chromium before uploading an Actions artifact. Application code runs with an empty tool home, an isolated cache, reviewed inputs, and no runner credential mounts or forwarded secret variables. The artifact has fourteen-day retention and includes the exact-lockfile audit results. [GitHub-hosted runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) · [GitHub Actions security](https://docs.github.com/en/actions/reference/security/secure-use)
- [The Linux runner and recipes](../../tools/prebuilt-workspace/README.md) separate project-specific setup from packaging. The only enrolled recipe checks out `lubusIN/gymie` at `41901d0aa47dc9fb66558a131e612ff86b0ce177`, verifies the fetched Git commit, and executes Gymie's original `setup-demo` Composer script for migration, seeding, and Shield permissions. It publishes Filament assets, installs frontend dependencies with `npm ci`, and runs the repository's Vite build. Both lockfiles are checked byte-for-byte before and after setup.
- The rehearsal built the OCI image on Debian 13 ARM64 in a disposable local VM and ran two independent, cache-empty containers with separate Git checkouts and output directories. The image uses digest-pinned PHP 8.4.27, Composer 2.10.3, and Node 22.21.1 with npm 10.9.4. A dated Debian snapshot fixes extension build inputs. The resulting PHP had Intl with ICU 72.1, PDO SQLite with SQLite 3.40.1, and ZIP. Both runs passed Composer's native platform check, Vite 6.4.3, migration status, and SQLite integrity and foreign-key checks.
- The GitHub browser step pins Node 22.21.1, uses the repository's pnpm 9.0.0 and frozen lock, and installs the Chromium build tied to Playwright 1.58.2, revision 1208. `actionlint` 1.7.12 passed. The hosted dispatch and upload remain unverified because this work is uncommitted. The local Docker build and runs used host networking inside the disposable VM after its Docker bridge could not resolve the Debian snapshot host. The workflow uses the hosted runner's default container networking. [Playwright browser tooling](https://playwright.dev/docs/browsers)

## Bundle format and hygiene

`workspace.zip` contains Laravel source, Composer vendor files and autoload metadata, lockfiles, the original Playground configuration, the compiled Vite and Filament assets, and one sanitized SQLite database. `_playground/prebuilt.json` and `workspace.json` use the existing version 1 metadata. The external descriptor adds compressed and expanded size, entry count, ZIP SHA-256, both lockfile SHA-256 digests, and the native toolchain and PHP extensions. `inventory.json` records each entry's size, mode and digest, plus sanitized database table counts. The experimental importer still validates the original descriptor fields and checks the actual archive in PHP's worker.

The packer sorts paths, sets ZIP timestamps to 1980-01-01, emits regular-file permissions as 0644 or 0755, and rejects unsupported filesystem entries. It omits the generated `public/storage` symlink and excludes Git metadata, Node dependencies, runtime environment files, package credentials, private-key filename types, Laravel caches and logs, and SQLite sidecars. The packer and restoration use the existing limits of 64 MiB compressed, 256 MiB expanded, and 25,000 entries. The Linux ZIP contained no ELF or Mach-O headers. Its text files contained no rehearsal workspace paths. Platform-specific Node modules are used during compilation and excluded from the bundle. The browser and Linux packers share the reviewed Gymie database cleanup recipe.

The database is copied through SQLite's backup API, sanitized and vacuumed. The two bundles each contain 35 migrations, 200 synthetic members, and 16 demo users. Session, password reset, personal access token, and communication delivery tables are empty. The original source fixture and its database seed remain key review inputs for any additional recipe.

## Reproducibility

| Result | Clean Linux A | Clean Linux B |
| --- | ---: | ---: |
| Compressed bytes | 47,579,178 | 47,578,995 |
| Expanded bytes | 173,617,079 | 173,617,079 |
| Entries | 19,669 | 19,669 |
| SHA-256 | `24efa72822294caab9c77904958a33aeab7f2abcbaaf9973eddcf4505554e52e` | `88a924689410494d2b7be2a8e86d14d4db6a57c483b0feda450f5712fdc440a7` |

The two runs generated the same paths and normalized modes, installed the same 180 Composer package versions, and retained identical npm locks. The Composer lock digest was `3bcce0fc8ea751705e15e8586f87755cda38c802cbb3c63ce234283330d18ae7`. The npm lock digest was `0d9e4fab1b78c04896ec6e59ad26f08d27936964ed33226e7bf82c147548e7a5`. All three Vite manifest entries and their assets matched byte-for-byte, including both CSS files and the JS entry. The native and browser-generated bundles shipped the same JS entry. Their CSS hashes differed.

Only three entries differed between the Linux ZIPs. The original factories vary synthetic member data and subscription state and use the current time. The comparison found differences in member codes, invoice IDs and numbers, and permission timestamps. Four table counts varied, covering attendance, invoices, invoice transactions, and subscriptions. Required users, migrations, and members matched in count, and the migration records matched exactly. `storage/data/settingsData.json` differed only in the invoice and member `last_number` counters. The Pest plugin registration list contained the same elements in a different order. Both archives passed native verification. Gymie's original setup commands ran in both environments.

## PHP-WASM and browser verification

Chrome on macOS restored Linux A from the normal Vite dev server at `http://localhost:5173` and the dedicated production-shaped server at `http://127.0.0.1:43988`. Both used the existing explicit loopback trust policy. Linux B also passed the dedicated smoke test through dashboard rendering, fresh key persistence, SQLite integrity, and normal workspace handoff. The standard hosted preview policy, deployment routing, and network restrictions were outside the changes.

| Check | Result on both servers |
| --- | --- |
| Restore and handoff | PHP-WASM 8.4.17 reported Intl. SQLite integrity returned `ok`. Node was idle. The archive omitted `.env`. Playground generated a 32-byte Laravel key and retained the same key on normal workspace handoff. |
| Gymie UI, authentication and CSRF | Automatic demo login reached Dashboard. Members opened once per navigation. Livewire search returned 200, and an invalid CSRF token returned 419. |
| CLI and builds | Artisan migration status passed and SQLite had 200 members. Composer require, update, and removal of `psr/link` each exited 0. npm initialized Node on demand and the manual Vite build passed. |
| Auto Build | The harness opened the visible editor controls, enabled Auto Build, and edited Gymie's actual Filament stylesheet. The built CSS included the new Tailwind utility. |
| Persistence, restart and export | PHP restart kept the SQLite probe row. ZIP export succeeded. Normal reload restored that row and the edited stylesheet. Returning to the experiment reported the existing workspace and kept the source and split-vendor checkpoints. |
| Download failures | Cancelled streaming, a network failure, and a mismatched SHA-256 each left zero project records. The standard dev launcher offered the same pinned source as fallback. |

The corrected interactive Artisan suite uses Playwright's configured origin, creates a real starter workspace through the UI, and waits for its preview after lazy PHP startup. All five tests passed on localhost:5173. The standard production-shaped build at `http://localhost:43980` passed all eleven selected checks, including the five Artisan cases, preview sandbox and navigation, and PHP 8.3 and 8.4 persistence. All 1,155 Playground unit tests, the companion and runtime suites, and TypeScript passed.

## Performance

Four runs alternated the previous browser ZIP and Linux A in browser, Linux, Linux, browser order. All used Chrome 158.0.8127.37 on macOS, fresh profiles, the same dedicated production-shaped build, and unthrottled loopback at `http://127.0.0.1:43989`. Each run waited for a Livewire-ready dashboard, clicked through to the normal workspace, opened Monaco, and observed 120 seconds of idle. Time to editor includes loading the dashboard first. The memory sampler sums macOS process measurements for the browser process tree. Idle values summarize the ten seconds preceding the 120-second mark.

| Metric | Browser-generated | Linux-generated |
| --- | ---: | ---: |
| Compressed ZIP bytes | 48,390,215 | 47,579,178 |
| Expanded ZIP bytes | 173,620,761 | 173,617,079 |
| Archive entries | 19,702 | 19,669 |
| Download and SHA-256 verification | 120 ms | 122 ms |
| Restore RPC | 1.93 s | 1.84 s |
| Verified workspace checkpoint | 3.12 s | 2.96 s |
| First interactive dashboard | 7.29 s | 6.95 s |
| Normal editor ready | 12.35 s | 11.74 s |
| Peak physical footprint through first dashboard | 1,159 MiB | 1,110 MiB |
| Peak physical footprint through editor handoff | 1,191 MiB | 1,144 MiB |
| Peak physical footprint through 120 s idle | 1,284 MiB | 1,300 MiB |
| Physical footprint at 120 s idle | 923 MiB | 978 MiB |
| RSS at 120 s idle | 942 MiB | 875 MiB |
| PHP and Node workers at 120 s | 1 PHP, 0 Node | 1 PHP, 0 Node |
| Browser storage estimate at 120 s | 93.8 MiB total, 64.4 MiB IndexedDB | 93.8 MiB total, 64.4 MiB IndexedDB |

Timing and memory values are medians of two runs per bundle. Linux produced a 1.7% smaller download and reached the normal editor 0.62 seconds sooner at the median. Linux idle physical footprint ranged from 925 to 1,030 MiB, compared with 918 to 929 MiB for the browser-generated archive. The limited, variable samples do not support a sustained-memory improvement. Each run initialized one PHP runtime for the experiment and one for the normal workspace handoff. At steady state the PHP worker reported 256 MiB WASM capacity. The profiler separates that capacity from whole-browser physical memory and browser storage estimates. [Repeat the comparison](../../tools/prebuilt-workspace/README.md)

## Advisories and redistribution

- Composer reported 21 advisories across 10 locked packages in each Linux run. They affect Laravel, Livewire, League CSV, and several Symfony components. The shipped Laravel version is 13.32.0 and Livewire is 4.4.6. The full audit JSON includes severity where the advisory feed provides it, affected ranges, and source links. [Laravel advisory](https://github.com/advisories/GHSA-63hm-g96r-2m2q) · [Livewire advisory](https://github.com/advisories/GHSA-mhf7-xp6r-6qrc)
- npm reported seven affected packages in each Linux run, with one critical, five high, and one moderate finding. The critical `shell-quote` dependency comes through the build tooling's `concurrently` package. Other reported packages include Axios, Follow Redirects, Nano ID, PostCSS, source-map-js, and Vite. The archive contains compiled assets while npm's audit also covers native build dependencies. Review browser-shipped code and build-time advisories before promoting an artifact. Both audit exits and full reports are retained as evidence. The exact locks were preserved. [Shell Quote advisory](https://github.com/advisories/GHSA-pqg4-j6r4-53mv)
- The pinned README declares MIT licensing and links to a root `LICENSE` that is absent at the pin. Confirm the application grant and supply the correct license and notices before public redistribution. The Composer lock has 180 packages including dev dependencies. Most use MIT, BSD or Apache terms. Dompdf and its font and SVG libraries declare LGPL terms. Nette packages offer BSD and GPL alternatives. Keep applicable notices and review the chosen license terms, source and other obligations for the LGPL components, and attribution for bundled frontend code, fonts and assets. The archive contains 210 license, notice or copying files, which is an inventory count. [Pinned Gymie README](https://github.com/lubusIN/gymie/blob/41901d0aa47dc9fb66558a131e612ff86b0ce177/README.md) · [GitHub licensing](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository) · [Apache license and notices](https://apache.org/licenses/LICENSE-2.0.html) · [GNU LGPL](https://www.gnu.org/licenses/lgpl-3.0.html)

## Requirements for GitHub Release delivery

1. Run the manual workflow in an authorized repository and review its hosted log, browser smoke, artifact inventory, advisory disposition, and redistribution approval. Review the selected synthetic seed and confirm the bundle's build provenance.
2. Promote one reviewed archive and descriptor. Bind the exact repository and source commit to the release asset ID, expected length and digest independently of the writable tag or listing. Retain a rollback asset. Inspect and plan to authenticate this metadata before any automatic consumption.
3. Rehearse an allowlisted Pages Function streaming only the reviewed asset. The previous delivery test found absent CORS headers on the direct public Release redirect and payload. The current ZIP also exceeds the Pages static asset limit of 25 MiB. Apply controlled redirect targets, limits, deadlines, and integrity checks in the browser. [Delivery experiment](PREBUILT-WORKSPACE-FEASIBILITY-REPORT.md) · [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/#file-size)
4. Review activation separately. Give the saved workspace precedence, preserve the atomic checkpoint and recoverable project record write, and use the normal pinned GitHub setup on eligible failures. [Snapshot integrity](SNAPSHOT-INTEGRITY-REPORT.md)

The browser evidence covers Chromium on macOS with loopback servers. Firefox, Safari, the hosted Actions job, public Release delivery and automatic activation are outside this verification. The two Linux bundles, inventories and audit evidence are available in the local ignored directory `apps/playground/scratch/prebuilt-linux/`.
