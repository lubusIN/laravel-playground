const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;
const MAX_FILES = 5000;
const MAX_PATH_BYTES = 300;

function findEndOfCentralDirectory(view) {
    const minimum = Math.max(0, view.byteLength - 65557);
    for (let offset = view.byteLength - 22; offset >= minimum; offset--) {
        if (view.getUint32(offset, true) === 0x06054b50) return offset;
    }
    throw new Error('Workspace ZIP is missing its central directory');
}

function safePath(name) {
    if (!name || name.length > MAX_PATH_BYTES || name.startsWith('/') || name.includes('\\') || name.includes('\0')) return false;
    const parts = name.split('/');
    if (name.endsWith('/')) parts.pop();
    return parts.length > 0 && parts.every(part => part && part !== '.' && part !== '..');
}

export function validateWorkspaceArchive(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes.byteLength < 22 || bytes.byteLength > MAX_ARCHIVE_BYTES) throw new Error('Workspace ZIP must be between 22 bytes and 64 MiB');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = findEndOfCentralDirectory(view);
    if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0) throw new Error('Multi-disk workspace ZIPs are not supported');
    const filesOnDisk = view.getUint16(end + 8, true);
    const files = view.getUint16(end + 10, true);
    const centralBytes = view.getUint32(end + 12, true);
    const centralOffset = view.getUint32(end + 16, true);
    if (files !== filesOnDisk || files < 1 || files > MAX_FILES || centralOffset + centralBytes > end) throw new Error('Invalid workspace ZIP directory');

    const decoder = new TextDecoder('utf-8', { fatal: true });
    const names = new Set();
    const localOffsets = new Set();
    let offset = centralOffset;
    let uncompressedBytes = 0;
    let regularFiles = 0;
    for (let index = 0; index < files; index++) {
        if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) throw new Error('Invalid workspace ZIP entry');
        const flags = view.getUint16(offset + 8, true);
        const method = view.getUint16(offset + 10, true);
        const compressed = view.getUint32(offset + 20, true);
        const uncompressed = view.getUint32(offset + 24, true);
        const nameBytes = view.getUint16(offset + 28, true);
        const extraBytes = view.getUint16(offset + 30, true);
        const commentBytes = view.getUint16(offset + 32, true);
        const externalAttributes = view.getUint32(offset + 38, true);
        const localOffset = view.getUint32(offset + 42, true);
        const next = offset + 46 + nameBytes + extraBytes + commentBytes;
        if ((flags & 1) !== 0 || ![0, 8].includes(method) || nameBytes < 1 || nameBytes > MAX_PATH_BYTES || next > end || compressed > MAX_ARCHIVE_BYTES) throw new Error('Unsupported workspace ZIP entry');
        const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameBytes));
        if (!safePath(name) || names.has(name) || name === 'node_modules' || name.startsWith('node_modules/')) throw new Error(`Unsafe workspace ZIP path: ${name || '(empty)'}`);
        if (((externalAttributes >>> 16) & 0xf000) === 0xa000) throw new Error(`Workspace ZIP contains a symbolic link: ${name}`);
        if (localOffsets.has(localOffset) || localOffset + 30 > centralOffset || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error(`Invalid local ZIP entry: ${name}`);
        const localNameBytes = view.getUint16(localOffset + 26, true);
        const localExtraBytes = view.getUint16(localOffset + 28, true);
        const dataOffset = localOffset + 30 + localNameBytes + localExtraBytes;
        if (view.getUint16(localOffset + 6, true) !== flags || view.getUint16(localOffset + 8, true) !== method || localNameBytes !== nameBytes || dataOffset + compressed > centralOffset || decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameBytes)) !== name) throw new Error(`Central/local ZIP entry mismatch: ${name}`);
        names.add(name);
        localOffsets.add(localOffset);
        if (!name.endsWith('/')) {
            regularFiles++;
            uncompressedBytes += uncompressed;
            if (uncompressedBytes > MAX_UNCOMPRESSED_BYTES) throw new Error('Workspace ZIP expands beyond 128 MiB');
        }
        offset = next;
    }
    if (offset !== centralOffset + centralBytes || regularFiles < 1 || !names.has('package.json')) throw new Error('Workspace ZIP must contain a root package.json');
    return { bytes: bytes.byteLength, files: regularFiles, uncompressedBytes };
}
