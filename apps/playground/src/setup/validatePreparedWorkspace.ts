import type { PlaygroundApi, ProjectResumeContext } from "../php/client";
import { generateGitHubProjectId, generateProjectSnapshotName, loadProjectRecords, type ProjectRecord } from "../ui/projects/projectService";
import { isVerifiedReleaseKeyForCommit, matchesTrustedPreviewRevision, type DeploymentConfig, type TrustedPreviewRevision } from "./deploymentConfig";
import { discoverPlaygroundConfigFromWorkspace } from "./playgroundConfig";
import { downloadPreparedWorkspace, fetchActivePreparedRelease, type PreparedWorkspace } from "./prebuiltWorkspace";
import { executeAutoLoginSession } from "./projectSetupOrchestrator";

export async function validatePreparedWorkspace(api: PlaygroundApi, release: PreparedWorkspace) {
  const { config } = await discoverPlaygroundConfigFromWorkspace(api);
  if (!config || (config.runtime?.php && config.runtime.php !== release.php)) throw new Error("Missing or mismatched Playground configuration.");
  const composer = await api.runComposer(["check-platform-reqs", "--no-interaction"]);
  if (composer.exitCode !== 0) throw new Error("Composer platform verification failed: " + (composer.stdout + composer.stderr).slice(0, 1200));
  const database = await api.sqliteQuery("PRAGMA quick_check");
  const migrations = await api.runArtisan(["migrate:status", "--no-ansi"]);
  if (!database.ok || database.kind !== "rows" || database.rows[0]?.quick_check !== "ok" ||
      migrations.exitCode !== 0 || !migrations.stdout.includes("Ran") || /\bPending\b/.test(migrations.stdout)) {
    throw new Error("Prepared database or migration verification failed.");
  }
  const version = await api.runArtisan(["--version"]);
  const framework = version.stdout.match(/Laravel Framework (\d+)\./)?.[1];
  if (version.exitCode !== 0 || !framework) throw new Error("The Laravel application failed to boot.");

  const previewPath = config.preview?.path ?? "/";
  if (!previewPath.startsWith("/") || previewPath.startsWith("//") || previewPath.includes("\\")) throw new Error("Invalid preview path.");
  if (config.login?.enabled !== false && config.login?.strategy === "session") {
    const auth = await executeAutoLoginSession(api, config.login);
    if (!auth.success || auth.email !== config.login.user.email) throw new Error("The configured demo user could not sign in.");
  } else if (config.login?.enabled !== false && config.login?.strategy === "route") {
    throw new Error("Route-based auto-login is outside this workspace experiment.");
  }
  return { config, framework, previewPath };
}

export function isVerifiedPreparedProjectRecord(
  record: ProjectRecord | null | undefined,
  owner: string,
  repo: string,
  commitSha?: string,
): boolean {
  if (!record || record.projectType !== "github" || !record.gitHubRepo?.commitSha) return false;
  if (record.gitHubRepo.owner.toLowerCase() !== owner.toLowerCase() ||
      record.gitHubRepo.repo.toLowerCase() !== repo.toLowerCase()) return false;
  if (commitSha && record.gitHubRepo.commitSha.toLowerCase() !== commitSha.toLowerCase()) return false;
  const baseId = generateGitHubProjectId(owner, repo, record.gitHubRepo.commitSha, record.gitHubRepo.commitSha);
  if (record.id !== baseId && !record.id.startsWith(`${baseId}-prepared-`)) return false;
  if (record.snapshotName !== generateProjectSnapshotName(record.id)) return false;
  return isVerifiedReleaseKeyForCommit(record.gitHubRepo.verifiedReleaseKey, record.gitHubRepo.commitSha);
}

export function findCompatibleSavedWorkspace(
  records: ProjectRecord[],
  deploymentConfig: DeploymentConfig,
  owner: string,
  repo: string,
): ProjectRecord | undefined {
  if (deploymentConfig.mode === "dedicated" && deploymentConfig.releaseTracking === "latest") {
    return records.find(
      (record) =>
        isVerifiedPreparedProjectRecord(record, owner, repo) &&
        matchesTrustedPreviewRevision(deploymentConfig, record.gitHubRepo),
    );
  }
  if (deploymentConfig.mode === "dedicated" && deploymentConfig.trustedPreviewOrigin && deploymentConfig.ref) {
    if (!/^[a-f0-9]{40}$/i.test(deploymentConfig.ref)) {
      return records.find(
        (record) =>
          isVerifiedPreparedProjectRecord(record, owner, repo) &&
          matchesTrustedPreviewRevision(deploymentConfig, record.gitHubRepo),
      );
    }
    const pinnedId = generateGitHubProjectId(owner, repo, deploymentConfig.ref, deploymentConfig.ref);
    return records.find(
      (record) =>
        record.projectType === "github" &&
        record.id === pinnedId &&
        record.snapshotName === generateProjectSnapshotName(pinnedId) &&
        matchesTrustedPreviewRevision(deploymentConfig, record.gitHubRepo),
    );
  }
  return undefined;
}

export function allocateUnusedPreparedProjectId(
  existingRecords: ProjectRecord[],
  owner: string,
  repo: string,
  commit: string,
  releaseKey: string,
  recoverProjectId?: string,
): string {
  const existingIds = new Set(existingRecords.map(record => record.id));
  if (recoverProjectId) {
    const damaged = existingRecords.find(record => record.id === recoverProjectId);
    if (isVerifiedPreparedProjectRecord(damaged, owner, repo, commit)) {
      return recoverProjectId;
    }
  }
  const baseId = generateGitHubProjectId(owner, repo, commit, commit);
  if (!existingIds.has(baseId)) {
    return baseId;
  }
  const runSuffix = releaseKey.split("-").pop() || "1";
  const preferred = `${baseId}-prepared-${runSuffix}`;
  if (!existingIds.has(preferred)) {
    return preferred;
  }
  let attempt = 2;
  while (existingIds.has(`${preferred}-${attempt}`)) {
    attempt++;
  }
  return `${preferred}-${attempt}`;
}

export async function activatePreparedWorkspace(
  api: PlaygroundApi, revision: TrustedPreviewRevision, origin: string, signal: AbortSignal,
  onDownload: (bytes: number, total: number) => void, onRestore: () => void, onFailure: (error: unknown) => void,
  options?: { recoverProjectId?: string },
) {
  let context: ProjectResumeContext | undefined;
  const recoverProjectId = options?.recoverProjectId;
  const hasVerifiedSaved = (commitSha?: string) =>
    loadProjectRecords().some(record =>
      record.id !== recoverProjectId &&
      isVerifiedPreparedProjectRecord(record, revision.owner, revision.repo, commitSha));
  const activate = async () => {
    if (hasVerifiedSaved(revision.commitSha || undefined)) return null;
    const downloadSignal = AbortSignal.any([signal, AbortSignal.timeout(65_000)]);
    const candidate = await fetchActivePreparedRelease(revision, origin, downloadSignal);
    if (!candidate) return null;
    const { release, url, key } = candidate;
    if (hasVerifiedSaved(release.commit)) return null;
    onDownload(0, release.archive.bytes);
    const zip = await downloadPreparedWorkspace(release, url, downloadSignal, bytes => onDownload(bytes, release.archive.bytes));
    signal.throwIfAborted();
    if (hasVerifiedSaved(release.commit)) return null;
    onRestore();
    const { owner, repo } = revision;
    const id = allocateUnusedPreparedProjectId(loadProjectRecords(), owner, repo, release.commit, key, recoverProjectId);
    const snapshotName = generateProjectSnapshotName(id);
    context = { projectId: id, sessionId: crypto.randomUUID(), snapshotName, phpVersion: release.php };
    await api.stagePreparedWorkspace(zip, release, context, { allowRecovery: Boolean(recoverProjectId) });
    signal.throwIfAborted();
    const { config, framework, previewPath } = await validatePreparedWorkspace(api, release);
    signal.throwIfAborted();
    if (hasVerifiedSaved(release.commit)) throw new Error("A saved workspace became available during setup.");
    const now = Date.now();
    const record: ProjectRecord = {
      id, snapshotName, name: config.name || release.repository, projectType: "github", createdAt: now, lastOpenedAt: now,
      environment: { phpVersion: release.php, laravelVersion: framework + ".x", database: "sqlite" },
      gitHubRepo: { owner, repo, commitSha: release.commit, ref: release.commit, targetPath: previewPath, verifiedReleaseKey: key },
    };
    await api.commitPreparedWorkspace(context, { id: crypto.randomUUID(), kind: "add", record, active: true }, { allowRecovery: Boolean(recoverProjectId) });
    return { record, context, config };
  };
  try {
    return navigator.locks
      ? await navigator.locks.request("playground-prepared-workspace", { signal }, activate)
      : await activate();
  } catch (error) {
    if (context) await api.discardPreparedWorkspace(context);
    onFailure(error);
    return null;
  }
}
