import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRecordDecoder, validateArtifacts, withoutGuestNetworking } from '../public/protocol.mjs';

function fixture() {
    const manifest = {
        'resources/css/app.css': { file: 'assets/app.css' },
        'resources/js/app.js': { file: 'assets/app.js' },
    };
    return {
        manifest,
        files: [
            { path: 'manifest.json', base64: Buffer.from(JSON.stringify(manifest)).toString('base64') },
            { path: 'assets/app.css', base64: Buffer.from('.p-8{padding:2rem}').toString('base64') },
            { path: 'assets/app.js', base64: Buffer.from('console.log("built")').toString('base64') },
        ],
    };
}

test('removes networking devices without removing disks or filesystem mounts', () => {
    assert.deepEqual(withoutGuestNetworking(['-m', '512M', '-netdev', 'socket,id=vmnic,connect=127.0.0.1:8888', '-device', 'virtio-net-pci,netdev=vmnic', '-device', 'virtio-blk', '-virtfs', 'local,path=/pack']), ['-m', '512M', '-device', 'virtio-blk', '-virtfs', 'local,path=/pack', '-nic', 'none']);
});

test('decodes split terminal records with CRLF without treating logs as records', () => {
    const records = [];
    const logs = [];
    const consume = createRecordDecoder(record => records.push(record), line => logs.push(line));
    consume('Booting Linux\r\nLP_SPI');
    consume('KE:{"type":"done","ok":true}\r\n');
    assert.deepEqual(records, [{ type: 'done', ok: true }]);
    assert.deepEqual(logs, ['Booting Linux']);
});

test('rejects malformed and oversized records', () => {
    const consume = createRecordDecoder(() => {}, () => {});
    assert.throws(() => consume('LP_SPIKE:bad\n'), SyntaxError);
    assert.throws(() => consume('x'.repeat(2 * 1024 * 1024 + 1)), /size limit/);
});

test('validates both Laravel build entrypoints and binary-safe artifact content', () => {
    const record = fixture();
    const output = validateArtifacts(record);
    assert.equal(output.files.size, 3);
    assert.equal(new TextDecoder().decode(output.files.get('assets/app.js')), 'console.log("built")');
    assert.ok(output.bytes > 0);
});

test('rejects path traversal, duplicates and invalid base64', () => {
    for (const filename of ['../secret', '/secret', 'assets/../secret', 'assets\\secret']) {
        const record = fixture();
        record.files[1].path = filename;
        assert.throws(() => validateArtifacts(record), /Unsafe artifact path/);
    }
    const duplicate = fixture();
    duplicate.files.push(duplicate.files[0]);
    assert.throws(() => validateArtifacts(duplicate), /Invalid artifact file/);
    const invalid = fixture();
    invalid.files[0].base64 = '*';
    assert.throws(() => validateArtifacts(invalid));
});

test('rejects missing files, mismatched manifests and excessive output', () => {
    const missing = fixture();
    missing.files.pop();
    assert.throws(() => validateArtifacts(missing), /Missing build output/);
    const mismatch = fixture();
    mismatch.manifest['resources/js/app.js'].file = 'assets/other.js';
    assert.throws(() => validateArtifacts(mismatch), /manifest mismatch/);
    const excessive = fixture();
    excessive.files[2].base64 = Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64');
    assert.throws(() => validateArtifacts(excessive), /exceeded 8 MiB/);
});
