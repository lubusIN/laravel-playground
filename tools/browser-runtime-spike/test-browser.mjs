import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSpikeServer } from './server.mjs';
import { installFixture } from './public/package-download.mjs';
import { getProfilingOptions } from './public/profiling.mjs';
import { transitiveFixture, transitiveLock } from './public/transitive-fixture.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(new URL('../../apps/playground/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const server = createSpikeServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;

async function verifyLaravel(context, zip) {
    assert.ok(process.env.LARAVEL_URL, 'Set LARAVEL_URL to the Playground Vite dev server');
    const laravel = await context.newPage();
    laravel.setDefaultTimeout(120000);
    laravel.on('pageerror', error => console.error(`[Laravel error] ${error.stack || error.message}`));
    await laravel.addInitScript(() => sessionStorage.setItem('lp_sw_reloaded', '1'));
    await laravel.goto(process.env.LARAVEL_URL);
    await laravel.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 60000 });
    await laravel.reload();
    console.log('Laravel Service Worker controls the test app; preparing workspace');
    const view = await readFile(path.join(directory, 'fixture/resources/views/welcome.blade.php'), 'utf8');
    const previewUrl = await laravel.evaluate(async ({ zip, view }) => {
        const { getPlaygroundApi } = await import('/src/php/client.ts');
        const api = await getPlaygroundApi();
        if (!(await api.getStatus()).installedLaravel) await api.reset();
        await api.importZip(Uint8Array.from(zip).buffer, { mode: 'merge' });
        await api.writeText('/workspace/resources/views/browser-build-probe.blade.php', view);
        await api.writeText('/workspace/routes/web.php', "<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::get('/', fn () => view('browser-build-probe'));\n");
        return api.getPreviewUrl();
    }, { zip: Array.from(zip), view });
    console.log('Browser-built artifact imported; checking Laravel preview');
    const preview = await context.newPage();
    preview.setDefaultTimeout(120000);
    await preview.goto(previewUrl);
    await preview.getByText('Assets built inside browser Linux', { exact: true }).waitFor();
    assert.equal(await preview.locator('body').evaluate(body => getComputedStyle(body).padding), '32px');
}

try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined, headless: true });
    const context = await browser.newContext();
    if (process.argv.includes('--laravel-only')) {
        const zip = await readFile(path.join(directory, '.cache/build-artifact.zip'));
        await verifyLaravel(context, zip);
        console.log('PASS: existing browser-built assets render through Laravel PHP-WASM and Blade');
    } else {
    const workspaceMode = process.argv.includes('--workspace');
    let laravelWorkspacePage;
    let workspaceZip;
    if (workspaceMode) {
        assert.ok(process.env.LARAVEL_URL, 'Set LARAVEL_URL to the Playground Vite dev server');
        laravelWorkspacePage = await context.newPage();
        laravelWorkspacePage.setDefaultTimeout(120000);
        laravelWorkspacePage.on('pageerror', error => console.error(`[Laravel error] ${error.stack || error.message}`));
        await laravelWorkspacePage.addInitScript(() => sessionStorage.setItem('lp_sw_reloaded', '1'));
        await laravelWorkspacePage.goto(process.env.LARAVEL_URL);
        await laravelWorkspacePage.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 60000 });
        await laravelWorkspacePage.reload();
        const fixtureFiles = Object.fromEntries(await Promise.all([
            'package.json',
            'vite.config.js',
            'resources/css/app.css',
            'resources/js/app.js',
            'resources/views/welcome.blade.php',
        ].map(async filename => [filename, await readFile(path.join(directory, 'fixture', filename), 'utf8')])));
        workspaceZip = await laravelWorkspacePage.evaluate(async fixture => {
            const { getPlaygroundApi } = await import('/src/php/client.ts');
            const api = await getPlaygroundApi();
            if (!(await api.getStatus()).installedLaravel) await api.reset();
            for (const [filename, contents] of Object.entries(fixture)) await api.writeText(`/workspace/${filename}`, contents);
            await api.writeText('/workspace/routes/web.php', "<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::get('/', fn () => view('welcome'));\n");
            return Array.from(new Uint8Array(await api.exportZip({ includeVendor: false })));
        }, fixtureFiles);
        console.log(`Exported ${workspaceZip.length} bytes from the live PHP-WASM Laravel workspace`);
    }
    const page = await context.newPage();
    const requests = [];
    const runtimeTransfers = [];
    page.on('request', request => requests.push(request.url()));
    page.on('response', response => {
        const url = new URL(response.url());
        if (url.pathname.startsWith('/runtime/')) {
            const headers = response.headers();
            runtimeTransfers.push({ path: url.pathname, encoding: headers['content-encoding'] || 'identity', bytes: Number(headers['content-length']) || 0 });
        }
    });
    page.on('websocket', socket => requests.push(socket.url()));
    page.on('console', message => console.log(`[browser] ${message.text()}`));
    page.on('pageerror', error => console.error(`[browser error] ${error.stack || error.message}`));
    page.on('worker', worker => {
        worker.evaluate(() => { Error.stackTraceLimit = 50; self.addEventListener('error', event => console.error(event.error?.stack || event.message)); })
            .catch(error => console.error(`[worker diagnostics] ${error.message}`));
    });
    if (process.argv.includes('--ui-only')) {
        await page.route('**/runtime/metadata.json', route => route.fulfill({ status: 404, body: '' }));
    }
    const installOnly = process.argv.includes('--install-only');
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const parameters = new URLSearchParams();
    if (installOnly) {
        parameters.set('task', 'install');
        parameters.set('engine', process.env.LP_NODE_ENGINE || 'baseline');
        parameters.set('cache', process.env.LP_COMPILE_CACHE || 'disabled');
        if (process.argv.includes('--profile')) parameters.set('profile', '1');
        if (process.argv.includes('--trace')) parameters.set('trace', '1');
        if (process.argv.includes('--transitive')) parameters.set('fixture', 'transitive');
        if (process.argv.includes('--persistence')) parameters.set('persist', '1');
    } else if (workspaceMode) parameters.set('task', 'workspace');
    const profilingOptions = getProfilingOptions(parameters);
    await page.goto(baseUrl + '/?' + parameters);
    await page.waitForFunction(() => ['ready', 'failed'].includes(document.querySelector('#status').dataset.state));
    if (process.argv.includes('--ui-only')) {
        assert.equal(await page.locator('#status').getAttribute('data-state'), 'failed');
        assert.match(await page.locator('#status').textContent(), /Runtime image is not prepared/);
        assert.equal(await page.locator('#run').isDisabled(), true);
        assert.equal(await page.evaluate(() => crossOriginIsolated), true);
        assert.equal(requests.some(url => /\/runtime\/out\.js/.test(url)), false);
        console.log('PASS: isolated UI handles an unprepared runtime without booting a VM');
    } else if (installOnly) {
        assert.equal(await page.locator('#status').getAttribute('data-state'), 'ready', await page.locator('#status').textContent());
        const persistence = parameters.get('persist') === '1';
        if (persistence) {
            await page.evaluate(async fixture => {
                const { clearRuntimeState } = await import('/runtime-state.mjs');
                await clearRuntimeState(fixture);
            }, parameters.get('fixture') ?? 'single');
        }
        await page.locator('#run').click();
        await page.waitForFunction(() => ['installed', 'failed'].includes(document.querySelector('#status').dataset.state), undefined, { timeout: 630000 });
        assert.equal(await page.locator('#status').getAttribute('data-state'), 'installed', await page.locator('#logs').textContent());
        const firstResult = await page.evaluate(() => window.spikeResult);
        let result = firstResult;
        const transitive = parameters.get('fixture') === 'transitive';
        const expected = transitive ? transitiveFixture : installFixture;
        assert.equal(result.name, expected.name);
        assert.equal(result.version, expected.version);
        if (transitive) assert.deepEqual(result.packages, { 'is-odd': '3.0.1', 'is-number': '6.0.0' });
        else assert.equal(result.integrity, installFixture.integrity);
        assert.equal(result.cleanProject, true);
        assert.equal(result.emptyCache, true);
        assert.equal(result.executed, true);
        assert.equal(result.scriptsDisabled, true);
        assert.equal(result.platform, 'linux');
        assert.equal(result.engine, profilingOptions.engine);
        assert.equal(result.profile, profilingOptions.profile);
        assert.equal(result.trace, profilingOptions.trace);
        assert.equal(result.compileCacheMode, profilingOptions.compileCache);
        assert.equal(result.compileCache.prepared, true);
        assert.ok(result.compileCache.files > 0);
        assert.ok(result.compileCache.bytes > 0);
        assert.equal(result.restored, false);
        assert.equal(result.persistenceEnabled, persistence);
        if (persistence) {
            assert.ok(result.persistedState?.bytes > 0);
            assert.match(result.persistedState.sha256, /^[a-f0-9]{64}$/);
        }
        if (profilingOptions.trace) {
            assert.equal(result.npmDiagnostics.exitCode, 0);
            assert.ok(result.npmDiagnostics.counters['module-load:npm'].calls > 0);
            assert.ok(result.npmDiagnostics.counters['module-compile-and-execute:image'].calls > 0);
            assert.ok(Number.isFinite(result.npmTimers.npm));
            assert.ok(JSON.stringify(result.npmDiagnostics).length < 16384);
        } else assert.equal(result.npmDiagnostics, undefined);
        const stages = new Map(result.stages.map(stage => [stage.name, stage.hostMilliseconds]));
        for (const name of ['package-download', 'runtime-load', 'vm-boot', 'node-entry', 'npm-install', 'installed-verification']) assert.ok(Number.isFinite(stages.get(name)), `Missing measured stage: ${name}`);
        if (profilingOptions.profile) {
            for (const name of ['node-startup', 'npm-cli-startup', 'filesystem-shared-read', 'filesystem-local-read']) assert.ok(Number.isFinite(stages.get(name)), `Missing profiling stage: ${name}`);
        }
        let external = requests.filter(url => new URL(url).origin !== baseUrl);
        const expectedRequests = transitive
            ? Object.values(transitiveLock.packages).map(item => item.resolved).filter(Boolean).sort()
            : [installFixture.url];
        assert.deepEqual(external.sort(), expectedRequests, 'Only integrity-pinned npm tarballs may be downloaded externally');
        if (persistence) {
            const externalRequestCount = external.length;
            await page.reload();
            await page.waitForFunction(() => ['ready', 'failed'].includes(document.querySelector('#status').dataset.state));
            assert.equal(await page.locator('#status').getAttribute('data-state'), 'ready', await page.locator('#status').textContent());
            await page.locator('#run').click();
            await page.waitForFunction(() => ['installed', 'failed'].includes(document.querySelector('#status').dataset.state), undefined, { timeout: 630000 });
            assert.equal(await page.locator('#status').getAttribute('data-state'), 'installed', await page.locator('#logs').textContent());
            result = await page.evaluate(() => window.spikeResult);
            assert.equal(result.restored, true);
            assert.equal(result.persistenceEnabled, true);
            assert.deepEqual(result.packages, { 'is-odd': '3.0.1', 'is-number': '6.0.0' });
            assert.equal(result.executed, true);
            assert.equal(result.scriptsDisabled, true);
            assert.equal(result.cleanProject, false);
            assert.equal(result.emptyCache, false);
            const restoredInstall = result.stages.find(stage => stage.name === 'npm-install');
            const firstInstall = firstResult.stages.find(stage => stage.name === 'npm-install');
            assert.ok(restoredInstall.hostMilliseconds < firstInstall.hostMilliseconds, 'Restoring must skip the npm install workload');
            external = requests.filter(url => new URL(url).origin !== baseUrl);
            assert.equal(external.length, externalRequestCount, 'Reload restore must not download package tarballs');
        }
        const cache = path.join(directory, '.cache');
        await mkdir(cache, { recursive: true });
        const resultFilename = persistence ? 'install-persistence-results.json' : transitive ? 'install-transitive-results.json' : profilingOptions.trace ? `trace-${profilingOptions.engine}.json` : profilingOptions.profile ? `profile-${profilingOptions.engine}.json` : profilingOptions.compileCache === 'prepared' ? 'install-cache-prepared-results.json' : profilingOptions.engine === 'baseline' ? 'install-results.json' : `install-${profilingOptions.engine}-results.json`;
        const report = persistence ? { first: firstResult, restored: result } : result;
        await writeFile(path.join(cache, resultFilename), JSON.stringify({ ...report, requests: external, runtimeTransfers, staticTransferBytes: runtimeTransfers.reduce((total, file) => total + file.bytes, 0), browserVersion: browser.version() }, null, 2));
        console.log(persistence
            ? `PASS: OPFS reload restored and executed node_modules without downloads or npm install; restore wall-clock ${(result.totalMilliseconds / 1000).toFixed(1)}s`
            : `PASS: browser download + clean-cache native npm ${transitive ? 'transitive ' : ''}install + execution; total wall-clock ${(result.totalMilliseconds / 1000).toFixed(1)}s`);
    } else {
    assert.equal(await page.locator('#status').getAttribute('data-state'), 'ready', await page.locator('#status').textContent());
    if (workspaceMode) await page.locator('#workspace-archive').setInputFiles({ name: 'laravel-workspace.zip', mimeType: 'application/zip', buffer: Buffer.from(workspaceZip) });
    await page.locator('#run').click();
    await page.waitForFunction(() => ['built', 'failed'].includes(document.querySelector('#status').dataset.state), undefined, { timeout: workspaceMode ? 1830000 : 630000 });
    assert.equal(await page.locator('#status').getAttribute('data-state'), 'built', await page.locator('#logs').textContent());
    await page.waitForFunction(() => Boolean(window.spikeResult));
    let styles;
    if (!workspaceMode) {
        const preview = page.frameLocator('#preview');
        await preview.locator('[data-build-status]').waitFor();
        await preview.getByText('Assets built inside browser Linux', { exact: true }).waitFor();
        styles = await preview.locator('body').evaluate(body => ({ padding: getComputedStyle(body).padding, background: getComputedStyle(body).backgroundColor, color: getComputedStyle(body).color }));
        assert.equal(styles.padding, '32px');
        assert.notEqual(styles.background, 'rgba(0, 0, 0, 0)');
    }
    const result = await page.evaluate(() => window.spikeResult);
    const external = requests.filter(url => new URL(url).origin !== `http://127.0.0.1:${server.address().port}`);
    assert.deepEqual(external, [], 'Offline build must not depend on external HTTP services');
    assert.ok(result.files.some(file => file.path === 'manifest.json'));
    const cache = path.join(directory, '.cache');
    await mkdir(cache, { recursive: true });
    const { zipSync } = require('fflate');
    const archive = Object.fromEntries(result.files.map(file => [`public/build/${file.path}`, Uint8Array.from(file.bytes)]));
    const zip = zipSync(archive);
    await writeFile(path.join(cache, 'build-artifact.zip'), zip);
    if (workspaceMode) {
        const previewUrl = await laravelWorkspacePage.evaluate(async bytes => {
            const { getPlaygroundApi } = await import('/src/php/client.ts');
            const api = await getPlaygroundApi();
            await api.importZip(Uint8Array.from(bytes).buffer, { mode: 'merge', persistVendor: true });
            return api.getPreviewUrl();
        }, Array.from(zip));
        const laravelPreview = await context.newPage();
        laravelPreview.setDefaultTimeout(120000);
        await laravelPreview.goto(previewUrl);
        await laravelPreview.getByText('Assets built inside browser Linux', { exact: true }).waitFor();
        assert.equal(await laravelPreview.locator('body').evaluate(body => getComputedStyle(body).padding), '32px');
        result.laravelPreviewVerified = true;
        console.log('Browser-built assets returned to the originating PHP-WASM Laravel workspace');
    } else if (process.env.LARAVEL_URL) {
        await page.close();
        await verifyLaravel(context, zip);
        result.laravelPreviewVerified = true;
    }
    await writeFile(path.join(cache, workspaceMode ? 'workspace-results.json' : 'results.json'), JSON.stringify({ ...result, files: result.files.map(({ path, bytes }) => ({ path, bytes: bytes.length })), ...(styles ? { styles } : {}), offline: true, browserVersion: browser.version() }, null, 2));
    console.log(`PASS: ${workspaceMode ? 'PHP-WASM Laravel workspace → browser Linux build → Laravel preview' : 'browser Linux build'} (guest timer ${(result.buildMilliseconds / 1000).toFixed(1)}s); total wall-clock ${(result.totalMilliseconds / 1000).toFixed(1)}s`);
    }
    }
} finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
}
