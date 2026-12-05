# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **Playground for Laravel**, please report it responsibly by contacting the maintainers privately through GitHub Security Advisories (`Security → Advisories → Report a vulnerability`) rather than opening a public issue.

Please include:

- A description of the vulnerability and its potential impact.
- Steps to reproduce or a minimal proof of concept.
- Any relevant browser, runtime, or deployment configuration details.

## Security Model Overview

- **Preview Isolation**: Standard hosted previews run in an opaque sandboxed iframe. Dedicated deployments require explicit opt-in (`VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN`) and revision verification.
- **Outbound Network Policy**: Cross-origin outbound requests from the preview are blocked by default unless explicitly permitted by the deployment or user policy.
- **Prepared Workspace Verification**: Application release-based prepared workspaces are verified via SHA-256 archive digests and Sigstore provenance attestations before activation.
