import { afterEach, describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { MAX_PROJECT_ARCHIVE_BYTES, unpackProjectArchive } from "./projectArchive";
import { canActivatePreparedWorkspace, fetchActivePreparedRelease, fetchPreparedReleaseForReset, parsePreparedRelease, validatePreparedArchive, type PreparedWorkspace } from "./prebuiltWorkspace";
import { allocateUnusedPreparedProjectId, findCompatibleSavedWorkspace, isVerifiedPreparedProjectRecord } from "./validatePreparedWorkspace";
import { generateGitHubProjectId, generateProjectSnapshotName, type ProjectRecord } from "../ui/projects/projectService";
import type { DeploymentConfig } from "./deploymentConfig";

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

  it("surfaces HTTP status and server detail when /__prebuilt_release__ fails", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("Upstream release provider request failed.", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchActivePreparedRelease(revision, origin, new AbortController().signal))
      .rejects.toThrow("Approved release discovery failed (HTTP 502): Upstream release provider request failed.");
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

  it("supports application release tags (e.g. v3.2.0 and playground-testing-1) in both latest and pinned modes", async () => {
    for (const appTag of ["v3.2.0", "playground-testing-1"]) {
      const attestationSha256 = "f".repeat(64);
      const appIdentity = { key: appTag, tag: appTag, attestationSha256, releaseRepository: prepared.repository };
      const appDescriptor = { ...prepared, ...appIdentity, archive: { url: "./workspace.zip", bytes: 42, sha256: "b".repeat(64) } };

      vi.stubEnv("VITE_PLAYGROUND_MODE", "dedicated");
      vi.stubEnv("VITE_PLAYGROUND_REPOSITORY", prepared.repository);
      vi.stubEnv("VITE_PLAYGROUND_REF", appTag);
      vi.stubEnv("VITE_PLAYGROUND_RELEASE_TRACKING", "pinned");
      vi.stubEnv("VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN", origin);
      vi.stubEnv("VITE_PLAYGROUND_PREBUILT_ACTIVATION", "true");

      // Release tag must never be passed as commitSha; it must be separated into releaseTag.
      expect(canActivatePreparedWorkspace({ owner: "owner", repo: "app", commitSha: appTag }, new URL(origin))).toBe(false);
      expect(canActivatePreparedWorkspace({ owner: "owner", repo: "app", commitSha: "", releaseTag: appTag }, new URL(origin))).toBe(true);

      const fetchMock = vi.fn()
        .mockResolvedValueOnce(Response.json({ version: 1, active: appTag, releases: [appIdentity] }))
        .mockResolvedValueOnce(Response.json(appDescriptor));
      vi.stubGlobal("fetch", fetchMock);
      const result = await fetchActivePreparedRelease(
        { owner: "owner", repo: "app", commitSha: "", releaseTag: appTag },
        origin,
        new AbortController().signal,
      );
      expect(result?.key).toBe(appTag);
      expect(result?.release.commit).toBe(prepared.commit);
      expect(result?.url.href).toBe(`${origin}/__prebuilt_release__/${appTag}/workspace.json`);

      // Saved workspace lookup matches release-tag pin via verifiedReleaseKey + commitSha
      const savedId = generateGitHubProjectId("owner", "app", prepared.commit, prepared.commit);
      const savedRecord: ProjectRecord = {
        id: savedId,
        snapshotName: generateProjectSnapshotName(savedId),
        name: "Test App",
        projectType: "github",
        createdAt: 1,
        lastOpenedAt: 1,
        environment: { phpVersion: "8.4", laravelVersion: "12.x", database: "sqlite" },
        gitHubRepo: { owner: "owner", repo: "app", commitSha: prepared.commit, ref: prepared.commit, verifiedReleaseKey: appTag },
      };
      const pinnedCfg: DeploymentConfig = {
        mode: "dedicated",
        repository: { owner: "owner", repo: "app", fullName: "owner/app" },
        ref: appTag,
        releaseTracking: "pinned",
        trustedPreviewOrigin: origin,
      };
      expect(findCompatibleSavedWorkspace([savedRecord], pinnedCfg, "owner", "app")?.id).toBe(savedId);
      // Unverified saved record (missing verifiedReleaseKey) must not match tag pin
      expect(findCompatibleSavedWorkspace([
        { ...savedRecord, gitHubRepo: { ...savedRecord.gitHubRepo!, verifiedReleaseKey: undefined } },
      ], pinnedCfg, "owner", "app")).toBeUndefined();
    }
  });

  it("fetchPreparedReleaseForReset restores the exact running release version and never silently upgrades to latest", async () => {
    const oldCommit = "a".repeat(40);
    const newCommit = "b".repeat(40);
    const oldKey = "v1.0.0";
    const newKey = "v1.1.0";
    const oldIdentity = {
      key: oldKey,
      releaseRepository: "owner/app",
      tag: oldKey,
      attestationSha256: "c".repeat(64),
    };
    const newIdentity = {
      key: newKey,
      releaseRepository: "owner/app",
      tag: newKey,
      attestationSha256: "d".repeat(64),
    };
    const oldDescriptor = {
      ...prepared,
      commit: oldCommit,
      ...oldIdentity,
      archive: { url: "./workspace.zip", bytes: 10, sha256: "e".repeat(64) },
    };

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ version: 1, active: newKey, previous: oldKey, releases: [newIdentity, oldIdentity] }))
      .mockResolvedValueOnce(Response.json(oldDescriptor));
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchPreparedReleaseForReset(
      { owner: "owner", repo: "app", commitSha: oldCommit, verifiedReleaseKey: oldKey, releaseTag: oldKey },
      origin,
      new AbortController().signal,
    );
    expect(result.key).toBe(oldKey);
    expect(result.release.commit).toBe(oldCommit);
    expect(result.url.href).toBe(`${origin}/__prebuilt_release__/${oldKey}/workspace.json`);

    // When oldKey is absent from registry.releases, must throw rather than upgrading to newKey
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(
      Response.json({ version: 1, active: newKey, releases: [newIdentity] })
    ));
    await expect(
      fetchPreparedReleaseForReset(
        { owner: "owner", repo: "app", commitSha: oldCommit, verifiedReleaseKey: oldKey, releaseTag: oldKey },
        origin,
        new AbortController().signal,
      )
    ).rejects.toThrow(/no longer available/i);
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

describe("workspace compatibility and recovery in latest mode", () => {
  const commit = "a".repeat(40);
  const key = `playground-${commit}-42`;
  const baseId = generateGitHubProjectId("owner", "app", commit, commit);
  const latestDeployment: DeploymentConfig = {
    mode: "dedicated",
    repository: { owner: "owner", repo: "app", fullName: "owner/app" },
    releaseTracking: "latest",
    trustedPreviewOrigin: "https://demo.example.com",
  };
  const baseRecord = (overrides: Partial<ProjectRecord> = {}): ProjectRecord => ({
    id: baseId,
    snapshotName: generateProjectSnapshotName(baseId),
    name: "App",
    projectType: "github",
    createdAt: 1,
    lastOpenedAt: 1,
    environment: { phpVersion: "8.4", laravelVersion: "12.x", database: "sqlite" },
    gitHubRepo: { owner: "owner", repo: "app", commitSha: commit, ref: commit, verifiedReleaseKey: key },
    ...overrides,
  });

  it("handles fresh session, valid saved workspace, legacy/incomplete records, and pinned->latest migration", () => {
    // 1. Fresh browser session
    expect(findCompatibleSavedWorkspace([], latestDeployment, "owner", "app")).toBeUndefined();

    // 2. Valid saved prepared workspace
    const valid = baseRecord();
    expect(findCompatibleSavedWorkspace([valid], latestDeployment, "owner", "app")?.id).toBe(baseId);

    // 3. Legacy workspace created before release tracking (no verifiedReleaseKey)
    const legacy = baseRecord({
      gitHubRepo: { owner: "owner", repo: "app", commitSha: commit, ref: commit },
    });
    expect(findCompatibleSavedWorkspace([legacy], latestDeployment, "owner", "app")).toBeUndefined();
    expect(isVerifiedPreparedProjectRecord(legacy, "owner", "app")).toBe(false);

    // 4. Incomplete or incompatible saved workspace (other repo, missing snapshotName, or mismatched key)
    const otherRepo = baseRecord({
      id: "gh-other-repo-1",
      snapshotName: "proj-snap-gh-other-repo-1",
      gitHubRepo: { owner: "other", repo: "repo", commitSha: commit, verifiedReleaseKey: key },
    });
    const missingSnapshot = baseRecord({ snapshotName: undefined });
    const badKey = baseRecord({
      gitHubRepo: { owner: "owner", repo: "app", commitSha: commit, verifiedReleaseKey: `playground-${"b".repeat(40)}-42` },
    });
    expect(findCompatibleSavedWorkspace([otherRepo, missingSnapshot, badKey], latestDeployment, "owner", "app")).toBeUndefined();

    // 5. Migrated non-colliding prepared workspace alongside preserved legacy workspace
    const preparedId = `${baseId}-prepared-42`;
    const preparedAlongside = baseRecord({
      id: preparedId,
      snapshotName: generateProjectSnapshotName(preparedId),
    });
    expect(findCompatibleSavedWorkspace([legacy, preparedAlongside], latestDeployment, "owner", "app")?.id).toBe(preparedId);

    // 6. Migration from pinned mode: pinned record WITH verifiedReleaseKey stays compatible in latest mode
    const pinnedWithKey: DeploymentConfig = {
      mode: "dedicated",
      repository: { owner: "owner", repo: "app", fullName: "owner/app" },
      ref: commit,
      trustedPreviewOrigin: "https://demo.example.com",
    };
    expect(findCompatibleSavedWorkspace([valid], pinnedWithKey, "owner", "app")?.id).toBe(baseId);
    expect(findCompatibleSavedWorkspace([valid], latestDeployment, "owner", "app")?.id).toBe(baseId);
  });

  it("targets only the exact damaged workspace during recovery and allocates genuinely unused IDs on collision", () => {
    const legacy = baseRecord({
      gitHubRepo: { owner: "owner", repo: "app", commitSha: commit, ref: commit },
    });
    const preparedId = `${baseId}-prepared-42`;
    const damagedPrepared = baseRecord({
      id: preparedId,
      snapshotName: generateProjectSnapshotName(preparedId),
    });

    // Fresh allocation uses baseId
    expect(allocateUnusedPreparedProjectId([], "owner", "app", commit, key)).toBe(baseId);

    // Collision with legacy workspace allocates -prepared-<run>
    expect(allocateUnusedPreparedProjectId([legacy], "owner", "app", commit, key)).toBe(preparedId);

    // Collision with both baseId and -prepared-<run> allocates -prepared-<run>-2
    expect(allocateUnusedPreparedProjectId([legacy, damagedPrepared], "owner", "app", commit, key)).toBe(`${preparedId}-2`);

    // Recovery targets ONLY the exact damaged workspace (preparedId), never the legacy workspace at baseId
    expect(allocateUnusedPreparedProjectId([legacy, damagedPrepared], "owner", "app", commit, key, preparedId)).toBe(preparedId);

    // Recovery cannot overwrite a legacy workspace even if recoverProjectId pointed to baseId
    expect(allocateUnusedPreparedProjectId([legacy], "owner", "app", commit, key, baseId)).toBe(preparedId);

    // Recovery for a previous commit does not overwrite an older workspace when activating a newer commit
    const commitB = "b".repeat(40);
    const keyB = `playground-${commitB}-99`;
    const baseIdB = generateGitHubProjectId("owner", "app", commitB, commitB);
    expect(allocateUnusedPreparedProjectId([legacy, damagedPrepared], "owner", "app", commitB, keyB, preparedId)).toBe(baseIdB);
  });
});
