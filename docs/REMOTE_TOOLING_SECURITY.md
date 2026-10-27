# Remote Tooling Security (BYO)

The Tooling Service executes user-provided code (`composer` scripts, `npm` scripts). Treat it as **remote code execution** within the user’s cloud account.

In BYO mode the blast radius and billing is the user/team’s project, but the service must still be hardened to avoid accidental exposure.

## Must-do hardening

### Authentication + CORS
- Require `Authorization: Bearer <token>` for every endpoint.
- Do not allow `*` CORS. Allow only the Playground origin(s) you expect.
- Never log the token; scrub secrets from logs.

### Zip extraction safety
- Reject absolute paths.
- Reject `..` path traversal.
- Reject symlinks.
- Enforce size limits (compressed + uncompressed) and file count limits.

### Resource limits
- Enforce request size limits.
- Enforce timeouts per operation (`composer install`, `npm install`, `npm run build`).
- Bound `max instances` to prevent surprise spend.

### Minimal IAM
- Use a dedicated service account with no roles by default.
- If you must use GCS for temp artifacts:
  - grant access only to a single bucket
  - use lifecycle auto-delete (TTL)

## Dev server considerations (HMR)

HMR is a long-lived WebSocket connection. For predictable UX:
- keep a dev session “sticky” (often 1 instance per session for MVP)
- provide explicit stop/TTL cleanup
- set `min instances` to reduce cold starts (optional but improves UX)

## Recommended defaults (MVP)

- Build mode: stateless per request; stream artifact zip back; no persistent storage.
- Dev mode: one active session at a time; explicit stop; hard TTL (e.g. 30–60 minutes).

