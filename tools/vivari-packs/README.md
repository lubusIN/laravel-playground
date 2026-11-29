# Vivari browser package-manager archives

The browser loads these tools from static archives because the workspace pnpm lockfile does not describe the filesystem the Vivari worker mounts. Playground uses Vivari 1.1.3, npm 10.9.2 and pnpm 9.15.9. The r2 archives retain those CLI versions and replace affected transitive packages.

## Reproduce r2

From the repository root, use Git, npm and Python 3.11 or newer. The input archives are the pinned files shipped before r2. The generator checks their SHA-256 digests and the SHA-512 integrities of all pinned registry tarballs. No package scripts run during generation.

```sh
scratch="$(mktemp -d)"
git archive eca05542835ddc5a81157a32e2de5666de1741a7 \
  apps/playground/public/vendor/npm-pack.bin apps/playground/public/vendor/pnpm-pack.bin \
  | tar -xf - -C "$scratch"
npm pack --ignore-scripts --pack-destination "$scratch" \
  brace-expansion@1.1.20 brace-expansion@2.1.6 \
  minimatch@3.1.4 minimatch@5.1.8 minimatch@9.0.9 \
  picomatch@2.3.2 lodash@4.18.1 concat-map@0.0.1
python3 tools/vivari-packs/refresh.py "$scratch/apps/playground/public/vendor" "$scratch" "$scratch/output"
cmp "$scratch/output/npm-pack-r2.bin" apps/playground/public/vendor/npm-pack-r2.bin
cmp "$scratch/output/pnpm-pack-r2.bin" apps/playground/public/vendor/pnpm-pack-r2.bin
```

The generator replaces the external package trees in both archives with registry files, including their licenses. For pnpm, it also replaces the affected inline CommonJS module factories with references to the patched files in the archive. It checks the exact factory counts against the pinned CLI and rejects any remaining old module labels. Both packs retain the Vivari format, a gzip stream containing a little-endian header length, JSON inventory and concatenated file bytes.

## Publish a future pack revision

1. Review the external package manifests **and** pnpm's bundled module labels for affected versions. Update the pinned tarballs, integrity digests and module mapping in the generator. Review any changed CLI or module layout before updating the pinned input checksums and factory counts.
2. Generate both archives with a new revision and compare the decoded inventory, including inline modules and licenses. Update the archive filenames, revision and digests in the kernel worker. Give that worker a matching new URL and update its SDK pointer patch and the deployment verifier in the same commit.
3. Retire the preceding managed tool directories in the kernel worker when changing revisions. Keep them separate from project files, package download stores and user data. Regenerate the patch hash with pnpm and confirm a frozen install and standard production build.
4. Exercise npm and pnpm installs and Vite/Tailwind builds with the generated CLIs. Test Chromium once with a fresh profile and once with a profile that has already loaded both previous tools and saved a workspace. Verify that the new URLs are fetched, the old tools cannot be used, and the saved source and database are restored. Reload the upgraded profile and check that only the current revision is used, including when the Vivari restore policy requires a fresh download.

The worker verifies the downloaded archive digest before installing it. It stores each tool under a revisioned Vivari directory and marks the installation complete only after writing its files. The r2 worker removes the old unversioned npm and pnpm trees before accepting commands. It leaves the project filesystem and the browser's workspace storage intact.
