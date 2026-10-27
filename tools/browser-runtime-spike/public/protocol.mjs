const marker = 'LP_SPIKE:';
const maxLineCharacters = 2 * 1024 * 1024;

export function withoutGuestNetworking(args) {
    const result = [];
    for (let index = 0; index < args.length; index++) {
        if (args[index] === '-netdev' || (args[index] === '-device' && args[index + 1]?.startsWith('virtio-net-'))) index++;
        else result.push(args[index]);
    }
    return result.concat(['-nic', 'none']);
}

export function createRecordDecoder(onRecord, onLog) {
    let pending = '';
    return chunk => {
        pending += chunk;
        let newline;
        while ((newline = pending.indexOf('\n')) !== -1) {
            const line = pending.slice(0, newline).replace(/\r/g, '');
            pending = pending.slice(newline + 1);
            if (line.length > maxLineCharacters) throw new Error('Runtime record exceeded the size limit');
            if (line.startsWith(marker)) onRecord(JSON.parse(line.slice(marker.length)));
            else if (line) onLog(line);
        }
        if (pending.length > maxLineCharacters) throw new Error('Runtime record exceeded the size limit');
    };
}

export function validateArtifacts(record) {
    if (!record.manifest || !Array.isArray(record.files) || record.files.length > 100) throw new Error('Invalid build artifacts');
    const files = new Map();
    let bytes = 0;
    for (const file of record.files) {
        if (typeof file.path !== 'string' || !/^[\w./-]+$/.test(file.path) || file.path.startsWith('/') || file.path.split('/').some(part => !part || part === '..' || part === '.')) throw new Error('Unsafe artifact path');
        if (files.has(file.path) || typeof file.base64 !== 'string' || file.base64.length > 12 * 1024 * 1024) throw new Error('Invalid artifact file');
        const decoded = Uint8Array.from(atob(file.base64), character => character.charCodeAt(0));
        bytes += decoded.byteLength;
        if (bytes > 8 * 1024 * 1024) throw new Error('Build artifacts exceeded 8 MiB');
        files.set(file.path, decoded);
    }
    const manifestBytes = files.get('manifest.json');
    if (!manifestBytes || JSON.stringify(JSON.parse(new TextDecoder().decode(manifestBytes))) !== JSON.stringify(record.manifest)) throw new Error('Build manifest mismatch');
    for (const [entry, extension] of [['resources/css/app.css', '.css'], ['resources/js/app.js', '.js']]) {
        const filename = record.manifest[entry]?.file;
        if (typeof filename !== 'string' || !filename.endsWith(extension) || !files.has(filename)) throw new Error(`Missing build output for ${entry}`);
    }
    return { manifest: record.manifest, files, bytes, buildMilliseconds: record.buildMilliseconds };
}
