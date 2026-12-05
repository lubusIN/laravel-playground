# Laravel base filesystem

This folder is used by `tools/build-base-image` to create a real Laravel 12 + `vendor/` root filesystem and package it into `apps/playground/public/rootfs.zip`.

Build output lives in `assets/laravel-base/.build/` (gitignored).

Laravel 13 uses the pinned `apps/playground/public/rootfs-13.x.zip` from the checkout. The archive contains Laravel Framework 13.44.1 and Tinker 3.2.0. The SHA-256 pin is in `rootfs-13.x.sha256`. Build and deployment verification use those exact bytes without an install or regeneration step.

Updating the starter is an explicit artifact change. Build the candidate in a disposable checkout, review the Composer lock and ZIP contents, confirm the environment file matches the public starter example, then update the ZIP and pin together. Run the Laravel 13 suite and `node tools/verify-deploy.mjs` against a fresh production build.

