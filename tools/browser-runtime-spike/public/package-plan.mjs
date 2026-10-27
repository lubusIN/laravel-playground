const MAX_PACKAGES = 256;
const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
const registryOrigin = 'https://registry.npmjs.org';

function assertRecord(value, message) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(message);
    return value;
}

export function planLockedPackages(lockfile) {
    const parsed = assertRecord(lockfile, 'Invalid package lock');
    if (![2, 3].includes(parsed.lockfileVersion)) throw new Error('Only package-lock v2 and v3 are supported');
    const packages = assertRecord(parsed.packages, 'Package lock has no packages map');
    const downloads = new Map();
    for (const [path, item] of Object.entries(packages)) {
        if (!path || item?.link) continue;
        assertRecord(item, `Invalid locked package: ${path}`);
        if (path.length > 300 || typeof item.resolved !== 'string' || typeof item.integrity !== 'string') throw new Error(`Locked package is missing resolved/integrity: ${path.slice(0, 300)}`);
        const url = new URL(item.resolved);
        if (url.href.length > 2048 || url.origin !== registryOrigin || url.protocol !== 'https:' || url.username || url.password || url.hash || !url.pathname.endsWith('.tgz')) throw new Error(`Unsupported package source: ${path}`);
        if (!/^sha512-[A-Za-z0-9+/]{86}==$/.test(item.integrity)) throw new Error(`Only SHA-512 package integrity is supported: ${path}`);
        const existing = downloads.get(url.href);
        if (existing && existing.integrity !== item.integrity) throw new Error(`Conflicting integrity for ${url.href}`);
        if (!existing) downloads.set(url.href, { path, url: url.href, integrity: item.integrity });
        if (downloads.size > MAX_PACKAGES) throw new Error(`Package lock exceeds ${MAX_PACKAGES} downloads`);
    }
    return Array.from(downloads.values());
}

async function readBounded(response, total) {
    if (!response.ok || !response.body) throw new Error(`Package download failed with HTTP ${response.status}`);
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_PACKAGE_BYTES) throw new Error('Package tarball exceeds the per-package limit');
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            total.inFlight += value.byteLength;
            if (bytes > MAX_PACKAGE_BYTES || total.bytes + total.inFlight > MAX_TOTAL_BYTES) throw new Error('Package download limit exceeded');
            chunks.push(value);
        }
    } catch (error) {
        total.inFlight -= bytes;
        await reader.cancel().catch(() => {});
        throw error;
    }
    const output = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) {
        output.set(chunk, offset);
        offset += chunk.byteLength;
    }
    total.inFlight -= bytes;
    total.bytes += bytes;
    return output;
}

export async function downloadLockedPackages(lockfile, { fetcher = fetch, cryptography = crypto, concurrency = 3, timeoutMilliseconds = 30000 } = {}) {
    if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 6) throw new Error('Package download concurrency must be between 1 and 6');
    if (!Number.isSafeInteger(timeoutMilliseconds) || timeoutMilliseconds < 1 || timeoutMilliseconds > 120000) throw new Error('Invalid package download timeout');
    const plan = planLockedPackages(lockfile);
    const total = { bytes: 0, inFlight: 0 };
    const files = new Array(plan.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, plan.length) }, async () => {
        while (next < plan.length) {
            const index = next++;
            const item = plan[index];
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), timeoutMilliseconds);
            try {
                const response = await fetcher(item.url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal });
                const bytes = await readBounded(response, total);
                const digest = await cryptography.subtle.digest('SHA-512', bytes);
                const integrity = `sha512-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
                if (integrity !== item.integrity) throw new Error(`Integrity check failed: ${item.path}`);
                files[index] = { ...item, bytes };
            } finally {
                clearTimeout(timeout);
                controller.abort();
            }
        }
    }));
    return { files, totalBytes: total.bytes };
}
