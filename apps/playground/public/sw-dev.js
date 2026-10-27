// Dev-only service worker entry.
//
// We register this file during `vite dev` to avoid relying on VitePWA's
// dev service worker wrapper. Vite can serve `/src/sw.ts` as an ES module
// and will transform TypeScript on the fly.
import "/src/sw.ts";

