import type { DeploymentConfig } from "./deploymentConfig";
import { resolveBranding, type ResolvedBranding } from "./brandingService";
import { CONFIG_SEARCH_ORDER, parseAndValidatePlaygroundConfigText } from "./playgroundConfig";

const BUILD_FETCH_TIMEOUT_MS = 4000;

async function fetchWithTimeout(url: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url, {
    headers: {
      "User-Agent": "Laravel-Playground-Build/1.0",
      ...headers,
    },
    signal: AbortSignal.timeout(BUILD_FETCH_TIMEOUT_MS),
  });
}

/**
 * Optional, fail-safe build-time branding resolver for dedicated Cloudflare Pages deployments.
 * Runs strictly during `vite build` to populate pre-JS `<title>`, `<link rel="icon">`,
 * `<meta name="theme-color">`, and fallback metadata in `index.html`.
 *
 * Limitations:
 * - Snapshots branding at build time; subsequent repository commits override this dynamically at runtime.
 * - Requires outbound network access to GitHub during the build; silently skipped if offline/rate-limited.
 */
export async function resolveBuildTimeDedicatedBranding(
  deploymentConfig: DeploymentConfig
): Promise<ResolvedBranding | null> {
  if (deploymentConfig.mode !== "dedicated" || !deploymentConfig.repository) {
    return null;
  }

  const { owner, repo } = deploymentConfig.repository;
  try {
    const repoRes = await fetchWithTimeout(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      { Accept: "application/vnd.github.v3+json" }
    );
    if (!repoRes.ok) return null;
    const repoMeta = (await repoRes.json()) as { default_branch?: string };
    const targetRef = deploymentConfig.ref || repoMeta.default_branch || "main";

    const commitRes = await fetchWithTimeout(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
        repo
      )}/commits/${encodeURIComponent(targetRef)}`,
      { Accept: "application/vnd.github.v3+json" }
    );
    const commitSha = commitRes.ok
      ? ((await commitRes.json()) as { sha?: string }).sha || targetRef
      : targetRef;

    let parsedConfig = null;
    let sourceFile: string | null = null;
    let configDir = "";

    for (const candidate of CONFIG_SEARCH_ORDER) {
      const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(
        owner
      )}/${encodeURIComponent(repo)}/${encodeURIComponent(commitSha)}/${candidate.file}`;
      const cfgRes = await fetchWithTimeout(rawUrl, { Accept: "text/plain, application/json" });
      if (cfgRes.ok) {
        const text = await cfgRes.text();
        const discovery = parseAndValidatePlaygroundConfigText(
          text,
          candidate.file,
          candidate.configDir
        );
        if (discovery.config) {
          parsedConfig = discovery.config;
          sourceFile = candidate.file;
          configDir = candidate.configDir;
        }
        break;
      }
      if (cfgRes.status !== 404) {
        break;
      }
    }

    if (!parsedConfig) {
      return null;
    }

    return await resolveBranding({
      deploymentConfig,
      config: parsedConfig,
      sourceFile,
      configDir,
      repoFullName: `${owner}/${repo}`,
      ref: targetRef,
      commitSha,
      loadAssetBytes: async (resolvedAssetPath) => {
        const assetUrl = `https://raw.githubusercontent.com/${encodeURIComponent(
          owner
        )}/${encodeURIComponent(repo)}/${encodeURIComponent(commitSha)}/${resolvedAssetPath}`;
        const assetRes = await fetchWithTimeout(assetUrl);
        if (!assetRes.ok) return null;
        return new Uint8Array(await assetRes.arrayBuffer());
      },
    });
  } catch {
    return null;
  }
}

export function injectBuildTimeBrandingHtml(html: string, branding: ResolvedBranding): string {
  if (!branding.isCustomShellBranded) return html;

  const escapedTitle = branding.documentTitle
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const escapedColor = branding.primaryColor.replace(/[^#a-fA-F0-9]/g, "");
  const safeFavicon = branding.faviconHref.replace(/"/g, "&quot;");

  let out = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapedTitle}</title>`);
  out = out.replace(
    /<meta\s+name="theme-color"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="theme-color" content="${escapedColor}" />`
  );
  if (branding.assets.favicon) {
    out = out.replace(
      /<link\s+rel="icon"[^>]*\/?>/i,
      `<link rel="icon" href="${safeFavicon}" />`
    );
  }

  const safeJson = JSON.stringify({
    repoFullName: branding.repoFullName,
    branding,
  }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");

  const scriptTag = `<script id="playground-build-branding" type="application/json">${safeJson}</script>`;
  if (out.includes("</head>")) {
    out = out.replace("</head>", `  ${scriptTag}\n  </head>`);
  }
  return out;
}

