# Limitations (MVP)

- Composer is **not** available in the browser. Dependencies must be bundled into `rootfs.zip`.
- SQLite only (PDO_SQLite).
- Outbound networking from the preview is blocked by default (Service Worker returns `403` for cross-origin fetches).
- PHP extensions depend on the selected PHP→WASM distribution.
