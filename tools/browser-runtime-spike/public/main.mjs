import { openpty } from '/vendor/pty.mjs';
import { createRecordDecoder, validateArtifacts, withoutGuestNetworking } from './protocol.mjs';
import { downloadInstallFixture, installFixture } from './package-download.mjs';
import { downloadLockedPackages } from './package-plan.mjs';
import { createStageProfiler, getProfilingOptions } from './profiling.mjs';
import { transitiveFixture, transitiveLock } from './transitive-fixture.mjs';
import { clearRuntimeState, loadRuntimeState, saveRuntimeState } from './runtime-state.mjs';
import { validateWorkspaceArchive } from './workspace-archive.mjs';
import { canExtendWorkspaceBuild } from './workspace-watchdog.mjs';

const runButton = document.querySelector('#run');
const stopButton = document.querySelector('#stop');
const clearStateButton = document.querySelector('#clear-state');
const workspacePicker = document.querySelector('#workspace-picker');
const workspaceArchiveInput = document.querySelector('#workspace-archive');
const status = document.querySelector('#status');
const progress = document.querySelector('#progress');
const logs = document.querySelector('#logs');
const metrics = document.querySelector('#metrics');
const preview = document.querySelector('#preview');
let finished = false;
let artifacts;
let started;
let buildStarted;
let timeout;
let lastHeartbeatAt;
let lastCpuProgressAt;
let lastCpuTicks;
let runtimeMetadata;
const installMode = new URLSearchParams(location.search).get('task') === 'install';
const workspaceMode = new URLSearchParams(location.search).get('task') === 'workspace';
const installFixtureMode = new URLSearchParams(location.search).get('fixture') ?? 'single';
const persistenceEnabled = new URLSearchParams(location.search).get('persist') === '1';
const embedParams = new URLSearchParams(location.search);
const embedded = workspaceMode && embedParams.get('embed') === '1';
const bridgeToken = embedParams.get('token');
let parentOrigin;
if (embedded) {
    try { parentOrigin = new URL(embedParams.get('parentOrigin')).origin; }
    catch { parentOrigin = null; }
    document.body.dataset.embedded = 'true';
    workspacePicker.hidden = true;
    runButton.hidden = true;
}
let installation;
let profilingOptions;
let profiler;
let npmDiagnostics;
let npmTimers;
let compileCache;
let restoredState;
let stateSavePending;
let stateTransfer;

const maxRuntimeStateBytes = 256 * 1024 * 1024;

function sendParent(type, detail = {}, transfer = []) {
    if (embedded && parentOrigin && bridgeToken && bridgeToken.length >= 16) {
        window.parent.postMessage({ type: `lp:browser-build-${type}`, token: bridgeToken, ...detail }, parentOrigin, transfer);
    }
}

function decodeBase64(value) {
    if (typeof value !== 'string' || value.length > 70 * 1024 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error('Invalid runtime-state chunk');
    return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function sha256(bytes) {
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

if (installMode) {
    document.querySelector('h1').textContent = 'Install a package in browser Linux';
    document.querySelector('#description').textContent = installFixtureMode === 'transitive'
        ? 'The browser reads a pinned package-lock, downloads and verifies its two tarballs, then real npm installs and executes the dependency tree offline in Linux.'
        : 'The browser downloads and verifies is-number@7.0.0. Real npm installs it in a clean Linux project with an empty cache and executes it. No guest networking is enabled.';
    runButton.textContent = 'Run browser package install';
    clearStateButton.hidden = !persistenceEnabled;
} else if (workspaceMode) {
    document.querySelector('h1').textContent = 'Build a Laravel workspace in browser Linux';
    document.querySelector('#description').textContent = 'Validates a Laravel workspace ZIP, mounts it read-only into an isolated Linux VM, runs its build script with bundled dependencies, and returns only public/build.';
    workspacePicker.hidden = false;
    runButton.textContent = 'Build Laravel workspace';
}

function log(message) {
    console.info(message);
    logs.textContent = (logs.textContent + message + '\n').slice(-100000);
    logs.scrollTop = logs.scrollHeight;
    if (embedded) sendParent('log', { message: String(message).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').slice(0, 2000) });
}

function fail(error) {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    progress.hidden = true;
    stopButton.hidden = false;
    status.textContent = error.message;
    status.dataset.state = 'failed';
    log(`ERROR: ${error.message}. Reload this experiment page to stop the VM and retry.`);
    sendParent('error', { message: String(error.message).slice(0, 2000) });
}

function showPreview(build) {
    const decoder = new TextDecoder();
    const css = decoder.decode(build.files.get(build.manifest['resources/css/app.css'].file)).replace(/<\/style/gi, '<\\/style');
    const javascript = decoder.decode(build.files.get(build.manifest['resources/js/app.js'].file)).replace(/<\/script/gi, '<\\/script');
    preview.srcdoc = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><style>${css}</style></head><body class="bg-gray-100 text-red-600 p-8"><h1 data-build-status>Waiting for built assets</h1><script type="module">${javascript}</script></body></html>`;
    preview.hidden = false;
}

function handleRecord(record) {
    if (finished) return;
    if (record.type === 'guest-boot' && installMode) {
        profiler.end('vm-boot');
        profiler.begin('node-entry');
    } else if (record.type === 'stage' && installMode) {
        if (record.state === 'begin') {
            profiler.begin(record.name);
            log(`Measuring ${record.name}…`);
        } else if (record.state === 'end') {
            const timing = profiler.end(record.name, record.guestMilliseconds);
            log(`${record.name}: ${(timing.hostMilliseconds / 1000).toFixed(2)}s wall-clock`);
        } else throw new Error('Invalid profiling stage event');
    } else if (record.type === 'runtime') {
        if (record.platform !== 'linux' || record.arch !== 'arm64') throw new Error('Expected native linux/arm64 Node inside the browser VM');
        log(`Guest: Node ${record.version} on ${record.platform}/${record.arch}`);
        metrics.dataset.platform = record.platform;
        metrics.dataset.nodeVersion = record.version;
        if (installMode) profiler.end('node-entry');
    } else if (record.type === 'compile-cache' && installMode) {
        if (compileCache || record.prepared !== true || !Number.isSafeInteger(record.files) || record.files < 1 || !Number.isSafeInteger(record.bytes) || record.bytes < 1) throw new Error('Invalid prepared compile-cache report');
        compileCache = record;
        log(`Prepared Node compile cache: ${record.files} files (${record.bytes} bytes)`);
    } else if (record.type === 'phase') {
        buildStarted = performance.now();
        status.textContent = installMode ? (record.phase === 'restoring' ? 'Verifying persisted node_modules inside browser Linux…' : 'Running real npm install inside browser Linux…') : 'Running npm run build inside browser Linux…';
        if (embedded) sendParent('phase', { message: status.textContent });
    } else if (record.type === 'workspace-dependencies' && workspaceMode) {
        if (!Number.isSafeInteger(record.requested) || record.requested < 0 || record.requested > 256 || !record.installed || Object.keys(record.installed).length !== record.requested || Object.values(record.installed).some(version => typeof version !== 'string')) throw new Error('Invalid workspace dependency report');
        log(`Matched ${record.requested} workspace dependencies to bundled browser packages`);
    } else if (record.type === 'workspace-build' && workspaceMode) {
        if (typeof record.command !== 'string' || record.command.length < 1 || record.command.length > 500 || typeof record.nativeViteConfig !== 'boolean') throw new Error('Invalid workspace build report');
        log(`Running workspace build script${record.nativeViteConfig ? ' with Vite native config loading' : ''}: ${record.command}`);
    } else if (record.type === 'workspace-heartbeat' && workspaceMode) {
        if (!Number.isSafeInteger(record.elapsedSeconds) || record.elapsedSeconds < 0 || (record.cpuTicks !== null && (!Number.isSafeInteger(record.cpuTicks) || record.cpuTicks < 0))) throw new Error('Invalid workspace heartbeat');
        lastHeartbeatAt = performance.now();
        if (record.cpuTicks !== null && (lastCpuTicks === undefined || record.cpuTicks > lastCpuTicks)) lastCpuProgressAt = lastHeartbeatAt;
        lastCpuTicks = record.cpuTicks ?? lastCpuTicks;
        const elapsedMinutes = ((lastHeartbeatAt - buildStarted) / 60000).toFixed(1);
        log(`VM responding after ${elapsedMinutes} min of build time${record.cpuTicks === null ? ' (CPU progress cannot be measured)' : ` (guest CPU ticks: ${record.cpuTicks})`}`);
    } else if (record.type === 'npm-diagnostics' && installMode && profilingOptions.trace) {
        if (npmDiagnostics || record.version !== 1 || record.exitCode !== 0 || !record.counters || !Number.isFinite(record.wallMilliseconds)) throw new Error('Invalid npm diagnostic report');
        npmDiagnostics = record;
        log(`npm tracing collected ${Object.keys(record.counters).length} aggregate counters (diagnostic overhead enabled)`);
    } else if (record.type === 'npm-timers' && installMode && profilingOptions.trace) {
        if (npmTimers || !Number.isFinite(record.timers?.npm)) throw new Error('Invalid npm timing report');
        npmTimers = record.timers;
    } else if (record.type === 'state-start' && installMode && persistenceEnabled && !restoredState) {
        if (stateTransfer || stateSavePending || !Number.isSafeInteger(record.bytes) || record.bytes < 1 || record.bytes > maxRuntimeStateBytes || !Number.isSafeInteger(record.chunks) || record.chunks < 1 || record.chunks > Math.ceil(maxRuntimeStateBytes / (48 * 1024)) || !/^[a-f0-9]{64}$/.test(record.sha256)) throw new Error('Invalid runtime-state header');
        stateTransfer = { bytes: record.bytes, chunks: record.chunks, sha256: record.sha256, received: [], receivedBytes: 0 };
    } else if (record.type === 'state-chunk' && installMode && persistenceEnabled && !restoredState) {
        if (!stateTransfer || record.index !== stateTransfer.received.length || record.index >= stateTransfer.chunks) throw new Error('Invalid runtime-state chunk order');
        const bytes = decodeBase64(record.base64);
        stateTransfer.receivedBytes += bytes.byteLength;
        if (stateTransfer.receivedBytes > stateTransfer.bytes) throw new Error('Runtime state exceeded its declared size');
        stateTransfer.received.push(bytes);
    } else if (record.type === 'state-end' && installMode && persistenceEnabled && !restoredState) {
        if (!stateTransfer || record.chunks !== stateTransfer.chunks || stateTransfer.received.length !== stateTransfer.chunks || stateTransfer.receivedBytes !== stateTransfer.bytes) throw new Error('Incomplete runtime-state transfer');
        const transfer = stateTransfer;
        stateTransfer = null;
        const bytes = new Uint8Array(transfer.bytes);
        let offset = 0;
        for (const chunk of transfer.received) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        stateSavePending = (async () => {
            if (await sha256(bytes) !== transfer.sha256) throw new Error('Runtime-state transfer checksum mismatch');
            const metadata = await saveRuntimeState(installFixtureMode, bytes);
            log(`Persisted npm project and cache to OPFS (${metadata.bytes} bytes)`);
            return metadata;
        })();
    } else if (record.type === 'installed') {
        const expected = installFixtureMode === 'transitive' ? transitiveFixture : installFixture;
        if (!installMode || record.name !== expected.name || record.version !== expected.version || (!record.restored && installFixtureMode === 'single' && record.integrity !== installFixture.integrity) || record.restored !== Boolean(restoredState) || (!record.restored && (!record.emptyCache || !record.cleanProject)) || !record.executed || !record.scriptsDisabled) throw new Error('Invalid package installation result');
        if (installFixtureMode === 'transitive' && (record.packages?.['is-odd'] !== '3.0.1' || record.packages?.['is-number'] !== '6.0.0')) throw new Error('Transitive package verification failed');
        installation = record;
        log(record.restored
            ? `Restored and executed ${record.name}@${record.version} from persisted state (0 downloaded bytes)`
            : `Installed and executed ${record.name}@${record.version} in a clean project (${record.tarballBytes} downloaded bytes)`);
    } else if (record.type === 'artifacts') {
        artifacts = validateArtifacts(record);
        log(`Received ${artifacts.files.size} generated files (${artifacts.bytes} bytes)`);
    } else if (record.type === 'done') {
        if (!record.ok) throw new Error(record.error || 'Guest build failed');
        if (stateSavePending) {
            const pending = stateSavePending;
            stateSavePending = null;
            pending.then(metadata => {
                if (installation) installation.persistedState = metadata;
                handleRecord(record);
            }).catch(fail);
            return;
        }
        if (installMode) {
            if (!installation || !compileCache || metrics.dataset.platform !== 'linux') throw new Error('Guest finished without verified package installation');
            if (profilingOptions.trace && (!npmDiagnostics || !npmTimers)) throw new Error('Guest finished without npm diagnostics');
            const stages = profiler.snapshot();
            finished = true;
            clearTimeout(timeout);
            progress.hidden = true;
            stopButton.hidden = true;
            window.spikeResult = { ...installation, platform: 'linux', arch: 'arm64', nodeVersion: metrics.dataset.nodeVersion, totalMilliseconds: Math.round(performance.now() - started), hostInstallMilliseconds: Math.round(performance.now() - buildStarted), runtimeAssetBytes: runtimeMetadata.files.reduce((total, file) => total + file.bytes, 0) };
            window.spikeResult.engine = profilingOptions.engine;
            window.spikeResult.profile = profilingOptions.profile;
            window.spikeResult.trace = profilingOptions.trace;
            window.spikeResult.compileCacheMode = profilingOptions.compileCache;
            window.spikeResult.compileCache = compileCache;
            window.spikeResult.persistenceEnabled = persistenceEnabled;
            if (profilingOptions.trace) Object.assign(window.spikeResult, { npmDiagnostics, npmTimers });
            window.spikeResult.stages = stages;
            window.spikeResult.timingBoundary = 'runtime-initialized-v2';
            const timings = document.querySelector('#timings');
            timings.textContent = stages.map(stage => `${stage.name}: ${(stage.hostMilliseconds / 1000).toFixed(2)}s wall-clock`).join('\n');
            timings.hidden = false;
            status.textContent = 'Package downloaded, installed and executed inside browser Linux.';
            status.dataset.state = 'installed';
            metrics.textContent = `Wall-clock install: ${(window.spikeResult.hostInstallMilliseconds / 1000).toFixed(1)}s · total: ${(window.spikeResult.totalMilliseconds / 1000).toFixed(1)}s`;
            return;
        }
        if (!artifacts || metrics.dataset.platform !== 'linux') throw new Error('Guest finished without verified artifacts');
        finished = true;
        clearTimeout(timeout);
        progress.hidden = true;
        stopButton.hidden = true;
        if (!workspaceMode) showPreview(artifacts);
        window.spikeResult = { manifest: artifacts.manifest, files: embedded ? [] : Array.from(artifacts.files, ([path, bytes]) => ({ path, bytes: Array.from(bytes) })), buildMilliseconds: artifacts.buildMilliseconds, totalMilliseconds: Math.round(performance.now() - started) };
        window.spikeResult.hostBuildMilliseconds = Math.round(performance.now() - buildStarted);
        window.spikeResult.runtimeAssetBytes = runtimeMetadata.files.reduce((total, file) => total + file.bytes, 0);
        window.spikeResult.guestMemoryMiB = runtimeMetadata.guestMemoryMiB;
        window.spikeResult.wasmMemoryReservationMiB = runtimeMetadata.upstreamWasmMemoryMiB;
        window.spikeResult.compatibility = runtimeMetadata.compatibility || 'none';
        status.textContent = workspaceMode ? 'Laravel workspace assets built inside browser Linux.' : 'Build completed in the browser. Checking the iframe verifies execution and Tailwind styling.';
        status.dataset.state = 'built';
        metrics.textContent = `Wall-clock build: ${(window.spikeResult.hostBuildMilliseconds / 1000).toFixed(1)}s · total: ${(window.spikeResult.totalMilliseconds / 1000).toFixed(1)}s · WASM memory reservation: 2,300 MiB`;
        if (embedded) {
            const files = Array.from(artifacts.files, ([path, bytes]) => ({ path, bytes }));
            sendParent('complete', { files }, files.map(file => file.bytes.buffer));
        }
    }
}

function loadScript(url) {
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = url;
        script.onload = resolve;
        script.onerror = () => reject(new Error(`Could not load ${url}`));
        document.head.append(script);
    });
}

async function run(externalWorkspaceArchive) {
    if (started || finished) return;
    runButton.disabled = true;
    clearStateButton.disabled = true;
    stopButton.hidden = false;
    started = performance.now();
    profiler = createStageProfiler();
    progress.hidden = false;
    status.textContent = 'Loading and booting browser Linux…';
    const timeoutMinutes = workspaceMode ? 15 : 10;
    timeout = setTimeout(() => {
        if (workspaceMode && canExtendWorkspaceBuild({ now: performance.now(), lastHeartbeatAt, lastCpuProgressAt })) {
            log('Guest CPU is still active after 15 minutes; allowing up to 15 more minutes for this build.');
            timeout = setTimeout(() => fail(new Error('Browser build exceeded the 30-minute safety limit. No assets were applied; use a smaller workspace or the Local Companion.')), 15 * 60000);
        } else {
            fail(new Error(workspaceMode ? 'Browser build timed out after 15 minutes without verified guest CPU progress. No assets were applied; use the Local Companion for practical builds.' : 'Browser build timed out after 10 minutes'));
        }
    }, timeoutMinutes * 60000);
    const consume = createRecordDecoder(handleRecord, log);
    const decoder = new TextDecoder();
    const { master, slave } = openpty();
    master.onWrite(([bytes, acknowledge]) => {
        try { consume(decoder.decode(bytes, { stream: true })); }
        catch (error) { fail(error); }
        finally { acknowledge(); }
    });
    const callbacks = new Set();
    slave.onReadable(() => { const pending = Array.from(callbacks); callbacks.clear(); pending.forEach(callback => callback()); });
    window.Module = {
        pty: slave,
        mainScriptUrlOrBlob: new URL('/runtime/out.js', location.href).href,
        locateFile: filename => new URL('/runtime/' + filename, location.href).href,
        preRun: [],
        print: message => { try { consume(message + '\n'); } catch (error) { fail(error); } },
        printErr: log,
        onAbort: reason => fail(new Error(`Browser VM aborted: ${reason}`)),
        onRuntimeInitialized: () => {
            if (installMode) {
                profiler.end('runtime-load');
                profiler.begin('vm-boot');
            }
        },
    };
    try {
        let downloaded;
        let installProbe;
        let workspaceArchive;
        let bootProbe;
        let npmTrace;
        if (installMode) {
            status.textContent = 'Downloading and verifying the npm tarball in the browser…';
            profiler.begin('package-download');
            restoredState = persistenceEnabled ? await loadRuntimeState(installFixtureMode) : null;
            downloaded = restoredState ? null : installFixtureMode === 'transitive' ? await downloadLockedPackages(transitiveLock) : await downloadInstallFixture();
            profiler.end('package-download');
            if (restoredState) log(`Loaded checksummed ${installFixtureMode} npm project and cache from OPFS (${restoredState.metadata.bytes} bytes)`);
            else log(installFixtureMode === 'transitive'
                ? `Browser fetched and SHA-512 verified ${downloaded.files.length} locked tarballs (${downloaded.totalBytes} bytes)`
                : `Browser fetched ${downloaded.name}@${downloaded.version}: ${downloaded.bytes.byteLength} bytes; SHA-512 verified`);
            const response = await fetch('/install-probe.mjs');
            if (!response.ok) throw new Error('Could not load the package installation probe');
            installProbe = await response.text();
            const bootResponse = await fetch('/boot-probe.sh');
            if (!bootResponse.ok) throw new Error('Could not load the Linux boot timing probe');
            bootProbe = await bootResponse.text();
            if (profilingOptions.trace) {
                const traceResponse = await fetch('/npm-trace.cjs');
                if (!traceResponse.ok) throw new Error('Could not load the npm diagnostic preload');
                npmTrace = await traceResponse.text();
            }
            profiler.begin('runtime-load');
        } else if (workspaceMode) {
            const selected = workspaceArchiveInput.files?.[0];
            if (!externalWorkspaceArchive && !selected) throw new Error('Choose a Laravel workspace ZIP first');
            workspaceArchive = externalWorkspaceArchive ?? new Uint8Array(await selected.arrayBuffer());
            const archive = validateWorkspaceArchive(workspaceArchive);
            log(`Validated Laravel workspace ZIP: ${archive.files} files, ${archive.uncompressedBytes} uncompressed bytes`);
            const response = await fetch('/workspace-probe.mjs');
            if (!response.ok) throw new Error('Could not load the workspace build probe');
            installProbe = await response.text();
            const bootResponse = await fetch('/boot-probe.sh');
            if (!bootResponse.ok) throw new Error('Could not load the Linux boot timing probe');
            bootProbe = await bootResponse.text();
        }
        await loadScript('/runtime/load.js');
        await loadScript('/runtime/arg-module.js');
        window.Module.preRun.push(module => {
            let info = `t:${Math.round(Date.now() / 1000)}\n`;
            if (installMode || workspaceMode) {
                module.FS.mkdir('/incoming');
                if (workspaceMode) {
                    module.FS.writeFile('/incoming/workspace.zip', workspaceArchive);
                    module.FS.writeFile('/incoming/workspace-probe.mjs', installProbe);
                    module.FS.writeFile('/incoming/boot-probe.sh', bootProbe);
                    info += `mr:/incoming\ne:/bin/sh\nc:/incoming/boot-probe.sh\nenv:LP_PROBE_PATH=/incoming/workspace-probe.mjs\n`;
                } else if (restoredState) module.FS.writeFile('/incoming/runtime-state.tgz', restoredState.bytes);
                else if (installFixtureMode === 'transitive') {
                    const files = downloaded.files.map((file, index) => {
                        const filename = `package-${index}.tgz`;
                        module.FS.writeFile(`/incoming/${filename}`, file.bytes);
                        return { filename, url: file.url, integrity: file.integrity };
                    });
                    module.FS.writeFile('/incoming/install-plan.json', JSON.stringify({ version: 1, lockfile: transitiveLock, files }));
                } else module.FS.writeFile(`/incoming/${downloaded.filename}`, downloaded.bytes);
                if (installMode) {
                    module.FS.writeFile('/incoming/install-probe.mjs', installProbe);
                    module.FS.writeFile('/incoming/boot-probe.sh', bootProbe);
                    if (profilingOptions.trace) module.FS.writeFile('/incoming/npm-trace.cjs', npmTrace);
                    info += `mr:/incoming\ne:/bin/sh\nc:/incoming/boot-probe.sh\nenv:NODE_OPTIONS=${profilingOptions.nodeOptions}\nenv:LP_PROFILE=${profilingOptions.profile ? '1' : '0'}\nenv:LP_TRACE=${profilingOptions.trace ? '1' : '0'}\nenv:LP_INSTALL_FIXTURE=${installFixtureMode}\nenv:LP_PERSIST=${persistenceEnabled ? '1' : '0'}\nenv:LP_RESTORE=${restoredState ? '1' : '0'}\nenv:NODE_DISABLE_COMPILE_CACHE=${profilingOptions.compileCache === 'disabled' ? '1' : '0'}\n`;
                }
            }
            module.FS.writeFile('/pack/info', info);
            module.TTY.stream_ops.poll = (stream, delay, notify) => {
                if (slave.readable) return 1;
                if (notify) { callbacks.add(notify); notify.registerCleanupFunc(() => callbacks.delete(notify)); }
                return 0;
            };
        });
        window.Module.arguments = withoutGuestNetworking(window.Module.arguments);
        const { default: initialize } = await import('/runtime/out.js');
        await initialize(window.Module);
    } catch (error) { fail(error); }
}

runButton.addEventListener('click', () => run());
window.addEventListener('message', event => {
    if (!embedded || !parentOrigin || event.source !== window.parent || event.origin !== parentOrigin || event.data?.token !== bridgeToken || event.data?.type !== 'lp:browser-build-run') return;
    if (started || finished) return;
    if (!(event.data.archive instanceof Uint8Array)) { fail(new Error('Invalid workspace archive from editor')); return; }
    run(event.data.archive);
});
stopButton.addEventListener('click', () => location.reload());
clearStateButton.addEventListener('click', async () => {
    clearStateButton.disabled = true;
    try {
        await clearRuntimeState(installFixtureMode);
        location.reload();
    } catch (error) {
        clearStateButton.disabled = false;
        fail(error);
    }
});
workspaceArchiveInput.addEventListener('change', () => {
    if (workspaceMode && !started && status.dataset.state === 'ready') runButton.disabled = !workspaceArchiveInput.files?.length;
});
window.addEventListener('error', event => { if (started) fail(event.error ?? new Error(event.message)); });
window.addEventListener('unhandledrejection', event => { if (started) fail(event.reason instanceof Error ? event.reason : new Error(String(event.reason))); });

try {
    profilingOptions = getProfilingOptions(new URLSearchParams(location.search));
    if (!['single', 'transitive'].includes(installFixtureMode)) throw new Error('Unknown package-install fixture');
    if (new URLSearchParams(location.search).has('persist') && !persistenceEnabled) throw new Error('Persistence must use persist=1');
    if (persistenceEnabled && !installMode) throw new Error('Runtime persistence is supported only for package-install probes');
    if (persistenceEnabled && (profilingOptions.profile || profilingOptions.trace)) throw new Error('Detailed profiling cannot be combined with persistence');
    if (installFixtureMode === 'transitive' && (profilingOptions.profile || profilingOptions.trace)) throw new Error('Detailed profiling supports only the single-package fixture');
    if (!crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') throw new Error('This experiment requires cross-origin isolation and SharedArrayBuffer');
    const response = await fetch('/runtime/metadata.json');
    if (!response.ok) throw new Error('Runtime image is not prepared. Follow tools/browser-runtime-spike/README.md, then refresh.');
    const metadata = await response.json();
    runtimeMetadata = metadata;
    const bytes = metadata.files.reduce((total, file) => total + file.bytes, 0);
    metrics.textContent = `Runtime assets: ${(bytes / 1024 / 1024).toFixed(1)} MiB · guest RAM: ${metadata.guestMemoryMiB} MiB · networking disabled`;
    status.textContent = 'Offline runtime image available. Ready for the browser build test.';
    status.dataset.state = 'ready';
    runButton.disabled = workspaceMode && !workspaceArchiveInput.files?.length;
    sendParent('ready', { message: status.textContent });
} catch (error) { fail(error); }
