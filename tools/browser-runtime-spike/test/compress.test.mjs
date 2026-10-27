import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { compressRuntime } from '../compress.mjs';

test('precompresses checksum-verified assets without modifying the originals', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'runtime-compression-'));
    try {
        const bytes = Buffer.from('runtime fixture\n'.repeat(1000));
        await writeFile(path.join(directory, 'fixture.data'), bytes);
        await writeFile(path.join(directory, 'metadata.json'), JSON.stringify({ files: [{ path: 'fixture.data', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }] }));
        const report = await compressRuntime(directory);
        assert.ok(report.gzipBytes < report.decodedBytes);
        assert.deepEqual(gunzipSync(await readFile(path.join(directory, 'fixture.data.gz'))), bytes);
        assert.deepEqual(await readFile(path.join(directory, 'fixture.data')), bytes);
        await writeFile(path.join(directory, 'fixture.data'), 'corrupted');
        await assert.rejects(compressRuntime(directory), /checksum mismatch/);
        assert.equal((await readdir(directory)).some(filename => filename.endsWith('.tmp')), false);
        assert.deepEqual(gunzipSync(await readFile(path.join(directory, 'fixture.data.gz'))), bytes);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
