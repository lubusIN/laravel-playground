<p align="center"><img height="50" src=".github/logo.svg" alt="Playground for Laravel"></p>

![Playground for Laravel](docs/assets/playground-for-laravel-preview.png)

[![Launch Playground](https://img.shields.io/badge/Launch%20Playground-0052FF?style=for-the-badge)](https://laravelplayground.com/)

# Playground for Laravel

Run Laravel applications directly in your browser using WebAssembly, with persistent local workspaces, SQLite storage, and static deployment—no local PHP or database server required.

## Features

- **In-Browser PHP & SQLite**: Run PHP 8.3 or 8.4 with Laravel 12 or 13 and SQLite persisted locally in IndexedDB.
- **Code Editor & Developer Tools**: Edit files with Monaco, browse the workspace, search, inspect diffs, run Artisan and PHP commands, query SQLite, view logs, and test API routes.
- **Composer & Frontend Builds**: Install, update, or remove Composer packages and run Vite asset builds in the browser.
- **Snapshots & Reset**: Save and restore workspace snapshots, or reset a project or demo back to its initial prepared state.
- **GitHub Launcher**: Open public Laravel repositories by URL (`?repo=owner/repo`) with optional `_playground/config.json` setup, seeding, and demo login.
- **Local Folder Sync**: Two-way synchronization with a local directory in Chromium-based browsers.

## Use Cases

- **Try Laravel without setup**: Test Laravel 12 or 13 and PHP 8.3 or 8.4 directly in the browser.
- **Share reproducible demos and bug reports**: Link directly to a public GitHub repository and branch or tag.
- **Host interactive product demos**: Deploy a dedicated single-application playground with prepared workspace delivery and one-click reset.

## Local Development

Requires **Node.js `>= 20`** and **Corepack** (`pnpm 9`).

```bash
git clone https://github.com/lubusIN/laravel-playground.git
cd laravel-playground
corepack enable
corepack pnpm install
corepack pnpm dev
```

Open `http://localhost:5173/` in your browser.

```bash
# Type-check
corepack pnpm -C apps/playground exec tsc --noEmit

# Run tests
corepack pnpm test

# Build for production (outputs to apps/playground/dist)
corepack pnpm build
```

## Deployment Modes

- **Standard Mode (`VITE_PLAYGROUND_MODE=standard`, default)**: Multi-project workspace with project management, snapshots, ZIP import/export, Local Folder Sync, and the GitHub launcher.
- **Dedicated Mode (`VITE_PLAYGROUND_MODE=dedicated`)**: Locks the deployment to a single GitHub repository with optional application release-based prepared workspace delivery.

See the [Cloudflare Pages Deployment Guide](docs/cloudflare-pages-deployment.md) and [Repository Configuration](docs/REPOSITORY_CONFIGURATION.md) for details.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Repository Configuration (`_playground/config.json`)](docs/REPOSITORY_CONFIGURATION.md)
- [Cloudflare Pages Deployment](docs/cloudflare-pages-deployment.md)
- [Prebuilt Workspace Delivery](tools/prebuilt-workspace/README.md)
- [Browser Composer](docs/browser-composer.md)
- [Current Limitations](docs/LIMITATIONS.md)
- [Updating Laravel Base Images](docs/UPDATING_LARAVEL.md)

## Contributing & Security

- Contributions are welcome—see [CONTRIBUTING.md](CONTRIBUTING.md).
- To report a security issue, see [SECURITY.md](SECURITY.md).

## Inspiration

Playground for Laravel is inspired by the foundational work of the [WordPress Playground](https://github.com/WordPress/wordpress-playground) team in bringing full-stack applications into the browser through WebAssembly. Powered by [`@php-wasm`](https://github.com/WordPress/wordpress-playground), [`@vivari/core`](https://github.com/nicholasray/vivari), [Monaco Editor](https://microsoft.github.io/monaco-editor/), and [Laravel](https://laravel.com).

## Meet Your Artisans

[LUBUS](https://lubus.in/?utm_source=github&utm_medium=open-source&utm_campaign=laravel-playground) is a technology consulting and engineering partner based in Mumbai.

<a href="https://book.lubus.in/">
<img src="https://raw.githubusercontent.com/lubusIN/.github/refs/heads/main/profile/banner.png" alt="Work with LUBUS">
</a>

## License

Playground for Laravel is open-source software licensed under the [MIT License](LICENSE).
