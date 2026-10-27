import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import { downloadLockedPackages, planLockedPackages } from '../public/package-plan.mjs';

async function integrity(contents) {
    const digest = await webcrypto.subtle.digest('SHA-512', new TextEncoder().encode(contents));
    return `sha512-${Buffer.from(digest).toString('base64')}`;
}

test('creates a deduplicated, registry-only plan from package-lock v2/v3', async () => {
    const digest = await integrity('archive');
    const url = 'https://registry.npmjs.org/example/-/example-1.0.0.tgz';
    const lock = { lockfileVersion: 3, packages: { '': {}, 'node_modules/example': { resolved: url, integrity: digest }, 'node_modules/duplicate': { resolved: url, integrity: digest } } };
    assert.deepEqual(planLockedPackages(lock), [{ path: 'node_modules/example', url, integrity: digest }]);
    assert.throws(() => planLockedPackages({ lockfileVersion: 1, packages: {} }), /v2 and v3/);
    assert.throws(() => planLockedPackages({ lockfileVersion: 3, packages: { 'node_modules/x': { resolved: 'https://example.com/x.tgz', integrity: digest } } }), /Unsupported package source/);
    assert.throws(() => planLockedPackages({ lockfileVersion: 3, packages: { 'node_modules/x': { resolved: url, integrity: 'sha1-nope' } } }), /SHA-512/);
});

test('downloads with bounded concurrency, no credentials and verifies every integrity', async () => {
    const archives = new Map([
        ['https://registry.npmjs.org/a/-/a-1.0.0.tgz', 'archive-a'],
        ['https://registry.npmjs.org/b/-/b-1.0.0.tgz', 'archive-b'],
    ]);
    const packages = {};
    for (const [url, contents] of archives) packages[`node_modules/${contents.at(-1)}`] = { resolved: url, integrity: await integrity(contents) };
    const requests = [];
    const result = await downloadLockedPackages({ lockfileVersion: 3, packages }, {
        cryptography: webcrypto,
        concurrency: 2,
        fetcher: async (url, options) => {
            requests.push({ url, options });
            return new Response(archives.get(url), { headers: { 'content-length': String(archives.get(url).length) } });
        },
    });
    assert.equal(result.files.length, 2);
    assert.equal(result.totalBytes, 18);
    assert.ok(result.files.every(item => new TextDecoder().decode(item.bytes).startsWith('archive-')));
    assert.ok(requests.every(request => request.options.credentials === 'omit' && request.options.redirect === 'error'));
    await assert.rejects(() => downloadLockedPackages({ lockfileVersion: 3, packages }, { cryptography: webcrypto, fetcher: async () => new Response('modified') }), /Integrity check failed/);
});
