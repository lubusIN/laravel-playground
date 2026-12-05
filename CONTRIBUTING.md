# Contributing to Playground for Laravel

Thank you for your interest in contributing to **Playground for Laravel**!

## Development Setup

1. Ensure you have **Node.js `>= 20`** and **Corepack** (`pnpm 9`) enabled:
   ```bash
   corepack enable
   corepack pnpm install
   ```
2. Start the local development server:
   ```bash
   corepack pnpm dev
   ```

## Running Checks

Before opening a pull request, run type checking, unit tests, and the production build:

```bash
corepack pnpm -C apps/playground exec tsc --noEmit
corepack pnpm test
corepack pnpm build
```

## Pull Request Guidelines

- Keep changes focused and well-scoped; avoid unrelated edits.
- Add or update unit tests for behavioral changes.
- Keep documentation in `docs/` and `README.md` accurate if you change configuration, workflows, or supported features.
- Never commit `.env` files, personal filesystem paths, credentials, or temporary test artifacts.

## Reporting Issues

Please open a GitHub issue with clear reproduction steps, browser/OS details, and relevant console or worker logs. For security issues, see [SECURITY.md](SECURITY.md).
