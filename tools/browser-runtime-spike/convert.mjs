import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const commit = '6ed3d98882a2b22eafc1334f574c364a5b2b8c47';
const image = 'laravel-playground/browser-build-spike:0.1.0';

function execute(command, args, capture = false) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'] });
        let output = '';
        if (capture) child.stdout.on('data', bytes => { output += bytes.toString(); });
        child.once('error', reject);
        child.once('exit', (code, signal) => {
            if (code === 0) resolve(output.trim());
            else reject(new Error(`${command} failed (${signal ?? code})`));
        });
    });
}

async function checksum(filename) {
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(filename)) hash.update(bytes);
    return hash.digest('hex');
}

try {
    const converter = process.env.C2W;
    const upstream = process.env.C2W_SOURCE;
    if (!converter || !upstream) throw new Error('Set C2W to the converter executable and C2W_SOURCE to the pinned container2wasm checkout. See README.md.');
    const revision = await execute('git', ['-C', upstream, 'rev-parse', 'HEAD'], true);
    if (revision !== commit) throw new Error(`container2wasm must be pinned to ${commit}`);
    await execute('git', ['-C', upstream, 'diff', '--quiet', 'HEAD']);
    const version = await execute(converter, ['--version'], true);
    if (!version.includes('0.8.4')) throw new Error(`Expected c2w 0.8.4, got ${version}`);
    const imageInfo = JSON.parse(await execute('docker', ['image', 'inspect', image], true))[0];
    if (imageInfo.Architecture !== 'arm64') throw new Error('Build the spike image for linux/arm64 first.');
    const cache = path.join(directory, '.cache');
    await mkdir(cache, { recursive: true });
    const staging = await mkdtemp(path.join(cache, 'runtime-build-'));
    try {
        const anchor = 'FROM scratch AS js-qemu-aarch64-base';
        const originalRecipe = await readFile(path.join(upstream, 'Dockerfile'), 'utf8');
        if (originalRecipe.split(anchor).length !== 2) throw new Error('Unexpected upstream QEMU recipe');
        const recipe = path.join(staging, 'runtime.Dockerfile');
        const buildAnchor = 'FROM qemu-emscripten-dev AS qemu-emscripten-dev-aarch64';
        if (originalRecipe.split(buildAnchor).length !== 2) throw new Error('Unexpected upstream GLib recipe');
        const patchedRecipe = originalRecipe.replace(buildAnchor,
            'FROM glib-emscripten-dev AS spike-glib\nCOPY --from=spike-patches /glib.py /tmp/spike-glib.py\nRUN python3 /tmp/spike-glib.py /glib/glib && meson install -C /glib/_build\n\n' + buildAnchor);
        await writeFile(recipe, patchedRecipe.replace(anchor,
            'COPY --from=spike-glib /glib-emscripten/target/lib/libglib-2.0.a /glib-emscripten/target/lib/libglib-2.0.a\nCOPY --from=spike-patches /qemu.py /tmp/spike-qemu.py\nRUN python3 /tmp/spike-qemu.py /qemu && emmake make qemu-system-aarch64\n\n' + anchor));
        await execute(converter, [
            '--to-js', '--target-arch=aarch64', '--assets', path.resolve(upstream),
            '--dockerfile', recipe,
            '--extra-flag', `--build-context=spike-patches=${path.join(directory, 'patches')}`,
            '--build-arg', 'VM_MEMORY_SIZE_MB=512', '--build-arg', 'VM_CORE_NUMS=1',
            '--build-arg', 'QEMU_MIGRATION=false', image, staging + path.sep,
        ]);
        for (const required of ['out.js', 'load.js', 'arg-module.js', 'qemu-system-aarch64.wasm', 'qemu-system-aarch64.data']) {
            if (!(await stat(path.join(staging, required))).isFile()) throw new Error(`Converter did not produce ${required}`);
        }
        const files = [];
        for (const filename of await readdir(staging)) {
            const fullPath = path.join(staging, filename);
            const info = await stat(fullPath);
            if (info.isFile()) files.push({ path: filename, bytes: info.size, sha256: await checksum(fullPath) });
        }
        await writeFile(path.join(staging, 'metadata.json'), JSON.stringify({
            experimental: true, converterVersion: version, upstreamCommit: commit,
            compatibility: 'Typed GLib list adapters and ARM comparator API correction (experimental)',
            patchSha256: await checksum(path.join(directory, 'patches/glib.py')),
            qemuPatchSha256: await checksum(path.join(directory, 'patches/qemu.py')),
            imageId: imageInfo.Id, guestArchitecture: 'arm64', guestMemoryMiB: 512,
            upstreamWasmMemoryMiB: 2300, networking: 'disabled', builtAt: new Date().toISOString(), files,
        }, null, 2));
        const destination = path.join(cache, 'runtime');
        await rm(destination, { recursive: true, force: true });
        await rename(staging, destination);
        console.log(`Browser runtime ready at ${destination}`);
    } finally {
        await rm(staging, { recursive: true, force: true });
    }
} catch (error) {
    console.error(`Runtime conversion failed: ${error.message}`);
    process.exitCode = 1;
}
