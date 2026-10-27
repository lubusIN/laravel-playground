import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import { downloadInstallFixture, installFixture } from '../public/package-download.mjs';

test('downloads only the pinned tarball without credentials or redirects and verifies SHA-512', async () => {
    const bytes = Uint8Array.of(1, 2, 3);
    const digest = Uint8Array.from(Buffer.from(installFixture.integrity.slice('sha512-'.length), 'base64'));
    let options;
    const result = await downloadInstallFixture({
        fetcher: async (url, requestOptions) => { assert.equal(url, installFixture.url); options = requestOptions; return new Response(bytes); },
        cryptography: { subtle: { digest: async (algorithm, input) => { assert.equal(algorithm, 'SHA-512'); assert.deepEqual(input, bytes); return digest; } } },
    });
    assert.deepEqual(result.bytes, bytes);
    assert.equal(result.integrity, installFixture.integrity);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.mode, 'cors');
    assert.equal(options.cache, 'no-store');
});

test('rejects modified tarballs using real cryptography', async () => {
    await assert.rejects(downloadInstallFixture({ fetcher: async () => new Response('modified package'), cryptography: webcrypto }), /integrity check failed/);
});

test('rejects HTTP failures, missing and empty responses', async () => {
    for (const response of [new Response('', { status: 403 }), new Response(null), new Response('')]) {
        await assert.rejects(downloadInstallFixture({ fetcher: async () => response, cryptography: webcrypto }), /download failed|no body|empty/);
    }
});

test('limits both declared and actual streamed size and cancels excessive downloads', async () => {
    await assert.rejects(downloadInstallFixture({ fetcher: async () => new Response('x', { headers: { 'content-length': '300000' } }), cryptography: webcrypto }), /download limit/);
    let cancelled = false;
    const body = new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array(5)); },
        cancel() { cancelled = true; },
    });
    await assert.rejects(downloadInstallFixture({ fetcher: async () => new Response(body), maxBytes: 4, cryptography: webcrypto }), /download limit/);
    assert.equal(cancelled, true);
});

test('aborts a stalled request and surfaces CORS/network failures', async () => {
    await assert.rejects(downloadInstallFixture({ timeoutMilliseconds: 5, fetcher: async (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted')))) }), /Aborted/);
    await assert.rejects(downloadInstallFixture({ fetcher: async () => { throw new TypeError('Failed to fetch'); } }), /Failed to fetch/);
});
