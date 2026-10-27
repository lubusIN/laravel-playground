import { spawn } from 'node:child_process';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';

function emit(type, data) {
    process.stdout.write(`\nLP_SPIKE:${JSON.stringify({ type, ...data })}\n`);
}

function execute(command, args, options) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, options);
        child.once('error', reject);
        child.once('exit', (code, signal) => signal ? reject(new Error(`${command} terminated by ${signal}`)) : resolve(code));
    });
}

async function readGuestCpuTicks(processId, seen = new Set()) {
    if (!Number.isSafeInteger(processId) || seen.has(processId) || seen.size >= 64) return 0;
    seen.add(processId);
    const statistics = await readFile(`/proc/${processId}/stat`, 'utf8');
    const fields = statistics.slice(statistics.lastIndexOf(')') + 2).trim().split(/\s+/);
    let total = Number(fields[11]) + Number(fields[12]);
    if (!Number.isSafeInteger(total)) throw new Error('Guest CPU counters are unavailable');
    const children = (await readFile(`/proc/${processId}/task/${processId}/children`, 'utf8')).trim();
    for (const child of children ? children.split(/\s+/) : []) {
        try { total += await readGuestCpuTicks(Number(child), seen); }
        catch {}
    }
    return total;
}

function executeWithHeartbeat(command, args, options) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, options);
        const started = performance.now();
        const heartbeat = setInterval(async () => {
            let cpuTicks = null;
            try { cpuTicks = await readGuestCpuTicks(child.pid); }
            catch {}
            emit('workspace-heartbeat', { elapsedSeconds: Math.round((performance.now() - started) / 1000), cpuTicks });
        }, 60000);
        child.once('error', error => { clearInterval(heartbeat); reject(error); });
        child.once('exit', (code, signal) => {
            clearInterval(heartbeat);
            if (signal) reject(new Error(`${command} terminated by ${signal}`));
            else resolve(code);
        });
    });
}

async function collectFiles(directory, prefix = '') {
    const files = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const relativePath = path.posix.join(prefix, entry.name);
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) files.push(...await collectFiles(fullPath, relativePath));
        else if (entry.isFile()) files.push({ path: relativePath, base64: (await readFile(fullPath)).toString('base64') });
    }
    return files;
}

try {
    emit('runtime', { version: process.version, platform: process.platform, arch: process.arch });
    const project = '/workspace';
    for (const name of await readdir(project)) {
        if (name !== 'node_modules') await rm(path.join(project, name), { recursive: true, force: true });
    }
    const extractCode = await execute('unzip', ['-qo', '/incoming/workspace.zip', '-d', project], { stdio: 'inherit' });
    if (extractCode !== 0) throw new Error(`Workspace ZIP extraction exited with ${extractCode}`);
    const packageJson = JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8'));
    if (typeof packageJson.scripts?.build !== 'string' || !packageJson.scripts.build.trim()) throw new Error('Workspace package.json does not define a build script');
    const requested = { ...packageJson.dependencies, ...packageJson.devDependencies };
    const installed = {};
    const missing = [];
    for (const name of Object.keys(requested).sort()) {
        if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name)) throw new Error(`Invalid dependency name: ${name}`);
        try {
            installed[name] = JSON.parse(await readFile(path.join(project, 'node_modules', name, 'package.json'), 'utf8')).version;
        } catch (error) {
            if (error.code === 'ENOENT') missing.push(name);
            else throw error;
        }
    }
    if (missing.length) throw new Error(`Bundled browser runtime is missing dependencies: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` (+${missing.length - 10} more)` : ''}`);
    emit('workspace-dependencies', { requested: Object.keys(requested).length, installed });
    await rm(path.join(project, 'public/build'), { recursive: true, force: true });
    const started = performance.now();
    emit('phase', { phase: 'building-workspace' });
    const nativeViteConfig = /^\s*vite\s+build\s*$/.test(packageJson.scripts.build);
    emit('workspace-build', { command: packageJson.scripts.build, nativeViteConfig });
    const exitCode = await executeWithHeartbeat('npm', ['run', 'build', ...(nativeViteConfig ? ['--', '--configLoader', 'native'] : [])], {
        cwd: project,
        stdio: 'inherit',
        env: process.env,
    });
    if (exitCode !== 0) throw new Error(`npm run build exited with ${exitCode}`);
    const output = path.join(project, 'public/build');
    if (!(await stat(output)).isDirectory()) throw new Error('Build completed without public/build');
    const manifest = JSON.parse(await readFile(path.join(output, 'manifest.json'), 'utf8'));
    const files = await collectFiles(output);
    emit('artifacts', { manifest, files, buildMilliseconds: Math.round(performance.now() - started) });
    emit('done', { ok: true });
} catch (error) {
    emit('done', { ok: false, error: error.message });
    process.exitCode = 1;
}
