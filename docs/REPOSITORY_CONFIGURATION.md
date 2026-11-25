# Repository Configuration & Custom Branding (`_playground/`)

Laravel repositories can customize setup, preview defaults, and branding for Laravel Playground using a repository-level `_playground/` directory or root `playground.json`.

## Directory Structure

```text
_playground/
├── config.json
└── assets/
    ├── logo.svg
    ├── logo-dark.svg
    └── favicon.svg
```

- All branding assets and the `assets/` subdirectory are optional.
- Relative asset paths are resolved relative to the directory containing the active configuration file (`assets/logo.svg` inside `_playground/config.json` resolves to `_playground/assets/logo.svg`).

## Configuration Discovery & Precedence

Configuration discovery uses the following strict precedence order across GitHub launches, ZIP imports, Local Folder sync, workspace snapshots, and the Link & Badge Generator:

1. `_playground/config.json`
2. `playground.json`
3. `.laravel-playground.json` (legacy compatibility format)
4. Automatic default Laravel setup

**Important:**
- Configuration files are **never merged**. When `_playground/config.json` exists, it completely supersedes `playground.json`.
- If the highest-precedence configuration file exists but contains malformed JSON or invalid fields, Playground reports the validation error instead of silently falling back to a lower-precedence file.

## Branding Schema (`version: 1`)

The canonical JSON Schema is available at `/schemas/playground.schema.v1.json` (and `/playground.schema.json`).

```json
{
  "version": 1,
  "name": "Example Application",
  "description": "Short summary of the application.",
  "branding": {
    "title": "Try Example",
    "logo": "assets/logo.svg",
    "logoDark": "assets/logo-dark.svg",
    "favicon": "assets/favicon.svg",
    "primaryColor": "#157573",
    "website": "https://example.com"
  }
}
```

### Supported `branding` Properties

| Property | Type | Description & Fallback |
| --- | --- | --- |
| `title` | `string` | Optional custom display title (max 100 chars). Falls back to top-level `name` or repository name. |
| `logo` | `string` | Relative path inside `_playground/` for light surfaces (`.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.ico`). |
| `logoDark` | `string` | Relative path inside `_playground/` for dark surfaces. Falls back to `logo`. |
| `favicon` | `string` | Relative path inside `_playground/` for browser favicon in dedicated deployments. Falls back to Playground favicon. |
| `primaryColor` | `string` | Hex accent color (`#rgb` or `#rrggbb`) validated for `>= 3.0:1` contrast on white surfaces. |
| `website` | `string` | External product website URL (`http:` or `https:` only, no embedded credentials). |

Top-level `name` and `description` remain the single source of truth for project identity and summary.

## Standard vs Dedicated Deployment Mode

- **Standard Mode (`VITE_PLAYGROUND_MODE=standard`)**:
  - Shows the repository name and optional project logo in project-specific UI areas (project switcher, launcher project header, settings/about info).
  - Preserves Playground identity, browser tab title, favicon, and primary Playground accent color. Imported repositories cannot rebrand the entire Playground interface.
- **Dedicated Mode (`VITE_PLAYGROUND_MODE=dedicated`)**:
  - Only the explicitly configured `VITE_PLAYGROUND_REPOSITORY` can apply full deployment branding (`logo`, `title`, `favicon`, CSS design-token `primaryColor`, `website`), while retaining a subtle **Powered by Playground for Laravel** attribution.
  - Repository configuration never overrides deployment mode, feature restrictions, or composer/GitHub proxy security policies.
  - During initialization, repository resolution, configuration lookup, and branding resolution occur commit-pinned **before** initializing the PHP-WASM and Node runtimes, displaying a neutral loading placeholder until cached or resolved branding is ready.

## Asset Security Model

All repository branding assets are treated as untrusted input:

- Asset paths must resolve strictly within `_playground/` (no `..` traversal, leading `/`, `?`/`#`, or external URLs).
- Maximum asset size: **256 KiB** for SVG files, **512 KiB** for binary images (PNG/JPEG/WebP/ICO) with magic-byte validation.
- SVGs are strictly validated and sanitized: DTD/`<!ENTITY>`, `<script>`, `<foreignObject>`, inline event handlers (`on*`), `javascript:`/`vbscript:`/`data:` URIs, `@import`, and external `href`/`url(...)` references are rejected.
- Sanitized assets are rendered exclusively via isolated `<img>` and `<link rel="icon">` data URLs—never injected as raw SVG markup into the Playground DOM.
- Website URLs allow strictly `http:` and `https:` without embedded credentials.
- Branding CSS tokens (`--brand-primary`, etc.) are applied only to the parent Playground document and are never injected into the Laravel application preview iframe.

## Build-Time Metadata Resolution (Cloudflare Pages)

For dedicated builds (`vite build` with `VITE_PLAYGROUND_MODE=dedicated`), an optional build-time step (`resolveBuildTimeDedicatedBranding`) attempts to pre-populate `<title>`, `<link rel="icon">`, `<meta name="theme-color">`, and pre-paint fallback metadata in `dist/index.html` using the existing `VITE_PLAYGROUND_*` variables (set `VITE_DISABLE_BUILD_BRANDING=true` to disable).

**Limitations:**
- Snapshots branding for `VITE_PLAYGROUND_REF` at the moment the static site is built; if the repository's `_playground/` configuration changes in a newer commit without rebuilding Pages, runtime commit-pinned resolution dynamically updates the live session on load.
- Requires outbound GitHub access during the Pages build; if unavailable or rate-limited, builds still succeed cleanly and fall back to runtime branding resolution.

