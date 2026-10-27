import { spawn } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

function emit(type, data) {
    process.stdout.write(`\nLP_SPIKE:${JSON.stringify({ type, ...data })}\n`);
}

async function collectFiles(directory, prefix = '') {
    const files = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const relativePath = path.posix.join(prefix, entry.name);
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            files.push(...await collectFiles(fullPath, relativePath));
        } else if (entry.isFile()) {
            const bytes = await readFile(fullPath);
            files.push({ path: relativePath, base64: bytes.toString('base64') });
        }
    }
    return files;
}

try {
    process.chdir('/workspace');
    emit('runtime', { version: process.version, platform: process.platform, arch: process.arch });
    let alreadyBuilt = false;
    try {
        await stat('public/build');
        alreadyBuilt = true;
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    if (alreadyBuilt) throw new Error('Fixture already contains public/build; refusing a false-positive build');
    const started = performance.now();
    emit('phase', { phase: 'building' });
    const exitCode = await new Promise((resolve, reject) => {
        const child = spawn('npm', ['run', 'build'], { stdio: 'inherit' });
        child.once('error', reject);
        child.once('exit', (code, signal) => {
            if (signal) reject(new Error(`Build terminated by ${signal}`));
            else resolve(code);
        });
    });
    if (exitCode !== 0) throw new Error(`npm run build exited with ${exitCode}`);
    const manifest = JSON.parse(await readFile('public/build/manifest.json', 'utf8'));
    for (const entry of ['resources/css/app.css', 'resources/js/app.js']) {
        if (!manifest[entry]?.file) throw new Error(`Build manifest is missing ${entry}`);
    }
    const files = await collectFiles('/workspace/public/build');
    emit('artifacts', { manifest, files, buildMilliseconds: Math.round(performance.now() - started) });
    emit('done', { ok: true });
} catch (error) {
    emit('done', { ok: false, error: error.message });
    process.exitCode = 1;
}
