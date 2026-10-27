import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

function emit(type, data) {
    process.stdout.write(`\nLP_SPIKE:${JSON.stringify({ type, ...data })}\n`);
}

async function measure(name, operation) {
    emit('stage', { name, state: 'begin' });
    const started = performance.now();
    const result = await operation();
    emit('stage', { name, state: 'end', guestMilliseconds: Math.round(performance.now() - started) });
    return result;
}

function execute(command, args, options) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, options);
        child.once('error', reject);
        child.once('exit', (code, signal) => signal ? reject(new Error(`${command} terminated by ${signal}`)) : resolve(code));
    });
}

async function inventory(directory) {
    const pending = [directory];
    let files = 0;
    let bytes = 0;
    while (pending.length) {
        const current = pending.pop();
        for (const entry of await readdir(current, { withFileTypes: true })) {
            const filename = path.join(current, entry.name);
            if (entry.isDirectory()) pending.push(filename);
            else if (entry.isFile()) {
                files++;
                bytes += (await stat(filename)).size;
            }
        }
    }
    return { files, bytes };
}

try {
    emit('runtime', { version: process.version, platform: process.platform, arch: process.arch });
    assert.equal(process.env.NODE_COMPILE_CACHE, '/opt/node-compile-cache');
    const compileCache = await inventory(process.env.NODE_COMPILE_CACHE);
    assert.ok(compileCache.files > 0 && compileCache.bytes > 0, 'Prepared Node compile cache is empty');
    emit('compile-cache', { prepared: true, ...compileCache });
    const directory = await mkdtemp('/tmp/npm-install-probe-');
    const project = path.join(directory, 'project');
    const cache = path.join(directory, 'cache');
    const restore = process.env.LP_RESTORE === '1';
    if (restore) {
        assert.equal(await execute('tar', ['-xzf', '/incoming/runtime-state.tgz', '-C', directory], { stdio: 'inherit' }), 0, 'Could not restore runtime state');
    } else {
        await mkdir(project);
        await mkdir(cache);
        await writeFile(path.join(directory, 'user.npmrc'), '');
        await writeFile(path.join(directory, 'global.npmrc'), '');
    }
    const fixture = process.env.LP_INSTALL_FIXTURE ?? 'single';
    assert.ok(['single', 'transitive'].includes(fixture), 'Unknown install fixture');
    let tarball;
    let integrity;
    let tarballBytes;
    if (!restore && fixture === 'transitive') {
        const plan = JSON.parse(await readFile('/incoming/install-plan.json', 'utf8'));
        assert.equal(plan.version, 1);
        assert.equal(plan.files.length, 2);
        const resolved = new Map();
        tarballBytes = 0;
        for (const file of plan.files) {
            assert.match(file.filename, /^package-[0-9]+\.tgz$/);
            assert.equal(typeof file.url, 'string');
            assert.match(file.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
            const bytes = await readFile(`/incoming/${file.filename}`);
            const actual = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
            assert.equal(actual, file.integrity, `Integrity mismatch for ${file.filename}`);
            tarballBytes += bytes.byteLength;
            resolved.set(file.url, `file:/incoming/${file.filename}`);
        }
        const lockfile = plan.lockfile;
        assert.equal(lockfile.lockfileVersion, 3);
        for (const [name, item] of Object.entries(lockfile.packages)) {
            if (!name || item.link) continue;
            assert.ok(resolved.has(item.resolved), `Missing archive for ${name}`);
            item.resolved = resolved.get(item.resolved);
        }
        await writeFile(path.join(project, 'package.json'), JSON.stringify({ ...lockfile.packages[''], private: true }));
        await writeFile(path.join(project, 'package-lock.json'), JSON.stringify(lockfile));
    } else if (!restore) {
        await writeFile(path.join(project, 'package.json'), JSON.stringify({ name: 'browser-install-probe', version: '1.0.0', private: true }));
        tarball = await readFile('/incoming/is-number-7.0.0.tgz');
        integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
        assert.equal(integrity, 'sha512-41Cifkg6e8TylSpdtTpeLVMqvSBEVzTttHvERD741+pnZ8ANv0004MRL43QKPDlK9cGvNp6NZWZUBlbGXYxxng==');
        tarballBytes = tarball.byteLength;
    }
    if (!restore) assert.deepEqual(await readdir(cache), []);
    const require = createRequire(path.join(project, 'package.json'));
    if (!restore && process.env.LP_PERSIST === '1') {
        assert.throws(() => require.resolve('./node_modules/is-number'), { code: 'MODULE_NOT_FOUND' });
        if (fixture === 'transitive') assert.throws(() => require.resolve('./node_modules/is-odd'), { code: 'MODULE_NOT_FOUND' });
    }
    const options = {
        cwd: project,
        stdio: 'inherit',
        env: { ...process.env, HOME: directory, NODE_PATH: '', npm_config_userconfig: path.join(directory, 'user.npmrc'), npm_config_globalconfig: path.join(directory, 'global.npmrc') },
    };
    if (process.env.LP_PROFILE === '1') {
        assert.equal(restore, false, 'Detailed profiling does not support restored state');
        assert.equal(fixture, 'single', 'Detailed profiling supports only the single-package fixture');
        assert.equal(await measure('node-startup', () => execute('node', ['-e', 'process.stdout.write(process.version + "\\n")'], options)), 0);
        assert.equal(await measure('npm-cli-startup', () => execute('npm', ['--version'], options)), 0);
        const localTarball = path.join(directory, 'fixture.tgz');
        await writeFile(localTarball, tarball);
        for (const [name, filename] of [['filesystem-shared-read', '/incoming/is-number-7.0.0.tgz'], ['filesystem-local-read', localTarball]]) {
            await measure(name, async () => {
                for (let iteration = 0; iteration < 100; iteration++) assert.deepEqual(await readFile(filename), tarball);
            });
        }
        assert.deepEqual(await readdir(cache), []);
    }
    const started = performance.now();
    emit('phase', { phase: restore ? 'restoring' : 'installing' });
    const trace = process.env.LP_TRACE === '1';
    const installOptions = trace ? { ...options, env: { ...options.env, LP_NPM_TRACE: '1', NODE_OPTIONS: `${options.env.NODE_OPTIONS ?? ''} --require /incoming/npm-trace.cjs`.trim() } } : options;
    const command = fixture === 'transitive'
        ? ['ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', cache, ...(trace ? ['--timing'] : [])]
        : ['install', '/incoming/is-number-7.0.0.tgz', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', cache, ...(trace ? ['--timing'] : [])];
    const exitCode = await measure('npm-install', () => restore ? Promise.resolve(0) : execute('npm', command, installOptions));
    const guestInstallMilliseconds = Math.round(performance.now() - started);
    assert.equal(exitCode, 0, `npm install exited with ${exitCode}`);
    if (trace && !restore) {
        const timingFiles = (await readdir(path.join(cache, '_logs'))).filter(filename => filename.endsWith('-timing.json'));
        assert.equal(timingFiles.length, 1, 'Expected one npm timing report');
        const timing = JSON.parse(await readFile(path.join(cache, '_logs', timingFiles[0]), 'utf8'));
        const timers = Object.fromEntries(Object.entries(timing.timers).filter(([name, duration]) => /^[a-zA-Z0-9:_./-]{1,120}$/.test(name) && Number.isFinite(duration) && duration >= 0).slice(0, 200));
        assert.ok(Number.isFinite(timers.npm), 'Missing npm total timer');
        emit('npm-timers', { timers });
    }
    emit('stage', { name: 'installed-verification', state: 'begin' });
    const verificationStarted = performance.now();
    const installed = JSON.parse(await readFile(path.join(project, `node_modules/${fixture === 'transitive' ? 'is-odd' : 'is-number'}/package.json`), 'utf8'));
    const isNumber = require('./node_modules/is-number');
    assert.equal(isNumber('42'), true);
    assert.equal(isNumber('not-a-number'), false);
    const lockfile = JSON.parse(await readFile(path.join(project, 'package-lock.json'), 'utf8'));
    if (fixture === 'transitive') {
        assert.equal(installed.name, 'is-odd');
        assert.equal(installed.version, '3.0.1');
        assert.equal(JSON.parse(await readFile(path.join(project, 'node_modules/is-number/package.json'), 'utf8')).version, '6.0.0');
        const isOdd = require('./node_modules/is-odd');
        assert.equal(isOdd(3), true);
        assert.equal(isOdd(2), false);
        assert.equal(lockfile.packages['node_modules/is-odd'].version, '3.0.1');
        assert.equal(lockfile.packages['node_modules/is-number'].version, '6.0.0');
    } else {
        assert.equal(installed.name, 'is-number');
        assert.equal(installed.version, '7.0.0');
        assert.equal(lockfile.packages['node_modules/is-number'].version, '7.0.0');
    }
    emit('stage', { name: 'installed-verification', state: 'end', guestMilliseconds: Math.round(performance.now() - verificationStarted) });
    if (!restore && process.env.LP_PERSIST === '1') {
        const statePath = path.join(directory, 'runtime-state.tgz');
        const stateExitCode = await execute('tar', ['-czf', statePath, '-C', directory, 'project', 'cache', 'user.npmrc', 'global.npmrc'], { stdio: 'inherit' });
        assert.equal(stateExitCode, 0, 'Could not archive runtime state');
        const state = await readFile(statePath);
        const chunkBytes = 48 * 1024;
        const chunks = Math.ceil(state.byteLength / chunkBytes);
        emit('state-start', { bytes: state.byteLength, chunks, sha256: createHash('sha256').update(state).digest('hex') });
        for (let index = 0; index < chunks; index++) emit('state-chunk', { index, base64: state.subarray(index * chunkBytes, (index + 1) * chunkBytes).toString('base64') });
        emit('state-end', { chunks });
    }
    emit('installed', { name: installed.name, version: installed.version, ...(integrity ? { integrity } : {}), packages: fixture === 'transitive' ? { 'is-odd': '3.0.1', 'is-number': '6.0.0' } : { 'is-number': '7.0.0' }, tarballBytes: tarballBytes ?? 0, emptyCache: !restore, cleanProject: !restore, restored: restore, executed: true, scriptsDisabled: true, guestInstallMilliseconds });
    emit('done', { ok: true });
} catch (error) {
    emit('done', { ok: false, error: error.message });
    process.exitCode = 1;
}
