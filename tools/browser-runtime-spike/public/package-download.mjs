export const installFixture = Object.freeze({
    name: 'is-number',
    version: '7.0.0',
    filename: 'is-number-7.0.0.tgz',
    url: 'https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz',
    integrity: 'sha512-41Cifkg6e8TylSpdtTpeLVMqvSBEVzTttHvERD741+pnZ8ANv0004MRL43QKPDlK9cGvNp6NZWZUBlbGXYxxng==',
});

export async function downloadInstallFixture({ fetcher = fetch, cryptography = crypto, maxBytes = 256 * 1024, timeoutMilliseconds = 30000 } = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMilliseconds);
    let reader;
    try {
        const response = await fetcher(installFixture.url, { mode: 'cors', credentials: 'omit', redirect: 'error', cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error(`npm tarball download failed (HTTP ${response.status})`);
        if (Number(response.headers.get('content-length')) > maxBytes) throw new Error('npm tarball exceeds the download limit');
        if (!response.body) throw new Error('npm tarball response has no body');
        reader = response.body.getReader();
        const chunks = [];
        let size = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) throw new Error('npm tarball exceeds the download limit');
            chunks.push(value);
        }
        if (!size) throw new Error('npm tarball is empty');
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        const hash = new Uint8Array(await cryptography.subtle.digest('SHA-512', bytes));
        const integrity = `sha512-${btoa(String.fromCharCode(...hash))}`;
        if (integrity !== installFixture.integrity) throw new Error('npm tarball integrity check failed');
        return { bytes, integrity, ...installFixture };
    } finally {
        clearTimeout(timeout);
        controller.abort();
        await reader?.cancel().catch(() => {});
    }
}
