import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import { clearRuntimeState, loadRuntimeState, saveRuntimeState, validateRuntimeState } from '../public/runtime-state.mjs';

function createStorage() {
    const files = new Map();
    const missing = () => Object.assign(new Error('Missing file'), { name: 'NotFoundError' });
    return {
        files,
        async getDirectory() {
            return {
                async getFileHandle(name, options = {}) {
                    if (!files.has(name) && !options.create) throw missing();
                    return {
                        async createWritable() {
                            let contents;
                            return {
                                async write(value) { contents = typeof value === 'string' ? new TextEncoder().encode(value) : Uint8Array.from(value); },
                                async close() { files.set(name, contents); },
                            };
                        },
                        async getFile() {
                            if (!files.has(name)) throw missing();
                            const bytes = files.get(name);
                            return {
                                async text() { return new TextDecoder().decode(bytes); },
                                async arrayBuffer() { return bytes.slice().buffer; },
                            };
                        },
                    };
                },
                async removeEntry(name) {
                    if (!files.delete(name)) throw missing();
                },
            };
        },
    };
}

test('accepts bounded binary runtime state and rejects empty and non-binary values', () => {
    assert.equal(validateRuntimeState(new Uint8Array([1, 2])).byteLength, 2);
    assert.throws(() => validateRuntimeState(new Uint8Array()), /size/);
    assert.throws(() => validateRuntimeState('archive'), /size/);
});

test('roundtrips checksummed state and clears both OPFS records', async () => {
    const storage = createStorage();
    const bytes = new Uint8Array([31, 139, 8, 0, 42]);
    const metadata = await saveRuntimeState('transitive', bytes, { storage, cryptography: webcrypto });
    assert.equal(metadata.bytes, bytes.byteLength);
    assert.match(metadata.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual((await loadRuntimeState('transitive', { storage, cryptography: webcrypto })).bytes, bytes);
    await clearRuntimeState('transitive', { storage });
    assert.equal(await loadRuntimeState('transitive', { storage, cryptography: webcrypto }), null);
});

test('rejects corrupt persisted state', async () => {
    const storage = createStorage();
    await saveRuntimeState('single', new Uint8Array([1, 2, 3]), { storage, cryptography: webcrypto });
    storage.files.set('npm-single.tgz', new Uint8Array([3, 2, 1]));
    assert.equal(await loadRuntimeState('single', { storage, cryptography: webcrypto }), null);
    storage.files.set('npm-single.json', new TextEncoder().encode('{broken'));
    assert.equal(await loadRuntimeState('single', { storage, cryptography: webcrypto }), null);
});
