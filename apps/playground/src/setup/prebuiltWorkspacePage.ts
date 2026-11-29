import { nodeRuntime } from "../node/nodeRuntime";
import { getPlaygroundApi } from "../php/client";
import {
  generateGitHubProjectId, generateProjectSnapshotName, loadProjectRecords,
  type ProjectRecord,
} from "../ui/projects/projectService";
import { reconcileProjectCheckpointRecords } from "../ui/projects/projectCheckpointRecords";
import { getDeploymentConfigValidation, matchesTrustedPreviewRevision } from "./deploymentConfig";
import { downloadPreparedWorkspace, parsePreparedRelease } from "./prebuiltWorkspace";
import { validatePreparedWorkspace } from "./validatePreparedWorkspace";

const status = document.querySelector<HTMLParagraphElement>("#status")!;
const start = document.querySelector<HTMLButtonElement>("#start")!;
const cancel = document.querySelector<HTMLButtonElement>("#cancel")!;
const progress = document.querySelector<HTMLProgressElement>("#progress")!;
const normalLaunch = document.querySelector<HTMLAnchorElement>("#normal-launch")!;

function mark(stage: string) {
  dispatchEvent(new CustomEvent("lp:prepared-workspace", { detail: { stage, time: performance.now() } }));
}

async function launch(signal: AbortSignal) {
  await reconcileProjectCheckpointRecords();
  if (loadProjectRecords().length) throw new Error("A saved workspace is available in normal Playground.");
  const deployment = getDeploymentConfigValidation();
  const settings = new URLSearchParams(location.search);
  const requestedRelease = settings.get("release");
  const revision = requestedRelease?.match(/^playground-([a-f0-9]{40})-[1-9][0-9]{0,15}$/)?.[1];
  if (requestedRelease !== null && !revision) throw new Error("Invalid prepared release link.");
  const fallbackRepo = settings.get("repo");
  if (revision && deployment.config.mode === "standard" && fallbackRepo && /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(fallbackRepo)) {
    normalLaunch.href = `/?${new URLSearchParams({ repo: fallbackRepo, ref: revision })}`;
  }
  const descriptorUrl = new URL(requestedRelease
    ? `/__prebuilt_release__/${requestedRelease}/workspace.json`
    : "/__prebuilt_workspace__/workspace.json", location.origin);
  status.textContent = "Reading the workspace descriptor…";
  const response = await fetch(descriptorUrl, { signal, redirect: "error" });
  if (!response.ok) throw new Error(`Release descriptor unavailable (HTTP ${response.status}).`);
  const release = parsePreparedRelease(await response.json());
  const [owner, repo] = release.repository.split("/");
  if ((revision && release.commit !== revision) || !deployment.valid || (deployment.config.mode === "dedicated" &&
      !matchesTrustedPreviewRevision(deployment.config, { owner, repo, commitSha: release.commit }))) {
    throw new Error("The release does not match the deployment's reviewed revision.");
  }
  if (deployment.config.mode === "standard") {
    normalLaunch.href = `/?${new URLSearchParams({ repo: release.repository, ref: release.commit })}`;
  }
  progress.max = release.archive.bytes;
  progress.value = 0;
  progress.hidden = false;
  mark("download-start");
  const zip = await downloadPreparedWorkspace(release, descriptorUrl, signal, bytes => { progress.value = bytes; });
  mark("download-verified");
  signal.throwIfAborted();
  cancel.hidden = true;

  if (loadProjectRecords().length) throw new Error("A workspace was opened while downloading. Open normal Playground.");
  status.textContent = `Restoring the workspace with PHP ${release.php}…`;
  const api = await getPlaygroundApi();
  const projectId = generateGitHubProjectId(owner, repo, release.commit, release.commit);
  const snapshotName = generateProjectSnapshotName(projectId);
  const context = { projectId, snapshotName, sessionId: crypto.randomUUID(), phpVersion: release.php };
  let previewPath: string;
  let displayName: string;
  try {
    mark("restore-start");
    await api.stagePreparedWorkspace(zip, release, context);
    mark("restore-end");

    const verified = await validatePreparedWorkspace(api, release);
    const { config, framework } = verified;
    previewPath = verified.previewPath;
    displayName = config.name || release.repository;
    mark("verified");

    if (loadProjectRecords().length) throw new Error("A workspace was opened during verification. Open normal Playground.");
    const now = Date.now();
    const record: ProjectRecord = {
      id: projectId, name: displayName, snapshotName, createdAt: now, lastOpenedAt: now,
      projectType: "github", gitHubRepo: { owner, repo, ref: release.commit, commitSha: release.commit, targetPath: previewPath },
      environment: { phpVersion: release.php, laravelVersion: framework + ".x", database: "sqlite" },
    };
    await api.commitPreparedWorkspace(context, {
      id: crypto.randomUUID(), kind: "add", record, active: true,
      workspace: { previewPath, activeFile: "/workspace/routes/web.php", openFiles: ["/workspace/routes/web.php"] },
    });
  } catch (error) {
    await api.discardPreparedWorkspace(context).catch(discardError => {
      console.warn("Could not discard the staged workspace:", discardError);
    });
    throw error;
  }
  await reconcileProjectCheckpointRecords();
  mark("checkpoint");
  const frame = document.createElement("iframe");
  frame.title = "preview";
  frame.src = (await api.getPreviewUrl()).replace(/\/$/, "") + previewPath;
  document.body.append(frame);
  status.textContent = `${displayName} workspace restored. Open normal Playground to use its editor and tools.`;
}

if (import.meta.env.VITE_PLAYGROUND_PREBUILT_EXPERIMENT === "true" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
  Object.assign(window, { __lpNodeRuntime: nodeRuntime, __getPlaygroundApi: getPlaygroundApi });
  start.hidden = false;
  start.onclick = async () => {
    start.disabled = true;
    cancel.hidden = false;
    const controller = new AbortController();
    cancel.onclick = () => controller.abort();
    try {
      await navigator.locks.request("playground-prepared-workspace", { ifAvailable: true }, async lock => {
        if (!lock) throw new Error("The workspace experiment is already running in another tab.");
        await launch(controller.signal);
      });
    } catch (error) {
      status.textContent = controller.signal.aborted ? "Download cancelled. Reload to try again." :
        (error instanceof Error ? error.message : String(error));
      mark("failed");
    } finally {
      cancel.hidden = true;
      progress.hidden = true;
    }
  };
} else {
  status.textContent = "The experiment is available on an explicitly configured loopback Vite server.";
}
