# Upstream / pinned dependencies

This MVP uses the `@php-wasm/*` packages that power WordPress Playground:
- `@php-wasm/web` (browser runtime loader + FS helpers)
- `@php-wasm/universal` (core PHP + request handler abstractions)

Pinned versions live in:
- `packages/runtime/package.json`

If you need to pin to specific upstream commits (instead of npm releases), add the source and commit hash here.

