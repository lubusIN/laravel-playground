# Prebuilt Gymie workspace feasibility

The experiment restores real Gymie with Composer dependencies, the seeded database and compiled frontend assets. The standalone launcher works on the normal localhost Vite server and in an opt-in production-shaped build. It hands the saved project to the regular Playground editor. The normal launcher remains the entry point for existing workspaces.

## Bundle and restore path

The bundle uses `lubusIN/gymie` at `41901d0aa47dc9fb66558a131e612ff86b0ce177`. Gymie completed its original Playground setup before capture. The packer combined the existing safe workspace export with a separately sanitized copy of the SQLite demo database. Both lockfiles, 19,027 vendor files, the three compiled Vite entries, 47 published Filament files, and the original Playground configuration and branding are present. The ZIP is **48,390,215 bytes (46.15 MiB)**, with **19,702 entries** expanding to **173,620,761 bytes (165.58 MiB)**. Its SHA-256 is `cbb193fa1e10c7de5c2df6ac3729f658e3e1ba251c83e925a531af93a3b0c434`. The pinned GitHub source ZIP was 6,514,736 bytes (6.21 MiB) before dependency downloads. A separate browser transport probe through the existing source proxy read it in 3.27 seconds. [Pinned Gymie setup](https://github.com/lubusIN/gymie/blob/41901d0aa47dc9fb66558a131e612ff86b0ce177/_playground/config.json)

The sanitizer removed the existing session, tokens, remembered logins, generated import and export state, queues, logs and caches, then vacuumed SQLite. It retained public synthetic fixture records, including 200 members and 35 recorded migrations. The communication delivery model uses encryption. Its table is empty in the bundle, and a scan of all SQLite tables found no values with the Laravel encryption payload prefix. The ZIP contains no runtime `.env`. PHP generates a fresh application key, and the existing auto-login helper establishes a new demo session. The launch runs Composer platform checks, SQLite quick check, migration status and a Laravel boot before saving. [Packaging and local reproduction](../../tools/prebuilt-workspace/README.md)

The experimental descriptor includes a format version, repository, exact SHA, PHP version, extensions, prepared database and frontend flags, and the archive URL, byte count and SHA-256. An embedded `_playground/prebuilt.json` repeats the prepared identity. The external digest is checked before PHP starts, then the existing ZIP reader performs bounded extraction. The experiment checks the embedded identity, required files and Vite manifest graph. Cold ZIP restore selects PHP 8.4.17 directly and uses the normal environment initialization. The final prototype checks for existing data and commits the usual named source, overlay and split-vendor checkpoints in one IndexedDB transaction. The regular project record is created after that transaction. This contract is experimental.

## GitHub Release delivery

A real public GitHub CLI 2.83.2 asset returned HTTP 302 from `github.com` to `release-assets.githubusercontent.com`, then HTTP 200 for the 17,370,410-byte ZIP. Both responses lacked `Access-Control-Allow-Origin`. Chrome's direct fetch and the release API fetch with `Accept: application/octet-stream` failed with `MissingAllowOriginHeader`. An ordinary browser download worked and matched the published SHA-256. The existing source proxy in the standard localhost Vite middleware returned the ZIP and streamed 1,070 chunks to JavaScript. The prepared Gymie archive used the private loopback middleware. [Release asset API](https://docs.github.com/en/rest/releases/assets) · [Release fixture](https://github.com/cli/cli/releases/tag/v2.83.2)

The launcher consumes response progress, accepts cancellation before starting PHP, and checks declared length and digest. It reuses the 64 MiB compressed, 256 MiB expanded and 25,000-entry limits. A real mid-stream cancellation, a deliberately interrupted local request and a wrong SHA-256 each left zero project records. Retrying against the same browser storage succeeded. The normal source launcher remained available after the failures.

The bundle exceeds the Cloudflare Pages static asset limit of 25 MiB. A Pages Function could stream an approved GitHub release download. Keep a production bundle route limited to a reviewed asset identity tied to the configured repository, full source SHA, GitHub release asset ID or exact tag and filename, digest and size. Restrict redirect origins and time, count bytes while streaming, and retain the browser digest check. The existing source proxy demonstrated forwarding feasibility. It should retain its current repository and package responsibilities. The production route will need a reviewed release fixture and verification on actual Pages infrastructure. [Cloudflare Pages size limits](https://developers.cloudflare.com/pages/platform/limits/#file-size) · [Workers streaming](https://developers.cloudflare.com/workers/runtime-apis/streams/)

## Cold startup and browser memory

Three prepared starts and three normal source starts used fresh Chrome 158.0.8127.37 profiles on the same macOS arm64 machine. Runs alternated on port 43953 using the same production-shaped dedicated build and existing loopback preview trust. Each workload started from the pinned Gymie revision. Time starts at navigation and ends when a rendered Dashboard has Livewire on the expected origin. The prepared timing includes the explicit start click and persistence before opening the iframe. The source path loads the full Playground shell. The prepared path uses a smaller launcher and opens the full editor in a separate handoff. The table measures those two startup paths. It does not isolate archive preparation from shell overhead.

Physical footprint sums macOS process accounting for the Chrome PIDs reported by CDP. Peak is the largest complete sample between navigation and first interactive preview, sampled approximately every 350 ms. The 30, 60 and 120 second values use the nearest complete samples within two seconds of their deadlines. Request counts are those observed by Playwright's browser context through first preview. The table compares the first working prototype. The final atomic checkpoint implementation was verified separately under throttled conditions below.

| Fresh run | Interactive dashboard | Peak physical MiB | Idle 30 s | Idle 60 s | Idle 120 s | Requests to first preview |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Source 1 | 205.7 s | 2,205.2 | 1,291.5 | 1,222.1 | 1,205.6 | 325 |
| Prepared 1 | 7.5 s | 1,285.2 | 910.4 | 814.2 | 814.9 | 38 |
| Source 2 | 170.9 s | 2,458.0 | 1,417.0 | 1,344.2 | 1,330.2 | 326 |
| Prepared 2 | 6.9 s | 1,090.1 | 922.0 | 798.9 | 800.8 | 43 |
| Source 3 | 191.6 s | 2,390.5 | 1,276.3 | 1,269.9 | 1,302.9 | 332 |
| Prepared 3 | 6.8 s | 1,146.3 | 849.4 | 808.8 | 893.2 | 38 |

Median startup fell from **191.6 s to 6.9 s**. Median peak fell by **1,244.2 MiB (52%)**, from 2,390.5 MiB to 1,146.3 MiB. At 120 seconds the median was 1,302.9 MiB for source setup and 814.9 MiB for the prepared preview. Browser origin storage at 120 seconds was about **172.7 MiB** for source setup and **87.5 MiB** for the prepared preview. About **64.8 MiB** and **58.1 MiB**, respectively, were IndexedDB. These storage figures include the current browser workload's caches.

The prepared path downloaded and verified the archive in 0.10–0.12 s over unrestricted loopback. Archive extraction and validation cost 0.84–0.87 s in PHP's worker. PHP initialization cost 0.30–0.44 s, and the full restore RPC took 1.75–2.00 s. The source path's initial PHP instance took 0.42–0.48 s. It initialized eight PHP instances during setup, comprising the initial runtime, one package-change replacement and six Composer children. Prepared startup initialized one. Both used one PHP browser worker. Source setup also used four observed Node worker targets. Prepared startup used zero and stayed idle through the first preview and the 120-second measurement window. The PHP instances retained their installed 256 MiB initial WASM capacity.

| Final checkpoint build, CDP page-target throttle | Download and SHA-256 | Cold PHP initialization | Interactive dashboard | Peak physical MiB | Idle 30 s | Idle 60 s | Idle 120 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20 Mbit/s, 70 ms latency | 19.8 s | 28.0 s | 55.8 s | 1,076.9 | 865.5 | 868.5 | 890.4 |
| 50 Mbit/s, 70 ms latency | 7.9 s | 11.9 s | 27.2 s | 1,097.6 | 819.1 | 859.4 | 810.2 |

The 50 Mbit/s loopback trial met the 15–30 second target. At 20 Mbit/s the archive and cold runtime downloads pushed startup beyond it. These trials use CDP network emulation. They establish behavior on this local build and do not measure real GitHub or Cloudflare delivery latency.

## Developer workflow

The restored workspace runs PHP 8.4.17 with Intl and SQLite. Node is idle through first preview. In the normal editor, Dashboard and Members rendered, Livewire search returned 200, and an invalid CSRF token returned 419. Three Members visits produced three scoped iframe navigation requests. Artisan ran and SQLite retained 200 seeded members and accepted a new row. Composer require, update and remove for the optional `psr/link` package all exited 0. npm installation started Node on demand, a manual Vite build exited 0, and Monaco-driven Auto Build emitted the edited theme utility. PHP restart, ZIP export and reloading the same project all completed. The experiment refused to run again over the saved project. An injected concurrent checkpoint test kept its existing overlay and produced zero new named checkpoints or project records. TypeScript and all 1,155 unit tests passed.

## Native preparation rehearsal

The exact GitHub source installed locally on macOS with PHP 8.4.15, native Composer and Node 22. Composer platform checks, the original demo setup, Filament asset publication, locked npm install and Vite build completed. SQLite reported a healthy database and 200 members. Native Laravel created a storage symlink pointing into the local checkout. Packaging skipped symlinks, `node_modules`, the runtime environment and generated caches. The sanitized native ZIP was 48,505,667 bytes. Chrome restored it in PHP-WASM at localhost, rendered the authenticated dashboard and reopened it in normal Playground. This validates the macOS rehearsal. Both manifests had the same three entries. Both CSS output filenames changed hashes, while the JS entry matched. The equivalent Linux GitHub Actions build remains unverified.

## Rejected trials and limitations

- A launch with a valid file URL still needs a browser-readable response. The public Release navigation worked, while direct JavaScript fetch and the octet-stream API path both failed on CORS.
- Requiring, updating and attempting to remove `psr/clock` was an unsuitable package-removal fixture because Gymie already had it through a transitive dependency. Composer returned code 2 and kept it installed. The optional `psr/link` round trip completed.
- One early source profiling attempt timed out during a machine sleep or scheduling gap, and another had late idle samples. These early runs are reported separately from the matched set.
- Composer reported 21 dependency advisories affecting 10 packages during a local operation. Record and review the current advisory set before approving a public release of this pinned application bundle.
- Chrome on macOS was used throughout. Production-shaped runs used a local Vite preview server. Linux Actions, public Gymie release delivery, actual Pages Function behavior and additional browsers remain unverified.

## Production decision

Keep the experiment out of automatic activation until F02 and F09 are resolved. The intended priority is the saved project, then a reviewed compatible bundle on a clean first visit, then normal source import. Keep preview trust independent of the archive. The experiment opts into a local launcher and uses the existing preview policy. The normal standard build omitted the experimental HTML entry. The experimental build also excluded the ZIP and database from static build output.

A GitHub Actions rehearsal can start from a pinned Linux runner, PHP 8.4 with the declared extensions, locked Composer and npm installs, and the original demo setup. Check native versus WASM extension requirements, normalize symlinks and caches, and test the database, assets and regenerated key in PHP-WASM before allowing any upload. Compare rendered behavior as native Tailwind and browser fallback outputs can have different hashes. A complete release workflow remains outside this phase. [GitHub Actions runner platforms](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

Raw measurements and local test artifacts are under `/private/tmp/playground-prebuilt/`.
