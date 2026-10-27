import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';

export async function compressRuntime(directory) {
    const metadata = JSON.parse(await readFile(path.join(directory, 'metadata.json'), 'utf8'));
    const files = [];
    for (const file of metadata.files) {
        if (!/^[\w-]+\.(wasm|data)$/.test(file.path)) continue;
        const source = path.join(directory, file.path);
        const temporary = `${source}.${randomUUID()}.tmp`;
        const hash = createHash('sha256');
        try {
            const input = createReadStream(source);
            input.on('data', bytes => hash.update(bytes));
            await pipeline(input, createGzip({ level: 6 }), createWriteStream(temporary, { flags: 'wx' }));
            if (hash.digest('hex') !== file.sha256) throw new Error(`Runtime checksum mismatch: ${file.path}`);
            const compressedBytes = (await stat(temporary)).size;
            await rename(temporary, source + '.gz');
            files.push({ path: file.path, decodedBytes: file.bytes, gzipBytes: compressedBytes });
        } finally {
            await rm(temporary, { force: true });
        }
    }
    if (!files.length) throw new Error('No WASM/data assets found in runtime metadata');
    const report = { files, decodedBytes: files.reduce((total, file) => total + file.decodedBytes, 0), gzipBytes: files.reduce((total, file) => total + file.gzipBytes, 0) };
    await writeFile(path.join(directory, 'compression.json'), JSON.stringify(report, null, 2));
    return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const directory = path.join(path.dirname(fileURLToPath(import.meta.url)), '.cache/runtime');
        const report = await compressRuntime(directory);
        console.log(`Static transfer size: ${(report.decodedBytes / 1024 / 1024).toFixed(1)} MiB → ${(report.gzipBytes / 1024 / 1024).toFixed(1)} MiB (gzip). Decoded memory and CPU requirements are unchanged.`);
    } catch (error) {
        console.error(`Runtime compression failed: ${error.message}`);
        process.exitCode = 1;
    }
}
