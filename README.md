# Playground for Laravel

**Playground for Laravel** runs full Laravel applications directly in your browser using WebAssembly—no local PHP, database server, or backend hosting required.

## Live Playground & Examples

- **Official Playground**: [laravelplayground.com](https://laravelplayground.com/)
- **Real-World Dedicated Demo**: [Gymie Playground](https://playground.gymie.in/) ([`lubusIN/gymie`](https://github.com/lubusIN/gymie))

## Supported Features

- **In-Browser PHP & Laravel Runtime**: Runs PHP 8.3 and 8.4 via WebAssembly (`@php-wasm/web`) with Laravel 12.x and 13.x base images and SQLite (`PDO_SQLite`).
- **Service Worker Request Routing**: Intercepts scoped preview requests (`/preview/<scope>/`) and routes them through the PHP runtime with per-tab isolation.
- **Persistent Workspaces & Snapshots**: Saves workspace files, SQLite databases, and Composer dependencies to IndexedDB, with manual snapshots and **Reset demo / Reset project** support.
- **Code Editor & Developer Tools**: Includes a Monaco code editor, file explorer, quick search, diff/changes view, Artisan & PHP terminal, SQLite database viewer, error logs, and API tester.
- **Browser-Based Composer & Frontend Builds**: Install, update, and remove Composer packages and run Vite frontend asset builds directly in the browser.
- **GitHub Repository Launcher**: Launch public Laravel repositories by URL or query string (`?repo=owner/repo`) with support for `_playground/config.json` auto-setup, seeders, and auto-login.
- **Local Folder Sync**: Two-way workspace sync with a local directory in Chromium-based browsers via the File System Access API.
- **Floating Preview Toolbar**: Movable bottom toolbar with drag-to-dock corner collapsing, path navigation, layout switching, and quick access to tools.

## Getting Started

### Prerequisites

- **Node.js**: `>= 20`
- **Corepack / pnpm**: `pnpm 9` (`corepack enable`)

### Local Development

```bash
# Install dependencies
corepack pnpm install

# Start the development server
corepack pnpm dev
```

Open the local URL printed by Vite (typically `http://localhost:5173`).

### Build & Test

```bash
# Type-check and run tests
corepack pnpm test

# Create a production build (outputs to apps/playground/dist)
corepack pnpm build
```

## Deployment Modes

Playground for Laravel supports two deployment modes configured at build time via `VITE_PLAYGROUND_*` variables:

1. **Standard Mode (`VITE_PLAYGROUND_MODE=standard`, default)**:
   - Multi-project workspace with project creation, switching, duplication, snapshots, ZIP import/export, Local Folder Sync, and the GitHub repository launcher.
2. **Dedicated Mode (`VITE_PLAYGROUND_MODE=dedicated`)**:
   - Locks the deployment to a single configured GitHub repository (`VITE_PLAYGROUND_REPOSITORY`) and ref/tag (`VITE_PLAYGROUND_REF`, with `VITE_PLAYGROUND_RELEASE_TRACKING=pinned` or `latest`).
   - Supports **application release-based prepared workspace delivery**, where GitHub Actions builds, validates, and attaches `workspace.zip`, `workspace.json`, `playground-releases.json`, and Sigstore provenance attestations to normal application releases, and Cloudflare Pages Functions deliver and verify them without runtime GitHub REST API calls or personal access tokens.
   - Includes **Reset demo** to restore the workspace, database, files, dependencies, and demo session to the original prepared state.

See [Cloudflare Pages Deployment Guide](docs/cloudflare-pages-deployment.md) and [Prebuilt Workspace Guide](tools/prebuilt-workspace/README.md) for setup details.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Repository Configuration (`_playground/config.json`)](docs/REPOSITORY_CONFIGURATION.md)
- [Cloudflare Pages Deployment](docs/cloudflare-pages-deployment.md)
- [Prebuilt Workspace Delivery](tools/prebuilt-workspace/README.md)
- [Browser Composer](docs/browser-composer.md)
- [Current Limitations](docs/LIMITATIONS.md)
- [Updating Laravel Base Images](docs/UPDATING_LARAVEL.md)

## Contributing & Security

- Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md).
- To report security vulnerabilities, see [SECURITY.md](SECURITY.md).

## Credits

Built by [LUBUS](https://lubus.in) and contributors. Powered by [`@php-wasm`](https://github.com/WordPress/wordpress-playground) (inspired by WordPress Playground), [`@vivari/core`](https://github.com/nicholasray/vivari), [Monaco Editor](https://microsoft.github.io/monaco-editor/), and [Laravel](https://laravel.com).

## License

MIT License — see [LICENSE](LICENSE).
