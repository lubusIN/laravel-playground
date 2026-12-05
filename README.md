<p align="center">
  <img src="apps/playground/public/favicon.svg" alt="Playground for Laravel" width="64" height="64" />
</p>

<h1 align="center">Playground for Laravel</h1>

<p align="center">
  Run full Laravel applications directly in your browser—no local PHP, database, or server setup required.
</p>

<p align="center">
  <a href="https://laravelplayground.com/"><strong>Try Playground</strong></a> ·
  <a href="https://playground.gymie.in/">Live Demo (Gymie)</a> ·
  <a href="docs/ARCHITECTURE.md">Documentation</a>
</p>

<p align="center">
  <img src="docs/assets/playground-for-laravel-preview.png" alt="Playground for Laravel running Laravel 13 in the browser" width="860" />
</p>

## Why Playground for Laravel?

- **Try Laravel instantly**: Spin up Laravel 12 or 13 with PHP 8.3 or 8.4 in seconds from any modern browser.
- **Share reproducible demos & bug reports**: Launch public GitHub repositories directly by URL (`?repo=owner/repo`) with automatic setup, seeding, and demo login.
- **Embed interactive product demos**: Host dedicated single-application demos with instant **Reset demo** support and fast prepared workspace delivery.
- **Develop in the browser**: Edit code, run Artisan and Composer commands, inspect SQLite tables, test API routes, and build Vite assets without leaving the tab.

## Features

- **In-Browser PHP & SQLite**: Runs PHP 8.3/8.4 and SQLite locally in your browser with automatic workspace persistence.
- **Code Editor & Developer Tools**: Built-in Monaco editor, file explorer, quick search, diff viewer, Artisan/PHP terminal, SQLite database browser, error logs, and API tester.
- **Composer & Frontend Builds**: Install, update, or remove Composer packages and run Vite builds directly in the browser.
- **Snapshots & Reset**: Save and restore workspace snapshots, or reset a demo back to its clean initial state with one click.
- **Local Folder Sync**: Two-way directory sync with a local folder in Chromium-based browsers.

## Live Links

- **Official Playground**: [laravelplayground.com](https://laravelplayground.com/)
- **Example Dedicated Demo**: [Gymie Playground](https://playground.gymie.in/) ([`lubusIN/gymie`](https://github.com/lubusIN/gymie))

## Local Development

Requires **Node.js `>= 20`** and **Corepack** (`pnpm 9`).

```bash
corepack enable
corepack pnpm install
corepack pnpm dev
```

Open `http://localhost:5173` in your browser.

```bash
# Type-check and run tests
corepack pnpm test

# Build for production (outputs to apps/playground/dist)
corepack pnpm build
```

## Deployment Modes

- **Standard Mode (`VITE_PLAYGROUND_MODE=standard`, default)**: Multi-project workspace with project creation, snapshots, ZIP import/export, Local Folder Sync, and the GitHub repository launcher.
- **Dedicated Mode (`VITE_PLAYGROUND_MODE=dedicated`)**: Locks the deployment to a single GitHub repository and supports application release-based prepared workspace delivery via GitHub Actions and Cloudflare Pages.

See the [Cloudflare Pages Deployment Guide](docs/cloudflare-pages-deployment.md) and [Repository Configuration](docs/REPOSITORY_CONFIGURATION.md) for setup details.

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

Playground for Laravel is inspired by the foundational work of the [WordPress Playground](https://github.com/WordPress/wordpress-playground) team in bringing full-stack applications into the browser through WebAssembly. It is powered by [`@php-wasm`](https://github.com/WordPress/wordpress-playground), [`@vivari/core`](https://github.com/nicholasray/vivari), [Monaco Editor](https://microsoft.github.io/monaco-editor/), and [Laravel](https://laravel.com).

## Meet Your Artisans

[LUBUS](https://lubus.in/?utm_source=github&utm_medium=open-source&utm_campaign=laravel-playground) is a technology consulting and engineering partner based in Mumbai.

<a href="https://book.lubus.in/">
<img src="https://raw.githubusercontent.com/lubusIN/.github/refs/heads/main/profile/banner.png" alt="Work with LUBUS">
</a>

## License

Playground for Laravel is open-source software licensed under the [MIT License](LICENSE).
