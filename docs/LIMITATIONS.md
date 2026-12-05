# Limitations

- **Database**: SQLite only (`PDO_SQLite`), persisted in browser IndexedDB. External MySQL/PostgreSQL servers are not supported.
- **PHP Extensions**: Available extensions depend on the bundled PHP-WASM distribution (`8.3` / `8.4`). Packages requiring unsupported native extensions (such as `ext-gd` or `ext-redis`) cannot run in-browser.
- **Outbound Networking**: Cross-origin outbound requests from the preview are blocked by default (`403`) unless explicitly enabled in the project's network settings or approved by a dedicated deployment configuration.
- **Local Folder Sync**: Two-way local directory synchronization relies on the File System Access API and is only available in Chromium-based browsers.
- **Experimental Browser Linux Runtime**: The optional `tools/browser-runtime-spike` runtime requires cross-origin isolation headers (`COOP`/`COEP`) and is intended for experimental use only.
