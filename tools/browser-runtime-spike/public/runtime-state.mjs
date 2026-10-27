const MAX_STATE_BYTES = 256 * 1024 * 1024;
const fixtures = new Set(['single', 'transitive']);

function filename(fixture, suffix) {
    if (!fixtures.has(fixture)) throw new Error('Unknown runtime-state fixture');
    return `npm-${fixture}.${suffix}`;
}

async function digest(bytes, cryptography = crypto) {
    const hash = await cryptography.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function validateRuntimeState(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > MAX_STATE_BYTES) throw new Error('Invalid persisted runtime-state size');
    return bytes;
}

export async function saveRuntimeState(fixture, bytes, { storage = navigator.storage, cryptography = crypto } = {}) {
    validateRuntimeState(bytes);
    if (typeof storage?.getDirectory !== 'function') throw new Error('This browser does not support OPFS runtime persistence');
    const root = await storage.getDirectory();
    const archive = await root.getFileHandle(filename(fixture, 'tgz'), { create: true });
    const writer = await archive.createWritable();
    await writer.write(bytes);
    await writer.close();
    const metadata = JSON.stringify({ version: 1, fixture, bytes: bytes.byteLength, sha256: await digest(bytes, cryptography) });
    const metadataHandle = await root.getFileHandle(filename(fixture, 'json'), { create: true });
    const metadataWriter = await metadataHandle.createWritable();
    await metadataWriter.write(metadata);
    await metadataWriter.close();
    return JSON.parse(metadata);
}

export async function loadRuntimeState(fixture, { storage = navigator.storage, cryptography = crypto } = {}) {
    if (!fixtures.has(fixture) || typeof storage?.getDirectory !== 'function') return null;
    try {
        const root = await storage.getDirectory();
        const metadata = JSON.parse(await (await root.getFileHandle(filename(fixture, 'json'))).getFile().then(file => file.text()));
        if (metadata.version !== 1 || metadata.fixture !== fixture || !Number.isSafeInteger(metadata.bytes) || metadata.bytes < 1 || metadata.bytes > MAX_STATE_BYTES || !/^[a-f0-9]{64}$/.test(metadata.sha256)) return null;
        const bytes = new Uint8Array(await (await root.getFileHandle(filename(fixture, 'tgz'))).getFile().then(file => file.arrayBuffer()));
        if (bytes.byteLength !== metadata.bytes || await digest(bytes, cryptography) !== metadata.sha256) return null;
        return { bytes, metadata };
    } catch (error) {
        if (error?.name === 'NotFoundError' || error instanceof SyntaxError) return null;
        throw error;
    }
}

export async function clearRuntimeState(fixture, { storage = navigator.storage } = {}) {
    if (!fixtures.has(fixture) || typeof storage?.getDirectory !== 'function') return;
    const root = await storage.getDirectory();
    for (const suffix of ['tgz', 'json']) await root.removeEntry(filename(fixture, suffix)).catch(error => { if (error?.name !== 'NotFoundError') throw error; });
}
