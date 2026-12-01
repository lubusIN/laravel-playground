import { afterEach, describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { MAX_PROJECT_ARCHIVE_BYTES, unpackProjectArchive } from "./projectArchive";
import { canActivatePreparedWorkspace, fetchActivePreparedRelease, parsePreparedRelease, validatePreparedArchive, type PreparedWorkspace } from "./prebuiltWorkspace";

vi.mock("./deploymentConfig", async importOriginal => {
  const original = await importOriginal<typeof import("./deploymentConfig")>();
  return { ...original, getDeploymentConfigValidation: () => original.validateDeploymentConfig(import.meta.env) };
});

const prepared: PreparedWorkspace = {
  version: 1, repository: "owner/app", commit: "a".repeat(40), php: "8.4",
  extensions: ["intl", "pdo_sqlite"], prepared: { database: true, frontend: true },
};

describe("normal launcher release approval", () => {
  const revision = { owner: "owner", repo: "app", commitSha: prepared.commit };
  const origin = "https://demo.example.com";
  const key = `playground-${prepared.commit}-1`;
  const identity = { key, releaseId: 3, assetId: 9, releaseRepository: "owner/bundles" };
  const descriptor = { ...prepared, ...identity, archive: { url: "./workspace.zip", bytes: 42, sha256: "b".repeat(64) } };

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("requires both explicit activation and the exact hosted dedicated application and origin", () => {
    vi.stubEnv("VITE_PLAYGROUND_MODE", "dedicated");
    vi.stubEnv("VITE_PLAYGROUND_REPOSITORY", prepared.repository);
    vi.stubEnv("VITE_PLAYGROUND_REF", prepared.commit);
    vi.stubEnv("VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN", origin);
    vi.stubEnv("VITE_PLAYGROUND_NETWORK_MODE", "restricted");
    vi.stubEnv("VITE_PLAYGROUND_NETWORK_APPROVED", "true");
    vi.stubEnv("VITE_PLAYGROUND_NETWORK_ALLOWED_ORIGINS", "https://fonts.example.com");
    vi.stubEnv("VITE_PLAYGROUND_PREBUILT_ACTIVATION", "false");
    expect(canActivatePreparedWorkspace(revision, new URL(origin))).toBe(false);
    vi.stubEnv("VITE_PLAYGROUND_PREBUILT_ACTIVATION", "true");
    expect(canActivatePreparedWorkspace(revision, new URL(origin))).toBe(true);
    expect(canActivatePreparedWorkspace(revision, new URL("https://preview.example.com"))).toBe(false);
    expect(canActivatePreparedWorkspace({ ...revision, commitSha: "main" }, new URL(origin))).toBe(false);
    expect(canActivatePreparedWorkspace({ ...revision, repo: "other" }, new URL(origin))).toBe(false);
    vi.stubEnv("VITE_PLAYGROUND_MODE", "standard");
    expect(canActivatePreparedWorkspace(revision, new URL(origin))).toBe(false);
  });

  it("uses the deployment's active release and verifies the asset identity", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ version: 1, active: key, releases: [identity] }))
      .mockResolvedValueOnce(Response.json(descriptor))
      .mockResolvedValueOnce(Response.json({ version: 1, active: key, releases: [identity] }))
      .mockResolvedValueOnce(Response.json({ ...descriptor, assetId: 10 }));
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    const result = await fetchActivePreparedRelease(revision, origin, signal);
    expect(result?.url.href).toBe(`${origin}/__prebuilt_release__/${key}/workspace.json`);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ signal, redirect: "error" });
    await expect(fetchActivePreparedRelease(revision, origin, signal)).rejects.toThrow("does not match");
  });

  it("skips an unconfigured deployment or an active release for another revision", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ version: 1, active: `playground-${"b".repeat(40)}-1`, releases: [identity] }));
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    await expect(fetchActivePreparedRelease(revision, origin, signal)).resolves.toBeNull();
    await expect(fetchActivePreparedRelease(revision, origin, signal)).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("supports VITE_PLAYGROUND_RELEASE_TRACKING=latest without a pre-configured commit SHA", async () => {
    vi.stubEnv("VITE_PLAYGROUND_MODE", "dedicated");
    vi.stubEnv("VITE_PLAYGROUND_REPOSITORY", prepared.repository);
    vi.stubEnv("VITE_PLAYGROUND_REF", "");
    vi.stubEnv("VITE_PLAYGROUND_RELEASE_TRACKING", "latest");
    vi.stubEnv("VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN", origin);
    vi.stubEnv("VITE_PLAYGROUND_PREBUILT_ACTIVATION", "true");
    expect(canActivatePreparedWorkspace({ owner: "owner", repo: "app", commitSha: "" }, new URL(origin))).toBe(true);
    expect(canActivatePreparedWorkspace({ owner: "other", repo: "app", commitSha: "" }, new URL(origin))).toBe(false);

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ version: 1, active: key, releases: [identity] }))
      .mockResolvedValueOnce(Response.json(descriptor));
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchActivePreparedRelease(
      { owner: "owner", repo: "app", commitSha: "" },
      origin,
      new AbortController().signal,
    );
    expect(result?.release.commit).toBe(prepared.commit);
    expect(result?.url.href).toBe(`${origin}/__prebuilt_release__/${key}/workspace.json`);
  });
});

describe("prebuilt workspace experiment", () => {
  it("requires an exact source SHA and bounds the compressed archive", () => {
    const valid = { ...prepared, archive: { url: "./workspace.zip", bytes: 42, sha256: "b".repeat(64) } };
    expect(parsePreparedRelease(valid)).toEqual(valid);
    expect(() => parsePreparedRelease({ ...valid, commit: "main" })).toThrow("Invalid");
    expect(() => parsePreparedRelease({ ...valid, archive: { ...valid.archive, bytes: MAX_PROJECT_ARCHIVE_BYTES + 1 } })).toThrow("Invalid");
  });

  it("checks the expanded ZIP limit before inflating any oversized entry", () => {
    const zip = zipSync({ "file.txt": strToU8("test") });
    const view = new DataView(zip.buffer);
    const central = view.getUint32(zip.length - 6, true);
    view.setUint32(central + 24, 257 * 1024 * 1024, true);
    expect(() => unpackProjectArchive(zip)).toThrow("expanded size limit");
  });

  it("checks source identity, asset completeness and rejected runtime files", () => {
    const files = Object.fromEntries(["artisan", "composer.json", "composer.lock", "vendor/autoload.php",
      "vendor/composer/installed.json", "package.json", "package-lock.json", "public/index.php",
      "public/build/assets/app.js"].map(name => [name, strToU8("content")]));
    files["database/database.sqlite"] = strToU8("SQLite format 3\0");
    files["_playground/prebuilt.json"] = strToU8(JSON.stringify(prepared));
    files["public/build/manifest.json"] = strToU8(JSON.stringify({ app: { file: "assets/app.js" } }));
    expect(() => validatePreparedArchive(files, prepared)).not.toThrow();
    expect(() => validatePreparedArchive(files, { ...prepared, commit: "b".repeat(40) })).toThrow("metadata");
    expect(() => validatePreparedArchive({ ...files, ".env": strToU8("APP_KEY=a") }, prepared)).toThrow("runtime state");
    delete files["public/build/assets/app.js"];
    expect(() => validatePreparedArchive(files, prepared)).toThrow("missing asset");
  });
});
