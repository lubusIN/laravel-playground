import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { validateWorkspaceArchive } from '../public/workspace-archive.mjs';

const require = createRequire(new URL('../../../apps/playground/package.json', import.meta.url));
const { zipSync } = require('fflate');
const encoder = new TextEncoder();

function archive(files) {
    return zipSync(Object.fromEntries(Object.entries(files).map(([name, contents]) => [name, encoder.encode(contents)])));
}

test('accepts a bounded workspace archive containing a root package.json', () => {
    const bytes = archive({
        'package.json': '{"scripts":{"build":"vite build"}}',
        'resources/js/app.js': 'console.log("workspace")',
    });
    const result = validateWorkspaceArchive(bytes);
    assert.equal(result.files, 2);
    assert.ok(result.uncompressedBytes > 0);
});

test('rejects traversal, node_modules and missing package.json', () => {
    assert.throws(() => validateWorkspaceArchive(archive({ '../escape': 'bad', 'package.json': '{}' })), /Unsafe/);
    assert.throws(() => validateWorkspaceArchive(archive({ 'node_modules/pkg/index.js': 'bad', 'package.json': '{}' })), /Unsafe/);
    assert.throws(() => validateWorkspaceArchive(archive({ 'resources/js/app.js': 'missing' })), /package\.json/);
});

test('rejects malformed and central-directory-only archives', () => {
    assert.throws(() => validateWorkspaceArchive(new Uint8Array(22)), /central directory/);
    const bytes = archive({ 'package.json': '{}' });
    const central = bytes.findIndex((_, index) => index + 4 <= bytes.length && new DataView(bytes.buffer, bytes.byteOffset + index, 4).getUint32(0, true) === 0x02014b50);
    const localOffset = new DataView(bytes.buffer, bytes.byteOffset + central + 42, 4).getUint32(0, true);
    bytes[localOffset + 30] ^= 1;
    assert.throws(() => validateWorkspaceArchive(bytes), /mismatch/);
});
