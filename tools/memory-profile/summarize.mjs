import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

const MiB = 1024 * 1024;
const rounded = value => value == null ? null : Math.round(value * 10) / 10;
function median(values) {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
const max = values => values.length ? Math.max(...values) : null;
const wholeBrowser = (row, key) => row.processes.reduce((sum, process) => sum + process[key], 0) / MiB;
async function summarize(file) {
  const rows = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  const meta = rows.find(row => row.kind === "meta");
  const failure = rows.find(row => row.kind === "failure");
  const complete = rows.at(-1);
  if (!meta || failure || complete?.kind !== "complete" || !Number.isFinite(complete.completedAt)) {
    throw new Error(file + " is incomplete: " + (failure?.error ?? "missing metadata or completion record"));
  }
  const sampledWithin = (row, from, until) => row.phase === row.observedPhase &&
    row.observedMs >= from && row.ms <= until;
  const processes = rows.filter(row => row.kind === "process" && row.expected === row.processes.length);
  const marks = new Map(rows.filter(row => row.kind === "mark").map(row => [row.phase, row.ms]));
  function inspect(from, until, idleStart = until, idleEnd = until) {
    if (until == null || idleEnd == null) throw new Error(file + " has missing phase marks");
    const workload = processes.filter(row => sampledWithin(row, from, until - 1));
    const idle = processes.filter(row => sampledWithin(row, Math.max(idleStart, idleEnd - 10_000), idleEnd));
    const runtimeEvents = rows.filter(row => row.kind === "runtime" && row.ms >= from && row.ms <= idleEnd);
    const isolates = rows.filter(row => row.kind === "workers" && sampledWithin(row, from, idleEnd))
      .flatMap(row => row.targets).filter(target => target.phpRuntimes);
    if (!idle.length || (!workload.length && meta.scenario !== "welcome")) {
      throw new Error(file + " has insufficient whole-browser samples for this phase");
    }
    return {
      durationMs: until - from,
      peakPhysicalMiB: rounded(max(workload.map(row => wholeBrowser(row, "physicalBytes")))),
      peakThroughIdleMiB: rounded(max(processes.filter(row => sampledWithin(row, from, idleEnd))
        .map(row => wholeBrowser(row, "physicalBytes")))),
      idlePhysicalMiB: rounded(median(idle.map(row => wholeBrowser(row, "physicalBytes")))),
      peakRssMiB: rounded(max(workload.map(row => wholeBrowser(row, "rssBytes")))),
      idleRssMiB: rounded(median(idle.map(row => wholeBrowser(row, "rssBytes")))),
      phpJsMiBLast: rounded(isolates.at(-1)?.usedSize == null ? null : isolates.at(-1).usedSize / MiB),
      phpBackingMiBLast: rounded(isolates.at(-1)?.backingStorageSize == null ? null : isolates.at(-1).backingStorageSize / MiB),
      phpCapacityMiBMaxSampled: rounded(max([
        ...isolates.map(target => target.phpRuntimes.reduce((sum, runtime) => sum + (runtime.capacity ?? 0), 0) / MiB),
        ...runtimeEvents.flatMap(event => typeof event.observedCapacity === "number" ? [event.observedCapacity / MiB] : []),
      ])),
      mainInits: runtimeEvents.filter(event => event.event === "initialized" && event.reason !== "composer-child").length,
      childInits: runtimeEvents.filter(event => event.event === "initialized" && event.reason === "composer-child").length,
      versions: runtimeEvents.filter(event => event.event === "initialized" && event.reason !== "composer-child").map(event => event.version),
      rotations: runtimeEvents.filter(event => event.event === "rotated").map(event => event.reason),
      exits: runtimeEvents.filter(event => event.event === "exit" && event.disposed).length,
      referencesDropped: runtimeEvents.filter(event => event.event === "reference-dropped").length,
      skippedRotations: runtimeEvents.filter(event => event.event === "rotation-skipped").map(event => event.reason),
      maxObservableRuntimeCount: max([
        ...isolates.map(target => target.phpRuntimes.length),
        ...runtimeEvents.flatMap(event => event.observedRuntimeCount ?? []),
      ]),
    };
  }

  const elapsed = complete.completedAt;
  const firstVisit = { gymie: "cold", "gymie-cached": "cached", welcome: "welcome" }[meta.scenario];
  const blankEnd = marks.get(firstVisit);
  const blank = inspect(0, blankEnd, 0, blankEnd);
  if (meta.scenario === "welcome") {
    return { meta, blank, welcome: inspect(marks.get("welcome"), marks.get("welcome-idle"), marks.get("welcome-idle"), elapsed) };
  }
  const visits = meta.scenario === "gymie-cached" ? ["cached"] : meta.freshSetup ? ["cold"] : ["cold", "cached"];
  const result = { meta, blank, ...Object.fromEntries(visits.map(visit => [
    visit, inspect(marks.get(visit), marks.get(visit + "-first-preview"), marks.get(visit + "-first-preview"), marks.get(visit + "-idle-end")),
  ])) };
  const nodeWorkers = /worker:(kernel|fs|fetcher|process)-worker/;
  if (meta.phpBaseline || meta.freshSetup) {
    for (const seconds of [30, 60, 120]) {
      const time = marks.get("php-idle-" + seconds);
      if (time == null) throw new Error(file + " is missing a PHP idle sample");
      const samples = processes.filter(row => sampledWithin(row, time - 10000, time));
      if (!samples.length) throw new Error(file + " has insufficient whole-browser samples at " + seconds + " seconds");
      const targets = rows.find(row => row.kind === "workers" && row.observedPhase === "php-idle-" + seconds && sampledWithin(row, time, elapsed))?.targets;
      const php = targets?.find(target => target.phpRuntimes);
      const sumRenderers = (row, key) => row.processes
        .filter(process => process.type === "renderer")
        .reduce((bytes, process) => bytes + process[key], 0) / MiB;
      result["phpIdle" + seconds] = {
        physicalMiB: rounded(median(samples.map(row => wholeBrowser(row, "physicalBytes")))),
        rssMiB: rounded(median(samples.map(row => wholeBrowser(row, "rssBytes")))),
        rendererPhysicalMiB: rounded(median(samples.map(row => sumRenderers(row, "physicalBytes")))),
        rendererRssMiB: rounded(median(samples.map(row => sumRenderers(row, "rssBytes")))),
        phpJsMiB: php ? rounded(php.usedSize / MiB) : null,
        phpBackingMiB: php ? rounded(php.backingStorageSize / MiB) : null,
        phpWasmCapacityMiB: php ? rounded(php.phpRuntimes.reduce((bytes, runtime) => bytes + (runtime.capacity ?? 0), 0) / MiB) : null,
        phpWorkers: targets?.filter(target => target.name.startsWith("worker:") && target.name.includes("worker-thread")).length ?? null,
        nodeWorkers: targets?.filter(target => nodeWorkers.test(target.name)).length ?? null,
      };
    }
  }
  function sampleStage(from, until, steady = false) {
    const samples = processes.filter(row => sampledWithin(row, from, until));
    const steadySamples = steady ? samples.filter(row => row.ms >= until - 10000) : [];
    const workerSamples = rows.filter(row => row.kind === "workers" && sampledWithin(row, from, until));
    const targets = workerSamples.at(-1)?.targets;
    const php = targets?.find(target => target.phpRuntimes);
    return {
      durationMs: until - from,
      peakPhysicalMiB: rounded(max(samples.map(row => wholeBrowser(row, "physicalBytes")))),
      peakRssMiB: rounded(max(samples.map(row => wholeBrowser(row, "rssBytes")))),
      samples: samples.length,
      idlePhysicalMiB: rounded(median(steadySamples.map(row => wholeBrowser(row, "physicalBytes")))),
      idleRssMiB: rounded(median(steadySamples.map(row => wholeBrowser(row, "rssBytes")))),
      nodeWorkers: targets?.filter(target => nodeWorkers.test(target.name)).length ?? null,
      phpBackingMiB: php?.backingStorageSize == null ? null : rounded(php.backingStorageSize / MiB),
    };
  }
  if (meta.freshSetup) {
    const runtime = rows.filter(row => row.kind === "runtime");
    if (!runtime.some(row => row.event === "composer-start")) {
      throw new Error(file + " has no Composer runtime trace. Build with VITE_PLAYGROUND_PROFILE_PHP=true.");
    }
    const phases = {
      composer: ["composer-start", "composer-end", "action"],
      composerChildren: ["child-start", "child-end", "action"],
      rotations: ["rotation-start", "rotated", "reason"],
      archives: ["archive-start", "archive-end", "reason"],
    };
    result.phpSetup = Object.fromEntries(Object.entries(phases).map(([name, [enter, leave, label]]) => [name,
      runtime.flatMap((start, index) => {
        if (start.event !== enter) return [];
        const end = runtime.slice(index + 1).find(row => row.event === leave && row[label] === start[label]);
        if (!end) return [];
        return [{ action: start[label], id: end.id, ...sampleStage(start.ms, end.ms) }];
      }),
    ]));
    result.phpSetup.scriptOutput = rows.filter(row => row.kind === "composer-script").map(row => row.action);
  }
  if (meta.prepared) {
    const stages = new Map(rows.filter(row => row.kind === "prepared").map(row => [row.stage, row.time]));
    const storage = rows.filter(row => row.kind === "storage").at(-1);
    const editorReady = marks.get("editor-interactive");
    result.prepared = {
      downloadAndVerifyMs: rounded(stages.get("download-verified") - stages.get("download-start")),
      restoreMs: rounded(stages.get("restore-end") - stages.get("restore-start")),
      checkpointMs: rounded(stages.get("checkpoint") - stages.get("verified")),
      storageMiB: storage ? rounded(storage.usage / MiB) : null,
      indexedDbMiB: storage?.usageDetails?.indexedDB == null ? null : rounded(storage.usageDetails.indexedDB / MiB),
      ...(editorReady == null ? {} : {
        editorHandoffMs: editorReady - marks.get("editor-handoff"),
        toEditorMs: editorReady - marks.get("cold"),
        peakIncludingEditorMiB: sampleStage(marks.get("cold"), editorReady).peakPhysicalMiB,
      }),
    };
  }
  for (const [stage, from] of marks) {
    const until = marks.get(stage + "-end");
    if (/^build-(?:\d+|idle)$/.test(stage) || stage === "node-restart" || stage === "first-node-command") {
      result[stage] = sampleStage(from, until, stage === "build-idle");
    }
  }
  if (marks.has("node-before-dispose")) {
    result.nodeRetained = sampleStage(marks.get("node-before-dispose"), marks.get("node-clean") ?? marks.get("node-dispose"), true);
    if (marks.has("node-clean")) result.nodeCleaned = sampleStage(marks.get("node-clean"), marks.get("node-clean-idle-end"), true);
    result.nodeReleased = sampleStage(marks.get("node-dispose"), marks.get("node-dispose-idle-end"), true);
  }
  const walk = rows.find(row => row.kind === "walk-allocations");
  if (walk) result.walk = { sampledMiB: rounded(walk.sampledBytes / MiB), paths: walk.paths, requests: walk.requests, durationMs: walk.durationMs };
  return result;
}

if (process.argv.length < 3) throw new Error("Usage: node summarize.mjs CAPTURE_DIRECTORY [...]");
const output = {};
for (const folder of process.argv.slice(2)) {
  const files = (await readdir(folder)).filter(name => /^(welcome|gymie)-\d+\.jsonl$/.test(name)).sort();
  if (!files.length) throw new Error(folder + " contains no captures");
  const runs = await Promise.all(files.map(name => summarize(resolve(folder, name))));
  const cohorts = {};
  for (const scenario of ["gymie", "gymie-cached", "welcome"]) {
    const matching = runs.filter(run => run.meta.scenario === scenario);
    if (!matching.length) continue;
    for (const key of Object.keys(matching[0]).filter(key => key !== "meta")) {
      cohorts[scenario + ":" + key] = Object.fromEntries(Object.entries(matching[0][key])
        .filter(([, value]) => typeof value === "number" || value === null)
        .map(([metric]) => [metric, rounded(median(matching.map(run => run[key][metric]).filter(Number.isFinite)))]));
    }
  }
  output[folder] = { runs, medians: cohorts };
}
console.log(JSON.stringify(output, null, 2));
