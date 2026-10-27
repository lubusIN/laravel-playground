import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createSpikeServer } from '../server.mjs';

describe('spike static server', () => {
let server;
let directory;
let baseUrl;

before(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'browser-runtime-server-'));
    const runtime = path.join(directory, 'runtime');
    await mkdir(runtime);
    await writeFile(path.join(runtime, 'out.js'), 'export default {};');
    await writeFile(path.join(runtime, 'fixture.wasm'), 'wasm fixture');
    await writeFile(path.join(runtime, 'fixture.wasm.gz'), gzipSync('wasm fixture'));
    await symlink(path.join(directory, 'secret.txt'), path.join(runtime, 'escape.wasm.gz'));
    await writeFile(path.join(runtime, 'escape.wasm'), 'uncompressed');
    await writeFile(path.join(directory, 'secret.txt'), 'not public');
    await symlink(path.join(directory, 'secret.txt'), path.join(runtime, 'escape.txt'));
    server = createSpikeServer({ runtimeDirectory: runtime });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
});

test('serves static assets with isolation headers and correct MIME', async () => {
    const response = await fetch(baseUrl + '/runtime/out.js');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp');
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.equal(response.headers.get('content-type'), 'text/javascript');
    assert.equal(await response.text(), 'export default {};');
    const watchdog = await fetch(baseUrl + '/workspace-watchdog.mjs');
    assert.equal(watchdog.status, 200);
    assert.equal(watchdog.headers.get('content-type'), 'text/javascript');
});

test('does not expose project sources, execution APIs or symlinks outside the runtime', async () => {
    assert.equal((await fetch(baseUrl + '/package.json')).status, 404);
    assert.equal((await fetch(baseUrl + '/runtime/escape.txt')).status, 403);
    assert.equal((await fetch(baseUrl + '/runtime/out.js', { method: 'POST' })).status, 405);
    assert.equal((await fetch(baseUrl + '/runtime/%00')).status, 400);
});

test('supports HEAD and reports missing runtime assets', async () => {
    const response = await fetch(baseUrl + '/runtime/out.js', { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '');
    assert.equal((await fetch(baseUrl + '/runtime/missing.wasm')).status, 404);
});

test('negotiates precompressed runtime assets while preserving MIME and decoded bytes', async () => {
    const response = await fetch(baseUrl + '/runtime/fixture.wasm', { headers: { 'accept-encoding': 'gzip' } });
    assert.equal(response.headers.get('content-encoding'), 'gzip');
    assert.equal(response.headers.get('content-type'), 'application/wasm');
    assert.equal(response.headers.get('vary'), 'Accept-Encoding');
    assert.equal(await response.text(), 'wasm fixture');
    const plain = await fetch(baseUrl + '/runtime/fixture.wasm', { headers: { 'accept-encoding': 'gzip;q=0, identity' } });
    assert.equal(plain.headers.get('content-encoding'), null);
    assert.equal(await plain.text(), 'wasm fixture');
    const head = await fetch(baseUrl + '/runtime/fixture.wasm', { method: 'HEAD', headers: { 'accept-encoding': 'gzip' } });
    assert.equal(head.headers.get('content-encoding'), 'gzip');
    assert.equal(await head.text(), '');
    assert.equal((await fetch(baseUrl + '/runtime/escape.wasm', { headers: { 'accept-encoding': 'gzip' } })).status, 403);
});
});
